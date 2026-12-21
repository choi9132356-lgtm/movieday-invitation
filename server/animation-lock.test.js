import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { invitationRoutes } from './invitations.js'
import { resetCoupleEditLimits } from './couple-edit.js'
import { resetOrderLimits } from './orders.js'
import {
  animationEditLockedNotice, consentVersion, invitationAnimationCreated,
} from '../src/order-shared.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)
const mp4 = Buffer.alloc(16)
mp4.writeUInt32BE(16, 0)
mp4.write('ftyp', 4, 'ascii')
const nextJpeg = Buffer.concat([jpeg, Buffer.from('NEXT')])
const nextMp4 = Buffer.concat([mp4, Buffer.from('NEXT')])

function profile(name, extra = {}) {
  return {
    name,
    job: '디자이너',
    hobbies: ['등산', '영화'],
    traits: '조용하지만 웃음이 많아요.\n약속을 잘 지켜요.',
    ...extra,
  }
}

async function listen(t) {
  resetCoupleEditLimits()
  resetOrderLimits()
  const previous = {
    ORDER_BANK_NAME: process.env.ORDER_BANK_NAME,
    ORDER_ACCOUNT_NUMBER: process.env.ORDER_ACCOUNT_NUMBER,
    ORDER_ACCOUNT_HOLDER: process.env.ORDER_ACCOUNT_HOLDER,
    ORDER_PRICE_KRW: process.env.ORDER_PRICE_KRW,
  }
  process.env.ORDER_BANK_NAME = '테스트은행'
  process.env.ORDER_ACCOUNT_NUMBER = '000-0000-0000'
  process.env.ORDER_ACCOUNT_HOLDER = '무비데이'
  process.env.ORDER_PRICE_KRW = '10000'
  const directory = await mkdtemp(join(tmpdir(), 'animation-lock-'))
  const route = invitationRoutes({ directory, password: 'test-pass' })
  const server = createServer((req, res) => {
    route(req, res, () => { res.writeHead(404); res.end() }).catch(() => {
      if (!res.headersSent) { res.writeHead(500); res.end() }
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.close()
    route.close()
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  })
  return {
    base: 'http://127.0.0.1:' + server.address().port,
    auth: { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') },
  }
}

async function publish(base, auth, { animation = false } = {}) {
  const id = randomUUID()
  const form = new FormData()
  form.set('details', JSON.stringify({
    groom: '김민준', bride: '이서연', date: '2027-05-22', time: '14:00',
    venue: '메이 가든', hall: '2층', address: '서울특별시 중구 세종대로 110',
    greeting: '서로에게', subway: '시청역', bus: '', parking: '지하', meal: '뷔페',
    accounts: { groom: { bank: '테스트은행', holder: '김민준', number: '000-0000-0001' } },
    profiles: {
      groom: { name: '김민준', job: '디자이너', hobbies: ['등산'], traits: ['조용합니다.'] },
      bride: { name: '이서연', job: '교사', hobbies: ['독서'], traits: ['웃음이 많아요.'] },
    },
  }))
  form.set('publish', 'true')
  form.append('photos', new File([jpeg], 'one.jpg', { type: 'image/jpeg' }))
  if (animation) {
    form.set('video', new File([mp4], 'invite.mp4', { type: 'video/mp4' }))
    form.set('cover', new File([jpeg], 'cover.jpg', { type: 'image/jpeg' }))
    form.set('groomProfileImage', new File([jpeg], 'groom-card.jpg', { type: 'image/jpeg' }))
    form.set('brideProfileImage', new File([jpeg], 'bride-card.jpg', { type: 'image/jpeg' }))
  }
  const saved = await fetch(base + '/api/admin/drafts/' + id, { method: 'PUT', headers: auth, body: form })
  assert.equal(saved.status, 200, await saved.clone().text())
  const draft = await saved.json()
  const access = await (await fetch(base + '/api/admin/comment-access/' + id, { headers: auth })).json()
  return { id, key: access.key, draft }
}

function lockedDetails(guest) {
  return {
    groom: guest.groom,
    bride: guest.bride,
    date: guest.date,
    time: guest.time,
    venue: guest.venue,
    hall: guest.hall,
    profiles: guest.profiles,
  }
}

test('animation created condition follows generated invitation assets', () => {
  assert.equal(invitationAnimationCreated({ photos: [] }), false)
  assert.equal(invitationAnimationCreated({ video: { id: 'v1' } }), true)
  assert.equal(invitationAnimationCreated({ cover: { id: 'c1' } }), true)
  assert.equal(invitationAnimationCreated({ groomProfileImage: { id: 'g1' } }), true)
})

test('order and admin generation still work before the animation is locked', async t => {
  const { base, auth } = await listen(t)
  const form = new FormData()
  form.set('details', JSON.stringify({
    profiles: { groom: profile('김민준'), bride: profile('이서연') },
    date: '2027-05-22', time: '14:00', venue: '메이 가든', hall: '2층',
    address: '서울특별시 중구 세종대로 110', ordererName: '김 주문',
    email: 'guest@example.com', phone: '010-1234-5678', greeting: '',
    subway: '시청역', bus: '', parking: '', meal: '',
    accounts: { groom: { bank: '테스트은행', holder: '김민준', number: '000-0000-0001' } },
    consents: { terms: true, privacy: true, refund: true, version: consentVersion },
  }))
  form.append('groomFaces', new File([jpeg], 'groom.jpg', { type: 'image/jpeg' }))
  form.append('brideFaces', new File([jpeg], 'bride.jpg', { type: 'image/jpeg' }))
  form.append('gallery', new File([jpeg], 'hall.jpg', { type: 'image/jpeg' }))
  const created = await fetch(base + '/api/orders', { method: 'POST', body: form })
  const receipt = await created.json()
  assert.equal(created.status, 201, JSON.stringify(receipt))
  const listed = await (await fetch(base + '/api/admin/orders', { headers: auth })).json()
  const order = listed.orders.find(item => item.number === receipt.number)
  assert.ok(order.files.some(file => file.role === 'groom-face'))
  const upload = new FormData()
  upload.set('role', 'invitation-video')
  upload.set('file', new File([mp4], 'invite.mp4', { type: 'video/mp4' }))
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/files', {
    method: 'POST', headers: auth, body: upload,
  })).status, 200)
})

test('before animation is created, venue can still be edited by the couple', async t => {
  const { base, auth } = await listen(t)
  const { id, key } = await publish(base, auth)
  const edit = await (await fetch(base + '/api/invitations/' + id + '/edit', {
    headers: { 'x-guestbook-key': key },
  })).json()
  assert.equal(edit.animationLocked, false)
  const saved = await fetch(base + '/api/invitations/' + id + '/edit/venue', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-guestbook-key': key },
    body: JSON.stringify({
      venue: '새 예식장', hall: '3층', address: '서울특별시 종로구 새문안로 1',
      subway: '', bus: '', parking: '', meal: '',
    }),
  })
  const body = await saved.json()
  assert.equal(saved.status, 200, JSON.stringify(body))
  assert.equal(body.venue, '새 예식장')
  assert.equal(body.hall, '3층')
})

test('after animation is created, locked fields cannot change and other edits still work', async t => {
  const { base, auth } = await listen(t)
  const { id, key, draft } = await publish(base, auth, { animation: true })
  const guest = await (await fetch(base + '/api/invitations/' + id)).json()
  assert.equal(invitationAnimationCreated(guest), true)
  const videoId = guest.video.id
  const coverId = guest.cover.id
  const headers = { 'x-guestbook-key': key }
  const jsonHeaders = { ...headers, 'content-type': 'application/json' }
  const editUrl = base + '/api/invitations/' + id + '/edit'

  const view = await (await fetch(editUrl, { headers })).json()
  assert.equal(view.animationLocked, true)
  assert.equal(view.animationNote, animationEditLockedNotice)
  assert.deepEqual(view.lockedFields, ['basePhotos', 'groom', 'bride', 'venue', 'hall', 'date', 'time', 'profiles'])
  assert.equal(view.groom, '김민준')
  assert.equal(view.profiles.bride.job, '교사')

  const unchanged = await fetch(editUrl + '/greeting', {
    method: 'PUT', headers: jsonHeaders,
    body: JSON.stringify({ greeting: '새로운 인사', ...lockedDetails(guest) }),
  })
  const greetingBody = await unchanged.json()
  assert.equal(unchanged.status, 200, JSON.stringify(greetingBody))
  assert.equal(greetingBody.greeting, '새로운 인사')

  const accounts = await fetch(editUrl + '/accounts', {
    method: 'PUT', headers: jsonHeaders,
    body: JSON.stringify({
      accounts: { bride: { bank: '신부은행', holder: '이서연', number: '111-222' } },
      ...lockedDetails(guest),
    }),
  })
  assert.equal(accounts.status, 200, await accounts.clone().text())

  const directions = await fetch(editUrl + '/venue', {
    method: 'PUT', headers: jsonHeaders,
    body: JSON.stringify({
      venue: guest.venue, hall: guest.hall, address: '서울특별시 종로구 새문안로 1',
      subway: '광화문', bus: '마을버스', parking: '본관 주차', meal: '뷔페',
      ...lockedDetails(guest),
    }),
  })
  const directionsBody = await directions.json()
  assert.equal(directions.status, 200, JSON.stringify(directionsBody))
  assert.equal(directionsBody.venue, '메이 가든')
  assert.equal(directionsBody.address, '서울특별시 종로구 새문안로 1')
  assert.equal(directionsBody.parking, '본관 주차')

  const photos = new FormData()
  photos.set('order', JSON.stringify([guest.photos[0].id]))
  photos.append('photos', new File([nextJpeg], 'added.jpg', { type: 'image/jpeg' }))
  photos.set('details', JSON.stringify(lockedDetails(guest)))
  const added = await fetch(editUrl + '/photos', { method: 'POST', headers, body: photos })
  const addedBody = await added.json()
  assert.equal(added.status, 200, JSON.stringify(addedBody))
  assert.equal(addedBody.photos.length, 2)
  assert.equal(addedBody.photos[1].name, 'added.jpg')

  const replaced = new FormData()
  replaced.set('order', JSON.stringify([addedBody.photos[1].id]))
  const afterReplace = await (await fetch(editUrl + '/photos', { method: 'POST', headers, body: replaced })).json()
  assert.equal(afterReplace.photos.length, 1)
  assert.equal(afterReplace.photos[0].id, addedBody.photos[1].id)

  const mutations = [
    ['greeting', { greeting: '유지', groom: '다른이름' }],
    ['greeting', { greeting: '유지', bride: '다른신부' }],
    ['greeting', { greeting: '유지', date: '2027-06-01' }],
    ['greeting', { greeting: '유지', time: '15:00' }],
    ['venue', { venue: '다른 예식장', hall: guest.hall, address: guest.address, subway: '', bus: '', parking: '', meal: '' }],
    ['venue', { venue: guest.venue, hall: '다른 홀', address: guest.address, subway: '', bus: '', parking: '', meal: '' }],
    ['greeting', { greeting: '유지', profiles: { ...guest.profiles, groom: { ...guest.profiles.groom, traits: ['바뀐 특징'] } } }],
    ['greeting', { greeting: '유지', video: { id: randomUUID(), name: 'hack.mp4' } }],
  ]
  for (const [section, payload] of mutations) {
    const response = await fetch(editUrl + '/' + section, {
      method: 'PUT', headers: jsonHeaders, body: JSON.stringify(payload),
    })
    const body = await response.json()
    assert.equal(response.status, 409, section + ' ' + JSON.stringify(payload) + ' ' + JSON.stringify(body))
    assert.equal(body.error, animationEditLockedNotice)
  }

  const faceUpload = new FormData()
  faceUpload.set('order', JSON.stringify(afterReplace.photos.map(photo => photo.id)))
  faceUpload.append('groomFaces', new File([nextJpeg], 'new-face.jpg', { type: 'image/jpeg' }))
  const faceRejected = await fetch(editUrl + '/photos', { method: 'POST', headers, body: faceUpload })
  assert.equal(faceRejected.status, 409)
  assert.equal((await faceRejected.json()).error, animationEditLockedNotice)

  const videoUpload = new FormData()
  videoUpload.set('order', JSON.stringify(afterReplace.photos.map(photo => photo.id)))
  videoUpload.append('video', new File([nextMp4], 'new.mp4', { type: 'video/mp4' }))
  const videoRejected = await fetch(editUrl + '/photos', { method: 'POST', headers, body: videoUpload })
  assert.equal(videoRejected.status, 409)

  const lockedSection = await fetch(editUrl + '/video', { method: 'PUT', headers: jsonHeaders, body: '{}' })
  assert.equal(lockedSection.status, 409)

  const still = await (await fetch(base + '/api/invitations/' + id)).json()
  assert.equal(still.groom, '김민준')
  assert.equal(still.bride, '이서연')
  assert.equal(still.date, '2027-05-22')
  assert.equal(still.time, '14:00')
  assert.equal(still.venue, '메이 가든')
  assert.equal(still.hall, '2층')
  assert.deepEqual(still.profiles.groom.traits, ['조용합니다.'])
  assert.equal(still.video.id, videoId)
  assert.equal(still.cover.id, coverId)
  assert.equal(still.greeting, '새로운 인사')
  assert.equal(still.accounts.bride.number, '111-222')
  assert.equal(still.photos.length, 1)
  assert.equal(still.photos[0].name, 'added.jpg')
  assert.equal((await fetch(base + '/api/media/' + videoId)).status, 200)
  assert.equal(draft.video.id, videoId)
})

test('admin can still replace animation assets after they were created', async t => {
  const { base, auth } = await listen(t)
  const { id, draft } = await publish(base, auth, { animation: true })
  const form = new FormData()
  const details = { ...draft }
  delete details.published
  for (const key of ['photos', 'video', 'videoPoster', 'cover', 'ending', 'mapPin', 'groomPortrait', 'bridePortrait',
    'groomProfileVideo', 'brideProfileVideo', 'groomProfileImage', 'brideProfileImage']) delete details[key]
  details.groom = '관리자수정'
  form.set('details', JSON.stringify(details))
  form.set('publish', 'true')
  for (const photo of draft.photos) form.append('photos', JSON.stringify(photo))
  form.set('video', new File([nextMp4], 'admin.mp4', { type: 'video/mp4' }))
  form.set('cover', JSON.stringify(draft.cover))
  form.set('groomProfileImage', JSON.stringify(draft.groomProfileImage))
  form.set('brideProfileImage', JSON.stringify(draft.brideProfileImage))
  const saved = await fetch(base + '/api/admin/drafts/' + id, { method: 'PUT', headers: auth, body: form })
  assert.equal(saved.status, 200, await saved.clone().text())
  const guest = await (await fetch(base + '/api/invitations/' + id)).json()
  assert.equal(guest.groom, '관리자수정')
  assert.equal(guest.video.name, 'admin.mp4')
  assert.notEqual(guest.video.id, draft.video.id)
})

test('customer edit and order screens include the locked animation notice', async () => {
  const notice = animationEditLockedNotice
  const couple = await readFile(new URL('../src/CoupleEdit.vue', import.meta.url), 'utf8')
  const order = await readFile(new URL('../src/order/OrderPage.vue', import.meta.url), 'utf8')
  const status = await readFile(new URL('../src/order/OrderStatus.vue', import.meta.url), 'utf8')
  assert.match(couple, /animationEditLockedNotice/)
  assert.match(couple, /readonly/)
  assert.match(couple, /잠금/)
  assert.match(couple, /사진 추가/)
  assert.match(order, /animationEditLockedNotice/)
  assert.match(status, /animationEditLockedNotice/)
  assert.match(notice, /한 번 만들어진 애니메이션은 수정이 불가능합니다/)
})
