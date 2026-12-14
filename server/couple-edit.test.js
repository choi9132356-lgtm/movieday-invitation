import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { invitationRoutes } from './invitations.js'
import { resetCoupleEditLimits } from './couple-edit.js'
import { customerLetter } from './orders.js'

const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AfwD/2Q==',
  'base64',
)

async function listen(t) {
  resetCoupleEditLimits()
  const directory = await mkdtemp(join(tmpdir(), 'couple-edit-'))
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
    await rm(directory, { recursive: true, force: true })
  })
  return {
    base: 'http://127.0.0.1:' + server.address().port,
    auth: { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') },
  }
}

async function publish(base, auth) {
  const id = randomUUID()
  const form = new FormData()
  form.set('details', JSON.stringify({
    groom: '김민준', bride: '이서연', date: '2027-05-22', time: '14:00',
    venue: '메이 가든', hall: '2층', address: '서울특별시 중구 세종대로 110',
    greeting: '서로에게', subway: '시청역', bus: '', parking: '지하', meal: '뷔페',
    accounts: { groom: { bank: '테스트은행', holder: '김민준', number: '000-0000-0001' } },
  }))
  form.set('publish', 'true')
  form.append('photos', new File([jpeg], 'one.jpg', { type: 'image/jpeg' }))
  const saved = await fetch(base + '/api/admin/drafts/' + id, { method: 'PUT', headers: auth, body: form })
  assert.equal(saved.status, 200, await saved.text())
  const access = await (await fetch(base + '/api/admin/comment-access/' + id, { headers: auth })).json()
  return { id, key: access.key }
}

test('the manage link is described as invitation editing', () => {
  const letter = customerLetter({ groom: '김', bride: '이', guestUrl: 'https://invite.example/w/1', manageUrl: 'https://invite.example/w/1#manage=ab' })
  assert.match(letter.text, /청첩장 수정·방명록 관리 링크/)
})

test('the couple can edit invitation text with the manage key and guests cannot', async t => {
  const { base, auth } = await listen(t)
  const { id, key } = await publish(base, auth)
  const edit = base + '/api/invitations/' + id + '/edit'
  const locked = await fetch(edit + '/greeting', {
    method: 'PUT', headers: { 'content-type': 'application/json', 'x-guestbook-key': 'ab'.repeat(32) },
    body: JSON.stringify({ greeting: '바뀌면 안 됩니다' }),
  })
  assert.equal(locked.status, 403)
  const missing = await fetch(edit)
  assert.equal(missing.status, 403)
  const saved = await fetch(edit + '/greeting', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-guestbook-key': key },
    body: JSON.stringify({ greeting: '<b>새로운</b>\n초대입니다' }),
  })
  const body = await saved.json()
  assert.equal(saved.status, 200, JSON.stringify(body))
  assert.equal(body.greeting, '새로운\n초대입니다')
  assert.ok(body.updatedAt)
  assert.equal(body.edits[0].section, 'greeting')
  assert.equal(JSON.stringify(body).includes('orderer'), false)
  const guest = await (await fetch(base + '/api/invitations/' + id)).json()
  assert.equal(guest.greeting, '새로운\n초대입니다')
  assert.equal(guest.groom, '김민준')
  assert.equal(guest.date, '2027-05-22')
  assert.equal(guest.email, undefined)
  assert.equal(guest.phone, undefined)
  const venue = await (await fetch(edit + '/venue', {
    method: 'PUT', headers: { 'content-type': 'application/json', 'x-guestbook-key': key },
    body: JSON.stringify({ venue: '새 홀', hall: '3층', address: '서울특별시 종로구 새문안로 1', subway: '광화문', bus: '', parking: '', meal: '' }),
  })).json()
  assert.equal(venue.address, '서울특별시 종로구 새문안로 1')
  const accounts = await (await fetch(edit + '/accounts', {
    method: 'PUT', headers: { 'content-type': 'application/json', 'x-guestbook-key': key },
    body: JSON.stringify({ accounts: { bride: { bank: '신부은행', holder: '이서연', number: '111-222' } } }),
  })).json()
  assert.equal(accounts.accounts.bride.number, '111-222')
  assert.equal(accounts.accounts.groom.number, '')
  const seen = await (await fetch(base + '/api/invitations/' + id)).json()
  assert.equal(seen.venue, '새 홀')
  assert.equal(seen.accounts.bride.holder, '이서연')
  const form = new FormData()
  form.set('order', '[]')
  form.append('photos', new File([jpeg], 'two.jpg', { type: 'image/jpeg' }))
  form.append('photos', new File([Buffer.from('not-an-image')], 'bad.txt', { type: 'text/plain' }))
  const bad = await fetch(edit + '/photos', { method: 'POST', headers: { 'x-guestbook-key': key }, body: form })
  assert.equal(bad.status, 400)
  const good = new FormData()
  good.set('order', JSON.stringify([body.photos[0].id]))
  good.append('photos', new File([jpeg], 'added.jpg', { type: 'image/jpeg' }))
  const photos = await (await fetch(edit + '/photos', { method: 'POST', headers: { 'x-guestbook-key': key }, body: good })).json()
  assert.equal(photos.photos.length, 2)
  assert.equal(photos.photos[1].name, 'added.jpg')
  const removed = new FormData()
  removed.set('order', JSON.stringify([photos.photos[1].id]))
  const after = await (await fetch(edit + '/photos', { method: 'POST', headers: { 'x-guestbook-key': key }, body: removed })).json()
  assert.equal(after.photos.length, 1)
  assert.equal(after.photos[0].id, photos.photos[1].id)
  const cross = await fetch(edit + '/greeting', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-guestbook-key': key, origin: 'https://evil.example' },
    body: JSON.stringify({ greeting: '외부' }),
  })
  assert.equal(cross.status, 403)
})
