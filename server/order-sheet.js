import { createSign } from 'node:crypto'
import { statusLabel } from '../src/order-shared.js'

// The Gmail refresh token in this app has gmail.send and userinfo.email.
// Sheets is a different API, so writes use a service account the owner shares the
// spreadsheet with. An empty ORDER_SHEET_ID disables every write.

const timeoutMsDefault = 10_000
const tokenUrl = 'https://oauth2.googleapis.com/token'
const sheetsScope = 'https://www.googleapis.com/auth/spreadsheets'

export const orderSheetTab = '주문'
export const orderProductLabel = '모바일 청첩장'
export const orderSheetHeaders = [
  '주문번호',
  '접수일시(KST)',
  '신랑 이름',
  '신부 이름',
  '연락처',
  '이메일',
  '예식 일시',
  '예식장',
  '상품/옵션',
  '금액',
  '주문자 이름',
  '상태',
  '입금확인 일시',
  '관리 링크',
  '청첩장 링크',
  '메모',
]

const lastColumn = columnLetter(orderSheetHeaders.length)
const runtime = {
  fetchImpl: null,
  getAccessToken: null,
  timeoutMs: timeoutMsDefault,
}
let tokenCache = { email: '', token: '', expiresAt: 0 }
let chain = Promise.resolve()

export function orderSheetTimeoutMs() {
  return runtime.timeoutMs
}

export function orderSheetEnabled(env = process.env) {
  return Boolean(String(env.ORDER_SHEET_ID || '').trim())
}

export function normalizeSheetId(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const fromUrl = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(raw)
  const id = fromUrl ? fromUrl[1] : raw
  return /^[a-zA-Z0-9-_]+$/.test(id) ? id : ''
}

export function orderSheetEnvPresence(env = process.env) {
  return {
    ORDER_SHEET_ID: Boolean(String(env.ORDER_SHEET_ID || '').trim()),
    ORDER_SHEET_SERVICE_ACCOUNT: Boolean(String(env.ORDER_SHEET_SERVICE_ACCOUNT || '').trim()),
  }
}

export function readServiceAccount(env = process.env) {
  const raw = String(env.ORDER_SHEET_SERVICE_ACCOUNT || '').trim()
  if (!raw) return null
  let text = raw
  if (!raw.startsWith('{')) {
    try {
      text = Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8')
    } catch {
      return null
    }
  }
  try {
    const parsed = JSON.parse(text)
    const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email : ''
    const privateKey = typeof parsed.private_key === 'string' ? parsed.private_key : ''
    if (parsed.type !== 'service_account' || !clientEmail.includes('@') || !privateKey.includes('PRIVATE KEY')) return null
    return { clientEmail, privateKey }
  } catch {
    return null
  }
}

export function logOrderSheetEnv() {
  const presence = orderSheetEnvPresence()
  console.log('주문 시트 환경변수 설정 여부 ' + JSON.stringify(presence))
  if (presence.ORDER_SHEET_ID && presence.ORDER_SHEET_SERVICE_ACCOUNT && !readServiceAccount()) {
    console.error('주문 시트 서비스 계정 JSON을 읽지 못했습니다.')
  }
}

export function sheetText(value) {
  const text = String(value ?? '')
  return /^[=+\-@]/.test(text) ? "'" + text : text
}

export function formatSheetTime(value) {
  if (value === null || value === undefined || value === '') return ''
  const numeric = typeof value === 'number' || /^\d+$/.test(String(value))
  const date = numeric ? new Date(Number(value)) : new Date(String(value))
  if (Number.isNaN(date.getTime())) return sheetText(value)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date).filter(part => part.type !== 'literal').map(part => [part.type, part.value]))
  const hour = parts.hour === '24' ? '00' : parts.hour
  return parts.year + '-' + parts.month + '-' + parts.day + ' ' + hour + ':' + parts.minute
}

function columnLetter(index) {
  let n = index
  let letters = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    letters = String.fromCharCode(65 + rem) + letters
    n = Math.floor((n - 1) / 26)
  }
  return letters
}

function hyperlink(url, label) {
  const target = String(url || '').trim()
  if (!target) return ''
  const quote = value => String(value).replace(/"/g, '""')
  return '=HYPERLINK("' + quote(target) + '","' + quote(label) + '")'
}

function amount(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

export function buildOrderSheetRow(order) {
  const when = [order.weddingDate, order.weddingTime].map(part => String(part || '').trim()).filter(Boolean).join(' ')
  const venue = [order.venue, order.hall].map(part => String(part || '').trim()).filter(Boolean).join(' ')
  return [
    sheetText(order.number),
    formatSheetTime(order.createdAt),
    sheetText(order.groom),
    sheetText(order.bride),
    sheetText(order.phone),
    sheetText(order.email),
    sheetText(when),
    sheetText(venue),
    orderProductLabel,
    amount(order.amount),
    sheetText(order.ordererName),
    sheetText(statusLabel(order.status)),
    order.paymentConfirmedAt ? formatSheetTime(order.paymentConfirmedAt) : '',
    hyperlink(order.adminUrl, '관리'),
    hyperlink(order.invitationUrl, '청첩장'),
    sheetText(order.note),
  ]
}

export function sheetLogText(value, secrets = []) {
  let text = String(value ?? '')
  text = text.replace(/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g, '[redacted]')
  text = text.replace(/\s+/g, ' ').trim()
  if (text.includes('PRIVATE KEY') || text.includes('private_key')) return '[redacted]'
  for (const secret of secrets) {
    const trimmed = String(secret || '').trim()
    if (trimmed.length >= 12) text = text.split(trimmed).join('[redacted]')
  }
  return text.slice(0, 300)
}

function logSheetFailure(number, error) {
  const account = readServiceAccount()
  const secrets = [account?.privateKey, process.env.ORDER_SHEET_SERVICE_ACCOUNT].filter(Boolean)
  const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError' || error?.code === 'ABORT_ERR'
  const detail = timedOut ? '시간 초과' : (error?.message || error)
  console.error('주문 시트 기록 실패 ' + (number || '') + ': ' + sheetLogText(detail, secrets))
}

function publicSheetError(error) {
  const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError' || error?.code === 'ABORT_ERR'
  if (timedOut) return '주문 시트 응답이 시간 안에 오지 않았습니다.'
  if (error?.status === 403 || error?.status === 404) return '주문 시트에 접근하지 못했습니다. 공유와 시트 ID를 확인해 주세요.'
  if (error?.status === 400) return '주문 시트의 주문 탭을 찾지 못했습니다. 탭 이름이 주문인지 확인해 주세요.'
  return '주문 시트를 갱신하지 못했습니다.'
}

function enqueue(task) {
  const run = chain.then(task, task)
  chain = run.then(() => {}, () => {})
  return run
}

async function sheetFetch(url, options) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), runtime.timeoutMs)
  try {
    const fetchImpl = runtime.fetchImpl || globalThis.fetch
    return await fetchImpl(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function signServiceAccountJwt(account) {
  const now = Math.floor(Date.now() / 1000)
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const claim = Buffer.from(JSON.stringify({
    iss: account.clientEmail,
    scope: sheetsScope,
    aud: tokenUrl,
    iat: now,
    exp: now + 3600,
  })).toString('base64url')
  try {
    const signer = createSign('RSA-SHA256')
    signer.update(header + '.' + claim)
    signer.end()
    const signature = signer.sign(account.privateKey).toString('base64url')
    return header + '.' + claim + '.' + signature
  } catch {
    throw new Error('서비스 계정 키로 서명하지 못했습니다.')
  }
}

async function accessToken() {
  if (typeof runtime.getAccessToken === 'function') return runtime.getAccessToken()
  const account = readServiceAccount()
  if (!account) throw new Error('주문 시트 서비스 계정을 읽지 못했습니다.')
  if (tokenCache.token && tokenCache.email === account.clientEmail && Date.now() < tokenCache.expiresAt - 60_000) {
    return tokenCache.token
  }
  const response = await sheetFetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: signServiceAccountJwt(account),
    }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !data.access_token) {
    const code = typeof data.error === 'string' ? data.error.slice(0, 40) : ''
    throw new Error('액세스 토큰을 받지 못했습니다. HTTP ' + response.status + (code ? ' ' + code : ''))
  }
  tokenCache = {
    email: account.clientEmail,
    token: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
  }
  return data.access_token
}

function valuesUrl(sheetId, range, suffix = '') {
  return 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId) + '/values/' + encodeURIComponent(range) + suffix
}

async function sheetsRequest(token, url, options = {}) {
  const response = await sheetFetch(url, {
    method: options.method || 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body,
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    const error = new Error('HTTP ' + response.status + ' ' + sheetLogText(detail))
    error.status = response.status
    throw error
  }
  return response.json().catch(() => ({}))
}

function requireSheetId() {
  const id = normalizeSheetId(process.env.ORDER_SHEET_ID)
  if (!id) throw new Error('ORDER_SHEET_ID 형식을 확인해 주세요.')
  return id
}

async function readColumn(sheetId, token, allowCreate) {
  const url = valuesUrl(sheetId, orderSheetTab + '!A:A')
  try {
    return await sheetsRequest(token, url, { method: 'GET' })
  } catch (error) {
    if (!allowCreate || error.status !== 400) throw error
    await sheetsRequest(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId) + ':batchUpdate', {
      method: 'POST',
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: orderSheetTab } } }] }),
    })
    return sheetsRequest(token, url, { method: 'GET' })
  }
}

async function writeRows(orders) {
  const sheetId = requireSheetId()
  const token = await accessToken()
  const listed = await readColumn(sheetId, token, true)
  let rows = Array.isArray(listed.values) ? listed.values : []
  if (!String(rows[0]?.[0] ?? '')) {
    await sheetsRequest(token, valuesUrl(sheetId, orderSheetTab + '!A1:' + lastColumn + '1', '?valueInputOption=RAW'), {
      method: 'PUT',
      body: JSON.stringify({ values: [orderSheetHeaders] }),
    })
    rows = [orderSheetHeaders, ...rows.slice(1)]
  }
  const found = new Map()
  rows.forEach((row, index) => {
    const number = String(row?.[0] ?? '').trim()
    if (!number || number === orderSheetHeaders[0]) return
    if (!found.has(number)) found.set(number, index + 1)
  })
  const updates = []
  const appends = []
  for (const order of orders) {
    const values = buildOrderSheetRow(order)
    if (values.length !== orderSheetHeaders.length) throw new Error('주문 시트 열 수가 맞지 않습니다.')
    const rowNumber = found.get(String(order.number).trim())
    if (rowNumber) updates.push({ rowNumber, values })
    else appends.push(values)
  }
  if (updates.length) {
    await sheetsRequest(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId) + '/values:batchUpdate', {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: updates.map(item => ({
          range: orderSheetTab + '!A' + item.rowNumber + ':' + lastColumn + item.rowNumber,
          values: [item.values],
        })),
      }),
    })
  }
  if (appends.length) {
    await sheetsRequest(token, valuesUrl(sheetId, orderSheetTab + '!A:' + lastColumn, ':append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS'), {
      method: 'POST',
      body: JSON.stringify({ values: appends }),
    })
  }
  return { updated: updates.length, appended: appends.length }
}

export function recordOrderOnSheet(order) {
  if (!orderSheetEnabled() || !order?.number) return
  enqueue(async () => {
    try {
      await writeRows([order])
    } catch (error) {
      logSheetFailure(order.number, error)
    }
  })
}

export function backfillOrderSheet(orders) {
  const list = Array.isArray(orders) ? orders.filter(order => order?.number) : []
  if (!orderSheetEnabled()) {
    return Promise.resolve({ ok: false, error: '주문 시트가 설정되지 않았습니다.', updated: 0, appended: 0, total: list.length })
  }
  return enqueue(async () => {
    try {
      const result = await writeRows(list)
      return { ok: true, error: '', total: list.length, ...result }
    } catch (error) {
      logSheetFailure('backfill', error)
      return { ok: false, error: publicSheetError(error), updated: 0, appended: 0, total: list.length }
    }
  })
}

export function configureOrderSheetForTests(overrides = {}) {
  if (overrides.fetchImpl !== undefined) runtime.fetchImpl = overrides.fetchImpl
  if (overrides.getAccessToken !== undefined) runtime.getAccessToken = overrides.getAccessToken
  if (overrides.timeoutMs !== undefined) runtime.timeoutMs = overrides.timeoutMs
}

export function resetOrderSheetForTests() {
  runtime.fetchImpl = null
  runtime.getAccessToken = null
  runtime.timeoutMs = timeoutMsDefault
  tokenCache = { email: '', token: '', expiresAt: 0 }
  chain = Promise.resolve()
}

export function flushOrderSheetForTests() {
  return chain
}
