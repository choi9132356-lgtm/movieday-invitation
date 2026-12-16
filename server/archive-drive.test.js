import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { consentVersion } from '../src/order-shared.js'
import { invitationFolderName, productionFolderName } from './archive-drive.js'
import { invitationRoutes } from './invitations.js'
import { mediaSources } from './media-store.js'
import { resetOrderLimits } from './orders.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)
const coverBytes = Buffer.concat([jpeg, Buffer.from('COVER')])
const draftBytes = Buffer.concat([jpeg, Buffer.from('DRAFT')])
const sampleBytes = Buffer.concat([jpeg, Buffer.from('SAMPLE')])
const posterBytes = Buffer.concat([jpeg, Buffer.from('POSTER')])
const orphanBytes = Buffer.concat([jpeg, Buffer.from('ORPHAN')])
const mp4 = Buffer.from('0123456789abcdef')
mp4.write('ftyp', 4, 'ascii')

function md5(bytes) {
  return createHash('md5').update(bytes).digest('hex')
}

function createMemoryDrive() {
  const files = []
  let seq = 0
  return {
    files,
    failReads: false,
    failPuts: false,
    failStats: false,
    badStat: false,
    mismatch: false,
    async putVideo(input) {
      return this.store(input, input.kind || 'video')
    },
    async putPhoto(input) {
      return this.store(input, input.kind || 'customer-photo')
    },
    async store(input, kind) {
      if (this.failPuts) throw new Error('drive down')
      if (this.mismatch) throw Object.assign(new Error('mismatch'), { code: 'mismatch' })
      const chunks = []
      for (let offset = 0; offset < input.size; offset += 1024 * 1024) {
        chunks.push(Buffer.from(input.read(offset, Math.min(1024 * 1024, input.size - offset))))
      }
      const body = Buffer.concat(chunks)
      const digest = md5(body)
      if (digest !== input.md5 || body.length !== input.size) throw Object.assign(new Error('mismatch'), { code: 'mismatch' })
      const existing = files.find(file => !file.trashed && (
        (input.orderFileId && file.orderFileId === input.orderFileId) ||
        (input.invitationMediaId && file.invitationMediaId === input.invitationMediaId)
      ))
      if (existing) {
        if (existing.md5 !== digest) throw Object.assign(new Error('mismatch'), { code: 'mismatch' })
        return { id: existing.id, size: existing.size, md5: digest, reused: true }
      }
      const file = {
        id: 'arc-' + (++seq), body, size: body.length, md5: digest, kind,
        orderFileId: input.orderFileId || '',
        invitationMediaId: input.invitationMediaId || '',
        orderFolder: input.orderFolder || '',
        parentFolder: input.parentFolder || '',
        role: input.role || '',
        trashed: false,
      }
      files.push(file)
      return { id: file.id, size: file.size, md5: digest, reused: false }
    },
    async stat(id) {
      if (this.failStats) throw new Error('drive down')
      const file = files.find(item => item.id === id)
      if (!file) throw Object.assign(new Error('missing'), { status: 404 })
      return { id: file.id, size: file.size, md5: this.badStat ? '0'.repeat(32) : file.md5, trashed: file.trashed }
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
  const directory = await mkdtemp(join(tmpdir(), 'movieday-archive-drive-'))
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

function withDatabase(directory, run) {
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  try { return run(db) } finally { db.close() }
}

async function placeOrder(base, auth) {
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const listed = await (await fetch(base + '/api/admin/orders', { headers: auth })).json()
  return listed.orders.find(item => item.number === created.number)
}

function insertOrderFile(directory, orderId, role, name, bytes, createdAt) {
  const id = randomUUID()
  withDatabase(directory, db => {
    db.prepare(`INSERT INTO order_files (id, order_id, role, name, type, contents, position, created_at)
      VALUES (?, ?, ?, ?, 'image/jpeg', ?, 0, ?)`).run(id, orderId, role, name, bytes, createdAt)
  })
  return id
}

function publishInvitation(directory, invitation) {
  const serialized = JSON.stringify(invitation)
  withDatabase(directory, db => {
    db.prepare('INSERT INTO invitations (id, draft, published, updated) VALUES (?, ?, ?, ?)').run(
      invitation.id, serialized, serialized, Date.now(),
    )
  })
}

function insertMedia(directory, id, owner, bytes, type = 'image/jpeg') {
  withDatabase(directory, db => {
    db.prepare('INSERT INTO media (id, owner, type, contents) VALUES (?, ?, ?, ?)').run(id, owner, type, bytes)
  })
}

test('new production images and character drafts go to drive, and stay on the server when drive is down', async t => {
  const drive = createMemoryDrive()
  const { base, auth, directory } = await listen(t, drive)
  const order = await placeOrder(base, auth)
  const token = order.statusUrl.split('/order/s/')[1]
  async function upload(role, bytes, name) {
    const form = new FormData()
    form.set('role', role)
    form.set('file', new File([bytes], name, { type: 'image/jpeg' }))
    const response = await fetch(base + '/api/admin/orders/' + order.id + '/files', { method: 'POST', headers: auth, body: form })
    assert.equal(response.status, 200, await response.clone().text())
  }
  await upload('map-pin', coverBytes, 'pin.jpg')
  await upload('video-poster', posterBytes, 'poster.jpg')
  const draftForm = new FormData()
  draftForm.set('file', new File([draftBytes], 'draft-a.jpg', { type: 'image/jpeg' }))
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/character-drafts', { method: 'POST', headers: auth, body: draftForm })).status, 200)
  const stored = withDatabase(directory, db => db.prepare(`SELECT id, role, length(contents) AS size, byte_size, drive_file_id
    FROM order_files WHERE order_id = ? AND role IN ('map-pin', 'video-poster', 'character-draft')`).all(order.id))
  assert.equal(stored.length, 3)
  assert.ok(stored.every(file => file.size === 0 && file.byte_size > 0 && file.drive_file_id))
  const placed = drive.files.filter(file => stored.some(row => row.drive_file_id === file.id))
  assert.ok(placed.every(file => file.parentFolder === productionFolderName && file.orderFolder === order.number && file.kind === 'production-image' && !file.trashed))
  assert.deepEqual(placed.map(file => file.role).sort(), ['character-draft', 'map-pin', 'video-poster'])
  const draft = stored.find(file => file.role === 'character-draft')
  const ranged = await fetch(base + '/api/orders/access/' + token + '/files/' + draft.id, { headers: { range: 'bytes=0-2' } })
  assert.equal(ranged.status, 206)
  assert.equal(Buffer.from(await ranged.arrayBuffer()).toString('hex'), 'ffd8ff')
  const admin = await fetch(base + '/api/admin/orders/' + order.id + '/files/' + draft.id, { headers: auth })
  assert.deepEqual(Buffer.from(await admin.arrayBuffer()), draftBytes)

  drive.failPuts = true
  const keptForm = new FormData()
  keptForm.set('file', new File([draftBytes], 'draft-b.jpg', { type: 'image/jpeg' }))
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/character-drafts', { method: 'POST', headers: auth, body: keptForm })).status, 200)
  const kept = withDatabase(directory, db => db.prepare(`SELECT id, length(contents) AS size, drive_file_id FROM order_files
    WHERE order_id = ? AND role = 'character-draft' AND length(contents) > 0`).get(order.id))
  assert.equal(kept.size, draftBytes.length)
  assert.equal(kept.drive_file_id, null)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/orders/access/' + token + '/files/' + kept.id)).arrayBuffer()), draftBytes)

  drive.failReads = true
  assert.equal((await fetch(base + '/api/orders/access/' + token + '/files/' + draft.id)).status, 503)
  assert.equal((await fetch(base + '/api/orders/access/' + token + '/files/' + kept.id)).status, 200)
})

test('the admin move stores every remaining server file and reuses a verified drive file for identical bytes', async t => {
  const drive = createMemoryDrive()
  const { base, auth, directory } = await listen(t, drive)
  const order = await placeOrder(base, auth)
  const token = order.statusUrl.split('/order/s/')[1]
  const before = drive.files.length
  assert.equal(before, 3)
  const roles = [
    ['cover', coverBytes],
    ['character-draft', draftBytes],
    ['mansion', Buffer.concat([jpeg, Buffer.from('MANSION')])],
    ['map-pin', Buffer.concat([jpeg, Buffer.from('PIN')])],
    ['video-poster', posterBytes],
    ['groom-portrait', Buffer.concat([jpeg, Buffer.from('PORTRAIT')])],
    ['bride-portrait', Buffer.concat([jpeg, Buffer.from('PORTRAIT-B')])],
    ['ending', Buffer.concat([jpeg, Buffer.from('ENDING')])],
    ['main', Buffer.concat([jpeg, Buffer.from('MAIN')])],
    ['bride-card', Buffer.concat([jpeg, Buffer.from('CARD')])],
  ]
  const inserted = roles.map(([role, bytes], index) => insertOrderFile(directory, order.id, role, role + '.jpg', bytes, Date.now() + index))
  const draftId = inserted[1]
  const copyId = randomUUID()
  const sampleId = randomUUID()
  const sampleCopyId = randomUUID()
  const posterId = randomUUID()
  const orphanId = randomUUID()
  const orphanOwner = randomUUID()
  const sampleOwner = randomUUID()
  const copyOwner = randomUUID()
  insertMedia(directory, copyId, copyOwner, jpeg)
  insertMedia(directory, sampleId, sampleOwner, sampleBytes)
  insertMedia(directory, sampleCopyId, copyOwner, sampleBytes)
  insertMedia(directory, posterId, sampleOwner, posterBytes)
  insertMedia(directory, orphanId, orphanOwner, orphanBytes)
  publishInvitation(directory, {
    id: copyOwner, design: 'green', groom: '김민준', bride: '이서연', date: '2027-05-22', time: '14:00',
    venue: '홀', hall: '', address: '서울', greeting: '안녕하세요',
    photos: [{ id: copyId, name: 'copy.jpg' }, { id: sampleCopyId, name: 'again.jpg' }],
    photoPositions: [[50, 50], [50, 50]],
  })
  publishInvitation(directory, {
    id: sampleOwner, design: 'green', groom: '샘플', bride: '청첩', date: '2027-06-01', time: '13:30',
    venue: '홀', hall: '', address: '서울', greeting: '안녕하세요', photos: [{ id: sampleId, name: 'sample.jpg' }],
    photoPositions: [[50, 50]], videoPoster: { id: posterId, name: 'poster.jpg' },
  })

  drive.mismatch = true
  const blocked = await (await fetch(base + '/api/admin/orders/drive-files?limit=2', { method: 'POST', headers: auth })).json()
  assert.equal(blocked.moved, 0)
  assert.equal(blocked.failed.length, 2)
  assert.match(blocked.failed[0].error, /서버 파일을 그대로/)
  assert.equal(withDatabase(directory, db => db.prepare('SELECT length(contents) AS size FROM order_files WHERE id = ?').get(inserted[0]).size), coverBytes.length)
  assert.equal(drive.files.length, before)

  drive.mismatch = false
  let pending = 1
  let reused = 0
  for (let step = 0; pending && step < 20; step += 1) {
    const body = await (await fetch(base + '/api/admin/orders/drive-files?limit=2', { method: 'POST', headers: auth })).json()
    assert.equal(body.failed.length, 0, JSON.stringify(body.failed))
    reused += body.reused
    pending = body.pending
    assert.ok(body.moved || body.cleared || pending === 0)
  }
  assert.equal(pending, 0)
  const customerIds = drive.files.filter(file => file.kind === 'customer-photo').map(file => file.id)
  const copyRow = withDatabase(directory, db => db.prepare('SELECT source_kind, source_id, length(contents) AS size, content_md5 FROM media WHERE id = ?').get(copyId))
  assert.equal(copyRow.size, 0)
  assert.equal(copyRow.source_kind, mediaSources.drive)
  assert.equal(customerIds.includes(copyRow.source_id), true)
  assert.equal(copyRow.content_md5, md5(jpeg))
  const again = await (await fetch(base + '/api/admin/orders/drive-files?limit=5', { method: 'POST', headers: auth })).json()
  assert.equal(again.moved, 0)
  assert.equal(again.pending, 0)
  assert.ok(reused >= 2)

  const lateId = randomUUID()
  const lateOwner = randomUUID()
  insertMedia(directory, lateId, lateOwner, jpeg)
  drive.badStat = true
  const late = await (await fetch(base + '/api/admin/orders/drive-files?limit=5', { method: 'POST', headers: auth })).json()
  assert.equal(late.moved, 1)
  assert.equal(late.reused, 0)
  assert.equal(late.pending, 0)
  const lateRow = withDatabase(directory, db => db.prepare('SELECT source_id, length(contents) AS size FROM media WHERE id = ?').get(lateId))
  assert.equal(lateRow.size, 0)
  assert.equal(customerIds.includes(lateRow.source_id), false)
  drive.badStat = false

  const sampleRows = withDatabase(directory, db => db.prepare('SELECT id, source_id, length(contents) AS size FROM media WHERE id IN (?, ?)').all(sampleId, sampleCopyId))
  assert.ok(sampleRows.every(row => row.size === 0))
  assert.equal(sampleRows[0].source_id, sampleRows[1].source_id)
  assert.equal(drive.files.filter(file => file.md5 === md5(sampleBytes) && !file.trashed).length, 1)
  const sampleFile = drive.files.find(file => file.id === sampleRows[0].source_id)
  assert.equal(sampleFile.parentFolder, invitationFolderName)
  assert.equal(sampleFile.kind, 'invitation-image')
  assert.equal(sampleFile.trashed, false)
  const posterMedia = withDatabase(directory, db => db.prepare('SELECT source_id, length(contents) AS size FROM media WHERE id = ?').get(posterId))
  const posterFile = drive.files.find(file => file.orderFileId === inserted[4])
  assert.equal(posterMedia.size, 0)
  assert.equal(posterMedia.source_id, posterFile.id)
  assert.equal(posterFile.parentFolder, productionFolderName)
  assert.equal(posterFile.role, 'video-poster')
  const coverFile = drive.files.find(file => file.orderFileId === inserted[0])
  assert.equal(coverFile.parentFolder, productionFolderName)
  assert.equal(coverFile.orderFolder, order.number)
  assert.equal(coverFile.role, 'cover')
  assert.ok(drive.files.filter(file => file.kind === 'production-image').every(file => file.parentFolder === productionFolderName))

  const ranged = await fetch(base + '/api/media/' + copyId, { headers: { range: 'bytes=0-2' } })
  assert.equal(ranged.status, 206)
  assert.equal(Buffer.from(await ranged.arrayBuffer()).toString('hex'), 'ffd8ff')
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + sampleId)).arrayBuffer()), sampleBytes)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + posterId)).arrayBuffer()), posterBytes)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/admin/media/' + orphanId, { headers: auth })).arrayBuffer()), orphanBytes)
  assert.equal((await fetch(base + '/api/media/' + orphanId)).status, 404)
  const draftRange = await fetch(base + '/api/orders/access/' + token + '/files/' + draftId, { headers: { range: 'bytes=0-2' } })
  assert.equal(draftRange.status, 206)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/admin/orders/' + order.id + '/files/' + inserted[0], { headers: auth })).arrayBuffer()), coverBytes)
  const zip = Buffer.from(await (await fetch(base + '/api/admin/orders/' + order.id + '/photos.zip', { headers: auth })).arrayBuffer())
  assert.ok(zip.includes(jpeg))
  assert.equal(zip.includes(coverBytes), false)
  const keepsake = Buffer.from(await (await fetch(base + '/api/admin/drafts/' + sampleOwner + '/keepsake.zip', { headers: auth })).arrayBuffer())
  assert.ok(keepsake.includes(sampleBytes))

  drive.failReads = true
  withDatabase(directory, db => db.prepare('UPDATE media SET contents = ? WHERE id = ?').run(sampleBytes, sampleId))
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + sampleId)).arrayBuffer()), sampleBytes)
  withDatabase(directory, db => db.prepare('UPDATE order_files SET contents = ? WHERE id = ?').run(draftBytes, draftId))
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/orders/access/' + token + '/files/' + draftId)).arrayBuffer()), draftBytes)
  drive.failReads = false

  assert.equal((await fetch(base + '/api/admin/drafts/' + sampleOwner, { method: 'DELETE', headers: auth })).status, 200)
  assert.equal(sampleFile.trashed, false)
  assert.equal(posterFile.trashed, false)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + sampleCopyId)).arrayBuffer()), sampleBytes)
  assert.equal((await fetch(base + '/api/admin/drafts/' + copyOwner, { method: 'DELETE', headers: auth })).status, 200)
  assert.equal(sampleFile.trashed, true)
  assert.equal(drive.files.find(file => file.id === copyRow.source_id).trashed, false)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/admin/orders/' + order.id + '/files/' + order.files.find(file => file.role === 'gallery').id, { headers: auth })).arrayBuffer()), jpeg)
  publishInvitation(directory, {
    id: orphanOwner, design: 'green', groom: '없는', bride: '청첩', date: '2027-06-01', time: '13:30',
    venue: '홀', hall: '', address: '서울', greeting: '', photos: [], photoPositions: [],
  })
  assert.equal((await fetch(base + '/api/admin/drafts/' + orphanOwner, { method: 'DELETE', headers: auth })).status, 200)
  assert.equal(drive.files.find(file => file.md5 === md5(orphanBytes)).trashed, true)

  withDatabase(directory, db => db.prepare('UPDATE orders SET files_purge_at = ? WHERE id = ?').run(Date.now() - 1000, order.id))
  resetOrderLimits()
  const purged = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.equal(purged.files.some(file => file.role === 'character-draft'), false)
  assert.equal(coverFile.trashed, true)
  assert.equal((await fetch(base + '/api/orders/access/' + token + '/files/' + draftId)).status, 404)
})

test('an admin editor upload is stored on drive and still served if the upload cannot be stored', async t => {
  const drive = createMemoryDrive()
  const up = await listen(t, drive)
  const id = randomUUID()
  async function save(target, bytes, name, publish, video) {
    const form = new FormData()
    form.set('details', JSON.stringify({
      groom: '관리', bride: '편집', date: '2027-06-01', time: '13:30', venue: '홀', hall: '',
      address: '서울시 종로구 1', greeting: '안녕하세요', subway: '', bus: '', parking: '', meal: '', accounts: {},
    }))
    form.set('publish', String(publish))
    form.append('photos', new File([bytes], name, { type: 'image/jpeg' }))
    if (video) form.set('video', new File([mp4], 'film.mp4', { type: 'video/mp4' }))
    const response = await fetch(target.base + '/api/admin/drafts/' + id, { method: 'PUT', headers: target.auth, body: form })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const saved = await save(up, sampleBytes, 'editor.jpg', true, true)
  const row = withDatabase(up.directory, db => db.prepare('SELECT source_kind, source_id, length(contents) AS size, byte_size FROM media WHERE id = ?').get(saved.photos[0].id))
  assert.equal(row.source_kind, mediaSources.drive)
  assert.equal(row.size, 0)
  assert.equal(row.byte_size, sampleBytes.length)
  const photo = up.drive.files.find(file => file.id === row.source_id)
  assert.equal(photo.parentFolder, invitationFolderName)
  assert.equal(photo.orderFolder, id)
  assert.equal(photo.kind, 'invitation-image')
  const film = withDatabase(up.directory, db => db.prepare(`SELECT source_kind, length(contents) AS size FROM media WHERE id = ?`).get(saved.video.id))
  assert.equal(film.source_kind, mediaSources.drive)
  assert.equal(film.size, 0)
  assert.deepEqual(Buffer.from(await (await fetch(up.base + '/api/media/' + saved.photos[0].id)).arrayBuffer()), sampleBytes)
  assert.deepEqual(Buffer.from(await (await fetch(up.base + '/api/media/' + saved.video.id)).arrayBuffer()), mp4)
  const keepsake = Buffer.from(await (await fetch(up.base + '/api/admin/drafts/' + id + '/keepsake.zip', { headers: up.auth })).arrayBuffer())
  assert.ok(keepsake.includes(sampleBytes))
  assert.ok(keepsake.includes(mp4))

  const down = createMemoryDrive()
  down.failPuts = true
  const failed = await listen(t, down)
  const other = randomUUID()
  const form = new FormData()
  form.set('details', JSON.stringify({
    groom: '관리', bride: '편집', date: '2027-06-01', time: '13:30', venue: '홀', hall: '',
    address: '서울시 종로구 1', greeting: '안녕하세요', subway: '', bus: '', parking: '', meal: '', accounts: {},
  }))
  form.set('publish', 'true')
  form.append('photos', new File([sampleBytes], 'kept.jpg', { type: 'image/jpeg' }))
  const response = await fetch(failed.base + '/api/admin/drafts/' + other, { method: 'PUT', headers: failed.auth, body: form })
  assert.equal(response.status, 200, await response.clone().text())
  const body = await response.json()
  const kept = withDatabase(failed.directory, db => db.prepare('SELECT source_kind, length(contents) AS size, source_id FROM media WHERE id = ?').get(body.photos[0].id))
  assert.equal(kept.source_kind, mediaSources.blob)
  assert.equal(kept.size, sampleBytes.length)
  assert.equal(kept.source_id, null)
  assert.equal(down.files.length, 0)
  assert.deepEqual(Buffer.from(await (await fetch(failed.base + '/api/media/' + body.photos[0].id)).arrayBuffer()), sampleBytes)
})

test('remaining-file move is refused without drive and the admin button calls it', async t => {
  const { base, auth } = await listen(t, null)
  const missing = await fetch(base + '/api/admin/orders/drive-files', { method: 'POST', headers: auth })
  assert.equal(missing.status, 409)
  const page = readFileSync(new URL('../src/admin/Orders.vue', import.meta.url), 'utf8')
  assert.match(page, /서버에 남은 제작 이미지와 청첩장 파일을 드라이브로 옮기기/)
  assert.match(page, /\/api\/admin\/orders\/drive-files\?limit=5/)
})
