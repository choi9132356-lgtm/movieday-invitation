import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { consentVersion } from '../src/order-shared.js'
import { invitationRoutes } from './invitations.js'
import { mediaSources } from './media-store.js'
import { resetOrderLimits } from './orders.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)
const mp4 = Buffer.from('0123456789abcdef')
mp4.write('ftyp', 4, 'ascii')

function createMemoryDrive() {
  const files = []
  let seq = 0
  return {
    files,
    failReads: false,
    failPuts: false,
    async putVideo(input) {
      if (this.failPuts) throw new Error('drive down')
      const chunks = []
      for (let offset = 0; offset < input.size; offset += 1024 * 1024) {
        chunks.push(Buffer.from(input.read(offset, Math.min(1024 * 1024, input.size - offset))))
      }
      const body = Buffer.concat(chunks)
      const md5 = createHash('md5').update(body).digest('hex')
      if (md5 !== input.md5 || body.length !== input.size) {
        const error = new Error('mismatch')
        error.code = 'mismatch'
        throw error
      }
      const existing = files.find(file => !file.trashed && file.orderFileId === input.orderFileId)
      if (existing) {
        if (existing.md5 !== md5) {
          const error = new Error('mismatch')
          error.code = 'mismatch'
          throw error
        }
        return { id: existing.id, size: existing.size, md5, reused: true }
      }
      const file = {
        id: 'drv-' + (++seq), body, size: body.length, md5, orderFileId: input.orderFileId, trashed: false,
      }
      files.push(file)
      return { id: file.id, size: file.size, md5, reused: false }
    },
    async readRange(id, start, end) {
      if (this.failReads) throw new Error('drive down')
      const file = files.find(item => item.id === id && !item.trashed)
      if (!file) throw Object.assign(new Error('missing'), { status: 404 })
      return file.body.subarray(start, end + 1)
    },
    async remove(id) {
      const file = files.find(item => item.id === id)
      if (file) file.trashed = true
    },
  }
}

function orderForm() {
  const form = new FormData()
  form.set('details', JSON.stringify({
    profiles: {
      groom: { name: '김민준', job: '디자이너', hobbies: ['등산'], traits: '약속을 잘 지켜요.' },
      bride: { name: '이서연', job: '디자이너', hobbies: ['영화'], traits: '웃음이 많아요.' },
    },
    date: '2027-05-22', time: '14:00', venue: '메이 가든', hall: '2층',
    address: '서울특별시 중구 세종대로 110', ordererName: '김주문', email: 'guest@example.com',
    phone: '010-1234-5678', greeting: '초대합니다', subway: '', bus: '', parking: '', meal: '',
    accounts: {}, consents: { terms: true, privacy: true, refund: true, version: consentVersion },
  }))
  form.append('groomFaces', new File([jpeg], 'groom.jpg', { type: 'image/jpeg' }))
  form.append('brideFaces', new File([jpeg], 'bride.jpg', { type: 'image/jpeg' }))
  form.append('gallery', new File([jpeg], 'hall.jpg', { type: 'image/jpeg' }))
  return form
}

async function listen(t, drive) {
  resetOrderLimits()
  const previous = new Map(['ORDER_DRIVE_CLIENT_ID', 'ORDER_DRIVE_CLIENT_SECRET', 'ORDER_DRIVE_REFRESH_TOKEN', 'ORDER_PRICE_KRW', 'ORDER_BANK_NAME', 'ORDER_ACCOUNT_NUMBER', 'ORDER_ACCOUNT_HOLDER'].map(key => [key, process.env[key]]))
  for (const key of previous.keys()) delete process.env[key]
  process.env.ORDER_PRICE_KRW = '10000'
  process.env.ORDER_BANK_NAME = '테스트은행'
  process.env.ORDER_ACCOUNT_NUMBER = '000-0000-0000'
  process.env.ORDER_ACCOUNT_HOLDER = '무비데이'
  const directory = await mkdtemp(join(tmpdir(), 'movieday-drive-'))
  const route = invitationRoutes({ directory, password: 'test-pass', drive })
  const server = createServer((req, res) => {
    route(req, res, () => { res.writeHead(404); res.end() }).catch(error => {
      console.error(error)
      if (!res.headersSent) { res.writeHead(500); res.end() }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.close()
    route.close()
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  })
  return {
    directory,
    drive,
    base: 'http://127.0.0.1:' + server.address().port,
    auth: { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') },
  }
}

async function deliver(base, auth) {
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders.find(item => item.number === created.number)
  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'producing' }),
  })
  for (const [role, bytes, name, type] of [
    ['cover', jpeg, 'cover.jpg', 'image/jpeg'],
    ['groom-card', jpeg, 'groom.jpg', 'image/jpeg'],
    ['bride-card', jpeg, 'bride.jpg', 'image/jpeg'],
    ['invitation-video', mp4, 'film.mp4', 'video/mp4'],
  ]) {
    const form = new FormData()
    form.set('role', role)
    form.set('file', new File([bytes], name, { type }))
    const uploaded = await fetch(base + '/api/admin/orders/' + order.id + '/files', { method: 'POST', headers: auth, body: form })
    assert.equal(uploaded.status, 200, await uploaded.clone().text())
  }
  const delivered = await (await fetch(base + '/api/admin/orders/' + order.id + '/deliver', { method: 'POST', headers: auth })).json()
  assert.equal(delivered.status, 'completed', JSON.stringify(delivered))
  return { order, delivered }
}

function videoRow(directory, invitationId) {
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  try {
    return db.prepare(`SELECT source_kind, source_id, byte_size, length(contents) AS bytes, local_file_id, content_md5
      FROM media WHERE owner = ? AND type = 'video/mp4'`).get(invitationId)
  } finally {
    db.close()
  }
}

test('a configured drive stores the video once and still serves ranges from the same url', async t => {
  const drive = createMemoryDrive()
  const { base, auth, directory } = await listen(t, drive)
  const { order, delivered } = await deliver(base, auth)
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  const row = videoRow(directory, delivered.invitationId)
  assert.equal(row.source_kind, mediaSources.drive)
  assert.equal(row.bytes, 0)
  assert.equal(row.byte_size, mp4.length)
  assert.equal(drive.files.length, 1)
  assert.equal(drive.files[0].trashed, false)
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  const stored = db.prepare('SELECT length(contents) AS size FROM order_files WHERE id = ?').get(row.local_file_id)
  db.close()
  assert.equal(stored.size, 0)
  const film = await fetch(base + '/api/media/' + guest.video.id)
  assert.equal(film.headers.get('content-type'), 'video/mp4')
  assert.deepEqual(Buffer.from(await film.arrayBuffer()), mp4)
  const ranged = await fetch(base + '/api/media/' + guest.video.id, { headers: { range: 'bytes=0-3' } })
  assert.equal(ranged.status, 206)
  assert.equal(ranged.headers.get('content-range'), `bytes 0-3/${mp4.length}`)
  assert.equal(Buffer.from(await ranged.arrayBuffer()).toString(), mp4.subarray(0, 4).toString())
  const photo = await fetch(base + '/api/media/' + guest.photos[0].id)
  assert.equal(photo.headers.get('content-type'), 'image/jpeg')
  const keepsake = Buffer.from(await (await fetch(base + '/api/admin/drafts/' + delivered.invitationId + '/keepsake.zip', { headers: auth })).arrayBuffer())
  assert.ok(keepsake.includes(mp4))
  const cover = videoRow(directory, delivered.invitationId)
  assert.equal(cover.source_kind, mediaSources.drive)
  const drafts = await (await fetch(base + '/api/admin/drafts', { headers: auth })).json()
  const draft = drafts.find(item => item.id === delivered.invitationId)
  const publish = new FormData()
  const details = { ...draft }
  delete details.published
  for (const key of ['photos', 'video', 'videoPoster', 'cover', 'ending', 'mapPin', 'groomPortrait', 'bridePortrait', 'groomProfileVideo', 'brideProfileVideo', 'groomProfileImage', 'brideProfileImage']) delete details[key]
  publish.set('details', JSON.stringify(details))
  publish.set('publish', 'true')
  for (const photoFile of draft.photos) publish.append('photos', JSON.stringify(photoFile))
  publish.set('video', JSON.stringify(draft.video))
  publish.set('cover', JSON.stringify(draft.cover))
  publish.set('groomProfileImage', JSON.stringify(draft.groomProfileImage))
  publish.set('brideProfileImage', JSON.stringify(draft.brideProfileImage))
  const saved = await fetch(base + '/api/admin/drafts/' + draft.id, { method: 'PUT', headers: auth, body: publish })
  assert.equal(saved.status, 200, await saved.clone().text())
  assert.equal((await saved.json()).video.id, guest.video.id)

  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'revision_requested' }),
  })
  const again = await (await fetch(base + '/api/admin/orders/' + order.id + '/deliver', { method: 'POST', headers: auth })).json()
  assert.equal(again.status, 'completed', JSON.stringify(again))
  assert.equal(drive.files.filter(file => !file.trashed).length, 1)
  const next = await (await fetch(base + '/api/invitations/' + again.invitationId)).json()
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + next.video.id)).arrayBuffer()), mp4)

  const database = new DatabaseSync(join(directory, 'invitations.sqlite'))
  database.prepare('UPDATE orders SET wedding_date = ?, files_purge_at = ? WHERE id = ?').run('2020-01-15', Date.now() - 1000, order.id)
  database.close()
  resetOrderLimits()
  const purged = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.ok(purged.pagePurgedAt)
  assert.equal(drive.files.every(file => file.trashed), true)
  assert.equal((await fetch(base + '/api/media/' + next.video.id)).status, 404)
  assert.equal((await fetch(base + '/api/invitations/' + again.invitationId)).status, 404)
})

test('delivery keeps the server video when drive is down or not configured', async t => {
  const down = createMemoryDrive()
  down.failPuts = true
  const failed = await listen(t, down)
  const first = await deliver(failed.base, failed.auth)
  const guest = await (await fetch(failed.base + '/api/invitations/' + first.delivered.invitationId)).json()
  const row = videoRow(failed.directory, first.delivered.invitationId)
  assert.equal(row.source_kind, mediaSources.orderFile)
  assert.equal(row.bytes, 0)
  const db = new DatabaseSync(join(failed.directory, 'invitations.sqlite'))
  const size = db.prepare('SELECT length(contents) AS size FROM order_files WHERE id = ?').get(row.source_id).size
  db.close()
  assert.equal(size, mp4.length)
  assert.deepEqual(Buffer.from(await (await fetch(failed.base + '/api/media/' + guest.video.id)).arrayBuffer()), mp4)
  assert.equal(down.files.length, 0)

  const plain = await listen(t, null)
  const second = await deliver(plain.base, plain.auth)
  assert.equal(videoRow(plain.directory, second.delivered.invitationId).source_kind, mediaSources.orderFile)
  const missing = await fetch(plain.base + '/api/admin/orders/drive-videos', { method: 'POST', headers: plain.auth })
  assert.equal(missing.status, 409)
})

test('an existing server video moves to drive only after the copy matches', async t => {
  const drive = createMemoryDrive()
  const { base, auth, directory } = await listen(t, drive)
  const invitationId = randomUUID()
  const mediaId = randomUUID()
  const published = JSON.stringify({
    id: invitationId, design: 'green', groom: '기존신랑', bride: '기존신부', date: '2027-06-01', time: '13:30',
    venue: '홀', hall: '', address: '서울', greeting: '안녕하세요', photos: [], video: { id: mediaId, name: 'old.mp4' },
  })
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  db.prepare('INSERT INTO invitations (id, draft, published, updated) VALUES (?, ?, ?, ?)').run(invitationId, published, published, Date.now())
  db.prepare('INSERT INTO media (id, owner, type, contents) VALUES (?, ?, ?, ?)').run(mediaId, invitationId, 'video/mp4', mp4)
  db.close()
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + mediaId)).arrayBuffer()), mp4)

  drive.failPuts = true
  const blocked = await (await fetch(base + '/api/admin/orders/drive-videos?limit=1', { method: 'POST', headers: auth })).json()
  assert.equal(blocked.moved, 0)
  assert.equal(blocked.failed.length, 1)
  const db2 = new DatabaseSync(join(directory, 'invitations.sqlite'))
  assert.equal(db2.prepare('SELECT length(contents) AS size, source_kind FROM media WHERE id = ?').get(mediaId).size, mp4.length)
  db2.close()
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + mediaId)).arrayBuffer()), mp4)

  drive.failPuts = false
  const moved = await (await fetch(base + '/api/admin/orders/drive-videos?limit=1', { method: 'POST', headers: auth })).json()
  assert.equal(moved.moved, 1)
  assert.equal(moved.pending, 0)
  assert.equal(drive.files.length, 1)
  const again = await (await fetch(base + '/api/admin/orders/drive-videos?limit=1', { method: 'POST', headers: auth })).json()
  assert.equal(again.moved, 0)
  assert.equal(again.pending, 0)
  assert.equal(drive.files.length, 1)
  const db3 = new DatabaseSync(join(directory, 'invitations.sqlite'))
  const row = db3.prepare('SELECT length(contents) AS size, source_kind, source_id FROM media WHERE id = ?').get(mediaId)
  db3.close()
  assert.equal(row.size, 0)
  assert.equal(row.source_kind, mediaSources.drive)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + mediaId)).arrayBuffer()), mp4)

  drive.failReads = true
  assert.equal((await fetch(base + '/api/media/' + mediaId)).status, 503)
  assert.equal((await fetch(base + '/api/invitations/' + invitationId)).status, 200)
  drive.failReads = false
  const db4 = new DatabaseSync(join(directory, 'invitations.sqlite'))
  db4.prepare('UPDATE media SET contents = ? WHERE id = ?').run(mp4, mediaId)
  db4.close()
  drive.failReads = true
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + mediaId)).arrayBuffer()), mp4)
})
