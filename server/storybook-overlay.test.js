import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { invitationHtml } from './invitation-html.js'
import { orderPreviewHtml } from './order-preview.js'
import { sampleStorybookHtml } from './storybook-overlay.js'

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const customer = {
  groom: '김민수', bride: '이지혜', date: '2026-12-23', time: '11:30',
  venue: '메이 가든 웨딩홀', hall: '3층 그랜드볼룸',
}

test('the storybook opening is injected into the sample document only', () => {
  const built = `<!doctype html>
<html lang="ko"><head>
  <script type="module" crossorigin src="/assets/index-abc123.js"></script>
</head>
<body>
  <div id="app"></div>
</body></html>`
  const sample = sampleStorybookHtml(built)
  const fromSource = sampleStorybookHtml(template)
  assert.ok(fromSource.indexOf('id="sb-storybook-arm"') < fromSource.indexOf('id="sbStorybook"'))
  const coverAt = fromSource.indexOf('id="coverLeaf"')
  const playAt = fromSource.indexOf('id="sb-storybook-play"')
  const pictureAt = fromSource.indexOf('id="sb-storybook-picture"')
  assert.ok(coverAt > 0 && playAt > coverAt && pictureAt > playAt)
  assert.ok(playAt - coverAt < 20000)
  assert.ok(fromSource.indexOf('id="sbStorybook"') < playAt)
  assert.match(fromSource, /src="\/src\/main\.js"/)
  assert.equal(fromSource.includes('happily ever after'), false)
  assert.equal(fromSource.includes('document.fonts'), false)
  assert.match(fromSource, /fb-frame/)
  const invitation = invitationHtml(template, '123e4567-e89b-12d3-a456-426614174000', customer)
  const order = orderPreviewHtml(template)

  assert.equal(template.includes('sbStorybook'), false)
  assert.equal(template.includes('sb-storybook-arm'), false)
  assert.equal(invitation.includes('sbStorybook'), false)
  assert.equal(invitation.includes('__sbWantOpen'), false)
  assert.equal(order.includes('sbStorybook'), false)
  assert.equal(sample.includes('id="sbStorybook"'), true)
  assert.equal(sample.includes('다시 보기'), false)
  assert.equal(sample.includes('김민수'), false)
  assert.match(sample, /zoomEnd:\s*4100/)
  assert.doesNotMatch(sample, /zoomEnd:\s*4750/)
  assert.ok(sample.indexOf('id="sb-storybook-arm"') < sample.indexOf('id="sbStorybook"'))
  assert.ok(sample.indexOf('id="coverLeaf"') < sample.indexOf('id="sb-storybook-play"'))
  assert.ok(sample.indexOf('id="sb-storybook-play"') < sample.indexOf('id="sb-storybook-picture"'))
  assert.ok(sample.indexOf('id="sb-storybook-picture"') < sample.indexOf('<div id="app"></div>'))
  assert.ok(sample.indexOf('id="sb-storybook-play"') - sample.indexOf('id="coverLeaf"') < 20000)
  assert.equal(sample.includes('happily ever after'), false)
  assert.match(sample, /<script type="module" crossorigin src="\/assets\/index-abc123\.js"><\/script>/)
  assert.match(sample, /책을 눌러 펼쳐 주세요/)
  assert.match(sample, /Once upon a time/)
  assert.equal(sample.split('id="sbStorybook"').length - 1, 1)
})

test('the opened sample book keeps the flyleaf above the cover', () => {
  const sample = sampleStorybookHtml(template)
  const css = readFileSync(new URL('./storybook/overlay.css', import.meta.url), 'utf8')
  const stage = readFileSync(new URL('./storybook/overlay-stage.html', import.meta.url), 'utf8')
  const script = readFileSync(new URL('./storybook/overlay.js', import.meta.url), 'utf8')

  assert.equal(css.includes('.cover-leaf{z-index'), false)
  assert.match(script, /var flyZ = flyA < -90 \? 6 : 2/)
  assert.match(script, /translateZ\(' \+ flyZ \+ 'px\) rotateY\('/)
  assert.match(script, /fly\.style\.transform = 'translateZ\(2px\) rotateY\(0deg\)'/)
  assert.match(script, /cover\.style\.transform = 'translateZ\(5px\) rotateY\(' \+ coverA/)
  assert.equal(stage.includes('alt=""> alt=""'), false)
  assert.match(stage, /<img id="sbPic" alt="">/)
  assert.match(stage, /class="f b fly-back"><div class="fb-frame"><\/div><div class="shade"><\/div>/)
  assert.equal(stage.includes('fb-text'), false)
  assert.equal(sample.includes('sbStorybook'), true)
  assert.equal(invitationHtml(template, '123e4567-e89b-12d3-a456-426614174000', customer).includes('flyZ'), false)
})
