import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createServer as createNetServer } from 'node:net'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { studioContacts } from '../src/contacts.js'
import { compileProfile, consentVersion, generatedVideoBytes, profileLimits } from '../src/order-shared.js'
import { invitationRoutes, publicInvitation } from './invitations.js'
import { resetOrderLimits, signOrderWebhook } from './orders.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)
const mp4 = Buffer.alloc(16)
mp4.writeUInt32BE(16, 0)
mp4.write('ftyp', 4, 'ascii')

function profile(name, extra = {}) {
  return {
    name,
    job: '디자이너',
    hobbies: ['등산', '영화'],
    traits: '조용하지만 웃음이 많아요.\n약속을 잘 지켜요.',
    ...extra,
  }
}

function orderDetails(extra = {}) {
  return {
    profiles: { groom: profile('김민준'), bride: profile('이서연') },
    date: '2027-05-22',
    time: '14:00',
    venue: '메이 가든',
    hall: '2층',
    address: '서울특별시 중구 세종대로 110',
    ordererName: '김 주문',
    email: 'Guest@Example.com',
    phone: '010-1234-5678',
    greeting: '',
    subway: '시청역', bus: '', parking: '', meal: '',
    accounts: { groom: { bank: '테스트은행', holder: '김민준', number: '000-0000-0001' } },
    consents: { terms: true, privacy: true, refund: true, version: consentVersion },
    ...extra,
  }
}

function orderForm(extra) {
  const form = new FormData()
  form.set('details', JSON.stringify(orderDetails(extra)))
  form.append('groomFaces', new File([jpeg], 'groom.jpg', { type: 'image/jpeg' }))
  form.append('brideFaces', new File([jpeg], 'bride.jpg', { type: 'image/jpeg' }))
  form.append('gallery', new File([jpeg], 'hall.jpg', { type: 'image/jpeg' }))
  return form
}

async function listen(t, env = {}) {
  resetOrderLimits()
  const previous = new Map()
  const values = {
    ORDER_BANK_NAME: '테스트은행',
    ORDER_ACCOUNT_NUMBER: '000-0000-0000',
    ORDER_ACCOUNT_HOLDER: '무비데이',
    ORDER_PRICE_KRW: '10000',
    ORDER_PRICE_STORYBOOK_KRW: undefined,
    ORDER_PRICE_THEATER_KRW: undefined,
    ORDER_PRICE_POPUP_KRW: undefined,
    CARD_PAYMENT_ENABLED: undefined,
    ORDER_DAILY_CAP: '20',
    ORDER_RATE_PER_HOUR: '10',
    ORDER_ATTEMPT_PER_HOUR: '40',
    ...env,
  }
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  const directory = await mkdtemp(join(tmpdir(), 'movieday-order-'))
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

test('a public invitation does not include the orderer contact', () => {
  const view = publicInvitation({
    groom: '김민준', bride: '이서연', email: 'guest@example.com', phone: '010-1234-5678', ordererName: '김주문', orderer: '김주문',
  })
  assert.equal(view.groom, '김민준')
  assert.equal(view.email, undefined)
  assert.equal(view.phone, undefined)
  assert.equal(view.ordererName, undefined)
  assert.equal(view.orderer, undefined)
})

test('webhook signatures are HMAC-SHA256 of the raw body', () => {
  const body = JSON.stringify({ event: 'order.status_changed', orderId: 'abc', from: 'awaiting_payment', to: 'payment_confirmed', changedAt: 10 })
  const expected = 'sha256=' + createHmac('sha256', 'status-secret').update(body).digest('hex')
  assert.equal(signOrderWebhook(body, 'status-secret'), expected)
  assert.ok(generatedVideoBytes >= 60 * 1024 * 1024)
})

test('profile card text is stored as structured fields with card limits', () => {
  const card = compileProfile(profile('김민준'), { required: true, who: '신랑' })
  assert.deepEqual(card.hobbies, ['등산', '영화'])
  assert.deepEqual(card.traits, ['조용하지만 웃음이 많아요.', '약속을 잘 지켜요.'])
  const split = compileProfile({ ...profile('김민준'), traits: '하나예요. 둘이에요. 셋이에요.' }, { required: true })
  assert.equal(split.traits.length, 3)
  assert.equal(compileProfile({ name: '가'.repeat(profileLimits.name), job: '직업', hobbies: ['취미'], traits: '가'.repeat(profileLimits.trait) }, { required: true }).name.length, 10)
  assert.throws(() => compileProfile(profile('가'.repeat(11)), { required: true, who: '신부' }), /신부 이름/)
  assert.throws(() => compileProfile(profile('김민준', { job: '가'.repeat(16) }), { required: true }), /직업/)
  assert.throws(() => compileProfile(profile('김민준', { hobbies: ['가'.repeat(13)] }), { required: true }), /취미/)
  assert.throws(() => compileProfile(profile('김민준', { hobbies: ['하나', '둘', '셋', '넷'] }), { required: true }), /취미/)
  assert.throws(() => compileProfile(profile('김민준', { hobbies: [] }), { required: true }), /취미/)
  assert.throws(() => compileProfile(profile('김민준', { traits: '가'.repeat(41) }), { required: true }), /성격/)
  assert.throws(() => compileProfile(profile('김민준', { traits: '하나.\n둘.\n셋.\n넷.' }), { required: true }), /성격/)
  assert.deepEqual(compileProfile({ name: '', job: '', hobbies: ['', '', ''], traits: '' }, { required: false }), {
    name: '', job: '', hobbies: [], traits: [],
  })
})

test('an order can be placed, reviewed, and turned into a draft invitation', async t => {
  const hooks = []
  const hook = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    hooks.push({
      signature: req.headers['x-movieday-signature'],
      hub: req.headers['x-hub-signature-256'],
      type: req.headers['content-type'],
      body: Buffer.concat(chunks).toString('utf8'),
    })
    res.writeHead(204)
    res.end()
  })
  await new Promise(resolve => hook.listen(0, '127.0.0.1', resolve))
  t.after(() => hook.close())
  const { base, auth } = await listen(t, {
    ORDER_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/hook',
    ORDER_WEBHOOK_SECRET: 'test-secret',
  })

  const missingConsent = await fetch(base + '/api/orders', {
    method: 'POST',
    body: orderForm({ consents: { terms: true, privacy: false, refund: true, version: consentVersion } }),
  })
  assert.equal(missingConsent.status, 400)

  const missingFace = new FormData()
  missingFace.set('details', JSON.stringify(orderDetails()))
  missingFace.append('groomFaces', new File([jpeg], 'groom.jpg', { type: 'image/jpeg' }))
  const noBride = await fetch(base + '/api/orders', { method: 'POST', body: missingFace })
  assert.equal(noBride.status, 400)

  const notImage = new FormData()
  notImage.set('details', JSON.stringify(orderDetails()))
  notImage.append('groomFaces', new File(['hello'], 'notes.txt', { type: 'text/plain' }))
  notImage.append('brideFaces', new File([jpeg], 'bride.jpg', { type: 'image/jpeg' }))
  assert.equal((await fetch(base + '/api/orders', { method: 'POST', body: notImage })).status, 400)

  const crossSite = await fetch(base + '/api/orders', {
    method: 'POST',
    headers: { origin: 'https://evil.example' },
    body: orderForm(),
  })
  assert.equal(crossSite.status, 403)

  const invalidDesign = await fetch(base + '/api/orders', {
    method: 'POST',
    body: orderForm({ design: 'unavailable' }),
  })
  assert.equal(invalidDesign.status, 400)

  const created = await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })
  const receipt = await created.json()
  assert.equal(created.status, 201)
  assert.match(receipt.number, /^MD\d{6}-[A-Z2-9]{4}$/)
  assert.equal(receipt.amount, 10000)
  assert.equal(receipt.bank.name, '테스트은행')
  assert.equal(receipt.bank.account, '000-0000-0000')
  assert.equal(receipt.bank.holder, '무비데이')
  assert.equal(receipt.memo, receipt.number)
  assert.equal(receipt.greetingIsDefault, true)
  assert.equal((await fetch(base + '/api/admin/orders')).status, 401)

  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(hooks.length, 1)
  assert.equal(hooks[0].signature, signOrderWebhook(hooks[0].body, 'test-secret'))
  assert.equal(hooks[0].hub, hooks[0].signature)
  assert.match(hooks[0].type, /^application\/json/)
  const hookBody = JSON.parse(hooks[0].body)
  assert.equal(hookBody.event, 'order.created')
  assert.equal(hookBody.number, receipt.number)
  assert.equal(hookBody.email, undefined)
  assert.match(receipt.statusPath, /^\/order\/s\/[a-f0-9]{32}$/)

  const listed = await fetch(base + '/api/admin/orders?status=awaiting_payment', { headers: auth })
  const queue = await listed.json()
  const order = queue.orders.find(item => item.number === receipt.number)
  assert.ok(order)
  assert.equal(order.email, 'guest@example.com')
  assert.equal(order.ordererName, '김 주문')
  assert.equal(order.phone, '010-1234-5678')
  assert.equal(order.statusUrl, base + receipt.statusPath)
  assert.equal(order.profiles.bride.job, '디자이너')
  assert.deepEqual(order.profiles.bride.traits, ['조용하지만 웃음이 많아요.', '약속을 잘 지켜요.'])
  assert.equal(order.payload.accounts.groom.number, '000-0000-0001')
  const face = order.files.find(file => file.role === 'groom-face')
  const gallery = order.files.find(file => file.role === 'gallery')
  const downloaded = await fetch(base + '/api/admin/orders/' + order.id + '/files/' + face.id, { headers: auth })
  assert.equal(Buffer.from(await downloaded.arrayBuffer()).subarray(0, 3).toString('hex'), 'ffd8ff')
  const zip = await fetch(base + '/api/admin/orders/' + order.id + '/photos.zip', { headers: auth })
  assert.equal(zip.headers.get('content-type'), 'application/zip')
  assert.equal(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString(), 'PK')

  const upload = new FormData()
  upload.set('role', 'main')
  upload.set('file', new File([jpeg], 'main.jpg', { type: 'image/jpeg' }))
  const uploaded = await fetch(base + '/api/admin/orders/' + order.id + '/files', { method: 'POST', headers: auth, body: upload })
  assert.equal(uploaded.status, 200)
  const video = new FormData()
  video.set('role', 'invitation-video')
  video.set('file', new File([mp4], 'invite.mp4', { type: 'video/mp4' }))
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/files', { method: 'POST', headers: auth, body: video })).status, 200)
  const portrait = new FormData()
  portrait.set('role', 'groom-portrait')
  portrait.set('file', new File([jpeg], 'portrait.jpg', { type: 'image/jpeg' }))
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/files', { method: 'POST', headers: auth, body: portrait })).status, 200)

  const reviewed = await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'revision_requested', note: '메인 이미지 수정' }),
  })
  const reviewBody = await reviewed.json()
  assert.equal(reviewBody.revisionCount, 1)
  assert.equal(reviewBody.freeRevisionsLeft, 0)

  const drafted = await fetch(base + '/api/admin/orders/' + order.id + '/draft', { method: 'POST', headers: auth })
  const draftResult = await drafted.json()
  assert.equal(drafted.status, 201)
  assert.equal(draftResult.existed, false)
  const again = await fetch(base + '/api/admin/orders/' + order.id + '/draft', { method: 'POST', headers: auth })
  assert.equal((await again.json()).invitationId, draftResult.invitationId)

  const drafts = await (await fetch(base + '/api/admin/drafts', { headers: auth })).json()
  const draft = drafts.find(item => item.id === draftResult.invitationId)
  assert.equal(draft.design, 'green')
  assert.equal(draft.groom, '김민준')
  assert.equal(draft.bride, '이서연')
  assert.equal(draft.photos.length, 1)
  assert.equal(draft.photos[0].name, 'hall.jpg')
  assert.ok(draft.cover?.id)
  assert.notEqual(draft.cover.id, draft.photos[0].id)
  assert.ok(draft.groomPortrait?.id)
  assert.ok(draft.video?.id)
  assert.deepEqual(draft.profiles.groom.hobbies, ['등산', '영화'])
  assert.equal(draft.email, undefined)
  assert.equal((await fetch(base + '/api/media/' + face.id)).status, 404)
  assert.equal((await fetch(base + '/api/media/' + gallery.id)).status, 404)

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
  const published = await fetch(base + '/api/admin/drafts/' + draft.id, { method: 'PUT', headers: auth, body: publish })
  assert.equal(published.status, 200, JSON.stringify(await published.clone().json()))
  const guest = await (await fetch(base + '/api/invitations/' + draft.id)).json()
  assert.equal(guest.groom, '김민준')
  assert.equal(guest.email, undefined)
  assert.equal(guest.phone, undefined)
  assert.equal(guest.ordererName, undefined)
  assert.equal(guest.profiles.bride.name, '이서연')
  assert.equal((await fetch(base + '/api/media/' + draft.photos[0].id)).status, 200)

  const earlyMail = await fetch(base + '/api/admin/orders/' + order.id + '/send-link', { method: 'POST', headers: auth })
  assert.equal(earlyMail.status, 409)
  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'completed' }),
  })
  const letter = await (await fetch(base + '/api/admin/orders/' + order.id + '/send-link', { method: 'POST', headers: auth })).json()
  assert.equal(letter.sent, false)
  assert.equal(letter.configured, false)
  assert.match(letter.text, new RegExp('/w/' + draft.id))
  assert.match(letter.text, /manage=/)
})

test('hourly and daily order caps are enforced', async t => {
  const { base } = await listen(t, { ORDER_RATE_PER_HOUR: '1', ORDER_DAILY_CAP: '5' })
  assert.equal((await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).status, 201)
  const limited = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  assert.equal(limited.reason, 'rate')
})

test('daily cap uses the Seoul day', async t => {
  const { base } = await listen(t, { ORDER_DAILY_CAP: '1', ORDER_RATE_PER_HOUR: '10' })
  assert.equal((await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).status, 201)
  const closed = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ email: 'other@example.com' }) })).json()
  assert.equal(closed.reason, 'daily')
})

test('completed orders drop customer files after 30 days and the page after 6 months', async t => {
  const { base, auth, directory } = await listen(t)
  const created = await (await fetch(base + '/api/orders', {
    method: 'POST',
    body: orderForm({ date: '2020-01-15' }),
  })).json()
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders.find(item => item.number === created.number)
  const drafted = await (await fetch(base + '/api/admin/orders/' + order.id + '/draft', { method: 'POST', headers: auth })).json()
  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'completed' }),
  })
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  db.prepare('UPDATE orders SET files_purge_at = ? WHERE id = ?').run(Date.now() - 1000, order.id)
  db.close()
  resetOrderLimits()
  const after = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.ok(after.filesPurgedAt)
  assert.equal(after.files.length, 0)
  assert.ok(after.pagePurgedAt)
  const drafts = await (await fetch(base + '/api/admin/drafts', { headers: auth })).json()
  assert.equal(drafts.some(item => item.id === drafted.invitationId), false)
})

test('an existing invitation can still be saved and can replace the shared sample images', async t => {
  const { base, auth } = await listen(t)
  const id = crypto.randomUUID()
  async function save(extra = {}, publish = false) {
    const form = new FormData()
    form.set('details', JSON.stringify({
      groom: '기존신랑', bride: '기존신부', date: '2027-06-01', time: '13:30',
      venue: '기존홀', hall: '', address: '서울시 종로구 1', greeting: '안녕하세요',
      subway: '', bus: '', parking: '', meal: '', accounts: {}, ...extra.details,
    }))
    form.set('publish', String(publish))
    for (const photo of extra.photos || []) form.append('photos', photo)
    for (const [key, value] of Object.entries(extra.media || {})) form.set(key, value)
    const response = await fetch(base + '/api/admin/drafts/' + id, { method: 'PUT', headers: auth, body: form })
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()))
    return response.json()
  }
  const first = await save({ photos: [new File([jpeg], 'one.jpg', { type: 'image/jpeg' })] })
  const second = await save({ photos: [JSON.stringify(first.photos[0])] })
  assert.equal(second.photos[0].id, first.photos[0].id)
  assert.equal(second.profiles, null)
  const withEnding = await save({
    photos: [JSON.stringify(first.photos[0])],
    media: { ending: new File([jpeg], 'ending.jpg', { type: 'image/jpeg' }) },
  })
  assert.ok(withEnding.ending.id)
  const kept = await save({ photos: [JSON.stringify(first.photos[0])], media: { ending: JSON.stringify(withEnding.ending) } })
  assert.equal(kept.ending.id, withEnding.ending.id)
  const invalid = await fetch(base + '/api/admin/drafts/' + id, {
    method: 'PUT',
    headers: auth,
    body: (() => {
      const form = new FormData()
      form.set('details', JSON.stringify({
        groom: '기존신랑', bride: '기존신부', date: '2027-06-01', time: '13:30',
        venue: '기존홀', hall: '', address: '서울시 종로구 1', greeting: '', subway: '', bus: '', parking: '', meal: '',
        profiles: { groom: profile('이름이너무긴사람입니다'), bride: { name: '', job: '', hobbies: [], traits: '' } },
      }))
      form.set('publish', 'false')
      form.append('photos', JSON.stringify(first.photos[0]))
      return form
    })(),
  })
  assert.equal(invalid.status, 400)
})

test('customer mail sends only when SMTP is configured and the owner asks', async t => {
  const messages = []
  const smtp = createNetServer(socket => {
    socket.write('220 ready\r\n')
    let buffer = ''
    let data = false
    socket.on('data', chunk => {
      buffer += chunk
      if (!data) {
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop()
        for (const line of lines) {
          if (line === 'AUTH LOGIN' || line.startsWith('MAIL FROM') || line.startsWith('RCPT TO') || line === 'EHLO movieday.local' || line === 'QUIT') {
            socket.write('250 ok\r\n')
          } else if (line === 'DATA') {
            data = true
            socket.write('354 go\r\n')
          } else socket.write('235 ok\r\n')
          if (line === 'QUIT') socket.end()
        }
      }
      if (data && buffer.includes('\r\n.\r\n')) {
        messages.push(buffer)
        data = false
        buffer = ''
        socket.write('250 queued\r\n')
      }
    })
  })
  await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve))
  t.after(() => smtp.close())
  const { base, auth } = await listen(t, {
    ORDER_SMTP_HOST: '127.0.0.1',
    ORDER_SMTP_PORT: String(smtp.address().port),
    ORDER_SMTP_USER: 'mailer',
    ORDER_SMTP_PASS: 'secret',
    ORDER_MAIL_FROM: 'studio@example.com',
  })
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders.find(item => item.number === created.number)
  const drafted = await (await fetch(base + '/api/admin/orders/' + order.id + '/draft', { method: 'POST', headers: auth })).json()
  const drafts = await (await fetch(base + '/api/admin/drafts', { headers: auth })).json()
  const draft = drafts.find(item => item.id === drafted.invitationId)
  const publish = new FormData()
  publish.set('details', JSON.stringify({
    groom: draft.groom, bride: draft.bride, date: draft.date, time: draft.time,
    venue: draft.venue, hall: draft.hall, address: draft.address, greeting: draft.greeting,
    subway: '', bus: '', parking: '', meal: '', accounts: draft.accounts, profiles: draft.profiles,
  }))
  publish.set('publish', 'true')
  const response = await fetch(base + '/api/admin/drafts/' + draft.id, { method: 'PUT', headers: auth, body: publish })
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()))
  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'completed' }),
  })
  const sent = await (await fetch(base + '/api/admin/orders/' + order.id + '/send-link', { method: 'POST', headers: auth })).json()
  assert.equal(sent.sent, true)
  assert.ok(messages.length >= 1)
  const decoded = messages.map(message => {
    const encoded = message.split('\r\n\r\n').slice(1).join('').split('\r\n.\r\n')[0].replace(/\s/g, '')
    return Buffer.from(encoded, 'base64').toString('utf8')
  })
  assert.ok(decoded.some(text => text.includes('모바일 청첩장')))
  const receiptMail = decoded.find(text => text.includes('진행 상황'))
  assert.ok(receiptMail)
  assert.match(receiptMail, new RegExp(created.number))
  assert.match(receiptMail, /000-0000-0000/)
  assert.match(receiptMail, /\/order\/s\/[a-f0-9]{32}/)
})

test('a customer can find orders by orderer name and phone', async t => {
  const { base } = await listen(t, { ORDER_LOOKUP_PER_HOUR: '4' })
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const found = await (await fetch(base + '/api/orders/lookup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ordererName: '김주문', phone: '01012345678' }),
  })).json()
  assert.equal(found.statusPath, created.statusPath)
  assert.equal(found.matches.length, 1)
  const wrongPhone = await fetch(base + '/api/orders/lookup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ordererName: '김 주문', phone: '01099998888' }),
  })
  const wrongName = await fetch(base + '/api/orders/lookup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ordererName: '이주문', phone: '010-1234-5678' }),
  })
  assert.equal(wrongPhone.status, 404)
  assert.equal(wrongName.status, 404)
  assert.equal((await wrongPhone.json()).error, (await wrongName.json()).error)
  const again = await (await fetch(base + '/api/orders', {
    method: 'POST', body: orderForm({ date: '2027-06-01' }),
  })).json()
  const list = await (await fetch(base + '/api/orders/lookup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ordererName: '  김  주문  ', phone: '010-1234-5678' }),
  })).json()
  assert.equal(list.statusPath, again.statusPath)
  assert.equal(list.matches.length, 2)
  assert.equal(list.matches[0].weddingDate, '2027-06-01')
  assert.equal(list.matches[0].groom, '김민준')
  const limited = await fetch(base + '/api/orders/lookup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ordererName: '김주문', phone: '01012345678' }),
  })
  assert.equal(limited.status, 429)
})

test('an order saved before orderer names existed can be found by the couple name', async t => {
  const { base, directory } = await listen(t, { ORDER_LOOKUP_PER_HOUR: '20' })
  const now = Date.now()
  const legacy = new DatabaseSync(join(directory, 'invitations.sqlite'))
  legacy.prepare(`INSERT INTO orders (
    id, number, status, payload, consents, amount, email, phone, groom, bride, wedding_date, created_at, updated_at
  ) VALUES (?, 'MD261208-48C2', 'awaiting_payment', '{}', '{}', 10000, 'old@example.com', '010-5555-1212', '서예찬', '고서걽', '2026-12-20', ?, ?)`).run(
    '11111111-1111-4111-8111-111111111111', now - 1000, now - 1000,
  )
  legacy.close()

  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const groomOfNew = await fetch(base + '/api/orders/lookup', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ordererName: '김민준', phone: '010-1234-5678' }),
  })
  assert.equal(groomOfNew.status, 404)

  async function lookup(ordererName, phone, headers = {}) {
    return fetch(base + '/api/orders/lookup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ ordererName, phone }),
    })
  }
  const byGroom = await (await lookup('서 예찬', '01055551212')).json()
  assert.match(byGroom.statusPath, /^\/order\/s\/[a-f0-9]{32}$/)
  assert.equal(byGroom.matches.length, 1)
  assert.equal(byGroom.matches[0].groom, '서예찬')
  assert.equal(byGroom.matches[0].bride, '고서걽')
  assert.equal(byGroom.matches[0].weddingDate, '2026-12-20')
  const byBride = await (await lookup('고서걽', '010-5555-1212')).json()
  assert.equal(byBride.statusPath, byGroom.statusPath)
  const status = await (await fetch(base + '/api' + byGroom.statusPath.replace('/order/s/', '/orders/access/'))).json()
  assert.equal(status.number, 'MD261208-48C2')
  assert.equal(status.groom, '서예찬')
  assert.notEqual(byGroom.statusPath, created.statusPath)

  assert.equal((await lookup('다른이름', '010-5555-1212')).status, 404)
  assert.equal((await lookup('서예찬', '010-0000-0000')).status, 404)
  assert.equal((await lookup('서예찬', '010-5555-1212', { origin: 'https://evil.example' })).status, 403)
})

test('status changes notify the bot without personal data', async t => {
  const hooks = []
  const hook = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    hooks.push({
      signature: req.headers['x-movieday-signature'],
      hub: req.headers['x-hub-signature-256'],
      type: req.headers['content-type'],
      body: Buffer.concat(chunks).toString('utf8'),
    })
    res.writeHead(204)
    res.end()
  })
  await new Promise(resolve => hook.listen(0, '127.0.0.1', resolve))
  t.after(() => hook.close())
  const { base, auth } = await listen(t, {
    ORDER_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/hook',
    ORDER_WEBHOOK_SECRET: 'status-secret',
  })
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders
    .find(item => item.number === created.number)

  async function change(status) {
    const before = hooks.length
    const response = await fetch(base + '/api/admin/orders/' + order.id, {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ status }),
    })
    assert.equal(response.status, 200)
    const start = Date.now()
    while (hooks.length === before && Date.now() - start < 3000) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(hooks.length, before + 1)
    const item = hooks.at(-1)
    assert.equal(item.signature, signOrderWebhook(item.body, 'status-secret'))
    assert.equal(item.hub, item.signature)
    const payload = JSON.parse(item.body)
    const keys = ['changedAt', 'event', 'from', 'orderId', 'theme', 'to']
    if (status === 'payment_confirmed') keys.push('source')
    assert.deepEqual(Object.keys(payload).sort(), keys.sort())
    assert.equal(payload.event, status)
    if (status === 'payment_confirmed') assert.equal(payload.source, 'api')
    assert.equal(payload.theme, 'storybook')
    assert.equal(payload.orderId, order.id)
    assert.equal(payload.to, status)
    assert.equal(payload.email, undefined)
    assert.equal(item.body.includes('guest@example.com'), false)
    assert.equal(item.body.includes('김민준'), false)
    return payload
  }

  assert.equal((await change('payment_confirmed')).from, 'awaiting_payment')
  assert.equal((await change('revision_requested')).from, 'payment_confirmed')
  const quiet = hooks.length
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'generating_drafts' }),
  })).status, 200)
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.equal(hooks.length, quiet)
})

test('a failed status webhook stays on the order for the owner to see', async t => {
  const hook = createServer((req, res) => {
    res.writeHead(500)
    res.end()
  })
  await new Promise(resolve => hook.listen(0, '127.0.0.1', resolve))
  t.after(() => hook.close())
  const { base, auth } = await listen(t, {
    ORDER_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/hook',
    ORDER_WEBHOOK_SECRET: 'status-secret',
  })
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const listed = await (await fetch(base + '/api/admin/orders', { headers: auth })).json()
  const order = listed.orders.find(item => item.number === created.number)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'payment_confirmed' }),
  })).status, 200)
  let failure
  const start = Date.now()
  while (!failure && Date.now() - start < 5000) {
    const detail = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
    failure = detail.webhookLog.find(item => item.event === 'payment_confirmed' && item.ok === false)
    if (!failure) await new Promise(resolve => setTimeout(resolve, 40))
  }
  assert.equal(failure.attempts, 3)
  assert.match(failure.error, /HTTP 500/)
  assert.equal(failure.to, 'payment_confirmed')
})

test('confirming payment without a webhook URL is shown as a failure', async t => {
  const { base, auth } = await listen(t, { ORDER_WEBHOOK_URL: undefined, ORDER_WEBHOOK_SECRET: undefined })
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders
    .find(item => item.number === created.number)
  await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'payment_confirmed' }),
  })
  const detail = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  const failure = detail.webhookLog.find(item => item.event === 'payment_confirmed')
  assert.equal(failure.ok, false)
  assert.match(failure.error, /ORDER_WEBHOOK_URL/)
})

test('uploaded character media fills the invitation draft', async t => {
  const { base, auth } = await listen(t, { ORDER_WEBHOOK_URL: undefined, ORDER_WEBHOOK_SECRET: undefined })
  const created = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders
    .find(item => item.number === created.number)
  async function upload(role, file) {
    const form = new FormData()
    form.set('role', role)
    form.set('file', file)
    const response = await fetch(base + '/api/admin/orders/' + order.id + '/files', { method: 'POST', headers: auth, body: form })
    assert.equal(response.status, 200, role)
  }
  for (const role of ['main', 'mansion', 'groom-card', 'bride-card', 'groom-portrait', 'bride-portrait']) {
    await upload(role, new File([jpeg], role + '.jpg', { type: 'image/jpeg' }))
  }
  for (const role of ['groom-video', 'bride-video', 'invitation-video', 'assembled-video']) {
    await upload(role, new File([mp4], role + '.mp4', { type: 'video/mp4' }))
  }
  const drafted = await (await fetch(base + '/api/admin/orders/' + order.id + '/draft', { method: 'POST', headers: auth })).json()
  const draft = (await (await fetch(base + '/api/admin/drafts', { headers: auth })).json())
    .find(item => item.id === drafted.invitationId)
  assert.equal(draft.cover.name, 'main.jpg')
  assert.equal(draft.video.name, 'assembled-video.mp4')
  assert.equal(draft.videoPoster.name, 'mansion.jpg')
  assert.equal(draft.groomProfileImage.name, 'groom-card.jpg')
  assert.equal(draft.brideProfileImage.name, 'bride-card.jpg')
  assert.equal(draft.groomProfileVideo.name, 'groom-video.mp4')
  assert.equal(draft.brideProfileVideo.name, 'bride-video.mp4')
  assert.equal(draft.groomPortrait.name, 'groom-portrait.jpg')
  assert.equal(draft.bridePortrait.name, 'bride-portrait.jpg')
  assert.equal(draft.profiles.groom.job, '디자이너')
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'generating_drafts' }),
  })).status, 200)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'producing' }),
  })).status, 200)
})

test('the bot can confirm a deposit from chat and read the customer link', async t => {
  const hooks = []
  const hook = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    hooks.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    res.writeHead(204)
    res.end()
  })
  await new Promise(resolve => hook.listen(0, '127.0.0.1', resolve))
  t.after(() => hook.close())
  const { base, auth } = await listen(t, {
    ORDER_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/hook',
    ORDER_WEBHOOK_SECRET: 'status-secret',
  })
  const first = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const second = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ email: 'other@example.com' }) })).json()
  const start = Date.now()
  while (hooks.filter(item => item.event === 'order.created').length < 2 && Date.now() - start < 3000) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.deepEqual(hooks.filter(item => item.event === 'order.created').map(item => item.number).sort(), [first.number, second.number].sort())
  const listed = await (await fetch(base + '/api/admin/orders', { headers: auth })).json()
  const order = listed.orders.find(item => item.number === first.number)
  const other = listed.orders.find(item => item.number === second.number)
  assert.equal(order.statusUrl, base + first.statusPath)
  const confirmed = await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'payment_confirmed' }),
  })
  assert.equal(confirmed.status, 200)
  const fromAdmin = await fetch(base + '/api/admin/orders/' + other.id, {
    method: 'PUT',
    headers: { ...auth, 'content-type': 'application/json', origin: base, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ status: 'payment_confirmed' }),
  })
  assert.equal(fromAdmin.status, 200)
  const again = await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'payment_confirmed' }),
  })
  assert.equal(again.status, 200)
  const wait = Date.now()
  while (hooks.filter(item => item.event === 'payment_confirmed').length < 1 && Date.now() - wait < 3000) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  await new Promise(resolve => setTimeout(resolve, 80))
  const payments = hooks.filter(item => item.event === 'payment_confirmed')
  assert.equal(payments.length, 2)
  assert.equal(payments.find(item => item.orderId === order.id).source, 'api')
  assert.equal(payments.find(item => item.orderId === other.id).source, 'admin')
  const fresh = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ email: 'third@example.com' }) })).json()
  const third = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders
    .find(item => item.number === fresh.number)
  assert.equal((await fetch(base + '/api/admin/orders/' + third.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'generating_drafts' }),
  })).status, 200)
  assert.equal((await (await fetch(base + '/api/admin/orders/' + third.id, { headers: auth })).json()).status, 'generating_drafts')
})

test('a confirmed storybook order starts production without customer draft selection', async t => {
  const hooks = []
  const hook = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    hooks.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    res.writeHead(204)
    res.end()
  })
  await new Promise(resolve => hook.listen(0, '127.0.0.1', resolve))
  t.after(() => hook.close())
  const { base, auth } = await listen(t, {
    ORDER_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/hook',
    ORDER_WEBHOOK_SECRET: 'status-secret',
  })
  const receipt = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ design: 'ivory' }) })).json()
  const status = await (await fetch(base + receipt.statusPath.replace('/order/s/', '/api/orders/access/'))).json()
  assert.equal(status.status, 'awaiting_payment')
  assert.equal(status.bank.account, '000-0000-0000')
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders
    .find(item => item.number === receipt.number)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'payment_confirmed' }),
  })).status, 200)
  const start = Date.now()
  while (!hooks.some(item => item.event === 'payment_confirmed') && Date.now() - start < 3000) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const confirmed = hooks.find(item => item.event === 'payment_confirmed')
  assert.equal(confirmed.orderId, order.id)
  assert.equal(confirmed.to, 'payment_confirmed')
  assert.equal(confirmed.theme, 'storybook')
  const paid = await (await fetch(base + receipt.statusPath.replace('/order/s/', '/api/orders/access/'))).json()
  assert.equal(paid.status, 'payment_confirmed')
  assert.equal(paid.drafts.length, 0)
  assert.match(paid.hint, /만들고 있습니다/)
  assert.doesNotMatch(paid.hint, /시안/)
  async function character(name) {
    const form = new FormData()
    form.set('file', new File([jpeg], name, { type: 'image/jpeg' }))
    const response = await fetch(base + '/api/admin/orders/' + order.id + '/character-drafts', { method: 'POST', headers: auth, body: form })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  await character('draft-a.jpg')
  const withDrafts = await character('draft-b.jpg')
  assert.equal(withDrafts.status, 'payment_confirmed')
  const afterDrafts = await (await fetch(base + receipt.statusPath.replace('/order/s/', '/api/orders/access/'))).json()
  assert.equal(afterDrafts.status, 'payment_confirmed')
  assert.equal(afterDrafts.drafts.length, 0)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'producing' }),
  })).status, 200)
  async function upload(role, file) {
    const form = new FormData()
    form.set('role', role)
    form.set('file', file)
    assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/files', { method: 'POST', headers: auth, body: form })).status, 200)
  }
  await upload('cover', new File([jpeg], 'cover.jpg', { type: 'image/jpeg' }))
  await upload('groom-card', new File([jpeg], 'groom-card.jpg', { type: 'image/jpeg' }))
  await upload('bride-card', new File([jpeg], 'bride-card.jpg', { type: 'image/jpeg' }))
  await upload('invitation-video', new File([mp4], 'film.mp4', { type: 'video/mp4' }))
  const delivered = await (await fetch(base + '/api/admin/orders/' + order.id + '/deliver', { method: 'POST', headers: auth })).json()
  assert.equal(delivered.status, 'completed')
  const guest = await (await fetch(base + '/api/invitations/' + delivered.invitationId)).json()
  assert.equal(guest.design, 'ivory')
  assert.equal(guest.groom, '김민준')
  assert.equal(guest.cover.name, 'cover.jpg')
  assert.equal(guest.video.name, 'film.mp4')
  assert.equal(guest.groomProfileImage.name, 'groom-card.jpg')
  assert.equal(guest.brideProfileImage.name, 'bride-card.jpg')
  const done = await (await fetch(base + receipt.statusPath.replace('/order/s/', '/api/orders/access/'))).json()
  assert.equal(done.invitationUrl.endsWith('/w/' + delivered.invitationId), true)
  assert.equal(done.manageUrl.startsWith(done.invitationUrl + '#manage='), true)
  assert.equal(done.email, undefined)
  assert.equal(done.phone, undefined)
  assert.equal(done.ordererName, undefined)
  assert.equal(guest.email, undefined)
  assert.equal(guest.phone, undefined)
  assert.equal(guest.ordererName, undefined)
  assert.equal(done.canRevise, false)
  assert.equal(done.status, 'completed')
  const revisedResponse = await fetch(base + receipt.statusPath.replace('/order/s/', '/api/orders/access/') + '/revision', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ note: '신랑 머리를 더 짧게' }),
  })
  const revised = await revisedResponse.json()
  assert.equal(revisedResponse.status, 403)
  assert.doesNotMatch(revised.error, /무료 수정/)
  assert.match(revised.error, /입력 실수/)
  assert.match(revised.error, /moviedaystudio@gmail.com/)
  assert.match(revised.error, /https:\/\/open\.kakao\.com\/o\/sIMtr0Ci/)
  const still = await (await fetch(base + receipt.statusPath.replace('/order/s/', '/api/orders/access/'))).json()
  assert.equal(still.status, 'completed')
})

test('a legacy storybook order already waiting for draft selection can still be chosen', async t => {
  const hooks = []
  const hook = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    hooks.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    res.writeHead(204)
    res.end()
  })
  await new Promise(resolve => hook.listen(0, '127.0.0.1', resolve))
  t.after(() => hook.close())
  const { base, auth } = await listen(t, {
    ORDER_WEBHOOK_URL: 'http://127.0.0.1:' + hook.address().port + '/hook',
    ORDER_WEBHOOK_SECRET: 'status-secret',
  })
  const receipt = await (await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })).json()
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders
    .find(item => item.number === receipt.number)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'payment_confirmed' }),
  })).status, 200)
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'generating_drafts' }),
  })).status, 200)
  async function character(name) {
    const form = new FormData()
    form.set('file', new File([jpeg], name, { type: 'image/jpeg' }))
    const response = await fetch(base + '/api/admin/orders/' + order.id + '/character-drafts', { method: 'POST', headers: auth, body: form })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  await character('draft-a.jpg')
  const withDrafts = await character('draft-b.jpg')
  assert.equal(withDrafts.status, 'awaiting_selection')
  const choice = await (await fetch(base + receipt.statusPath.replace('/order/s/', '/api/orders/access/'))).json()
  assert.equal(choice.status, 'awaiting_selection')
  assert.equal(choice.drafts.length, 2)
  const selected = await (await fetch(base + receipt.statusPath.replace('/order/s/', '/api/orders/access/') + '/select', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ draftId: choice.drafts[0].id }),
  })).json()
  assert.equal(selected.status, 'producing')
  const start = Date.now()
  while (!hooks.some(item => item.event === 'draft_selected') && Date.now() - start < 3000) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const picked = hooks.find(item => item.event === 'draft_selected')
  assert.equal(picked.draftId, choice.drafts[0].id)
  assert.equal(picked.orderId, order.id)
})

test('order info exposes the default inquiry channels', async (t) => {
  const { base } = await listen(t)
  const info = await (await fetch(base + '/api/order-info')).json()
  const contacts = studioContacts()
  assert.equal(info.contacts.email, contacts.email)
  assert.equal(info.contacts.emailHref, 'mailto:moviedaystudio@gmail.com')
  assert.equal(info.contacts.instagramHandle, '@moviedaystudio')
  assert.equal(info.contacts.instagramUrl, 'https://ig.me/m/moviedaystudio')
  assert.equal(info.contacts.kakaoUrl, 'https://open.kakao.com/o/sIMtr0Ci')
  assert.equal(info.freeRevisions, 0)
})

test('startup assigns green to existing invitations that have no design', async t => {
  const { directory } = await listen(t)
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  try {
    const legacy = JSON.stringify({ groom: '김민준' })
    const burgundy = JSON.stringify({ groom: '이서연', design: 'burgundy' })
    const insert = db.prepare('INSERT INTO invitations VALUES (?, ?, ?, ?)')
    insert.run('legacy', legacy, legacy, 100)
    insert.run('custom', burgundy, null, 200)

    invitationRoutes({ directory, password: 'test-pass' }).close()

    const read = db.prepare('SELECT draft, published, updated FROM invitations WHERE id = ?')
    const backfilled = read.get('legacy')
    assert.deepEqual(JSON.parse(backfilled.draft), { groom: '김민준', design: 'green' })
    assert.equal(JSON.parse(backfilled.published).design, 'green')
    assert.equal(backfilled.updated, 100)
    assert.deepEqual({ ...read.get('custom') }, { draft: burgundy, published: null, updated: 200 })
  } finally {
    db.close()
  }
})

test('the sample uses the specified published invitation and omits payment and orderer information', async t => {
  const { base, directory } = await listen(t)
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  const id = 'f9e4b88d-69c0-494d-b825-a7090dbbe9d5'
  assert.equal((await fetch(base + '/api/sample-invitation')).status, 404)
  try {
    db.prepare('INSERT INTO invitations VALUES (?, ?, ?, ?)').run(id, '{"groom":"draft"}', JSON.stringify({
      id, groom: 'published', photos: [{ id: 'photo' }], design: 'green',
      accounts: { groom: { number: '123' } }, email: 'orderer@example.com',
    }), Date.now())
    const sample = await fetch(base + '/api/sample-invitation')
    assert.equal(sample.status, 200)
    assert.deepEqual(await sample.json(), { id, groom: 'published', photos: [{ id: 'photo' }], design: 'green', accounts: null })
    const original = await (await fetch(base + '/api/invitations/' + id)).json()
    assert.equal(original.accounts.groom.number, '123')
  } finally {
    db.close()
  }
})

test('review checkout uses the catalog price and never creates a production order', async t => {
  const { base } = await listen(t, {
    CARD_PAYMENT_ENABLED: 'true',
    PORTONE_MODE: 'TEST', PORTONE_KICC_REVIEW_ENABLED: 'true',
    PORTONE_KICC_REVIEW_STORE_ID: 'store-review', PORTONE_KICC_REVIEW_CHANNEL_KEY: 'review',
  })
  const info = async () => (await fetch(base + '/api/order-info')).json()
  const before = await info()
  assert.equal(before.cardMode, 'TEST')
  for (const design of ['green', 'ivory', 'burgundy']) {
    const response = await fetch(base + '/api/orders/card/start', { method: 'POST', body: JSON.stringify({ design, amount: 1004 }) })
    const payment = await response.json()
    assert.equal(payment.totalAmount, 10000)
    assert.equal(payment.channelKey, 'review')
    assert.equal(payment.payMethod, 'CARD')
    assert.match(payment.paymentId, /^mdt/)
  }
  const blocked = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ paymentMethod: 'card' }) })
  assert.equal(blocked.status, 409)
  assert.equal((await info()).remainingToday, before.remainingToday)
})

test('live checkout verifies PortOne and only advances an unpaid card order once', async t => {
  const { base, directory } = await listen(t, {
    CARD_PAYMENT_ENABLED: 'true',
    PORTONE_MODE: 'LIVE', PORTONE_LIVE_STORE_ID: 'store-1', PORTONE_LIVE_CHANNEL_KEY: 'live',
    PORTONE_LIVE_API_SECRET: 'private-secret', ORDER_WEBHOOK_URL: '',
  })
  const created = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ design: 'ivory', paymentMethod: 'card' }) })
  assert.equal(created.status, 201)
  const receipt = await created.json()
  assert.equal(receipt.bank.configured, false)
  const url = base + '/api/orders/access/' + receipt.statusPath.split('/').at(-1)
  const post = (url, body = {}) => fetch(url, { method: 'POST', body: JSON.stringify(body) })
  const start = await (await post(url + '/card/start')).json()
  assert.equal(start.totalAmount, 10000)
  assert.match(start.orderName, /아이보리/)
  assert.ok(!JSON.stringify(start).includes('private-secret'))
  assert.equal((await (await post(url + '/card/start')).json()).paymentId, start.paymentId)
  const realFetch = globalThis.fetch
  const payment = { status: 'PAID', id: start.paymentId, storeId: 'store-1', channel: { type: 'LIVE', key: 'live' },
    currency: 'KRW', amount: { total: 10000 }, method: { type: 'PaymentMethodCard' } }
  let override = {}
  t.mock.method(globalThis, 'fetch', async (target, options) => {
    if (!String(target).startsWith('https://api.portone.io/')) return realFetch(target, options)
    assert.equal(new URL(target).pathname, '/payments/' + start.paymentId)
    assert.equal(options.headers.Authorization, 'PortOne private-secret')
    return Response.json({ ...payment, ...override })
  })
  for (override of [{ amount: { total: 1 } }, { status: 'FAILED' }, { channel: { type: 'TEST', key: 'live' } },
    { storeId: 'other' }, { id: 'other' }, { currency: 'USD' }, { method: { type: 'Transfer' } }]) {
    assert.equal((await post(url + '/card/verify', { status: 'PAID' })).status, 409)
  }
  assert.equal((await (await fetch(url)).json()).status, 'awaiting_payment')
  override = {}
  const notify = () => post(base + '/api/orders/card/notify', { type: 'Transaction.Paid', data: { paymentId: start.paymentId } })
  await Promise.all([notify(), post(url + '/card/verify')])
  assert.equal((await notify()).status, 200)
  assert.equal((await (await fetch(url)).json()).status, 'payment_confirmed')
  assert.equal((await post(url + '/card/start')).status, 409)
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_events WHERE kind='status'").get().n, 1)
  } finally { db.close() }
})

function decodeSmtpMessage(raw) {
  const [headerPart, ...rest] = raw.split('\r\n\r\n')
  const headers = headerPart.split(/\r?\n/)
  const encoded = rest.join('\r\n\r\n').split('\r\n.\r\n')[0].replace(/\s/g, '')
  const subjectLine = headers.find(line => line.toLowerCase().startsWith('subject:')) || ''
  let subject = subjectLine.slice(8).trim()
  const encodedSubject = /=\?UTF-8\?B\?([^?]+)\?=/.exec(subject)
  if (encodedSubject) subject = Buffer.from(encodedSubject[1], 'base64').toString('utf8')
  const toLine = headers.find(line => line.toLowerCase().startsWith('to:')) || ''
  return {
    to: toLine.slice(3).trim(),
    subject,
    text: Buffer.from(encoded, 'base64').toString('utf8'),
  }
}

async function startSmtp(t, { fail = false } = {}) {
  const messages = []
  const smtp = createNetServer(socket => {
    socket.write('220 ready\r\n')
    let buffer = ''
    let data = false
    socket.on('data', chunk => {
      buffer += chunk
      if (!data) {
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop()
        for (const line of lines) {
          if (fail && (line.startsWith('MAIL FROM') || line === 'DATA')) {
            socket.write('451 temporary failure\r\n')
          } else if (line === 'AUTH LOGIN' || line.startsWith('MAIL FROM') || line.startsWith('RCPT TO') || line === 'EHLO movieday.local' || line === 'QUIT') {
            socket.write('250 ok\r\n')
          } else if (line === 'DATA') {
            data = true
            socket.write('354 go\r\n')
          } else socket.write('235 ok\r\n')
          if (line === 'QUIT') socket.end()
        }
      }
      if (data && buffer.includes('\r\n.\r\n')) {
        messages.push(buffer)
        data = false
        buffer = ''
        socket.write('250 queued\r\n')
      }
    })
  })
  await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve))
  t.after(() => smtp.close())
  return { messages, port: smtp.address().port }
}

async function waitUntil(predicate, ms = 3000) {
  const start = Date.now()
  while (!(await predicate()) && Date.now() - start < ms) await new Promise(resolve => setTimeout(resolve, 20))
}

function liveCardEnv(extra = {}) {
  return {
    CARD_PAYMENT_ENABLED: 'true',
    PORTONE_MODE: 'LIVE', PORTONE_LIVE_STORE_ID: 'store-1', PORTONE_LIVE_CHANNEL_KEY: 'live',
    PORTONE_LIVE_API_SECRET: 'private-secret', ORDER_WEBHOOK_URL: '',
    ...extra,
  }
}

async function paidCardOrder(t, env) {
  const { base, directory, auth } = await listen(t, liveCardEnv(env))
  const created = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ design: 'ivory', paymentMethod: 'card' }) })
  assert.equal(created.status, 201)
  const receipt = await created.json()
  const url = base + '/api/orders/access/' + receipt.statusPath.split('/').at(-1)
  const post = (target, body = {}) => fetch(target, { method: 'POST', body: JSON.stringify(body) })
  const start = await (await post(url + '/card/start')).json()
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (target, options) => {
    if (!String(target).startsWith('https://api.portone.io/')) return realFetch(target, options)
    return Response.json({
      status: 'PAID', id: start.paymentId, storeId: 'store-1', channel: { type: 'LIVE', key: 'live' },
      currency: 'KRW', amount: { total: 10000 }, method: { type: 'PaymentMethodCard' },
    })
  })
  return { base, directory, auth, receipt, url, post, start }
}

test('card payment sends one order-received email to the customer', async t => {
  const smtp = await startSmtp(t)
  const { base, directory, auth, receipt, url, post, start } = await paidCardOrder(t, {
    ORDER_SMTP_HOST: '127.0.0.1',
    ORDER_SMTP_PORT: String(smtp.port),
    ORDER_SMTP_USER: 'mailer',
    ORDER_SMTP_PASS: 'secret',
    ORDER_MAIL_FROM: 'studio@example.com',
  })
  await waitUntil(() => smtp.messages.length >= 1)
  assert.equal((await post(url + '/card/verify')).status, 200)
  await waitUntil(() => smtp.messages.map(decodeSmtpMessage).some(mail => mail.subject.includes('주문 접수가 완료되었습니다')))
  const decoded = smtp.messages.map(decodeSmtpMessage)
  const received = decoded.filter(mail => mail.subject.includes('주문 접수가 완료되었습니다'))
  assert.equal(received.length, 1)
  assert.equal(received[0].to, 'guest@example.com')
  assert.equal(received[0].subject, receipt.number + ' 청첩장 주문 접수가 완료되었습니다')
  assert.match(received[0].text, /김민준 · 이서연 님의 청첩장 주문이 접수되었습니다/)
  assert.match(received[0].text, new RegExp('주문번호 ' + receipt.number))
  assert.match(received[0].text, /신용카드 결제가 확인되었습니다/)
  assert.match(received[0].text, /저택 청첩장 제작을 시작합니다/)
  assert.doesNotMatch(received[0].text, /시안/)
  assert.match(received[0].text, /\/order\/s\/[a-f0-9]{32}/)
  assert.equal((await (await fetch(url)).json()).status, 'payment_confirmed')

  const notify = () => post(base + '/api/orders/card/notify', { type: 'Transaction.Paid', data: { paymentId: start.paymentId } })
  assert.equal((await notify()).status, 200)
  assert.equal((await notify()).status, 200)
  assert.equal((await post(url + '/card/verify')).status, 409)
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(smtp.messages.map(decodeSmtpMessage).filter(mail => mail.subject.includes('주문 접수가 완료되었습니다')).length, 1)

  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders
    .find(item => item.number === receipt.number)
  const detail = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  assert.equal(detail.events.filter(event => event.kind === 'payment_mail').length, 1)
  assert.ok(detail.events.some(event => event.kind === 'mail' && event.detail === 'sent'))
  const db = new DatabaseSync(join(directory, 'invitations.sqlite'))
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_events WHERE kind='payment_mail'").get().n, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_events WHERE kind='status'").get().n, 1)
  } finally { db.close() }
})

test('repeated card confirmation does not send a second order-received email', async t => {
  const smtp = await startSmtp(t)
  const { base, receipt, url, post, start } = await paidCardOrder(t, {
    ORDER_SMTP_HOST: '127.0.0.1',
    ORDER_SMTP_PORT: String(smtp.port),
    ORDER_SMTP_USER: 'mailer',
    ORDER_SMTP_PASS: 'secret',
    ORDER_MAIL_FROM: 'studio@example.com',
  })
  const notify = () => post(base + '/api/orders/card/notify', { type: 'Transaction.Paid', data: { paymentId: start.paymentId } })
  await Promise.all([notify(), post(url + '/card/verify'), notify()])
  await waitUntil(() => smtp.messages.map(decodeSmtpMessage).some(mail => mail.subject.includes('주문 접수가 완료되었습니다')))
  assert.equal((await notify()).status, 200)
  await new Promise(resolve => setTimeout(resolve, 200))
  const received = smtp.messages.map(decodeSmtpMessage).filter(mail => mail.subject.includes('주문 접수가 완료되었습니다'))
  assert.equal(received.length, 1)
  assert.equal(received[0].to, 'guest@example.com')
  assert.equal((await (await fetch(url)).json()).status, 'payment_confirmed')
  assert.match(receipt.number, /^MD\d{6}-[A-Z2-9]{4}$/)
})

test('card payment stays confirmed when mail is unconfigured or SMTP fails', async t => {
  const unconfigured = await paidCardOrder(t, {
    ORDER_SMTP_HOST: undefined, ORDER_SMTP_PORT: undefined, ORDER_SMTP_USER: undefined,
    ORDER_SMTP_PASS: undefined, ORDER_MAIL_FROM: undefined,
  })
  assert.equal((await unconfigured.post(unconfigured.url + '/card/verify')).status, 200)
  assert.equal((await (await fetch(unconfigured.url)).json()).status, 'payment_confirmed')
  const open = new DatabaseSync(join(unconfigured.directory, 'invitations.sqlite'))
  try {
    assert.equal(open.prepare("SELECT status FROM orders").get().status, 'payment_confirmed')
    assert.equal(open.prepare("SELECT COUNT(*) AS n FROM order_events WHERE kind='payment_mail'").get().n, 1)
    assert.equal(open.prepare("SELECT COUNT(*) AS n FROM order_events WHERE kind='mail'").get().n, 0)
  } finally { open.close() }

  const smtp = await startSmtp(t, { fail: true })
  const failed = await paidCardOrder(t, {
    ORDER_SMTP_HOST: '127.0.0.1',
    ORDER_SMTP_PORT: String(smtp.port),
    ORDER_SMTP_USER: 'mailer',
    ORDER_SMTP_PASS: 'secret',
    ORDER_MAIL_FROM: 'studio@example.com',
  })
  assert.equal((await failed.post(failed.url + '/card/verify')).status, 200)
  assert.equal((await (await fetch(failed.url)).json()).status, 'payment_confirmed')
  const order = (await (await fetch(failed.base + '/api/admin/orders', { headers: failed.auth })).json()).orders
    .find(item => item.number === failed.receipt.number)
  await waitUntil(async () => {
    const detail = await (await fetch(failed.base + '/api/admin/orders/' + order.id, { headers: failed.auth })).json()
    return detail.events.some(event => event.kind === 'mail' && String(event.detail).includes('"ok":false'))
  })
  const detail = await (await fetch(failed.base + '/api/admin/orders/' + order.id, { headers: failed.auth })).json()
  assert.equal(detail.status, 'payment_confirmed')
  assert.ok(detail.events.some(event => event.kind === 'payment_mail'))
  assert.ok(detail.events.some(event => event.kind === 'mail' && String(event.detail).includes('"ok":false')))
  assert.equal(smtp.messages.length, 0)
})

test('unset price env vars default every theme to 8900', async t => {
  const { base } = await listen(t, {
    ORDER_PRICE_KRW: undefined,
    ORDER_PRICE_STORYBOOK_KRW: undefined,
    ORDER_PRICE_THEATER_KRW: undefined,
    ORDER_PRICE_POPUP_KRW: undefined,
  })
  const info = await (await fetch(base + '/api/order-info')).json()
  assert.equal(info.priceKrw, 8900)
  assert.equal(info.priceLabel, '8,900원')
  assert.equal(info.themePrices.storybook.priceKrw, 8900)
  assert.equal(info.themePrices.theater.priceKrw, 8900)
  assert.equal(info.themePrices.popup.priceKrw, 8900)
  assert.equal(info.themePrices.storybook.priceLabel, '8,900원')
  assert.equal(info.themePrices.theater.priceLabel, '8,900원')
  assert.equal(info.themePrices.popup.priceLabel, '8,900원')
  const created = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ theme: 'popup' }) })
  const receipt = await created.json()
  assert.equal(created.status, 201)
  assert.equal(receipt.amount, 8900)
  assert.equal(receipt.priceLabel, '8,900원')
  assert.equal(receipt.bank.name, '테스트은행')
  assert.equal(receipt.bank.account, '000-0000-0000')
  assert.equal(receipt.bank.holder, '무비데이')
})

test('card checkout stays off unless CARD_PAYMENT_ENABLED is true', async t => {
  const { base } = await listen(t, {
    PORTONE_MODE: 'LIVE', PORTONE_LIVE_STORE_ID: 'store-1', PORTONE_LIVE_CHANNEL_KEY: 'live',
    PORTONE_LIVE_API_SECRET: 'private-secret',
  })
  const info = await (await fetch(base + '/api/order-info')).json()
  assert.equal(info.cardMode, null)
  assert.equal(info.cardPaymentEnabled, false)
  const blocked = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ paymentMethod: 'card' }) })
  assert.equal(blocked.status, 409)
  const created = await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })
  const receipt = await created.json()
  assert.equal(created.status, 201)
  assert.equal(receipt.bank.configured, true)
  const status = await (await fetch(base + '/api/orders/access/' + receipt.statusPath.split('/').at(-1))).json()
  assert.equal(status.card, false)
  assert.equal(status.cardPaymentEnabled, false)
  assert.equal(status.bank.account, '000-0000-0000')
  const start = await fetch(base + '/api/orders/card/start', { method: 'POST', body: JSON.stringify({ design: 'ivory' }) })
  assert.equal(start.status, 503)
})
