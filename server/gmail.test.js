import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { invitationRoutes } from './invitations.js'
import {
  consumeGmailState, gmailRawMessage, gmailRedirectUri, issueGmailState, resetGmailForTests, runWithMailDirectory,
} from './gmail.js'
import { sendMail } from './mail.js'

const clientId = '1234567890abcdef'
const clientSecret = 'super-secret-value'
const refreshToken = 'refresh-token-secret-value'
const accessToken = 'ya29-access-secret-value'

function clientFile() {
  return JSON.stringify({ web: { client_id: clientId, client_secret: clientSecret, redirect_uris: [gmailRedirectUri()] } })
}

test('the gmail message is UTF-8 html and text with an encoded Korean from name', () => {
  const subject = '김민준 · 이서연 님의 모바일 청첩장'
  const text = '하객에게 보내실 링크\nhttps://invite.movieday.co.kr/w/abc'
  const raw = Buffer.from(gmailRawMessage({ from: 'moviedaystudio@gmail.com', to: 'guest@example.com', subject, text }), 'base64url').toString('utf8')
  assert.match(raw, /From: =\?UTF-8\?B\?/)
  assert.match(raw, /From: =\?UTF-8\?B\?[^?]*\?= <moviedaystudio@gmail.com>\r\n/)
  const wrapped = Buffer.from(gmailRawMessage({
    from: '무비데이스튜디오 <moviedaystudio@gmail.com>',
    to: 'guest@example.com', subject, text,
  }), 'base64url').toString('utf8')
  assert.match(wrapped, /From: =\?UTF-8\?B\?[^?]*\?= <moviedaystudio@gmail.com>\r\n/)
  assert.equal(wrapped.includes('<<'), false)
  assert.equal(wrapped.includes('<무비데이스튜디오'), false)
  const injected = Buffer.from(gmailRawMessage({
    from: '무비데이스튜디오 <moviedaystudio@gmail.com>\r\nBcc: evil@example.com',
    to: 'guest@example.com', subject, text,
  }), 'base64url').toString('utf8')
  assert.equal(injected.includes('Bcc:'), false)
  assert.match(injected, /<moviedaystudio@gmail.com>\r\n/)
  assert.equal(Buffer.from(raw.match(/From: =\?UTF-8\?B\?([^?]+)\?=/)[1], 'base64').toString('utf8'), '무비데이스튜디오')
  assert.equal(Buffer.from(raw.match(/Subject: =\?UTF-8\?B\?([^?]+)\?=/)[1], 'base64').toString('utf8'), subject)
  assert.match(raw, /multipart\/alternative/)
  const blocks = [...raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/g)]
  assert.equal(blocks.length, 2)
  assert.match(Buffer.from(blocks[0][1].replace(/\s/g, ''), 'base64').toString('utf8'), /하객에게 보내실 링크/)
  assert.match(Buffer.from(blocks[1][1].replace(/\s/g, ''), 'base64').toString('utf8'), /<br>/)
  assert.equal(raw.includes(clientSecret), false)
})

test('oauth state is single use and expires', () => {
  resetGmailForTests()
  const expired = issueGmailState()
  assert.equal(consumeGmailState(expired, Date.now() + 11 * 60 * 1000), false)
  const state = issueGmailState()
  assert.equal(consumeGmailState('not-a-real-state'), false)
  assert.equal(consumeGmailState(state), true)
  assert.equal(consumeGmailState(state), false)
})

test('gmail connect stores secrets only on disk and the callback is not basic-auth', async t => {
  resetGmailForTests()
  const previousBase = process.env.PUBLIC_BASE_URL
  delete process.env.PUBLIC_BASE_URL
  const directory = await mkdtemp(join(tmpdir(), 'gmail-mail-'))
  const route = invitationRoutes({ directory, password: 'test-pass' })
  const server = createServer((req, res) => {
    route(req, res, () => { res.writeHead(404); res.end() }).catch(() => { if (!res.headersSent) { res.writeHead(500); res.end() } })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.close()
    if (previousBase === undefined) delete process.env.PUBLIC_BASE_URL
    else process.env.PUBLIC_BASE_URL = previousBase
    route.close()
    await rm(directory, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const auth = { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') }
  let tokenCalls = 0
  let userinfoCalls = 0
  let userinfoOk = false
  let sendFails = false
  const sent = []
  const previousFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    const address = String(url)
    if (!address.startsWith('https://')) return previousFetch(url, options)
    if (address === 'https://oauth2.googleapis.com/token') {
      tokenCalls += 1
      const params = new URLSearchParams(options.body)
      if (params.get('grant_type') === 'refresh_token') {
        return Response.json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, { status: 400 })
      }
      assert.equal(params.get('redirect_uri'), 'https://invite.movieday.co.kr/api/admin/gmail/callback')
      return Response.json({ access_token: accessToken, expires_in: 3600, refresh_token: refreshToken })
    }
    if (address === 'https://www.googleapis.com/oauth2/v2/userinfo') {
      userinfoCalls += 1
      if (!userinfoOk) return Response.json({ error: { code: 403, message: 'insufficient permissions' } }, { status: 403 })
      return Response.json({ email: 'moviedaystudio@gmail.com', verified_email: true })
    }
    if (address === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') {
      if (sendFails) return Response.json({ error: { message: 'backend error ' + accessToken } }, { status: 500 })
      const raw = Buffer.from(JSON.parse(options.body).raw, 'base64url').toString('utf8')
      sent.push(raw)
      assert.equal(Buffer.from(raw.match(/From: =\?UTF-8\?B\?([^?]+)\?=/)[1], 'base64').toString('utf8'), '무비데이스튜디오')
      assert.match(raw, /<moviedaystudio@gmail.com>\r\n/)
      assert.equal(raw.includes('<<'), false)
      assert.equal(options.headers.Authorization, 'Bearer ' + accessToken)
      return Response.json({ id: 'message-1' })
    }
    throw new Error('unexpected fetch ' + address)
  }
  t.after(() => { globalThis.fetch = previousFetch })

  const unauthenticated = await fetch(base + '/api/admin/gmail/client', { method: 'POST', body: clientFile() })
  assert.equal(unauthenticated.status, 401)
  const saved = await (await fetch(base + '/api/admin/gmail/client', {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: clientFile(),
  })).json()
  assert.deepEqual(saved, { ok: true, clientIdSuffix: 'abcdef' })
  assert.equal(JSON.stringify(saved).includes(clientSecret), false)
  const mode = (await stat(join(directory, 'gmail.json'))).mode & 0o777
  if (process.platform !== 'win32') assert.equal(mode, 0o600)

  const stored = JSON.parse(readFileSync(join(directory, 'gmail.json'), 'utf8'))
  stored.sender = 'choi9132356@gmail.com'
  writeFileSync(join(directory, 'gmail.json'), JSON.stringify(stored))

  const blocked = await fetch(base + '/api/admin/gmail/test', {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'guest@example.com' }),
  })
  assert.equal(blocked.status, 409)
  assert.equal((await blocked.json()).error, '지메일이 연결되어 있지 않습니다.')

  const connect = await (await fetch(base + '/api/admin/gmail/connect', { headers: auth })).json()
  const authUrl = new URL(connect.authUrl)
  assert.equal(authUrl.origin + authUrl.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(authUrl.searchParams.get('redirect_uri'), 'https://invite.movieday.co.kr/api/admin/gmail/callback')
  assert.equal(authUrl.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email')
  assert.equal(authUrl.searchParams.get('access_type'), 'offline')
  assert.equal(authUrl.searchParams.get('prompt'), 'consent')
  assert.equal(connect.authUrl.includes(clientSecret), false)

  const rejected = await fetch(base + '/api/admin/gmail/callback?code=one-time-code&state=wrong')
  assert.equal(rejected.status, 400)
  assert.equal(tokenCalls, 0)
  assert.match(await rejected.text(), /메일 연결에 실패했습니다/)

  const failedState = authUrl.searchParams.get('state')
  const failedCallback = await fetch(base + '/api/admin/gmail/callback?code=one-time-code&state=' + failedState)
  const failedPage = await failedCallback.text()
  assert.equal(failedCallback.status, 400)
  assert.match(failedPage, /메일 연결에 실패했습니다/)
  assert.equal(failedPage.includes('완료'), false)
  assert.equal(userinfoCalls, 1)
  assert.equal(JSON.parse(readFileSync(join(directory, 'gmail.json'), 'utf8')).sender, 'choi9132356@gmail.com')

  userinfoOk = true
  const reconnect = await (await fetch(base + '/api/admin/gmail/connect', { headers: auth })).json()
  const reconnectUrl = new URL(reconnect.authUrl)
  const state = reconnectUrl.searchParams.get('state')
  const callback = await fetch(base + '/api/admin/gmail/callback?code=one-time-code&state=' + state)
  const page = await callback.text()
  assert.equal(callback.status, 200)
  assert.match(page, /메일 연결이 완료됐습니다/)
  for (const secret of [clientSecret, refreshToken, accessToken]) assert.equal(page.includes(secret), false)
  const again = await fetch(base + '/api/admin/gmail/callback?code=one-time-code&state=' + state)
  assert.equal(again.status, 400)
  assert.equal(tokenCalls, 2)
  assert.equal(userinfoCalls, 2)

  const status = await (await fetch(base + '/api/admin/gmail/status', { headers: auth })).json()
  assert.equal(status.clientConfigured, true)
  assert.equal(status.connected, true)
  assert.equal(status.sender, 'moviedaystudio@gmail.com')
  assert.equal(status.transport, 'gmail-api')
  const dumped = JSON.stringify(status)
  for (const secret of [clientSecret, refreshToken, accessToken, clientId]) assert.equal(dumped.includes(secret), false)
  const savedMail = JSON.parse(readFileSync(join(directory, 'gmail.json'), 'utf8'))
  assert.equal(savedMail.refreshToken, refreshToken)
  assert.equal(savedMail.sender, 'moviedaystudio@gmail.com')
  assert.equal(savedMail.sender.includes('choi9132356'), false)

  const anonymous = await fetch(base + '/api/admin/gmail/test', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'guest@example.com' }),
  })
  assert.equal(anonymous.status, 401)
  const crossSite = await fetch(base + '/api/admin/gmail/test', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
    body: JSON.stringify({ to: 'guest@example.com' }),
  })
  assert.equal(crossSite.status, 403)
  for (const to of ['not-an-email', 'guest@example.com\nBcc: evil@example.com', '']) {
    const invalid = await fetch(base + '/api/admin/gmail/test', {
      method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ to }),
    })
    assert.equal(invalid.status, 400)
    assert.equal((await invalid.json()).error, '받는 이메일 형식을 확인해 주세요.')
  }
  assert.equal(sent.length, 0)
  const tested = await fetch(base + '/api/admin/gmail/test', {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ to: ' guest@example.com ' }),
  })
  assert.equal(tested.status, 200)
  assert.deepEqual(await tested.json(), { ok: true, sender: 'moviedaystudio@gmail.com', to: 'guest@example.com' })
  assert.equal(sent.length, 1)
  const testText = Buffer.from(sent[0].match(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/)[1].replace(/\s/g, ''), 'base64').toString('utf8')
  assert.match(testText, /무비데이스튜디오 발신 테스트입니다/)
  assert.match(testText, /무비데이스튜디오 <moviedaystudio@gmail.com>/)
  assert.equal(testText.includes('주문번호'), false)
  sendFails = true
  const failedSend = await fetch(base + '/api/admin/gmail/test', {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'guest@example.com' }),
  })
  assert.equal(failedSend.status, 502)
  const failedBody = await failedSend.json()
  assert.equal(failedBody.error, '테스트 메일을 보내지 못했습니다.')
  for (const secret of [clientSecret, refreshToken, accessToken]) assert.equal(JSON.stringify(failedBody).includes(secret), false)
  sendFails = false

  await runWithMailDirectory(directory, () => sendMail({ to: 'guest@example.com', subject: '안내', text: '안녕하세요' }))
  resetGmailForTests()
  await assert.rejects(runWithMailDirectory(directory, () => sendMail({ to: 'guest@example.com', subject: '안내', text: '다시' })))
  const after = await (await fetch(base + '/api/admin/gmail/status', { headers: auth })).json()
  assert.equal(after.connected, false)
  assert.equal(after.transport, 'none')
  assert.equal(JSON.stringify(after).includes(refreshToken), false)
})
