import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
const coverBytes = Buffer.concat([jpeg, Buffer.from('COVER-ONLY')])
const addedBytes = Buffer.concat([jpeg, Buffer.from('COUPLE-ADDED')])
const mp4 = Buffer.from('0123456789abcdef')
mp4.write('ftyp', 4, 'ascii')

function createMemoryDrive() {
  const files = []
  let seq = 0
  return {
    files,
    failReads: false,
    failPuts: false,
    mismatch: false,
    async putVideo(input) {
      return this.store(input, 'video')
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
      const md5 = createHash('md5').update(body).digest('hex')
      if (md5 !== input.md5 || body.length !== input.size) throw Object.assign(new Error('mismatch'), { code: 'mismatch' })
      const existing = files.find(file => !file.trashed && (
        (input.orderFileId && file.orderFileId === input.orderFileId) ||
        (input.invitationMediaId && file.invitationMediaId === input.invitationMediaId)
      ))
      if (existing) {
        if (existing.md5 !== md5) throw Object.assign(new Error('mismatch'), { code: 'mismatch' })
        return { id: existing.id, size: existing.size, md5, reused: true }
      }
      const file = {
        id: 'pic-' + (++seq), body, size: body.length, md5, kind,
        orderFileId: input.orderFileId || '',
        invitationMediaId: input.invitationMediaId || '',
        orderFolder: input.orderFolder || '',
        parentFolder: input.parentFolder || '고객 사진',
        trashed: false,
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
  const directory = await mkdtemp(join(tmpdir(), 'movieday-photo-drive-'))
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

async function placeOrder(base) {
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const listed = await (await fetch(base + '/api/admin/orders', { headers: { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') } })).json()
  return listed.orders.find(item => item.number === created.number)
}

function withDatabase(directory, run) {
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  try { return run(db) } finally { db.close() }
}

function localSizes(directory, orderId) {
  return withDatabase(directory, db => db.prepare(`SELECT id, role, length(contents) AS size, drive_file_id, byte_size
    FROM order_files WHERE order_id = ?`).all(orderId))
}

async function upload(base, auth, id, role, bytes, name, type) {
  const form = new FormData()
  form.set('role', role)
  form.set('file', new File([bytes], name, { type }))
  const response = await fetch(base + '/api/admin/orders/' + id + '/files', { method: 'POST', headers: auth, body: form })
  assert.equal(response.status, 200, await response.clone().text())
}

test('new customer photos land on drive and the order still succeeds when drive is down', async t => {
  const drive = createMemoryDrive()
  const up = await listen(t, drive)
  const order = await placeOrder(up.base)
  assert.equal(order.number.startsWith('MD'), true)
  const photos = localSizes(up.directory, order.id).filter(file => ['groom-face', 'bride-face', 'gallery'].includes(file.role))
  assert.equal(photos.length, 3)
  assert.ok(photos.every(file => file.size === 0 && file.byte_size === jpeg.length && file.drive_file_id))
  assert.equal(drive.files.length, 3)
  assert.ok(drive.files.every(file => file.kind === 'customer-photo' && file.orderFolder === order.number && file.trashed === false))
  const face = order.files.find(file => file.role === 'groom-face')
  assert.deepEqual(Buffer.from(await (await fetch(up.base + '/api/admin/orders/' + order.id + '/files/' + face.id, { headers: up.auth })).arrayBuffer()), jpeg)
  const zip = Buffer.from(await (await fetch(up.base + '/api/admin/orders/' + order.id + '/photos.zip', { headers: up.auth })).arrayBuffer())
  assert.ok(zip.includes(jpeg))

  const down = createMemoryDrive()
  down.failPuts = true
  const failed = await listen(t, down)
  const created = await fetch(failed.base + '/api/orders', { method: 'POST', body: orderForm() })
  assert.equal(created.status, 201, await created.clone().text())
  const kept = (await (await fetch(failed.base + '/api/admin/orders', { headers: failed.auth })).json()).orders[0]
  const stored = localSizes(failed.directory, kept.id).filter(file => file.role === 'gallery')
  assert.equal(stored[0].size, jpeg.length)
  assert.equal(stored[0].drive_file_id, null)
  assert.equal(down.files.length, 0)
  assert.deepEqual(Buffer.from(await (await fetch(failed.base + '/api/admin/orders/' + kept.id + '/files/' + stored[0].id, { headers: failed.auth })).arrayBuffer()), jpeg)
})

test('an admin move clears a server photo only after the drive copy matches', async t => {
  const drive = createMemoryDrive()
  drive.failPuts = true
  const { base, auth, directory } = await listen(t, drive)
  const order = await placeOrder(base)
  assert.ok(localSizes(directory, order.id).every(file => file.size > 0))
  drive.mismatch = true
  drive.failPuts = false
  const blocked = await (await fetch(base + '/api/admin/orders/drive-photos?limit=5', { method: 'POST', headers: auth })).json()
  assert.equal(blocked.moved, 0)
  assert.equal(blocked.failed.length, 3)
  assert.match(blocked.failed[0].error, /서버 파일을 그대로/)
  assert.ok(localSizes(directory, order.id).filter(file => file.role === 'gallery').every(file => file.size === jpeg.length))
  assert.equal(drive.files.length, 0)

  drive.mismatch = false
  const first = await (await fetch(base + '/api/admin/orders/drive-photos?limit=1', { method: 'POST', headers: auth })).json()
  assert.equal(first.moved, 1)
  assert.equal(first.pending, 2)
  assert.equal(drive.files.length, 1)
  assert.equal(localSizes(directory, order.id).filter(file => file.size === 0).length, 1)
  const rest = await (await fetch(base + '/api/admin/orders/drive-photos?limit=5', { method: 'POST', headers: auth })).json()
  assert.equal(rest.moved, 2)
  assert.equal(rest.pending, 0)
  const again = await (await fetch(base + '/api/admin/orders/drive-photos?limit=5', { method: 'POST', headers: auth })).json()
  assert.equal(again.moved, 0)
  assert.equal(again.pending, 0)
  assert.equal(drive.files.length, 3)
  assert.ok(drive.files.every(file => file.orderFolder === order.number && file.kind === 'customer-photo'))

  await upload(base, auth, order.id, 'cover', coverBytes, 'cover.jpg', 'image/jpeg')
  const afterCover = await (await fetch(base + '/api/admin/orders/drive-photos?limit=5', { method: 'POST', headers: auth })).json()
  assert.equal(afterCover.moved, 0)
  assert.equal(afterCover.pending, 0)
  const cover = localSizes(directory, order.id).find(file => file.role === 'cover')
  assert.equal(cover.size, 0)
  assert.equal(cover.byte_size, coverBytes.length)
  const coverDrive = drive.files.find(file => file.orderFileId === cover.id)
  assert.equal(coverDrive.kind, 'production-image')
  assert.equal(coverDrive.parentFolder, '제작 이미지')
  assert.equal(drive.files.filter(file => file.kind === 'customer-photo').length, 3)
})

test('moved photos are served from drive, and a remaining server copy is preferred', async t => {
  const drive = createMemoryDrive()
  drive.failPuts = true
  const { base, auth, directory } = await listen(t, drive)
  const order = await placeOrder(base)
  const gallery = order.files.find(file => file.role === 'gallery')
  drive.failReads = true
  const local = await fetch(base + '/api/admin/orders/' + order.id + '/files/' + gallery.id, { headers: auth })
  assert.deepEqual(Buffer.from(await local.arrayBuffer()), jpeg)
  drive.failReads = false
  drive.failPuts = false
  const moved = await (await fetch(base + '/api/admin/orders/drive-photos?limit=5', { method: 'POST', headers: auth })).json()
  assert.equal(moved.pending, 0)
  assert.equal(localSizes(directory, order.id).find(file => file.id === gallery.id).size, 0)

  await upload(base, auth, order.id, 'cover', coverBytes, 'cover.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'groom-card', jpeg, 'groom-card.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'bride-card', jpeg, 'bride-card.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'invitation-video', mp4, 'film.mp4', 'video/mp4')
  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'producing' }),
  })
  const delivered = await (await fetch(base + '/api/admin/orders/' + order.id + '/deliver', { method: 'POST', headers: auth })).json()
  assert.equal(delivered.status, 'completed', JSON.stringify(delivered))
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  const photo = await fetch(base + '/api/media/' + guest.photos[0].id)
  assert.equal(photo.status, 200)
  assert.equal(photo.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), jpeg)
  const ranged = await fetch(base + '/api/media/' + guest.photos[0].id, { headers: { range: 'bytes=0-2' } })
  assert.equal(ranged.status, 206)
  assert.equal(Buffer.from(await ranged.arrayBuffer()).toString('hex'), 'ffd8ff')
  const cover = await fetch(base + '/api/media/' + guest.cover.id)
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()), coverBytes)
  const storedCover = localSizes(directory, order.id).find(file => file.role === 'cover')
  assert.equal(storedCover.size, 0)
  assert.equal(storedCover.byte_size, coverBytes.length)
  const zip = Buffer.from(await (await fetch(base + '/api/admin/orders/' + order.id + '/photos.zip', { headers: auth })).arrayBuffer())
  assert.ok(zip.includes(jpeg))
  assert.equal(zip.includes(coverBytes), false)
  const keepsake = Buffer.from(await (await fetch(base + '/api/admin/drafts/' + delivered.invitationId + '/keepsake.zip', { headers: auth })).arrayBuffer())
  assert.ok(keepsake.includes(jpeg))

  drive.failReads = true
  assert.equal((await fetch(base + '/api/media/' + guest.photos[0].id)).status, 503)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/files/' + gallery.id, { headers: auth })).status, 503)
  assert.equal((await fetch(base + '/api/invitations/' + delivered.invitationId)).status, 200)
  assert.equal((await fetch(base + '/api/media/' + guest.cover.id)).status, 503)

  withDatabase(directory, db => {
    db.prepare('UPDATE order_files SET contents = ? WHERE id = ?').run(jpeg, gallery.id)
  })
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + guest.photos[0].id)).arrayBuffer()), jpeg)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/admin/orders/' + order.id + '/files/' + gallery.id, { headers: auth })).arrayBuffer()), jpeg)
  drive.failReads = false
})

test('purge deletes the private drive photo on the same schedule as the server file', async t => {
  const drive = createMemoryDrive()
  const { base, auth, directory } = await listen(t, drive)
  const order = await placeOrder(base)
  const face = order.files.find(file => file.role === 'groom-face')
  const gallery = order.files.find(file => file.role === 'gallery')
  assert.equal(drive.files.length, 3)
  await upload(base, auth, order.id, 'cover', coverBytes, 'cover.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'groom-card', jpeg, 'groom-card.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'bride-card', jpeg, 'bride-card.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'invitation-video', mp4, 'film.mp4', 'video/mp4')
  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'producing' }),
  })
  const delivered = await (await fetch(base + '/api/admin/orders/' + order.id + '/deliver', { method: 'POST', headers: auth })).json()
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  const status = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  const key = (await (await fetch(base + '/api/orders/access/' + status.statusUrl.split('/order/s/')[1])).json()).manageUrl.split('#manage=')[1]
  const form = new FormData()
  form.set('order', JSON.stringify([guest.photos[0].id]))
  form.append('photos', new File([addedBytes], 'added.jpg', { type: 'image/jpeg' }))
  const edited = await (await fetch(base + '/api/invitations/' + delivered.invitationId + '/edit/photos', {
    method: 'POST', headers: { ...auth, 'x-guestbook-key': key }, body: form,
  })).json()
  assert.equal(edited.photos.length, 2)
  const coupleFile = drive.files.find(file => file.invitationMediaId === edited.photos[1].id)
  assert.ok(coupleFile)
  assert.equal(coupleFile.orderFolder, order.number)
  assert.equal(coupleFile.trashed, false)
  const coupleRow = withDatabase(directory, db => db.prepare('SELECT source_kind, length(contents) AS size FROM media WHERE id = ?').get(edited.photos[1].id))
  assert.equal(coupleRow.source_kind, mediaSources.drive)
  assert.equal(coupleRow.size, 0)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + edited.photos[1].id)).arrayBuffer()), addedBytes)

  withDatabase(directory, db => {
    db.prepare('UPDATE orders SET files_purge_at = ? WHERE id = ?').run(Date.now() - 1000, order.id)
  })
  resetOrderLimits()
  const after = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.equal(after.filesPurgedAt, null)
  assert.equal(after.files.some(file => file.role === 'groom-face'), false)
  assert.equal(after.files.some(file => file.id === gallery.id), true)
  assert.equal(drive.files.find(file => file.orderFileId === face.id).trashed, true)
  assert.equal(drive.files.find(file => file.orderFileId === gallery.id).trashed, false)
  assert.equal(coupleFile.trashed, false)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + guest.photos[0].id)).arrayBuffer()), jpeg)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/files/' + face.id, { headers: auth })).status, 404)
  const cover = localSizes(directory, order.id).find(file => file.role === 'cover')
  assert.equal(cover.size, 0)
  assert.equal(cover.byte_size, coverBytes.length)
  assert.equal(drive.files.find(file => file.orderFileId === cover.id).trashed, false)

  withDatabase(directory, db => {
    db.prepare('UPDATE orders SET wedding_date = ? WHERE id = ?').run('2020-01-15', order.id)
  })
  resetOrderLimits()
  const purged = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.ok(purged.pagePurgedAt)
  assert.equal(drive.files.find(file => file.orderFileId === gallery.id).trashed, true)
  assert.equal(drive.files.find(file => file.orderFileId === cover.id).trashed, true)
  assert.equal(coupleFile.trashed, true)
  assert.equal((await fetch(base + '/api/media/' + guest.photos[0].id)).status, 404)
  assert.equal((await fetch(base + '/api/media/' + edited.photos[1].id)).status, 404)
  assert.equal((await fetch(base + '/api/invitations/' + delivered.invitationId)).status, 404)
})

test('a couple photo stays on the server when drive cannot store it, and removal deletes a stored drive copy', async t => {
  const drive = createMemoryDrive()
  const { base, auth } = await listen(t, drive)
  const order = await placeOrder(base)
  await upload(base, auth, order.id, 'cover', coverBytes, 'cover.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'groom-card', jpeg, 'groom-card.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'bride-card', jpeg, 'bride-card.jpg', 'image/jpeg')
  await upload(base, auth, order.id, 'invitation-video', mp4, 'film.mp4', 'video/mp4')
  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'producing' }),
  })
  const delivered = await (await fetch(base + '/api/admin/orders/' + order.id + '/deliver', { method: 'POST', headers: auth })).json()
  const status = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  const key = (await (await fetch(base + '/api/orders/access/' + status.statusUrl.split('/order/s/')[1])).json()).manageUrl.split('#manage=')[1]
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  drive.failPuts = true
  const form = new FormData()
  form.set('order', JSON.stringify([guest.photos[0].id]))
  form.append('photos', new File([addedBytes], 'added.jpg', { type: 'image/jpeg' }))
  const edited = await fetch(base + '/api/invitations/' + delivered.invitationId + '/edit/photos', {
    method: 'POST', headers: { ...auth, 'x-guestbook-key': key }, body: form,
  })
  const body = await edited.json()
  assert.equal(edited.status, 200, JSON.stringify(body))
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + body.photos[1].id)).arrayBuffer()), addedBytes)
  assert.equal(drive.files.some(file => file.invitationMediaId === body.photos[1].id), false)

  drive.failPuts = false
  const againForm = new FormData()
  againForm.set('order', JSON.stringify([guest.photos[0].id]))
  againForm.append('photos', new File([addedBytes], 'later.jpg', { type: 'image/jpeg' }))
  const again = await (await fetch(base + '/api/invitations/' + delivered.invitationId + '/edit/photos', {
    method: 'POST', headers: { ...auth, 'x-guestbook-key': key }, body: againForm,
  })).json()
  const stored = drive.files.find(file => file.invitationMediaId === again.photos.at(-1).id)
  assert.ok(stored)
  assert.equal(stored.trashed, false)
  const removedForm = new FormData()
  removedForm.set('order', JSON.stringify([guest.photos[0].id]))
  const removed = await fetch(base + '/api/invitations/' + delivered.invitationId + '/edit/photos', {
    method: 'POST', headers: { ...auth, 'x-guestbook-key': key }, body: removedForm,
  })
  assert.equal(removed.status, 200, await removed.clone().text())
  assert.equal(stored.trashed, true)
})

test('photo move is refused when drive is not configured', async t => {
  const { base, auth, directory } = await listen(t, null)
  const order = await placeOrder(base)
  const missing = await fetch(base + '/api/admin/orders/drive-photos', { method: 'POST', headers: auth })
  assert.equal(missing.status, 409)
  assert.ok(localSizes(directory, order.id).every(file => file.size > 0 && !file.drive_file_id))
})
