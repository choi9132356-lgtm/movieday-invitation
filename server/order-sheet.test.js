import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { consentVersion } from '../src/order-shared.js'
import { invitationRoutes } from './invitations.js'
import { resetOrderLimits } from './orders.js'
import {
  backfillOrderSheet, buildOrderSheetRow, configureOrderSheetForTests, flushOrderSheetForTests,
  formatSheetTime, logOrderSheetEnv, normalizeSheetId, orderProductLabel, orderSheetEnabled,
  orderSheetHeaders, orderSheetTimeoutMs, readServiceAccount, recordOrderOnSheet, resetOrderSheetForTests,
  sheetLogText, sheetText,
} from './order-sheet.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)

function profile(name) {
  return { name, job: '디자이너', hobbies: ['등산', '영화'], traits: '조용하지만 웃음이 많아요.\n약속을 잘 지켜요.' }
}

function orderDetails(extra = {}) {
  return {
    profiles: { groom: profile('김민준'), bride: profile('이서연') },
    date: '2027-05-22', time: '14:00', venue: '메이 가든', hall: '2층',
    address: '서울특별시 중구 세종대로 110', ordererName: '김 주문',
    email: 'Guest@Example.com', phone: '010-1234-5678', greeting: '',
    subway: '', bus: '', parking: '', meal: '',
    accounts: { groom: { bank: '테스트은행', holder: '김민준', number: '000-0000-0001' } },
    consents: { terms: true, privacy: true, refund: true, version: consentVersion },
    ...extra,
  }
}

function orderForm() {
  const form = new FormData()
  form.set('details', JSON.stringify(orderDetails()))
  form.append('couplePhoto', new File([jpeg], 'couple.jpg', { type: 'image/jpeg' }))
  form.append('groomFaces', new File([jpeg], 'groom.jpg', { type: 'image/jpeg' }))
  form.append('brideFaces', new File([jpeg], 'bride.jpg', { type: 'image/jpeg' }))
  return form
}

function sheetDouble() {
  const calls = []
  let column = []
  let failGet = 0
  const fetchImpl = async (url, options = {}) => {
    const method = options.method || 'GET'
    const address = String(url)
    const type = options.headers?.['Content-Type'] || ''
    const body = options.body && type.includes('json') ? JSON.parse(options.body) : null
    calls.push({ method, address, body, authorization: options.headers?.Authorization || '' })
    if (method === 'GET' && failGet > 0) {
      failGet -= 1
      return new Response('Unable to parse range: 주문!A:A', { status: 400 })
    }
    if (method === 'GET') return Response.json({ values: column.map(row => [row[0]]) })
    if (address.includes('/values:batchUpdate')) {
      for (const item of body.data) {
        const rowNumber = Number(/![A-Z]+(\d+):/.exec(item.range)[1])
        column[rowNumber - 1] = item.values[0]
      }
      return Response.json({})
    }
    if (address.endsWith(':batchUpdate')) return Response.json({})
    if (method === 'PUT') {
      column[0] = body.values[0]
      return Response.json({})
    }
    if (address.includes(':append')) {
      column.push(...body.values)
      return Response.json({})
    }
    return new Response('unexpected', { status: 500 })
  }
  return {
    calls,
    fetchImpl,
    rows: () => column,
    clear() { column = [] },
    failNextGet() { failGet += 1 },
  }
}

function useSheet(env, sheet, overrides = {}) {
  process.env.ORDER_SHEET_ID = env.id || ''
  if (env.account === undefined) delete process.env.ORDER_SHEET_SERVICE_ACCOUNT
  else process.env.ORDER_SHEET_SERVICE_ACCOUNT = env.account
  configureOrderSheetForTests({
    fetchImpl: sheet?.fetchImpl,
    getAccessToken: overrides.getAccessToken === undefined ? (sheet ? async () => 'sheet-token' : null) : overrides.getAccessToken,
    timeoutMs: overrides.timeoutMs,
  })
}

test('order sheet rows, updates, and a non-blocking order create', async t => {
  const previous = {
    id: process.env.ORDER_SHEET_ID,
    account: process.env.ORDER_SHEET_SERVICE_ACCOUNT,
  }
  const logged = []
  const originalError = console.error
  const originalLog = console.log
  console.error = (...args) => { logged.push(args.map(item => String(item)).join(' ')) }
  console.log = (...args) => { logged.push(args.map(item => String(item)).join(' ')) }
  t.after(() => {
    console.error = originalError
    console.log = originalLog
    if (previous.id === undefined) delete process.env.ORDER_SHEET_ID
    else process.env.ORDER_SHEET_ID = previous.id
    if (previous.account === undefined) delete process.env.ORDER_SHEET_SERVICE_ACCOUNT
    else process.env.ORDER_SHEET_SERVICE_ACCOUNT = previous.account
    resetOrderSheetForTests()
  })

  assert.equal(orderSheetTimeoutMs(), 10_000)
  assert.equal(orderSheetHeaders.length, 16)
  assert.equal(orderSheetHeaders[0], '주문번호')
  assert.equal(orderSheetHeaders[10], '주문자 이름')
  assert.equal(orderSheetHeaders[11], '상태')
  assert.equal(orderSheetHeaders.at(-1), '메모')
  assert.equal(normalizeSheetId(' https://docs.google.com/spreadsheets/d/abc-DEF_123/edit#gid=0 '), 'abc-DEF_123')
  assert.equal(normalizeSheetId(''), '')
  assert.equal(normalizeSheetId('not an id'), '')
  assert.equal(orderSheetEnabled({ ORDER_SHEET_ID: '  ' }), false)
  assert.equal(sheetText('=김'), "'=김")
  assert.equal(sheetText('+8210'), "'+8210")
  assert.equal(sheetText('@메모'), "'@메모")
  assert.equal(sheetText('-이름'), "'-이름")
  assert.equal(formatSheetTime(Date.UTC(2026, 11, 8, 15, 5)), '2026-12-09 00:05')
  assert.equal(formatSheetTime('2026-12-06T21:05:11+09:00'), '2026-12-06 21:05')

  const row = buildOrderSheetRow({
    number: 'MD261209-ABC234',
    createdAt: Date.UTC(2026, 11, 8, 23, 22),
    groom: '=김민준',
    bride: '이서연',
    phone: '+821012345678',
    email: 'guest@example.com',
    weddingDate: '2027-05-22',
    weddingTime: '14:00',
    venue: '메이 가든',
    hall: '2층',
    amount: 10000,
    ordererName: '-김 주문',
    status: 'cancelled',
    paymentConfirmedAt: Date.UTC(2026, 11, 9, 1, 0),
    adminUrl: 'https://invite.movieday.co.kr/admin/orders?order=abc',
    invitationUrl: 'https://invite.movieday.co.kr/w/inv',
    note: '@깨진 파일',
  })
  assert.equal(row.length, 16)
  assert.equal(row[0], 'MD261209-ABC234')
  assert.equal(row[1], '2026-12-09 08:22')
  assert.equal(row[2], "'=김민준")
  assert.equal(row[4], "'+821012345678")
  assert.equal(row[6], '2027-05-22 14:00')
  assert.equal(row[7], '메이 가든 2층')
  assert.equal(row[8], orderProductLabel)
  assert.equal(row[9], 10000)
  assert.equal(typeof row[9], 'number')
  assert.equal(row[10], "'-김 주문")
  assert.equal(row[11], '취소')
  assert.equal(row[12], '2026-12-09 10:00')
  assert.equal(row[13], '=HYPERLINK("https://invite.movieday.co.kr/admin/orders?order=abc","관리")')
  assert.equal(row[14], '=HYPERLINK("https://invite.movieday.co.kr/w/inv","청첩장")')
  assert.equal(row[15], "'@깨진 파일")
  assert.equal(buildOrderSheetRow({ number: 'MD1', status: 'awaiting_payment', amount: 10000 }).at(11), '입금대기')
  assert.equal(buildOrderSheetRow({ number: 'MD1', status: 'awaiting_payment', invitationUrl: '' }).at(14), '')

  const marker = 'SECRETLINE-DO-NOT-LOG'
  const pemBlock = '-----BEGIN PRIVATE KEY-----\n' + marker + '\n-----END PRIVATE KEY-----'
  assert.equal(sheetLogText('HTTP 500 ' + pemBlock).includes(marker), false)
  assert.equal(readServiceAccount({ ORDER_SHEET_SERVICE_ACCOUNT: '' }), null)
  assert.equal(readServiceAccount({ ORDER_SHEET_SERVICE_ACCOUNT: '{not json' }), null)
  const account = {
    type: 'service_account',
    client_email: 'sheet-writer@example.iam.gserviceaccount.com',
    private_key: pemBlock,
  }
  const encoded = Buffer.from(JSON.stringify(account), 'utf8').toString('base64')
  assert.equal(readServiceAccount({ ORDER_SHEET_SERVICE_ACCOUNT: encoded.match(/.{1,40}/g).join('\n') }).clientEmail, account.client_email)
  process.env.ORDER_SHEET_ID = 'sheet-id'
  process.env.ORDER_SHEET_SERVICE_ACCOUNT = marker + '-not-json'
  logOrderSheetEnv()
  assert.match(logged.at(-1), /서비스 계정 JSON을 읽지 못했습니다/)
  assert.equal(logged.join('\n').includes(marker), false)

  const sheet = sheetDouble()
  useSheet({ id: '' }, sheet)
  let fetches = 0
  configureOrderSheetForTests({
    fetchImpl: async () => { fetches += 1; return new Response('no', { status: 500 }) },
    getAccessToken: async () => 'sheet-token',
  })
  recordOrderOnSheet({ number: 'MD1', createdAt: Date.now(), status: 'awaiting_payment', amount: 1 })
  const skipped = await backfillOrderSheet([{ number: 'MD1', createdAt: Date.now(), status: 'awaiting_payment', amount: 1 }])
  await flushOrderSheetForTests()
  assert.equal(fetches, 0)
  assert.equal(skipped.ok, false)
  assert.match(skipped.error, /설정되지 않았습니다/)

  useSheet({ id: 'sheet id with spaces' }, sheet)
  const badId = await backfillOrderSheet([{ number: 'MD1', createdAt: Date.now(), status: 'awaiting_payment', amount: 1 }])
  assert.equal(badId.ok, false)
  assert.equal(badId.error, '주문 시트를 갱신하지 못했습니다.')
  assert.equal(sheet.calls.length, 0)
  assert.equal(logged.some(line => line.includes('ORDER_SHEET_ID 형식')), true)
  assert.equal(logged.some(line => line.includes('sheet id with spaces')), false)

  sheet.calls.length = 0
  sheet.failNextGet()
  useSheet({ id: 'sheetId123' }, sheet)
  const sample = {
    number: 'MD261209-ABC234',
    createdAt: Date.UTC(2026, 11, 8, 23, 22),
    groom: '김민준',
    bride: '이서연',
    phone: '010-1234-5678',
    email: 'guest@example.com',
    weddingDate: '2027-05-22',
    weddingTime: '14:00',
    venue: '메이 가든',
    hall: '',
    amount: 10000,
    ordererName: '김주문',
    status: 'awaiting_payment',
    adminUrl: 'http://127.0.0.1/admin/orders?order=1',
    invitationUrl: '',
    note: '',
  }
  const other = { ...sample, number: 'MD261209-ZZZZZZ', bride: '박서연', status: 'completed' }
  recordOrderOnSheet(sample)
  await flushOrderSheetForTests()
  assert.equal(sheet.calls.some(call => call.address.endsWith(':batchUpdate')), true)
  assert.equal(decodeURIComponent(sheet.calls.find(call => call.method === 'GET').address).includes('주문!A:A'), true)
  assert.equal(sheet.rows()[0][0], '주문번호')
  assert.equal(sheet.rows()[1][0], sample.number)
  assert.equal(sheet.rows()[1][11], '입금대기')
  const before = sheet.rows().length
  recordOrderOnSheet({ ...sample, status: 'payment_confirmed', note: '김주문 입금', paymentConfirmedAt: Date.UTC(2026, 11, 9, 1, 0) })
  await flushOrderSheetForTests()
  assert.equal(sheet.rows().length, before)
  assert.equal(sheet.rows()[1][11], '입금확인')
  assert.equal(sheet.rows()[1][12], '2026-12-09 10:00')
  assert.equal(sheet.rows()[1][15], '김주문 입금')
  assert.equal(sheet.calls.at(-1).address.includes('/values:batchUpdate'), true)
  assert.equal(sheet.calls.at(-1).authorization, 'Bearer sheet-token')
  const filled = await backfillOrderSheet([
    { ...sample, status: 'cancelled', note: '고객 취소' },
    other,
  ])
  assert.equal(filled.ok, true)
  assert.equal(filled.updated, 1)
  assert.equal(filled.appended, 1)
  assert.equal(filled.total, 2)
  assert.equal(sheet.rows().filter(item => item[0] === sample.number).length, 1)
  assert.equal(sheet.rows().find(item => item[0] === sample.number)[11], '취소')
  assert.equal(sheet.rows().some(item => item[0] === other.number && item[11] === '완료'), true)

  const blocked = await backfillOrderSheet([sample])
  assert.equal(blocked.ok, true)
  configureOrderSheetForTests({
    fetchImpl: async () => new Response('forbidden ' + pemBlock, { status: 403 }),
    getAccessToken: async () => 'sheet-token',
  })
  const denied = await backfillOrderSheet([sample])
  assert.equal(denied.ok, false)
  assert.match(denied.error, /접근하지 못했습니다/)
  assert.equal(logged.join('\n').includes(marker), false)

  logged.length = 0
  configureOrderSheetForTests({
    timeoutMs: 30,
    getAccessToken: async () => 'sheet-token',
    fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
      const fail = () => {
        const error = new Error('The operation was aborted')
        error.name = 'AbortError'
        reject(error)
      }
      if (options.signal.aborted) fail()
      else options.signal.addEventListener('abort', fail)
    }),
  })
  const started = Date.now()
  recordOrderOnSheet(sample)
  await flushOrderSheetForTests()
  assert.ok(Date.now() - started < 2000)
  assert.match(logged.join('\n'), /시간 초과/)
  assert.equal(logged.join('\n').includes('sheet-token'), false)

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const signingKey = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const keyMarker = signingKey.split('\n').find(line => line.length > 40 && !line.startsWith('-'))
  let tokenCalls = 0
  process.env.ORDER_SHEET_SERVICE_ACCOUNT = JSON.stringify({
    type: 'service_account',
    client_email: 'sheet-writer@example.iam.gserviceaccount.com',
    private_key: signingKey,
  })
  configureOrderSheetForTests({
    getAccessToken: null,
    timeoutMs: 10_000,
    fetchImpl: async (url, options = {}) => {
      if (String(url).includes('oauth2.googleapis.com')) {
        tokenCalls += 1
        const assertion = new URLSearchParams(options.body).get('assertion')
        const payload = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString('utf8'))
        assert.equal(payload.iss, 'sheet-writer@example.iam.gserviceaccount.com')
        assert.equal(payload.scope, 'https://www.googleapis.com/auth/spreadsheets')
        assert.equal(payload.aud, 'https://oauth2.googleapis.com/token')
        return Response.json({ access_token: 'issued-token', expires_in: 3600 })
      }
      if ((options.method || 'GET') === 'GET') return new Response(signingKey, { status: 500 })
      return Response.json({})
    },
  })
  logged.length = 0
  const signed = await backfillOrderSheet([sample])
  assert.equal(signed.ok, false)
  assert.equal(tokenCalls, 1)
  assert.equal(logged.join('\n').includes(keyMarker), false)
  assert.equal(logged.join('\n').includes('issued-token'), false)
  await backfillOrderSheet([sample])
  assert.equal(tokenCalls, 1)

  resetOrderLimits()
  delete process.env.ORDER_SHEET_SERVICE_ACCOUNT
  const directory = await mkdtemp(join(tmpdir(), 'movieday-sheet-'))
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
    await rm(directory, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const auth = { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') }
  const live = sheetDouble()
  let releaseGate = () => {}
  let gate = new Promise(resolve => { releaseGate = resolve })
  let sawSheet = false
  process.env.ORDER_SHEET_ID = 'testSheetId123'
  configureOrderSheetForTests({
    getAccessToken: async () => 'sheet-token',
    timeoutMs: 10_000,
    fetchImpl: async (url, options) => {
      sawSheet = true
      if ((options.method || 'GET') === 'GET') await gate
      return live.fetchImpl(url, options)
    },
  })
  const createdAt = Date.now()
  const createdResponse = await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })
  assert.equal(createdResponse.status, 201)
  assert.ok(Date.now() - createdAt < 1500)
  const created = await createdResponse.json()
  assert.equal(sawSheet, true)
  releaseGate()
  await flushOrderSheetForTests()
  const order = (await (await fetch(base + '/api/admin/orders', { headers: auth })).json()).orders.find(item => item.number === created.number)
  assert.equal(live.rows()[1][0], created.number)
  assert.equal(live.rows()[1][2], '김민준')
  assert.equal(live.rows()[1][6], '2027-05-22 14:00')
  assert.equal(live.rows()[1][7], '메이 가든 2층')
  assert.equal(live.rows()[1][8], '모바일 청첩장')
  assert.equal(live.rows()[1][9], 10000)
  assert.equal(live.rows()[1][10], '김 주문')
  assert.equal(live.rows()[1][11], '입금대기')
  assert.match(live.rows()[1][13], new RegExp('=HYPERLINK\\("http://127\\.0\\.0\\.1:\\d+/admin/orders\\?order=' + order.id + '","관리"\\)'))
  assert.equal(live.rows()[1][14], '')

  const confirmed = await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'payment_confirmed', note: '입금 확인' }),
  })
  assert.equal(confirmed.status, 200)
  await flushOrderSheetForTests()
  assert.equal(live.rows().filter(item => item[0] === created.number).length, 1)
  assert.equal(live.rows()[1][11], '입금확인')
  assert.equal(live.rows()[1][15], '입금 확인')
  assert.match(live.rows()[1][12], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)

  for (let index = 0; index < 2; index += 1) {
    const draft = new FormData()
    draft.set('file', new File([jpeg], 'draft-' + index + '.jpg', { type: 'image/jpeg' }))
    const uploaded = await fetch(base + '/api/admin/orders/' + order.id + '/character-drafts', { method: 'POST', headers: auth, body: draft })
    assert.equal(uploaded.status, 200)
  }
  await flushOrderSheetForTests()
  assert.equal(live.rows()[1][11], '시안선택대기')
  const detail = await (await fetch(base + '/api/admin/orders/' + order.id, { headers: auth })).json()
  const draftId = detail.files.find(file => file.role === 'character-draft').id
  const token = detail.statusUrl.split('/order/s/')[1]
  const selected = await fetch(base + '/api/orders/access/' + token + '/select', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draftId }),
  })
  assert.equal(selected.status, 200)
  await flushOrderSheetForTests()
  assert.equal(live.rows()[1][11], '제작중')

  const cancelled = await fetch(base + '/api/admin/orders/' + order.id, {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'cancelled', note: '' }),
  })
  assert.equal(cancelled.status, 200)
  await flushOrderSheetForTests()
  assert.equal(live.rows().filter(item => item[0] === created.number).length, 1)
  assert.equal(live.rows()[1][11], '취소')
  assert.match(live.rows()[1][12], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)

  const callsBeforeFailure = live.calls.length
  configureOrderSheetForTests({
    getAccessToken: async () => 'sheet-token',
    fetchImpl: async () => new Response(pemBlock, { status: 500 }),
  })
  logged.length = 0
  const broken = await fetch(base + '/api/orders', { method: 'POST', body: orderForm() })
  assert.equal(broken.status, 201)
  await flushOrderSheetForTests()
  assert.match(logged.join('\n'), /주문 시트 기록 실패/)
  assert.equal(logged.join('\n').includes(marker), false)
  assert.ok(live.calls.length === callsBeforeFailure)

  configureOrderSheetForTests({ fetchImpl: live.fetchImpl, getAccessToken: async () => 'sheet-token' })
  const quiet = live.calls.length
  delete process.env.ORDER_SHEET_ID
  const disabled = await fetch(base + '/api/admin/orders/sheet-backfill', { method: 'POST', headers: auth })
  const disabledBody = await disabled.json()
  assert.equal(disabled.status, 200)
  assert.equal(disabledBody.ok, false)
  assert.equal(live.calls.length, quiet)

  process.env.ORDER_SHEET_ID = 'testSheetId123'
  configureOrderSheetForTests({ fetchImpl: live.fetchImpl, getAccessToken: async () => 'sheet-token' })
  live.clear()
  const backfill = await fetch(base + '/api/admin/orders/sheet-backfill', { method: 'POST', headers: auth })
  const backfillBody = await backfill.json()
  assert.equal(backfill.status, 200)
  assert.equal(backfillBody.ok, true)
  assert.equal(backfillBody.appended, 2)
  assert.equal(backfillBody.updated, 0)
  assert.equal(live.rows().filter(item => item[0] && item[0] !== '주문번호').length, 2)
  const again = await (await fetch(base + '/api/admin/orders/sheet-backfill', { method: 'POST', headers: auth })).json()
  assert.equal(again.updated, 2)
  assert.equal(again.appended, 0)
  assert.equal(live.rows().filter(item => item[0] && item[0] !== '주문번호').length, 2)

  const anonymous = await fetch(base + '/api/admin/orders/sheet-backfill', { method: 'POST' })
  assert.equal(anonymous.status, 401)
  const foreign = await fetch(base + '/api/admin/orders/sheet-backfill', {
    method: 'POST',
    headers: { ...auth, origin: 'https://evil.example' },
  })
  assert.equal(foreign.status, 403)
})
