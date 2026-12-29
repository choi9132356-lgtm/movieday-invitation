import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { invitationThemes } from '../src/order-shared.js'

function jpegSize(buffer) {
  assert.equal(buffer[0], 0xff)
  assert.equal(buffer[1], 0xd8)
  let offset = 2
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) break
    const marker = buffer[offset + 1]
    const size = buffer.readUInt16BE(offset + 2)
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
    }
    offset += 2 + size
  }
  throw new Error('JPEG 크기를 읽지 못했습니다.')
}

test('order theme cards share the same web hero images', () => {
  assert.deepEqual(invitationThemes.map(theme => theme.id), ['popup', 'theater', 'storybook'])
  for (const theme of invitationThemes) {
    assert.equal(typeof theme.image, 'string')
    assert.match(theme.image, /^\/(storybook|theater|popup)\/hero-[a-z]+\.jpg$/)
    const file = readFileSync(new URL('../public' + theme.image, import.meta.url))
    assert.ok(file.length > 20_000 && file.length < 180_000, theme.id + ' hero should stay web-sized')
    assert.deepEqual(jpegSize(file), { width: 960, height: 540 })
  }
})
