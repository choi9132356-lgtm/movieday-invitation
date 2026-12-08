import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { invitationHtml } from './invitation-html.js'
import { orderPreviewHtml } from './order-preview.js'

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

function jpegSize(buffer) {
  let offset = 2
  while (offset + 8 < buffer.length) {
    if (buffer[offset] !== 0xff) throw new Error('broken jpeg')
    const marker = buffer[offset + 1]
    const length = buffer.readUInt16BE(offset + 2)
    if (marker === 0xc0 || marker === 0xc2) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
    }
    offset += 2 + length
  }
  throw new Error('jpeg size missing')
}

test('the order page preview is a Kakao card with an absolute image', () => {
  const html = orderPreviewHtml(template)
  assert.match(html, /<meta name="description" content="얼굴 사진으로 만드는 캐릭터 모바일 청첩장">/)
  assert.match(html, /<meta property="og:type" content="website">/)
  assert.match(html, /<meta property="og:site_name" content="무비데이">/)
  assert.match(html, /<meta property="og:title" content="무비데이 애니메이션 청첩장">/)
  assert.match(html, /<meta property="og:description" content="얼굴 사진으로 만드는 캐릭터 모바일 청첩장">/)
  assert.match(html, /<meta property="og:url" content="https:\/\/invite\.movieday\.co\.kr\/order">/)
  assert.match(html, /<meta property="og:image" content="https:\/\/invite\.movieday\.co\.kr\/og\/order-v2\.jpg">/)
  assert.match(html, /<meta property="og:image:width" content="1122">/)
  assert.match(html, /<meta property="og:image:height" content="1402">/)
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/)
  assert.doesNotMatch(html, /소중한 분들을 결혼식에 초대합니다/)
  const image = readFileSync(new URL('../public/og/order-v2.jpg', import.meta.url))
  assert.ok(image.length < 300 * 1024)
  assert.deepEqual(jpegSize(image), { width: 1122, height: 1402 })
})

test('a published invitation keeps the couple names and cover, not the order preview', () => {
  const html = invitationHtml(template, '123e4567-e89b-12d3-a456-426614174000', {
    groom: '김민준',
    bride: '이서연',
    date: '2027-05-22',
    time: '14:00',
    venue: '메이 가든',
    hall: '2층',
    cover: { id: 'cover-1' },
  })
  assert.match(html, /김민준 · 이서연의 결혼식/)
  assert.match(html, /2027\.05\.22 14:00 · 메이 가든 2층/)
  assert.match(html, /property="og:image" content="https:\/\/invite\.movieday\.co\.kr\/api\/media\/cover-1"/)
  assert.doesNotMatch(html, /\/og\/order-v2\.jpg/)
  assert.doesNotMatch(html, /무비데이 애니메이션 청첩장/)
})
