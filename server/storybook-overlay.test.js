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
  assert.ok(fromSource.indexOf('<div id="app"></div>') < fromSource.indexOf('(function(){'))
  assert.match(fromSource, /src="\/src\/main\.js"/)
  const invitation = invitationHtml(template, '123e4567-e89b-12d3-a456-426614174000', customer)
  const order = orderPreviewHtml(template)

  assert.equal(template.includes('sbStorybook'), false)
  assert.equal(invitation.includes('sbStorybook'), false)
  assert.equal(order.includes('sbStorybook'), false)
  assert.equal(sample.includes('id="sbStorybook"'), true)
  assert.equal(sample.includes('다시 보기'), false)
  assert.equal(sample.includes('김민수'), false)
  assert.match(sample, /zoomEnd:\s*4100/)
  assert.doesNotMatch(sample, /zoomEnd:\s*4750/)
  assert.ok(sample.indexOf('id="sbStorybook"') < sample.indexOf('<div id="app"></div>'))
  assert.ok(sample.indexOf('<div id="app"></div>') < sample.indexOf('(function(){'))
  assert.ok(sample.indexOf('(function(){') < sample.indexOf('</body>'))
  assert.match(sample, /<script type="module" crossorigin src="\/assets\/index-abc123\.js"><\/script>/)
  assert.match(sample, /책을 눌러 펼쳐 주세요/)
  assert.match(sample, /Once upon a time/)
  assert.equal(sample.split('id="sbStorybook"').length - 1, 1)
})
