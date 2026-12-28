import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { invitationRoutes } from './invitations.js'
import { autoAssignSlots, buildRenderConfig, photoVideoSlots, reuseConflicts } from '../src/photo-video.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)

async function listen(t, env = {}) {
  const previous = new Map()
  for (const [key, value] of Object.entries({ PHOTO_VIDEO_DAILY_CAP: '8', RENDER_WORKER_SECRET: 'worker-secret', ...env })) {
    previous.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  const directory = await mkdtemp(join(tmpdir(), 'movieday-photo-'))
  const route = invitationRoutes({ directory, password: 'test-pass' })
  const server = createServer((req, res) => {
    route(req, res, () => {
      res.writeHead(404)
      res.end()
    }).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500)
        res.end()
      }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.close()
    await rm(directory, { recursive: true, force: true })
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  return 'http://127.0.0.1:' + server.address().port
}

function photoForm(count = 15) {
  const photos = Array.from({ length: count }, (_, index) => ({
    id: 'p' + index, width: index % 3 === 0 ? 1600 : 900, height: index % 3 === 0 ? 900 : 1400, faceX: 0.5, faceY: 0.36,
  }))
  const placed = autoAssignSlots(photos)
  const form = new FormData()
  form.set('details', JSON.stringify({
    groom: '김민준', bride: '이서연', date: '2027-05-22',
    ordererName: '김주문', phone: '010-1234-5678', email: 'guest@example.com',
    song: 'dreamer',
    captions: [
      { kr: '함께 웃었던 봄날', en: 'SPRING DAYS TOGETHER' },
      { kr: '따뜻한 시선', en: 'WARMTH IN YOUR EYES' },
      { kr: '소소한 행복', en: 'EVERYDAY HAPPINESS' },
      { kr: '서로의 손에 약속을 담아', en: 'OUR PROMISE' },
    ],
    assignments: placed.assignments,
    crops: placed.crops,
    backgrounds: placed.backgrounds,
    photos,
  }))
  for (const photo of photos) form.append('photos', new File([jpeg], photo.id + '.jpg', { type: 'image/jpeg' }))
  return form
}

test('photo ceremony orders save slots, stay separate from invitation orders, and can be claimed by the worker', async t => {
  const base = await listen(t)
  const created = await fetch(base + '/api/photo-video/orders', { method: 'POST', body: photoForm() })
  const receipt = await created.json()
  assert.equal(created.status, 201)
  assert.match(receipt.statusPath, /^\/order\/photo\/s\/[a-f0-9]{32}$/)
  assert.equal(receipt.statusLabel, '대기')

  const token = receipt.statusPath.split('/').pop()
  const status = await (await fetch(base + '/api/photo-video/access/' + token)).json()
  assert.equal(status.productType, 'photo-ceremony')
  assert.equal(status.photos.length, 15)
  assert.equal(Object.keys(status.assignments).length, photoVideoSlots.length)

  const invitationList = await (await fetch(base + '/api/admin/orders', {
    headers: { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') },
  })).json()
  assert.equal(invitationList.orders.length, 0)

  const admin = await (await fetch(base + '/api/admin/photo-orders', {
    headers: { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') },
  })).json()
  assert.equal(admin.orders[0].productLabel, '포토 식전영상')
  assert.equal(admin.orders[0].renderConfig.contract, 'movieday.photo-ceremony.v1')
  assert.equal(admin.orders[0].renderConfig.engine.chapters.photos_1.length, 4)
  assert.equal(admin.orders[0].renderConfig.polaroidBackgrounds.length, 4)

  const denied = await fetch(base + '/api/render-worker/claim', { method: 'POST' })
  assert.equal(denied.status, 401)
  const claimed = await (await fetch(base + '/api/render-worker/claim', {
    method: 'POST',
    headers: { authorization: 'Bearer worker-secret' },
  })).json()
  assert.equal(claimed.job.number, receipt.number)
  const photo = await fetch(base + claimed.job.photos[0].url, { headers: { authorization: 'Bearer worker-secret' } })
  assert.equal(photo.status, 200)

  const rendering = await (await fetch(base + '/api/photo-video/access/' + token)).json()
  assert.equal(rendering.statusLabel, '제작 중')

  const lookup = await (await fetch(base + '/api/photo-video/lookup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ordererName: '김주문', phone: '010-1234-5678' }),
  })).json()
  assert.equal(lookup.statusPath, receipt.statusPath)
})

test('photo ceremony rejects nearby reuse and respects the daily cap', async t => {
  const base = await listen(t, { PHOTO_VIDEO_DAILY_CAP: '1' })
  const form = photoForm()
  const details = JSON.parse(form.get('details'))
  details.assignments[2] = details.assignments[1]
  form.set('details', JSON.stringify(details))
  const reused = await fetch(base + '/api/photo-video/orders', { method: 'POST', body: form })
  assert.equal(reused.status, 400)

  assert.equal((await fetch(base + '/api/photo-video/orders', { method: 'POST', body: photoForm() })).status, 201)
  const capped = await fetch(base + '/api/photo-video/orders', { method: 'POST', body: photoForm() })
  assert.equal(capped.status, 429)
})

test('render config keeps the approved chapter mapping', () => {
  const photos = Array.from({ length: 20 }, (_, index) => ({ id: 'p' + index, width: 1000, height: 1400 }))
  const placed = autoAssignSlots(photos)
  assert.equal(reuseConflicts(placed.assignments).length, 0)
  const config = buildRenderConfig({
    id: 'order', number: 'PV1', groom: '민준', bride: '서연', date: '2027-05-22', song: 'romance',
    captions: [
      { kr: '함께 웃었던 봄날', en: 'SPRING DAYS TOGETHER' },
      { kr: '따뜻한 시선', en: 'WARMTH IN YOUR EYES' },
      { kr: '소소한 행복', en: 'EVERYDAY HAPPINESS' },
      { kr: '서로의 손에 약속을 담아', en: 'OUR PROMISE' },
    ],
    assignments: placed.assignments,
    crops: placed.crops,
    backgrounds: placed.backgrounds,
    photoFiles: Object.fromEntries(photos.map(photo => [photo.id, photo.id + '.jpg'])),
    photos,
  })
  assert.equal(config.engine.chapters.interior_1[1].room, 'room_console_landscape.jpg')
  assert.equal(config.engine.chapters.photos_2[2].mode, 'fullbleed_crop')
  assert.equal(config.engine.chapters.interior_2[0].photos.length, 3)
  assert.equal(config.slots.length, 29)
})
