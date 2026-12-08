import { connect } from 'node:net'
import { connect as connectTls } from 'node:tls'
import { gmailSecretValues, gmailUsable, mailTransportFlags, sendViaGmail } from './gmail.js'

export function mailSettings() {
  const host = process.env.ORDER_SMTP_HOST?.trim() || ''
  const from = process.env.ORDER_MAIL_FROM?.trim() || ''
  const user = process.env.ORDER_SMTP_USER || ''
  const pass = (process.env.ORDER_SMTP_PASS || '').replace(/\s+/g, '')
  const secure = process.env.ORDER_SMTP_SECURE === '1'
  const port = Number(process.env.ORDER_SMTP_PORT || (secure ? 465 : 587))
  return {
    configured: Boolean(host && from && Number.isInteger(port) && port > 0),
    host, from, user, pass, secure, port,
  }
}

function encodeHeader(value) {
  if (/^[\u0000-\u007f]*$/.test(value)) return value
  return '=?UTF-8?B?' + Buffer.from(value, 'utf8').toString('base64') + '?='
}

function messageBytes({ from, to, subject, text }) {
  const headers = [
    'From: ' + from,
    'To: ' + to,
    'Subject: ' + encodeHeader(subject),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ]
  const body = Buffer.from(text, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').replace(/^\./gm, '..')
  return headers.join('\r\n') + '\r\n\r\n' + body + '\r\n.'
}

function openSocket(settings) {
  return new Promise((resolve, reject) => {
    const socket = settings.secure
      ? connectTls({ host: settings.host, port: settings.port, servername: settings.host })
      : connect(settings.port, settings.host)
    const smtp = session(socket)
    const timer = setTimeout(() => {
      socket.destroy()
      const error = new Error('메일 서버 연결 시간이 초과되었습니다.')
      error.code = 'ETIMEDOUT'
      error.command = 'connect'
      reject(error)
    }, 10000)
    socket.once('error', error => {
      clearTimeout(timer)
      if (!error.command) error.command = 'connect'
      reject(error)
    })
    socket.once(settings.secure ? 'secureConnect' : 'connect', () => {
      clearTimeout(timer)
      resolve({ socket, smtp })
    })
  })
}

function session(socket) {
  let buffer = ''
  let pending = null
  socket.on('data', chunk => {
    buffer += chunk
    pump()
  })
    socket.on('error', error => {
    if (!pending) return
    const current = pending
    pending = null
    if (!error.command) error.command = current.command
    current.reject(error)
  })

  function pump() {
    if (!pending) return
    const match = buffer.match(/((?:.*\r?\n)*?\d{3} .*\r?\n)/)
    if (!match) return
    buffer = buffer.slice(match[1].length)
    const reply = match[1]
    const current = pending
    pending = null
    const code = Number(reply.trim().split(/\r?\n/).pop().slice(0, 3))
    if (code >= 400) {
      const error = new Error(reply.trim())
      error.code = 'ESMTP'
      error.command = current.command
      error.responseCode = code
      error.response = reply.trim()
      current.reject(error)
    } else current.resolve(reply)
  }

  function read(command) {
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, command }
      pump()
    })
  }

  return {
    async command(line, command = '') {
      if (line !== undefined) socket.write(line + '\r\n')
      return read(command)
    },
  }
}

export function activeTransport() {
  if (gmailUsable()) return 'gmail-api'
  if (mailSettings().configured) return 'smtp'
  return 'none'
}

export function canSendMail() {
  return activeTransport() !== 'none'
}

async function sendViaSmtp({ to, subject, text }) {
  const settings = mailSettings()
  if (!settings.configured) {
    const error = new Error('메일이 설정되지 않았습니다.')
    error.code = 'MAIL_UNCONFIGURED'
    throw error
  }
  const { socket, smtp } = await openSocket(settings)
  try {
    await smtp.command(undefined, 'greeting')
    await smtp.command('EHLO movieday.local', 'EHLO')
    if (settings.user) {
      await smtp.command('AUTH LOGIN', 'AUTH')
      await smtp.command(Buffer.from(settings.user).toString('base64'), 'AUTH')
      await smtp.command(Buffer.from(settings.pass).toString('base64'), 'AUTH')
    }
    await smtp.command('MAIL FROM:<' + settings.from + '>', 'MAIL FROM')
    await smtp.command('RCPT TO:<' + to + '>', 'RCPT TO')
    await smtp.command('DATA', 'DATA')
    await smtp.command(messageBytes({ from: settings.from, to, subject, text }), 'DATA')
    await smtp.command('QUIT', 'QUIT')
  } finally {
    socket.end()
  }
}

export async function sendMail(message) {
  if (gmailUsable()) return sendViaGmail(message)
  return sendViaSmtp(message)
}

const mailEnvNames = ['ORDER_SMTP_HOST', 'ORDER_SMTP_PORT', 'ORDER_SMTP_SECURE', 'ORDER_SMTP_USER', 'ORDER_SMTP_PASS', 'ORDER_MAIL_FROM']

export function mailEnvPresence(env = process.env) {
  return Object.fromEntries(mailEnvNames.map(name => [name, Boolean(String(env[name] ?? '').trim())]))
}

export function logMailEnv() {
  console.log('메일 환경변수 설정 여부 ' + JSON.stringify(mailEnvPresence()))
  console.log('메일 전송 경로 ' + JSON.stringify(mailTransportFlags(mailSettings().configured)))
}

export function mailFailureFields(error) {
  const settings = mailSettings()
  let response = typeof error?.response === 'string' && error.response
    ? error.response
    : (error instanceof Error ? error.message : String(error ?? ''))
  response = String(response).replace(/\s+/g, ' ').trim()
  const secrets = [settings.pass, String(process.env.ORDER_SMTP_PASS || ''), ...gmailSecretValues()].filter(value => value && value.length >= 4)
  for (const secret of secrets) {
    response = response.split(secret).join('[redacted]')
    response = response.split(Buffer.from(secret).toString('base64')).join('[redacted]')
  }
  return {
    code: error?.code ? String(error.code) : '',
    command: error?.command ? String(error.command).slice(0, 40) : '',
    responseCode: Number.isInteger(error?.responseCode) ? error.responseCode : '',
    response: response.slice(0, 150),
  }
}

export function logMailFailure(error) {
  const fields = mailFailureFields(error)
  console.error('고객 메일을 보내지 못했습니다.', fields.code, fields.command, fields.responseCode, fields.response)
}
