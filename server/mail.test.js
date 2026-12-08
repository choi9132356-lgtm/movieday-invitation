import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import test from 'node:test'
import { mailEnvPresence, mailFailureFields, mailSettings, sendMail } from './mail.js'

const mailEnv = ['ORDER_SMTP_HOST', 'ORDER_SMTP_PORT', 'ORDER_SMTP_SECURE', 'ORDER_SMTP_USER', 'ORDER_SMTP_PASS', 'ORDER_MAIL_FROM']

function withMailEnv(values, run) {
  const previous = new Map(mailEnv.map(name => [name, process.env[name]]))
  for (const name of mailEnv) delete process.env[name]
  Object.assign(process.env, values)
  const finish = () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  const result = run()
  if (result && typeof result.then === 'function') return result.finally(finish)
  finish()
  return result
}

test('gmail app password spaces are removed and startup presence stays boolean', () => {
  withMailEnv({
    ORDER_SMTP_HOST: 'smtp.gmail.com',
    ORDER_SMTP_PORT: '587',
    ORDER_SMTP_USER: 'studio@gmail.com',
    ORDER_SMTP_PASS: 'abcd efgh ijkl mnop',
    ORDER_MAIL_FROM: 'studio@gmail.com',
  }, () => {
    assert.equal(mailSettings().pass, 'abcdefghijklmnop')
    const presence = mailEnvPresence()
    assert.deepEqual(presence, {
      ORDER_SMTP_HOST: true,
      ORDER_SMTP_PORT: true,
      ORDER_SMTP_SECURE: false,
      ORDER_SMTP_USER: true,
      ORDER_SMTP_PASS: true,
      ORDER_MAIL_FROM: true,
    })
    assert.equal(JSON.stringify(presence).includes('abcd'), false)
    const secret = 'abcdefghijklmnop'
    const error = new Error('535 rejected abcd efgh ijkl mnop ' + Buffer.from(secret).toString('base64'))
    error.code = 'ESMTP'
    error.command = 'AUTH'
    error.responseCode = 535
    error.response = error.message
    const fields = mailFailureFields(error)
    const dumped = JSON.stringify(fields)
    assert.equal(fields.code, 'ESMTP')
    assert.equal(fields.command, 'AUTH')
    assert.equal(fields.responseCode, 535)
    assert.equal(dumped.includes('abcd'), false)
    assert.equal(dumped.includes(Buffer.from(secret).toString('base64')), false)
    assert.ok(fields.response.length <= 150)
  })
})

test('a rejected smtp command keeps the code and hides the password', async () => {
  const smtp = createServer(socket => {
    socket.write('220 ready\r\n')
    let buffer = ''
    socket.on('data', chunk => {
      buffer += chunk
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop()
      for (const line of lines) {
        if (line.startsWith('AUTH')) socket.write('535 5.7.8 Username and Password not accepted\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })
  await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve))
  try {
    await withMailEnv({
      ORDER_SMTP_HOST: '127.0.0.1',
      ORDER_SMTP_PORT: String(smtp.address().port),
      ORDER_SMTP_USER: 'studio@gmail.com',
      ORDER_SMTP_PASS: 'abcd efgh ijkl mnop',
      ORDER_MAIL_FROM: 'studio@gmail.com',
    }, async () => {
      const error = await sendMail({ to: 'guest@example.com', subject: '안내', text: '본문' }).then(() => {
        throw new Error('메일이 거부되지 않았습니다.')
      }, failure => failure)
      assert.equal(error.responseCode, 535)
      assert.equal(error.command, 'AUTH')
      assert.equal(error.code, 'ESMTP')
      const dumped = JSON.stringify(mailFailureFields(error))
      assert.equal(dumped.includes('abcd'), false)
      assert.equal(dumped.includes(Buffer.from('abcdefghijklmnop').toString('base64')), false)
      assert.match(dumped, /535/)
      assert.match(dumped, /Username and Password not accepted/)
    })
  } finally {
    smtp.close()
  }
})
