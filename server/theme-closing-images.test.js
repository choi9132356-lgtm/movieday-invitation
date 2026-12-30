import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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

test('theme invitations share closing images and ignore per-invitation ending uploads', () => {
  const app = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  assert.match(app, /\/theater\/wedding-ending\.jpg/)
  assert.match(app, /\/popup\/wedding-ending\.jpg/)
  assert.match(app, /\/storybook\/wedding-ending\.jpg/)
  assert.match(app, /const endingImage = themeEndingImage/)
  assert.doesNotMatch(app, /invitation\.ending/)
  assert.match(app, /const endingImageWidth = 1080/)
  assert.match(app, /const endingImageHeight = 1350/)
  assert.match(app, /loading="lazy"/)

  for (const [theme, path, sha256] of [
    ['theater', '/theater/wedding-ending.jpg', '414a9cd23cbb1476f1b52e752b96cbb2b36516c38e284acf2ceff1fbf242458f'],
    ['popup', '/popup/wedding-ending.jpg', '855466bcfc3b0e71d1d3b730e8b32e9f63610dc8f7226cedcb0a69c456dc3de7'],
    ['storybook', '/storybook/wedding-ending.jpg', '29302525731f37600a4f7bfb8c60350beb2aac4b5d144a42519ab3236713f097'],
  ]) {
    const file = readFileSync(new URL('../public' + path, import.meta.url))
    assert.ok(file.length > 20_000, theme + ' closing image should be a real JPEG')
    assert.deepEqual(jpegSize(file), { width: 1080, height: 1350 })
    assert.equal(createHash('sha256').update(file).digest('hex'), sha256)
  }
})
