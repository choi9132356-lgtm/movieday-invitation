import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { consentVersion } from '../src/order-shared.js'
import { resetCoupleEditLimits } from './couple-edit.js'
import { invitationHtml } from './invitation-html.js'
import { invitationRoutes } from './invitations.js'
import { mediaSources } from './media-store.js'
import { resetOrderLimits } from './orders.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)
const galleryBytes = Buffer.concat([jpeg, Buffer.from('GALLERY-ONE')])
const replacementBytes = Buffer.concat([jpeg, Buffer.from('GALLERY-TWO')])
const coverBytes = Buffer.concat([jpeg, Buffer.from('COVER-ONE')])
const replacementCover = Buffer.concat([jpeg, Buffer.from('COVER-TWO')])
const cardBytes = Buffer.concat([jpeg, Buffer.from('CARD')])
const mp4 = Buffer.alloc(16)
mp4.writeUInt32BE(16, 0)
mp4.write('ftyp', 4, 'ascii')
const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

function orderDetails(extra = {}) {
  return {
    profiles: {
      groom: { name: '김민준', job: '디자이너', hobbies: ['등산'], traits: '약속을 잘 지켜요.' },
      bride: { name: '이서연', job: '디자이너', hobbies: ['영화'], traits: '웃음이 많아요.' },
    },
    date: '2027-05-22',
    time: '14:00',
    venue: '메이 가든',
    hall: '2층',
    address: '서울특별시 중구 세종대로 110',
    ordererName: '김주문',
    email: 'guest@example.com',
    phone: '010-1234-5678',
    greeting: '초대합니다',
    subway: '', bus: '', parking: '', meal: '',
    accounts: {},
    consents: { terms: true, privacy: true, refund: true, version: consentVersion },
    ...extra,
  }
}

function orderForm(extra) {
  const form = new FormData()
  form.set('details', JSON.stringify(orderDetails(extra)))
  form.append('groomFaces', new File([jpeg], 'groom.jpg', { type: 'image/jpeg' }))
  form.append('brideFaces', new File([jpeg], 'bride.jpg', { type: 'image/jpeg' }))
  form.append('gallery', new File([galleryBytes], 'hall.jpg', { type: 'image/jpeg' }))
  return form
}

async function listen(t) {
  resetOrderLimits()
  resetCoupleEditLimits()
  const previous = new Map()
  const values = {
    ORDER_BANK_NAME: '테스트은행',
    ORDER_ACCOUNT_NUMBER: '000-0000-0000',
    ORDER_ACCOUNT_HOLDER: '무비데이',
    ORDER_PRICE_KRW: '10000',
    ORDER_DAILY_CAP: '20',
    ORDER_RATE_PER_HOUR: '20',
    ORDER_ATTEMPT_PER_HOUR: '40',
    ORDER_WEBHOOK_URL: undefined,
    ORDER_WEBHOOK_SECRET: undefined,
  }
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  const directory = await mkdtemp(join(tmpdir(), 'movieday-media-'))
  const route = invitationRoutes({ directory, password: 'test-pass' })
  const server = createServer((req, res) => {
    route(req, res, () => {
      res.writeHead(404)
      res.end()
    }).catch(error => {
      console.error(error)
      if (!res.headersSent) {
        res.writeHead(500)
        res.end()
      }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.close()
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    route.close()
    await rm(directory, { recursive: true, force: true })
  })
  return {
    directory,
    base: 'http://127.0.0.1:' + server.address().port,
    auth: { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') },
  }
}

function withDatabase(directory, run) {
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  try {
    return run(db)
  } finally {
    db.close()
  }
}

async function jsonRequest(url, options) {
  const response = await fetch(url, options)
  const body = await response.json().catch(() => null)
  return { response, body }
}

async function placeOrder(base, auth, extra) {
  const created = await jsonRequest(base + '/api/orders', { method: 'POST', body: orderForm(extra) })
  assert.equal(created.response.status, 201, JSON.stringify(created.body))
  const listed = await jsonRequest(base + '/api/admin/orders', { headers: auth })
  const order = listed.body.orders.find(item => item.number === created.body.number)
  assert.ok(order)
  return order
}

async function setStatus(base, auth, id, status) {
  const saved = await jsonRequest(base + '/api/admin/orders/' + id, {
    method: 'PUT',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status }),
  })
  assert.equal(saved.response.status, 200, JSON.stringify(saved.body))
  return saved.body
}

async function upload(base, auth, id, role, bytes, name, type) {
  const form = new FormData()
  form.set('role', role)
  form.set('file', new File([bytes], name, { type }))
  const saved = await jsonRequest(base + '/api/admin/orders/' + id + '/files', { method: 'POST', headers: auth, body: form })
  assert.equal(saved.response.status, 200, JSON.stringify(saved.body))
  return saved.body
}

async function deliver(base, auth, id) {
  await setStatus(base, auth, id, 'producing')
  await upload(base, auth, id, 'cover', coverBytes, 'cover.jpg', 'image/jpeg')
  await upload(base, auth, id, 'groom-card', cardBytes, 'groom-card.jpg', 'image/jpeg')
  await upload(base, auth, id, 'bride-card', cardBytes, 'bride-card.jpg', 'image/jpeg')
  await upload(base, auth, id, 'invitation-video', mp4, 'film.mp4', 'video/mp4')
  const delivered = await jsonRequest(base + '/api/admin/orders/' + id + '/deliver', { method: 'POST', headers: auth })
  assert.equal(delivered.response.status, 200, JSON.stringify(delivered.body))
  assert.equal(delivered.body.status, 'completed')
  return delivered.body
}

function linkedStorage(directory, invitationId) {
  return withDatabase(directory, db => ({
    mediaBytes: db.prepare(`SELECT COALESCE(SUM(length(contents)), 0) AS bytes FROM media WHERE owner = ?`).get(invitationId).bytes,
    linkedBytes: db.prepare(`SELECT COALESCE(SUM(length(order_files.contents)), 0) AS bytes
      FROM media JOIN order_files ON order_files.id = media.source_id
      WHERE media.owner = ? AND media.source_kind = ?`).get(invitationId, mediaSources.orderFile).bytes,
    kinds: db.prepare(`SELECT source_kind AS kind, COUNT(*) AS rows FROM media WHERE owner = ? GROUP BY source_kind`).all(invitationId),
  }))
}

function expireFiles(directory, orderId) {
  withDatabase(directory, db => {
    db.prepare('UPDATE orders SET files_purge_at = ? WHERE id = ?').run(Date.now() - 1000, orderId)
  })
  resetOrderLimits()
}

test('delivery links order files once and the public media url serves those bytes', async t => {
  const { base, auth, directory } = await listen(t)
  const order = await placeOrder(base, auth)
  const face = order.files.find(file => file.role === 'groom-face')
  const gallery = order.files.find(file => file.role === 'gallery')
  const delivered = await deliver(base, auth, order.id)
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  assert.equal(guest.cover.name, 'cover.jpg')
  assert.equal(guest.photos[0].name, 'hall.jpg')
  assert.equal(guest.video.name, 'film.mp4')
  assert.notEqual(guest.cover.id, guest.photos[0].id)
  assert.notEqual(guest.photos[0].id, gallery.id)

  const storage = linkedStorage(directory, delivered.invitationId)
  assert.equal(storage.mediaBytes, 0)
  assert.equal(storage.linkedBytes, galleryBytes.length + coverBytes.length + cardBytes.length * 2 + mp4.length)
  assert.equal(storage.kinds.length, 1)
  assert.equal(storage.kinds[0].kind, mediaSources.orderFile)
  assert.equal(Number(storage.kinds[0].rows), 5)

  const cover = await fetch(base + '/api/media/' + guest.cover.id)
  assert.equal(cover.status, 200)
  assert.equal(cover.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()), coverBytes)
  const ranged = await fetch(base + '/api/media/' + guest.cover.id, { headers: { range: 'bytes=0-2' } })
  assert.equal(ranged.status, 206)
  assert.equal(Buffer.from(await ranged.arrayBuffer()).toString('hex'), 'ffd8ff')
  const film = await fetch(base + '/api/media/' + guest.video.id)
  assert.deepEqual(Buffer.from(await film.arrayBuffer()), mp4)
  assert.equal((await fetch(base + '/api/media/' + face.id)).status, 404)
  assert.equal((await fetch(base + '/api/media/' + gallery.id)).status, 404)

  const html = invitationHtml(template, delivered.invitationId, guest)
  assert.match(html, new RegExp('/api/media/' + guest.cover.id))
  const keepsake = await fetch(base + '/api/admin/drafts/' + delivered.invitationId + '/keepsake.zip', { headers: auth })
  assert.equal(keepsake.status, 200)
  const zip = Buffer.from(await keepsake.arrayBuffer())
  assert.ok(zip.includes(galleryBytes))
  assert.ok(zip.includes(mp4))

  const drafts = await (await fetch(base + '/api/admin/drafts', { headers: auth })).json()
  const draft = drafts.find(item => item.id === delivered.invitationId)
  const publish = new FormData()
  const details = { ...draft }
  delete details.published
  const mediaKeys = ['photos', 'video', 'videoPoster', 'cover', 'ending', 'mapPin', 'groomPortrait', 'bridePortrait',
    'groomProfileVideo', 'brideProfileVideo', 'groomProfileImage', 'brideProfileImage']
  for (const key of mediaKeys) delete details[key]
  publish.set('details', JSON.stringify(details))
  publish.set('publish', 'true')
  for (const photo of draft.photos) publish.append('photos', JSON.stringify(photo))
  for (const key of mediaKeys.slice(1)) publish.set(key, draft[key] ? JSON.stringify(draft[key]) : '')
  const saved = await fetch(base + '/api/admin/drafts/' + draft.id, { method: 'PUT', headers: auth, body: publish })
  assert.equal(saved.status, 200, await saved.clone().text())
  const again = await saved.json()
  assert.equal(again.cover.id, guest.cover.id)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + again.cover.id)).arrayBuffer()), coverBytes)
  assert.equal(linkedStorage(directory, delivered.invitationId).mediaBytes, 0)
})

test('the 30-day purge keeps files the invitation uses until the page is removed', async t => {
  const { base, auth, directory } = await listen(t)
  const order = await placeOrder(base, auth)
  const delivered = await deliver(base, auth, order.id)
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  const before = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  const face = before.files.find(file => file.role === 'groom-face')
  const coverFile = before.files.find(file => file.role === 'cover')

  expireFiles(directory, order.id)
  const after = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.equal(after.filesPurgedAt, null)
  assert.equal(after.pagePurgedAt, null)
  assert.equal(after.files.some(file => file.role === 'groom-face' || file.role === 'bride-face'), false)
  assert.equal(after.files.some(file => file.id === coverFile.id), true)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/files/' + face.id, { headers: auth })).status, 404)
  const kept = await fetch(base + '/api/admin/orders/' + order.id + '/files/' + coverFile.id, { headers: auth })
  assert.deepEqual(Buffer.from(await kept.arrayBuffer()), coverBytes)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + guest.cover.id)).arrayBuffer()), coverBytes)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + guest.video.id)).arrayBuffer()), mp4)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + guest.photos[0].id)).arrayBuffer()), galleryBytes)

  withDatabase(directory, db => {
    db.prepare('UPDATE orders SET wedding_date = ? WHERE id = ?').run('2020-01-15', order.id)
  })
  resetOrderLimits()
  const purged = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.ok(purged.pagePurgedAt)
  assert.ok(purged.filesPurgedAt)
  assert.equal(purged.files.length, 0)
  assert.equal((await fetch(base + '/api/media/' + guest.cover.id)).status, 404)
  assert.equal((await fetch(base + '/api/invitations/' + delivered.invitationId)).status, 404)
  assert.equal((await fetch(base + '/api/media/' + guest.photos[0].id)).status, 404)
})

test('a couple can replace gallery photos without breaking the other invitation files', async t => {
  const { base, auth, directory } = await listen(t)
  const placed = await placeOrder(base, auth)
  const delivered = await deliver(base, auth, placed.id)
  const statusPath = '/api/orders/access/' + (await (await fetch(base + '/api/admin/orders/' + placed.id, { headers: auth })).json()).statusUrl.split('/order/s/')[1]
  const access = await (await fetch(base + statusPath)).json()
  const key = access.manageUrl.split('#manage=')[1]
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  const form = new FormData()
  form.set('order', '[]')
  form.append('photos', new File([replacementBytes], 'added.jpg', { type: 'image/jpeg' }))
  const edited = await jsonRequest(base + '/api/invitations/' + delivered.invitationId + '/edit/photos', {
    method: 'POST',
    headers: { ...auth, 'x-guestbook-key': key },
    body: form,
  })
  assert.equal(edited.response.status, 200, JSON.stringify(edited.body))
  assert.equal(edited.body.photos.length, 1)
  assert.equal(edited.body.photos[0].name, 'added.jpg')
  assert.notEqual(edited.body.photos[0].id, guest.photos[0].id)
  assert.equal((await fetch(base + '/api/media/' + guest.photos[0].id)).status, 404)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + edited.body.photos[0].id)).arrayBuffer()), replacementBytes)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + guest.cover.id)).arrayBuffer()), coverBytes)

  const stored = linkedStorage(directory, delivered.invitationId)
  assert.equal(stored.mediaBytes, replacementBytes.length)
  assert.ok(stored.kinds.some(item => item.kind === mediaSources.blob && item.rows === 1))
  assert.ok(stored.kinds.some(item => item.kind === mediaSources.orderFile))

  expireFiles(directory, placed.id)
  const after = await (await fetch(base + '/api/admin/orders/' + placed.id, { headers: auth })).json()
  assert.equal(after.files.some(file => file.role === 'gallery'), false)
  assert.equal(after.files.some(file => file.role === 'cover'), true)
  assert.equal(after.filesPurgedAt, null)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + edited.body.photos[0].id)).arrayBuffer()), replacementBytes)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + guest.video.id)).arrayBuffer()), mp4)
})

test('replacing a finished file keeps the published invitation until the next delivery', async t => {
  const { base, auth, directory } = await listen(t)
  const order = await placeOrder(base, auth)
  const delivered = await deliver(base, auth, order.id)
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  const replaced = await upload(base, auth, order.id, 'cover', replacementCover, 'cover-new.jpg', 'image/jpeg')
  assert.equal(replaced.files.filter(file => file.role === 'cover').length, 2)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + guest.cover.id)).arrayBuffer()), coverBytes)

  await setStatus(base, auth, order.id, 'revision_requested')
  const again = await jsonRequest(base + '/api/admin/orders/' + order.id + '/deliver', { method: 'POST', headers: auth })
  assert.equal(again.response.status, 200, JSON.stringify(again.body))
  const next = await (await fetch(base + '/api/invitations/' + again.body.invitationId)).json()
  assert.notEqual(next.cover.id, guest.cover.id)
  assert.equal((await fetch(base + '/api/media/' + guest.cover.id)).status, 404)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + next.cover.id)).arrayBuffer()), replacementCover)
  const staged = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.equal(staged.files.filter(file => file.role === 'cover').length, 2)

  expireFiles(directory, order.id)
  const purged = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.equal(purged.files.filter(file => file.role === 'cover').length, 1)
  assert.equal(purged.files.find(file => file.role === 'cover').name, 'cover-new.jpg')
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + next.cover.id)).arrayBuffer()), replacementCover)
  assert.equal(purged.filesPurgedAt, null)
})

test('cancellation drops unused files and keeps a draft invitation readable', async t => {
  const { base, auth, directory } = await listen(t)
  const unused = await placeOrder(base, auth, { email: 'unused@example.com' })
  await setStatus(base, auth, unused.id, 'cancelled')
  expireFiles(directory, unused.id)
  const gone = await (await fetch(base + '/api/admin/orders/' + unused.id, { headers: auth })).json()
  assert.ok(gone.filesPurgedAt)
  assert.equal(gone.files.length, 0)

  const draftedOrder = await placeOrder(base, auth, { email: 'draft@example.com' })
  const drafted = await jsonRequest(base + '/api/admin/orders/' + draftedOrder.id + '/draft', { method: 'POST', headers: auth })
  assert.equal(drafted.response.status, 201, JSON.stringify(drafted.body))
  const drafts = await (await fetch(base + '/api/admin/drafts', { headers: auth })).json()
  const draft = drafts.find(item => item.id === drafted.body.invitationId)
  await setStatus(base, auth, draftedOrder.id, 'cancelled')
  expireFiles(directory, draftedOrder.id)
  const kept = await (await fetch(base + '/api/admin/orders/' + draftedOrder.id, { headers: auth })).json()
  assert.equal(kept.filesPurgedAt, null)
  assert.equal(kept.files.some(file => file.role === 'groom-face' || file.role === 'bride-face'), false)
  assert.equal(kept.files.some(file => file.role === 'gallery'), true)
  assert.equal((await fetch(base + '/api/media/' + draft.photos[0].id)).status, 404)
  const adminMedia = await fetch(base + '/api/admin/media/' + draft.photos[0].id, { headers: auth })
  assert.deepEqual(Buffer.from(await adminMedia.arrayBuffer()), galleryBytes)

  const publish = new FormData()
  const details = { ...draft }
  delete details.published
  for (const key of ['photos', 'video', 'videoPoster', 'cover', 'ending', 'mapPin', 'groomPortrait', 'bridePortrait',
    'groomProfileVideo', 'brideProfileVideo', 'groomProfileImage', 'brideProfileImage']) delete details[key]
  publish.set('details', JSON.stringify(details))
  publish.set('publish', 'true')
  publish.append('photos', JSON.stringify(draft.photos[0]))
  const saved = await fetch(base + '/api/admin/drafts/' + draft.id, { method: 'PUT', headers: auth, body: publish })
  assert.equal(saved.status, 200, await saved.clone().text())
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + draft.photos[0].id)).arrayBuffer()), galleryBytes)
})

test('an invitation saved before this change still serves its own copy', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'movieday-legacy-media-'))
  const invitationId = randomUUID()
  const mediaId = randomUUID()
  const published = {
    id: invitationId,
    design: 'green',
    groom: '기존신랑',
    bride: '기존신부',
    date: '2027-06-01',
    time: '13:30',
    venue: '기존홀',
    hall: '',
    address: '서울시 종로구 1',
    greeting: '안녕하세요',
    photos: [{ id: mediaId, name: 'kept.jpg' }],
    photoPositions: [[50, 50]],
    cover: { id: mediaId, name: 'kept.jpg' },
  }
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  db.exec(`
    CREATE TABLE invitations (id TEXT PRIMARY KEY, draft TEXT NOT NULL, published TEXT, updated INTEGER NOT NULL);
    CREATE TABLE media (id TEXT PRIMARY KEY, owner TEXT NOT NULL, type TEXT NOT NULL, contents BLOB NOT NULL);
  `)
  const serialized = JSON.stringify(published)
  db.prepare('INSERT INTO invitations VALUES (?, ?, ?, ?)').run(invitationId, serialized, serialized, Date.now())
  db.prepare('INSERT INTO media VALUES (?, ?, ?, ?)').run(mediaId, invitationId, 'image/jpeg', coverBytes)
  db.close()

  resetOrderLimits()
  const route = invitationRoutes({ directory, password: 'test-pass' })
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
    await rm(directory, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const auth = { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') }
  const image = await fetch(base + '/api/media/' + mediaId)
  assert.equal(image.status, 200)
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), coverBytes)
  const guest = await (await fetch(base + '/api/invitations/' + invitationId)).json()
  assert.equal(guest.cover.id, mediaId)
  assert.equal(guest.groom, '기존신랑')

  const driveInvitation = randomUUID()
  const driveMedia = randomUUID()
  const drivePublished = JSON.stringify({
    id: driveInvitation, design: 'green', groom: '영상', bride: '나중', photos: [],
    video: { id: driveMedia, name: 'later.mp4' },
  })
  withDatabase(directory, database => {
    const row = database.prepare('SELECT length(contents) AS size, source_kind, source_id FROM media WHERE id = ?').get(mediaId)
    assert.equal(row.size, coverBytes.length)
    assert.equal(row.source_kind, mediaSources.blob)
    assert.equal(row.source_id, null)
    database.prepare('INSERT INTO invitations VALUES (?, ?, ?, ?)').run(driveInvitation, drivePublished, drivePublished, Date.now())
    database.prepare(`INSERT INTO media (id, owner, type, contents, source_kind, source_id) VALUES (?, ?, 'video/mp4', ?, ?, ?)`)
      .run(driveMedia, driveInvitation, Buffer.alloc(0), mediaSources.drive, 'drive-file-1')
  })
  assert.equal((await fetch(base + '/api/media/' + driveMedia)).status, 404)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + mediaId)).arrayBuffer()), coverBytes)

  const kept = new FormData()
  kept.set('details', JSON.stringify({
    groom: '기존신랑', bride: '기존신부', date: '2027-06-01', time: '13:30',
    venue: '기존홀', hall: '', address: '서울시 종로구 1', greeting: '안녕하세요',
    subway: '', bus: '', parking: '', meal: '', accounts: {},
  }))
  kept.set('publish', 'true')
  kept.append('photos', JSON.stringify(published.photos[0]))
  kept.set('cover', JSON.stringify(published.cover))
  const saved = await fetch(base + '/api/admin/drafts/' + invitationId, { method: 'PUT', headers: auth, body: kept })
  assert.equal(saved.status, 200, await saved.clone().text())
  assert.equal((await saved.json()).cover.id, mediaId)
  assert.deepEqual(Buffer.from(await (await fetch(base + '/api/media/' + mediaId)).arrayBuffer()), coverBytes)
  const still = withDatabase(directory, database => database.prepare('SELECT length(contents) AS size, source_kind FROM media WHERE id = ?').get(mediaId))
  assert.equal(still.size, coverBytes.length)
  assert.equal(still.source_kind, mediaSources.blob)
})
