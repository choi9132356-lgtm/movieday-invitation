import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { publicOrigin } from '../src/invitation-url.js'

const mailContext = new AsyncLocalStorage()
let fallbackDirectory = process.env.DATA_DIR || '.invitation-data'

const gmailSendScope = 'https://www.googleapis.com/auth/gmail.send'
const userinfoEmailScope = 'https://www.googleapis.com/auth/userinfo.email'
const gmailScopes = gmailSendScope + ' ' + userinfoEmailScope
const userinfoUrl = 'https://www.googleapis.com/oauth2/v2/userinfo'
const stateTtlMs = 10 * 60 * 1000
const defaultSender = 'moviedaystudio@gmail.com'
const studioFromName = '무비데이스튜디오'
const states = new Map()
let accessCache = { token: '', expiresAt: 0 }
let revoked = false

export function useMailDirectory(directory) {
  if (directory) fallbackDirectory = directory
}

export function runWithMailDirectory(directory, fn) {
  return mailContext.run({ directory }, fn)
}

function currentDirectory() {
  return mailContext.getStore()?.directory || fallbackDirectory
}

export function gmailRedirectUri() {
  const base = (process.env.PUBLIC_BASE_URL || publicOrigin).trim().replace(/\/$/, '')
  return base + '/api/admin/gmail/callback'
}

function credentialPath() {
  return join(currentDirectory(), 'gmail.json')
}

function emptyStore() {
  return { clientId: '', clientSecret: '', refreshToken: '', sender: '', disconnected: false }
}

export function readGmailStore() {
  try {
    const data = JSON.parse(readFileSync(credentialPath(), 'utf8'))
    return {
      clientId: typeof data.clientId === 'string' ? data.clientId : '',
      clientSecret: typeof data.clientSecret === 'string' ? data.clientSecret : '',
      refreshToken: typeof data.refreshToken === 'string' ? data.refreshToken : '',
      sender: typeof data.sender === 'string' ? data.sender : '',
      disconnected: Boolean(data.disconnected),
    }
  } catch {
    return emptyStore()
  }
}

function writeGmailStore(data) {
  const path = credentialPath()
  const temporary = path + '.tmp'
  writeFileSync(temporary, JSON.stringify({
    clientId: data.clientId || '',
    clientSecret: data.clientSecret || '',
    refreshToken: data.refreshToken || '',
    sender: data.sender || '',
    disconnected: Boolean(data.disconnected),
  }), { mode: 0o600 })
  chmodSync(temporary, 0o600)
  renameSync(temporary, path)
  chmodSync(path, 0o600)
}

export function gmailCredentials() {
  const file = readGmailStore()
  const envId = (process.env.ORDER_GMAIL_CLIENT_ID || '').trim()
  const envSecret = (process.env.ORDER_GMAIL_CLIENT_SECRET || '').trim()
  const envRefresh = (process.env.ORDER_GMAIL_REFRESH_TOKEN || '').trim()
  const clientId = envId || file.clientId
  const clientSecret = envSecret || file.clientSecret
  const refreshToken = envRefresh || (file.disconnected ? '' : file.refreshToken)
  const disconnected = revoked || (!envRefresh && file.disconnected)
  const sender = file.sender || (process.env.ORDER_MAIL_FROM || '').trim() || defaultSender
  return { clientId, clientSecret, refreshToken, sender, disconnected }
}

export function gmailUsable() {
  const credentials = gmailCredentials()
  return Boolean(credentials.clientId && credentials.clientSecret && credentials.refreshToken && !credentials.disconnected)
}

export function mailTransportName(smtpConfigured) {
  if (gmailUsable()) return 'gmail-api'
  if (smtpConfigured) return 'smtp'
  return 'none'
}

export function mailTransportFlags(smtpConfigured) {
  const name = mailTransportName(smtpConfigured)
  return { 'gmail-api': name === 'gmail-api', smtp: name === 'smtp', none: name === 'none' }
}

function sweepStates(now = Date.now()) {
  for (const [state, expires] of states) if (expires <= now) states.delete(state)
}

export function issueGmailState(now = Date.now()) {
  sweepStates(now)
  const state = randomBytes(24).toString('hex')
  states.set(state, now + stateTtlMs)
  return state
}

export function consumeGmailState(state, now = Date.now()) {
  const expires = states.get(state)
  states.delete(state)
  return Boolean(state && expires && expires > now)
}

export function resetGmailForTests() {
  states.clear()
  accessCache = { token: '', expiresAt: 0 }
  revoked = false
}

function markDisconnected() {
  revoked = true
  accessCache = { token: '', expiresAt: 0 }
  const file = readGmailStore()
  if (!file.clientId && !file.refreshToken) return
  writeGmailStore({ ...file, disconnected: true })
}

function encodeHeader(value) {
  if (/^[\u0000-\u007f]*$/.test(value)) return value
  return '=?UTF-8?B?' + Buffer.from(value, 'utf8').toString('base64') + '?='
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[character]))
}

function mailboxAddress(value) {
  const email = typeof value === 'string' ? value.trim() : ''
  if (!email || email.length > 120 || /[\r\n]/.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return ''
  return email
}

export function senderAddress(from) {
  const value = String(from ?? '').replace(/[\r\n]+/g, '').trim()
  const wrapped = [...value.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)]
  if (wrapped.length) return wrapped[wrapped.length - 1][1]
  return value
}

export function buildRfc2822({ from, to, subject, text }) {
  const boundary = 'movieday_' + randomBytes(8).toString('hex')
  const html = '<!doctype html><meta charset="utf-8"><p>' + escapeHtml(text).replace(/\r?\n/g, '<br>\n') + '</p>'
  const encoded = value => Buffer.from(value, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n')
  const lines = [
    'From: ' + encodeHeader(studioFromName) + ' <' + senderAddress(from) + '>',
    'To: ' + to,
    'Subject: ' + encodeHeader(subject),
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encoded(text).trimEnd(),
    '--' + boundary,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encoded(html).trimEnd(),
    '--' + boundary + '--',
    '',
  ]
  return lines.join('\r\n')
}

export function gmailRawMessage(message) {
  return Buffer.from(buildRfc2822(message), 'utf8').toString('base64url')
}

function gmailHttpError(status, data) {
  const reason = data?.error?.errors?.[0]?.reason || (typeof data?.error === 'string' ? data.error : '')
  const message = data?.error?.message || data?.error_description || ''
  const error = new Error(String(message || reason || '지메일 요청에 실패했습니다.').slice(0, 200))
  error.code = reason === 'invalid_grant' ? 'invalid_grant' : 'GMAIL'
  error.command = 'gmail'
  error.responseCode = status
  error.response = [status, reason, message].filter(Boolean).join(' ').slice(0, 300)
  return error
}

async function gmailFetch(url, options) {
  const response = await fetch(url, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = gmailHttpError(response.status, data)
    if (error.code === 'invalid_grant' || data?.error === 'invalid_grant') {
      error.code = 'invalid_grant'
      markDisconnected()
    }
    throw error
  }
  return data
}

async function accessToken() {
  if (accessCache.token && Date.now() < accessCache.expiresAt - 60_000) return accessCache.token
  const credentials = gmailCredentials()
  const data = await gmailFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: 'refresh_token',
    }),
  })
  accessCache = {
    token: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
  }
  return accessCache.token
}

export async function sendViaGmail({ to, subject, text }) {
  const credentials = gmailCredentials()
  const token = await accessToken()
  const from = senderAddress(credentials.sender || defaultSender)
  await gmailFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: gmailRawMessage({ from, to, subject, text }) }),
  })
}

export function gmailStatus() {
  const credentials = gmailCredentials()
  return {
    clientConfigured: Boolean(credentials.clientId && credentials.clientSecret),
    connected: Boolean(credentials.refreshToken && !credentials.disconnected),
    sender: credentials.sender || '',
  }
}

function htmlPage(res, status, message) {
  const body = '<!doctype html><meta charset="utf-8"><title>메일 연결</title><p>' + escapeHtml(message) + '</p>'
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(body)
}

async function readJson(req) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > 100_000) {
      const error = new Error('파일이 너무 큽니다.')
      error.status = 413
      throw error
    }
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

function clientSuffix(clientId) {
  return clientId.slice(-6)
}

async function connectedMailbox(token) {
  if (!token) return ''
  try {
    const info = await gmailFetch(userinfoUrl, {
      headers: { Authorization: 'Bearer ' + token },
    })
    return mailboxAddress(info?.email)
  } catch (error) {
    console.error('지메일 계정 주소를 읽지 못했습니다.', error.responseCode || '', String(error.message || '').slice(0, 150))
    return ''
  }
}

export function createGmailRoutes({ json, sameSite, transport = () => gmailUsable() ? 'gmail-api' : 'none' }) {
  return async (req, res, path) => {
    try {
      if (req.method === 'GET' && path === '/api/admin/gmail/callback') {
        await callback(req, res)
        return true
      }
      if (!path.startsWith('/api/admin/gmail/')) return false
      if (!sameSite(req)) {
        json(res, 403, { error: '관리자 화면에서 열어 주세요.' })
        return true
      }
      if (req.method === 'POST' && path === '/api/admin/gmail/client') {
        await saveClient(req, res)
        return true
      }
      if (req.method === 'GET' && path === '/api/admin/gmail/connect') {
        connect(req, res)
        return true
      }
      if (req.method === 'GET' && path === '/api/admin/gmail/status') {
        json(res, 200, { ...gmailStatus(), transport: transport() })
        return true
      }
      if (req.method === 'POST' && path === '/api/admin/gmail/test') {
        await sendTest(req, res)
        return true
      }
      return false
    } catch (error) {
      const status = error.status || (error instanceof SyntaxError ? 400 : 500)
      json(res, status, { error: status === 400 ? '클라이언트 파일을 확인해 주세요.' : '메일 연결을 저장하지 못했습니다.' })
      return true
    }
  }

  async function saveClient(req, res) {
    const input = await readJson(req)
    const source = input?.web || input?.installed
    const clientId = typeof source?.client_id === 'string' ? source.client_id.trim() : ''
    const clientSecret = typeof source?.client_secret === 'string' ? source.client_secret.trim() : ''
    if (!clientId || !clientSecret) {
      json(res, 400, { error: 'Google 클라이언트 파일을 확인해 주세요.' })
      return
    }
    const current = readGmailStore()
    writeGmailStore({ ...current, clientId, clientSecret })
    json(res, 200, { ok: true, clientIdSuffix: clientSuffix(clientId) })
  }

  function connect(_req, res) {
    const credentials = gmailCredentials()
    if (!credentials.clientId || !credentials.clientSecret) {
      json(res, 409, { error: '먼저 Google 클라이언트 파일을 저장해 주세요.' })
      return
    }
    const state = issueGmailState()
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.searchParams.set('client_id', credentials.clientId)
    url.searchParams.set('redirect_uri', gmailRedirectUri())
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', gmailScopes)
    url.searchParams.set('access_type', 'offline')
    url.searchParams.set('prompt', 'consent')
    url.searchParams.set('state', state)
    json(res, 200, { authUrl: url.href })
  }

  async function callback(req, res) {
    const url = new URL(req.url, 'http://localhost')
    const code = url.searchParams.get('code') || ''
    const state = url.searchParams.get('state') || ''
    if (!consumeGmailState(state) || !code) {
      htmlPage(res, 400, '메일 연결에 실패했습니다. 관리 화면에서 다시 시도해 주세요.')
      return
    }
    try {
      const credentials = gmailCredentials()
      const data = await gmailFetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          redirect_uri: gmailRedirectUri(),
          grant_type: 'authorization_code',
        }),
      })
      const refreshToken = data.refresh_token || readGmailStore().refreshToken
      if (!refreshToken) {
        htmlPage(res, 400, '메일 연결에 실패했습니다. 관리 화면에서 다시 시도해 주세요.')
        return
      }
      accessCache = {
        token: data.access_token || '',
        expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
      }
      const sender = await connectedMailbox(accessCache.token)
      if (!sender) {
        accessCache = { token: '', expiresAt: 0 }
        htmlPage(res, 400, '메일 연결에 실패했습니다. 관리 화면에서 다시 시도해 주세요.')
        return
      }
      const current = readGmailStore()
      writeGmailStore({
        clientId: current.clientId || credentials.clientId,
        clientSecret: current.clientSecret || credentials.clientSecret,
        refreshToken,
        sender,
        disconnected: false,
      })
      revoked = false
      htmlPage(res, 200, '메일 연결이 완료됐습니다')
    } catch (error) {
      accessCache = { token: '', expiresAt: 0 }
      console.error('지메일 연결에 실패했습니다.', error.responseCode || '', String(error.message || '').slice(0, 150))
      htmlPage(res, 400, '메일 연결에 실패했습니다. 관리 화면에서 다시 시도해 주세요.')
    }
  }

  async function sendTest(req, res) {
    let input
    try {
      input = await readJson(req)
    } catch {
      json(res, 400, { error: '요청 본문을 확인해 주세요.' })
      return
    }
    const to = mailboxAddress(input?.to)
    if (!to) {
      json(res, 400, { error: '받는 이메일 형식을 확인해 주세요.' })
      return
    }
    if (!gmailUsable()) {
      json(res, 409, { error: '지메일이 연결되어 있지 않습니다.' })
      return
    }
    const sender = senderAddress(gmailCredentials().sender || defaultSender)
    try {
      await sendViaGmail({
        to,
        subject: '무비데이스튜디오 발신 테스트',
        text: [
          '무비데이스튜디오 발신 테스트입니다.',
          '이 메일의 보낸 사람이 무비데이스튜디오 <' + sender + '> 인지 확인해 주세요.',
        ].join('\n'),
      })
    } catch (error) {
      console.error('테스트 메일을 보내지 못했습니다.', error.responseCode || '', String(error.message || '').slice(0, 150))
      json(res, 502, { error: '테스트 메일을 보내지 못했습니다.' })
      return
    }
    json(res, 200, { ok: true, sender, to })
  }
}

export function gmailSecretValues() {
  const credentials = gmailCredentials()
  return [credentials.clientSecret, credentials.refreshToken, accessCache.token].filter(value => value && value.length >= 4)
}
