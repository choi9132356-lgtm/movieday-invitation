import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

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

test('theater and popup invitations share theme closing images', () => {
  const app = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.match(app, /\/theater\/wedding-ending\.jpg/)
  assert.match(app, /\/popup\/wedding-ending\.jpg/)
  assert.match(app, /\/storybook\/wedding-ending\.jpg/)
  assert.match(app, /theater \|\| popup \? themeEndingImage : \(invitation\.ending \|\| themeEndingImage\)/)
  assert.match(app, /loading="lazy"/)

  for (const [theme, path] of [
    ['theater', '/theater/wedding-ending.jpg'],
    ['popup', '/popup/wedding-ending.jpg'],
  ]) {
    const file = readFileSync(new URL('../public' + path, import.meta.url))
    assert.ok(file.length > 20_000, theme + ' closing image should be a real JPEG')
    assert.deepEqual(jpegSize(file), { width: 1080, height: 1350 })
  }

  const storybook = readFileSync(new URL('../public/storybook/wedding-ending.jpg', import.meta.url))
  assert.deepEqual(jpegSize(storybook), { width: 896, height: 1120 })
})
