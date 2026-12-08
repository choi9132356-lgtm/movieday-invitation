import { connect } from 'node:net'
import { connect as connectTls } from 'node:tls'

export function mailSettings() {
  const host = process.env.ORDER_SMTP_HOST?.trim() || ''
  const from = process.env.ORDER_MAIL_FROM?.trim() || ''
  const user = process.env.ORDER_SMTP_USER || ''
  const pass = process.env.ORDER_SMTP_PASS || ''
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
      reject(new Error('메일 서버 연결 시간이 초과되었습니다.'))
    }, 10000)
    socket.once('error', error => {
      clearTimeout(timer)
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
    if (code >= 400) current.reject(new Error(reply.trim()))
    else current.resolve(reply)
  }

  function read() {
    return new Promise((resolve, reject) => {
      pending = { resolve, reject }
      pump()
    })
  }

  return {
    async command(line) {
      if (line !== undefined) socket.write(line + '\r\n')
      return read()
    },
  }
}

export async function sendMail({ to, subject, text }) {
  const settings = mailSettings()
  if (!settings.configured) {
    const error = new Error('메일이 설정되지 않았습니다.')
    error.code = 'MAIL_UNCONFIGURED'
    throw error
  }
  const { socket, smtp } = await openSocket(settings)
  try {
    await smtp.command()
    await smtp.command('EHLO movieday.local')
    if (settings.user) {
      await smtp.command('AUTH LOGIN')
      await smtp.command(Buffer.from(settings.user).toString('base64'))
      await smtp.command(Buffer.from(settings.pass).toString('base64'))
    }
    await smtp.command('MAIL FROM:<' + settings.from + '>')
    await smtp.command('RCPT TO:<' + to + '>')
    await smtp.command('DATA')
    await smtp.command(messageBytes({ from: settings.from, to, subject, text }))
    await smtp.command('QUIT')
  } finally {
    socket.end()
  }
}
