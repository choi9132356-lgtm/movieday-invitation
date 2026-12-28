import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { consentVersion } from '../src/order-shared.js'
import { invitationRoutes } from './invitations.js'
import { resetOrderLimits } from './orders.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)

function orderForm(extra = {}) {
  const form = new FormData()
  form.set('details', JSON.stringify({
    design: 'green',
    profiles: {
      groom: { name: '김민수', job: '디자이너', hobbies: ['영화'], traits: '약속을 잘 지켜요.' },
      bride: { name: '이지혜', job: '기획자', hobbies: ['산책'], traits: '웃음이 많아요.' },
    },
    date: '2026-12-23', time: '11:30', venue: '메이 가든 웨딩홀', hall: '3층 그랜드볼룸',
    address: '서울특별시 중구 세종대로 110', ordererName: '김주문', email: 'guest@example.com', phone: '010-1234-5678',
    greeting: '', subway: '', bus: '', parking: '', meal: '', accounts: {},
    consents: { terms: true, privacy: true, refund: true, version: consentVersion },
    ...extra,
  }))
  form.append('groomFaces', new File([jpeg], 'groom.jpg', { type: 'image/jpeg' }))
  form.append('brideFaces', new File([jpeg], 'bride.jpg', { type: 'image/jpeg' }))
  return form
}

test('popup orders skip drafts and request popup production after payment confirmation', async t => {
  resetOrderLimits()
  const previous = {
    ORDER_BANK_NAME: process.env.ORDER_BANK_NAME,
    ORDER_ACCOUNT_NUMBER: process.env.ORDER_ACCOUNT_NUMBER,
    ORDER_ACCOUNT_HOLDER: process.env.ORDER_ACCOUNT_HOLDER,
    ORDER_PRICE_KRW: process.env.ORDER_PRICE_KRW,
    ORDER_WEBHOOK_URL: process.env.ORDER_WEBHOOK_URL,
    ORDER_WEBHOOK_SECRET: process.env.ORDER_WEBHOOK_SECRET,
  }
  Object.assign(process.env, {
    ORDER_BANK_NAME: '테스트은행', ORDER_ACCOUNT_NUMBER: '000-0000-0000', ORDER_ACCOUNT_HOLDER: '무비데이', ORDER_PRICE_KRW: '10000',
  })
  const hooks = []
  const hook = createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      hooks.push(JSON.parse(Buffer.concat(chunks).toString()))
      res.writeHead(200)
      res.end()
    })
  })
  await new Promise(resolve => hook.listen(0, '127.0.0.1', resolve))
  process.env.ORDER_WEBHOOK_URL = 'http://127.0.0.1:' + hook.address().port + '/hook'
  process.env.ORDER_WEBHOOK_SECRET = 'popup-secret'
  const directory = await mkdtemp(join(tmpdir(), 'movieday-popup-'))
  const route = invitationRoutes({ directory, password: 'test-pass' })
  const server = createServer((req, res) => {
    route(req, res, () => { res.writeHead(404); res.end() }).catch(() => { res.writeHead(500); res.end() })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.close()
    hook.close()
    route.close()
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const auth = { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') }

  const created = await fetch(base + '/api/orders', { method: 'POST', body: orderForm({ theme: 'popup' }) })
  assert.equal(created.status, 201)
  const receipt = await created.json()
  const listed = await (await fetch(base + '/api/admin/orders', { headers: auth })).json()
  const order = listed.orders.find(item => item.number === receipt.number)
  assert.equal(order.theme, 'popup')
  assert.equal(order.themeLabel, '동화책 청첩장')

  const confirmed = await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'payment_confirmed' }),
  })
  assert.equal(confirmed.status, 200)
  assert.equal((await confirmed.json()).status, 'producing')
  const start = Date.now()
  while (!hooks.some(item => item.event === 'popup_production_requested') && Date.now() - start < 3000) {
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const production = hooks.find(item => item.event === 'popup_production_requested')
  assert.equal(production.theme, 'popup')
  assert.equal(production.to, 'producing')
  assert.equal(hooks.some(item => item.event === 'payment_confirmed'), false)
  assert.equal(hooks.some(item => item.event === 'theater_production_requested'), false)

  const draft = new FormData()
  draft.append('file', new File([jpeg], 'draft.jpg', { type: 'image/jpeg' }))
  assert.equal((await fetch(base + '/api/admin/orders/' + order.id + '/character-drafts', {
    method: 'POST', headers: auth, body: draft,
  })).status, 409)
})

test('popup price falls back to the theater price unless ORDER_PRICE_POPUP_KRW is set', async t => {
  resetOrderLimits()
  const previous = {
    ORDER_PRICE_KRW: process.env.ORDER_PRICE_KRW,
    ORDER_PRICE_THEATER_KRW: process.env.ORDER_PRICE_THEATER_KRW,
    ORDER_PRICE_POPUP_KRW: process.env.ORDER_PRICE_POPUP_KRW,
    ORDER_BANK_NAME: process.env.ORDER_BANK_NAME,
    ORDER_ACCOUNT_NUMBER: process.env.ORDER_ACCOUNT_NUMBER,
    ORDER_ACCOUNT_HOLDER: process.env.ORDER_ACCOUNT_HOLDER,
  }
  Object.assign(process.env, {
    ORDER_PRICE_KRW: '10000',
    ORDER_PRICE_THEATER_KRW: '15000',
    ORDER_BANK_NAME: '테스트은행',
    ORDER_ACCOUNT_NUMBER: '000-0000-0000',
    ORDER_ACCOUNT_HOLDER: '무비데이',
  })
  delete process.env.ORDER_PRICE_POPUP_KRW
  const directory = await mkdtemp(join(tmpdir(), 'movieday-popup-price-'))
  const route = invitationRoutes({ directory, password: 'test-pass' })
  const server = createServer((req, res) => {
    route(req, res, () => { res.writeHead(404); res.end() }).catch(() => { res.writeHead(500); res.end() })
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
  const base = 'http://127.0.0.1:' + server.address().port
  const fallback = await (await fetch(base + '/api/order-info')).json()
  assert.equal(fallback.themePrices.theater.priceKrw, 15000)
  assert.equal(fallback.themePrices.popup.priceKrw, 15000)
  const created = await fetch(base + '/api/orders', {
    method: 'POST',
    body: orderForm({ theme: 'popup', amount: 10000 }),
  })
  assert.equal(created.status, 201)
  const receipt = await created.json()
  assert.equal(receipt.amount, 15000)
  assert.equal(receipt.priceLabel, '15,000원')

  process.env.ORDER_PRICE_POPUP_KRW = '18000'
  const priced = await (await fetch(base + '/api/order-info')).json()
  assert.equal(priced.themePrices.popup.priceKrw, 18000)
})

test('popup sample placeholder and admin designation stay separate from theater and storybook', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'movieday-popup-sample-'))
  const route = invitationRoutes({ directory, password: 'test-pass' })
  const server = createServer((req, res) => {
    route(req, res, () => { res.writeHead(404); res.end() }).catch(() => { res.writeHead(500); res.end() })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.close()
    route.close()
    await rm(directory, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const auth = { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') }

  const placeholder = await (await fetch(base + '/api/sample-invitation?theme=popup')).json()
  assert.equal(placeholder.theme, 'popup')
  assert.equal(placeholder.cover, '/popup/hero-popup.jpg')
  assert.equal(placeholder.groom, '김민수')
  const theater = await (await fetch(base + '/api/sample-invitation?theme=theater')).json()
  assert.equal(theater.theme, 'theater')
  assert.notEqual(theater.cover, '/popup/hero-popup.jpg')

  const id = 'b57ce9e7-bf5e-49e6-8f78-93e5405616fc'
  const form = new FormData()
  form.set('details', JSON.stringify({
    theme: 'popup', opening: 'tap', groom: '김민수', bride: '이지혜', date: '2026-12-23', time: '11:30',
    venue: '메이 가든 웨딩홀', hall: '3층 그랜드볼룸', address: '서울특별시 중구 세종대로 110',
    greeting: '', subway: '', bus: '', parking: '', meal: '', accounts: {},
  }))
  form.set('publish', 'true')
  const saved = await fetch(base + '/api/admin/drafts/' + id, { method: 'PUT', headers: auth, body: form })
  assert.equal(saved.status, 200, await saved.clone().text())
  assert.equal((await saved.json()).theme, 'popup')
  assert.equal((await (await fetch(base + '/api/invitations/' + id)).json()).theme, 'popup')

  const designated = await fetch(base + '/api/admin/popup-sample', {
    method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ invitationId: id }),
  })
  assert.equal(designated.status, 200)
  assert.equal((await designated.json()).invitationId, id)
  assert.equal((await (await fetch(base + '/api/admin/popup-sample', { headers: auth })).json()).invitationId, id)
  const sample = await (await fetch(base + '/api/sample-invitation?theme=popup')).json()
  assert.equal(sample.theme, 'popup')
  assert.equal(sample.groom, '김민수')
  assert.equal((await (await fetch(base + '/api/sample-invitation?theme=theater')).json()).theme, 'theater')
})

test('admin draft save keeps a popup theme and ignores other theme values', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'movieday-popup-draft-'))
  const route = invitationRoutes({ directory, password: 'test-pass' })
  const server = createServer((req, res) => {
    route(req, res, () => { res.writeHead(404); res.end() }).catch(() => { res.writeHead(500); res.end() })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.close()
    route.close()
    await rm(directory, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const auth = { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') }
  const id = 'c68df0f8-c06f-40f7-9079-a4f6516727ad'
  const details = {
    groom: '김민수', bride: '이지혜', date: '2026-12-23', time: '11:30',
    venue: '메이 가든 웨딩홀', hall: '3층 그랜드볼룸', address: '서울특별시 중구 세종대로 110',
    greeting: '', subway: '', bus: '', parking: '', meal: '', accounts: {},
  }
  async function save(extra, publish = false) {
    const form = new FormData()
    form.set('details', JSON.stringify({ ...details, ...extra }))
    form.set('publish', String(publish))
    const response = await fetch(base + '/api/admin/drafts/' + id, { method: 'PUT', headers: auth, body: form })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }

  assert.equal((await save({ theme: 'popup' }, true)).theme, 'popup')
  assert.equal((await (await fetch(base + '/api/invitations/' + id)).json()).theme, 'popup')
  assert.equal((await save({})).theme, 'popup')
  assert.equal((await save({ theme: 'book' }, true)).theme, 'popup')
  assert.equal((await (await fetch(base + '/api/invitations/' + id)).json()).theme, 'popup')
  assert.equal((await save({ theme: 'storybook' }, true)).theme, 'storybook')
})
