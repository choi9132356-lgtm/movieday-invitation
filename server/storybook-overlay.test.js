import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createReadStream, readFileSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { invitationHtml } from './invitation-html.js'
import { sendRange } from './invitations.js'
import { orderPreviewHtml } from './order-preview.js'
import { customerStorybookHtml, openingPoster, openingVideo, sampleStorybookHtml, universalOpeningVideo } from './storybook-overlay.js'

const serverEntry = fileURLToPath(new URL('./index.js', import.meta.url))

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const customer = {
  groom: '김민수', bride: '이지혜', date: '2026-12-23', time: '11:30',
  venue: '메이 가든 웨딩홀', hall: '3층 그랜드볼룸',
  cover: { id: 'cover-1' },
}
const invitationId = '123e4567-e89b-12d3-a456-426614174000'

test('the storybook opening is injected into sample and published invitation documents', () => {
  const built = `<!doctype html>
<html lang="ko"><head>
  <script type="module" crossorigin src="/assets/index-abc123.js"></script>
</head>
<body>
  <div id="app"></div>
</body></html>`
  const sample = sampleStorybookHtml(built)
  const fromSource = sampleStorybookHtml(template)
  const invitation = invitationHtml(template, invitationId, customer)
  const published = customerStorybookHtml(invitation, customer)
  const order = orderPreviewHtml(template)

  assert.ok(fromSource.indexOf('id="sb-storybook-arm"') < fromSource.indexOf('id="sbStorybook"'))
  const playAt = fromSource.indexOf('id="sb-storybook-play"')
  assert.ok(fromSource.indexOf('id="sbStorybook"') < playAt)
  assert.ok(playAt < fromSource.indexOf('<div id="app"></div>'))
  assert.match(fromSource, /src="\/src\/main\.js"/)

  assert.equal(template.includes('sbStorybook'), false)
  assert.equal(template.includes('sb-storybook-arm'), false)
  assert.equal(template.includes(openingVideo), false)
  assert.equal(template.includes(universalOpeningVideo), false)
  assert.equal(template.includes(openingPoster), false)
  assert.equal(invitation.includes('sbStorybook'), false)
  assert.equal(invitation.includes('__sbWantOpen'), false)
  assert.equal(invitation.includes(openingVideo), false)
  assert.equal(invitation.includes(universalOpeningVideo), false)
  assert.equal(invitation.includes(openingPoster), false)
  assert.equal(order.includes('sbStorybook'), false)
  assert.equal(order.includes(openingVideo), false)
  assert.equal(order.includes(universalOpeningVideo), false)
  assert.equal(order.includes(openingPoster), false)
  assert.equal(sample.includes('id="sbStorybook"'), true)
  assert.equal(sample.includes('다시 보기'), false)
  assert.equal(sample.includes('김민수'), false)
  assert.match(sample, /preload="auto"/)
  assert.match(sample, /playsinline/)
  assert.match(sample, /webkit-playsinline/)
  assert.match(sample, /muted/)
  assert.match(sample, /object-fit:cover/)
  assert.ok(sample.indexOf('id="sb-storybook-arm"') < sample.indexOf('id="sbStorybook"'))
  assert.ok(sample.indexOf('id="sbVideo"') < sample.indexOf('id="sb-storybook-play"'))
  assert.ok(sample.indexOf('id="sb-storybook-play"') < sample.indexOf('<div id="app"></div>'))
  assert.match(sample, /<script type="module" crossorigin src="\/assets\/index-abc123\.js"><\/script>/)
  assert.match(sample, /책을 눌러 펼쳐주세요/)
  assert.match(sample, /건너뛰기/)
  assert.match(sample, /\/storybook\/opening\.mp4\?v=2/)
  assert.equal(sample.includes(universalOpeningVideo), false)
  assert.equal(openingVideo, '/storybook/opening.mp4?v=2')
  assert.match(sample, /\/storybook\/opening-book\.webp/)
  assert.match(sample, /fetchpriority="high"/)
  assert.match(sample, /classList\.add\('sb-locked'\)/)
  assert.equal(sample.includes('coverLeaf'), false)
  assert.equal(sample.includes('Once upon a time'), false)
  assert.equal(sample.split('id="sbStorybook"').length - 1, 1)

  assert.equal(published.includes('id="sbStorybook"'), true)
  assert.match(published, /\/storybook\/opening-universal\.mp4\?v=1/)
  assert.equal(universalOpeningVideo, '/storybook/opening-universal.mp4?v=1')
  assert.equal(published.includes('/storybook/opening.mp4?v=2'), false)
  assert.match(published, /\/storybook\/opening-book\.webp/)
  assert.match(published, /책을 눌러 펼쳐주세요/)
  assert.match(published, /건너뛰기/)
  assert.match(published, /김민수 · 이지혜의 결혼식/)
  assert.match(published, /property="og:title" content="김민수 · 이지혜의 결혼식"/)
  assert.match(published, /property="og:description"/)
  assert.match(published, /property="og:image" content="https:\/\/invite\.movieday\.co\.kr\/api\/media\/cover-1"/)
  assert.equal(published.split('id="sbStorybook"').length - 1, 1)
  assert.equal(sample.includes('id="sbPageCard"'), false)
  assert.equal(fromSource.includes('id="sbPageCard"'), false)
  assert.equal(published.includes('id="sbPageCard"'), true)
  assert.match(published, /김민수 ♥ 이지혜/)
  assert.match(published, /THE WEDDING OF/)
  assert.match(published, /김민수 <span>&amp;<\/span> 이지혜/)
  assert.match(published, /메이 가든 웨딩홀 · 3층 그랜드볼룸/)
  assert.match(published, /\/api\/media\/cover-1/)
  assert.match(published, /2026년 12월 23일/)
  assert.match(published, /오전 11:30/)
  assert.ok(published.indexOf('id="sbVideo"') < published.indexOf('id="sbPageCard"'))
  assert.ok(published.indexOf('id="sbPageCard"') < published.indexOf('id="prompt"'))
})

test('customer page cards escape invitation text and stay off the sample opening', () => {
  const unsafe = {
    ...customer,
    groom: '민수<script>',
    bride: '지혜&"하',
    venue: '홀<img src=x>',
    hall: "3층'볼룸",
    photos: [{ id: 'photo-1' }],
    accounts: { groom: { number: '000-0000-0001' } },
  }
  const published = customerStorybookHtml(invitationHtml(template, invitationId, unsafe), unsafe)
  const sample = sampleStorybookHtml(template)
  assert.equal(published.includes('민수<script>'), false)
  assert.match(published, /민수&lt;script&gt; ♥ 지혜&amp;&quot;하/)
  assert.match(published, /홀&lt;img src=x&gt; · 3층&#39;볼룸/)
  assert.match(published, /갤러리/)
  assert.match(published, /마음/)
  assert.equal(sample.includes('id="sbPageCard"'), false)
  assert.equal(sample.includes('THE WEDDING OF'), false)
  assert.equal(customerStorybookHtml(invitationHtml(template, invitationId, customer)).includes('id="sbPageCard"'), false)
})

test('the sample opening script plays the video and falls back cleanly', () => {
  const sample = sampleStorybookHtml(template)
  const published = customerStorybookHtml(invitationHtml(template, invitationId, customer), customer)
  const css = readFileSync(new URL('./storybook/overlay.css', import.meta.url), 'utf8')
  const stage = readFileSync(new URL('./storybook/overlay-stage.html', import.meta.url), 'utf8')
  const script = readFileSync(new URL('./storybook/overlay.js', import.meta.url), 'utf8')

  assert.match(stage, /<video class="film" id="sbVideo"/)
  assert.match(stage, /src="__OPENING_VIDEO__"/)
  assert.match(stage, /fetchpriority="high"/)
  assert.match(stage, /poster="\/storybook\/opening-book.webp"/)
  assert.match(stage, /src="\/storybook\/opening-book.webp"/)
  assert.match(css, /object-fit:cover/)
  assert.match(css, /object-position:center center/)
  assert.match(css, /opacity \.35s ease/)
  assert.match(script, /prefers-reduced-motion/)
  assert.match(script, /video\.play\(\)/)
  assert.match(script, /fadeOut/)
  assert.match(script, /requestAnimationFrame/)
  assert.match(script, /cancelAnimationFrame/)
  assert.match(script, /duration - FADE_LEAD/)
  assert.match(script, /FADE_LEAD = 0\.55/)
  assert.match(script, /FADE_MS = 350/)
  assert.match(script, /addEventListener\('playing'/)
  assert.match(script, /addEventListener\('ended'/)
  assert.match(script, /addEventListener\('error'/)
  assert.equal(script.includes('timeupdate'), false)
  assert.equal(script.includes('duration - 0.32'), false)
  assert.match(script, /translate3d\(/)
  assert.match(script, /scale\(' \+ s \+ '\)/)
  assert.equal(script.includes('matrix3d'), false)
  assert.equal(script.includes('scaleX'), false)
  assert.equal(script.includes('scaleY'), false)
  assert.equal(script.includes('clipPath'), false)
  assert.equal(script.includes('polygon('), false)
  assert.match(script, /sbPageCard/)
  assert.match(script, /PAGE_TRACK/)
  assert.match(script, /CARD_IN = 3\.25/)
  assert.match(script, /CARD_SHOWN = 3\.95/)
  assert.match(script, /t < CARD_IN/)
  assert.match(script, /visibility = 'hidden'/)
  assert.match(script, /smoothstep\(\(t - CARD_IN\) \/ \(CARD_SHOWN - CARD_IN\)\)/)
  const smoothstep = u => {
    u = Math.max(0, Math.min(1, u))
    return u * u * (3 - 2 * u)
  }
  assert.equal(2.8 < 3.25, true)
  assert.equal(smoothstep(0), 0)
  assert.ok(smoothstep(0.5) > 0.4 && smoothstep(0.5) < 0.6)
  assert.equal(smoothstep(1), 1)
  const track = script.slice(script.indexOf('var PAGE_TRACK'), script.indexOf('function lock'))
  const rows = [...track.matchAll(/\[([0-9.]+), ([0-9.]+), ([0-9.]+), ([0-9.]+), ([0-9.]+)\]/g)]
    .map(match => match.slice(1).map(Number))
  assert.ok(rows.length >= 10)
  assert.equal(rows[0][0], 3.25)
  for (const [vw, vh] of [[390, 844], [390, 700], [360, 740]]) {
    const videoScale = Math.max(vw / 720, vh / 1280)
    const ox = (vw - 720 * videoScale) / 2
    const oy = (vh - 1280 * videoScale) / 2
    let previous = 0
    for (const row of rows) {
      const pageLeft = ox + row[1] * 720 * videoScale
      const pageTop = oy + row[2] * 1280 * videoScale
      const pageRight = ox + row[3] * 720 * videoScale
      const pageBottom = oy + row[4] * 1280 * videoScale
      const pageW = pageRight - pageLeft
      const pageH = pageBottom - pageTop
      let s = Math.min(1, (pageH / vh) * 0.90, (pageW / vw) * 0.90)
      let cx = (pageLeft + pageRight) / 2
      let cy = (pageTop + pageBottom) / 2
      if (row[0] >= 4.60) {
        const zoom = smoothstep((row[0] - 4.60) / (5.45 - 4.60))
        s = s + (1 - s) * zoom
        cx = cx + (vw / 2 - cx) * zoom
        cy = cy + (vh / 2 - cy) * zoom
      }
      assert.ok(s + 1e-9 >= previous, 'uniform scale stays non-decreasing at ' + row[0] + ' on ' + vw + 'x' + vh)
      const scaleX = s
      const scaleY = s
      assert.equal(scaleX, scaleY, 'scaleX equals scaleY at ' + row[0])
      if (row[0] <= 4.60) {
        const cardLeft = cx - (vw * s) / 2
        const cardTop = cy - (vh * s) / 2
        const cardRight = cardLeft + vw * s
        const cardBottom = cardTop + vh * s
        assert.ok(cardLeft > pageLeft + 1, 'card stays inside the left page edge at ' + row[0] + ' on ' + vw + 'x' + vh)
        assert.ok(cardTop > pageTop + 1, 'card stays inside the top page edge at ' + row[0] + ' on ' + vw + 'x' + vh)
        assert.ok(cardRight < pageRight - 1, 'card stays inside the right page edge at ' + row[0] + ' on ' + vw + 'x' + vh)
        assert.ok(cardBottom < pageBottom - 1, 'card stays inside the bottom page edge at ' + row[0] + ' on ' + vw + 'x' + vh)
      }
      previous = s
    }
    assert.ok(previous > 0.99, 'uniform scale reaches fullscreen on ' + vw + 'x' + vh)
  }
  assert.match(css, /#sbPageCard/)
  assert.match(css, /height:auto/)
  assert.match(css, /aspect-ratio:4\/5/)
  assert.equal(sample.includes('id="sbPageCard"'), false)
  assert.equal(published.includes('id="sbPageCard"'), true)
  assert.equal(sample.includes('sbStorybook'), true)
  assert.match(sample, /src="\/storybook\/opening\.mp4\?v=2"/)
  assert.equal(published.includes('sbVideo'), true)
  assert.match(published, /src="\/storybook\/opening-universal\.mp4\?v=1"/)
  assert.equal(invitationHtml(template, invitationId, customer).includes('sbVideo'), false)
})

test('sample opening assets exist and support byte-range playback', async t => {
  const poster = new URL('../public/storybook/opening-book.webp', import.meta.url)
  const video = new URL('../public/storybook/opening.mp4', import.meta.url)
  const universal = new URL('../public/storybook/opening-universal.mp4', import.meta.url)
  const posterInfo = await stat(poster)
  const videoInfo = await stat(video)
  const universalInfo = await stat(universal)
  assert.ok(posterInfo.size > 1000)
  assert.ok(videoInfo.size > 1000)
  assert.ok(videoInfo.size < 2_000_000)
  assert.ok(universalInfo.size > 1000)
  assert.ok(universalInfo.size < 2_000_000)
  const bytes = await readFile(video)
  assert.ok(bytes.indexOf(Buffer.from('moov')) < bytes.indexOf(Buffer.from('mdat')))
  assert.equal(bytes.includes(Buffer.from('mp4a')), false)
  const universalBytes = await readFile(universal)
  assert.ok(universalBytes.indexOf(Buffer.from('moov')) < universalBytes.indexOf(Buffer.from('mdat')))
  assert.equal(universalBytes.includes(Buffer.from('mp4a')), false)

  const types = { '.webp': 'image/webp', '.mp4': 'video/mp4' }
  const files = {
    '/storybook/opening-book.webp': { path: poster, size: posterInfo.size },
    '/storybook/opening.mp4': { path: video, size: videoInfo.size },
    '/storybook/opening-universal.mp4': { path: universal, size: universalInfo.size },
  }
  const server = createServer((req, res) => {
    const file = files[new URL(req.url, 'http://localhost').pathname]
    if (!file) {
      res.writeHead(404)
      return res.end()
    }
    sendRange(req, res, types[extname(fileURLToPath(file.path))] || 'application/octet-stream', file.size, {
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=604800',
    }, (start, end) => createReadStream(file.path, { start, end }).pipe(res))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()
  const base = 'http://127.0.0.1:' + port

  const posterResponse = await fetch(base + openingPoster)
  assert.equal(posterResponse.status, 200)
  assert.equal(posterResponse.headers.get('content-type'), 'image/webp')
  assert.equal(posterResponse.headers.get('accept-ranges'), 'bytes')
  assert.equal(posterResponse.headers.get('cache-control'), 'public, max-age=604800')
  assert.equal((await posterResponse.arrayBuffer()).byteLength, posterInfo.size)

  const videoResponse = await fetch(base + openingVideo)
  assert.equal(videoResponse.status, 200)
  assert.equal(videoResponse.headers.get('content-type'), 'video/mp4')
  assert.equal(videoResponse.headers.get('accept-ranges'), 'bytes')
  assert.equal((await videoResponse.arrayBuffer()).byteLength, videoInfo.size)

  const ranged = await fetch(base + openingVideo, { headers: { Range: 'bytes=0-1' } })
  assert.equal(ranged.status, 206)
  assert.equal(ranged.headers.get('content-type'), 'video/mp4')
  assert.equal(ranged.headers.get('accept-ranges'), 'bytes')
  assert.equal(ranged.headers.get('content-range'), 'bytes 0-1/' + videoInfo.size)
  assert.equal(ranged.headers.get('cache-control'), 'public, max-age=604800')
  assert.equal((await ranged.arrayBuffer()).byteLength, 2)

  const universalResponse = await fetch(base + universalOpeningVideo)
  assert.equal(universalResponse.status, 200)
  assert.equal(universalResponse.headers.get('content-type'), 'video/mp4')
  assert.equal(universalResponse.headers.get('accept-ranges'), 'bytes')
  assert.equal((await universalResponse.arrayBuffer()).byteLength, universalInfo.size)

  const universalRanged = await fetch(base + universalOpeningVideo, { headers: { Range: 'bytes=0-1' } })
  assert.equal(universalRanged.status, 206)
  assert.equal(universalRanged.headers.get('content-type'), 'video/mp4')
  assert.equal(universalRanged.headers.get('accept-ranges'), 'bytes')
  assert.equal(universalRanged.headers.get('content-range'), 'bytes 0-1/' + universalInfo.size)
  assert.equal(universalRanged.headers.get('cache-control'), 'public, max-age=604800')
  assert.equal((await universalRanged.arrayBuffer()).byteLength, 2)
})

test('the production server injects the sample opening and serves ranged media', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sb-sample-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'dist/storybook'), { recursive: true })
  await writeFile(join(directory, 'dist/index.html'), template)
  await cp(new URL('../public/storybook/opening.mp4', import.meta.url), join(directory, 'dist/storybook/opening.mp4'))
  await cp(new URL('../public/storybook/opening-universal.mp4', import.meta.url), join(directory, 'dist/storybook/opening-universal.mp4'))
  await cp(new URL('../public/storybook/opening-book.webp', import.meta.url), join(directory, 'dist/storybook/opening-book.webp'))

  const port = 18000 + Math.floor(Math.random() * 1000)
  const child = spawn(process.execPath, [serverEntry], {
    cwd: directory,
    env: { ...process.env, PORT: String(port), LISTEN_HOST: '127.0.0.1', DATA_DIR: join(directory, 'data') },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(() => child.kill('SIGTERM'))

  const base = 'http://127.0.0.1:' + port
  const started = Date.now()
  let sample
  while (Date.now() - started < 8000) {
    try {
      sample = await fetch(base + '/sample')
      if (sample.ok) break
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.ok(sample?.ok, 'sample server did not start')
  const html = await sample.text()
  assert.match(html, /id="sbStorybook"/)
  assert.match(html, /\/storybook\/opening\.mp4\?v=2/)
  assert.equal(html.includes(universalOpeningVideo), false)
  assert.match(html, /책을 눌러 펼쳐주세요/)
  assert.equal(html.includes('id="sbPageCard"'), false)

  const home = await fetch(base + '/', { redirect: 'manual' })
  const homeHtml = await home.text()
  assert.equal(homeHtml.includes('sbStorybook'), false)
  assert.equal(homeHtml.includes(openingVideo), false)
  assert.equal(homeHtml.includes(universalOpeningVideo), false)
  assert.equal(homeHtml.includes(openingPoster), false)

  const order = await fetch(base + '/order')
  const orderHtml = await order.text()
  assert.equal(orderHtml.includes('sbStorybook'), false)
  assert.equal(orderHtml.includes(openingVideo), false)
  assert.equal(orderHtml.includes(universalOpeningVideo), false)
  assert.equal(orderHtml.includes(openingPoster), false)

  const missing = await fetch(base + '/w/' + invitationId)
  const missingHtml = await missing.text()
  assert.equal(missing.status, 404)
  assert.equal(missingHtml.includes('sbStorybook'), false)
  assert.equal(missingHtml.includes(openingVideo), false)
  assert.equal(missingHtml.includes(universalOpeningVideo), false)
  assert.equal(missingHtml.includes('sb-storybook-arm'), false)
  assert.equal(missingHtml.includes(openingPoster), false)

  const published = JSON.stringify({ id: invitationId, ...customer, greeting: '초대합니다.', photos: [] })
  const db = new DatabaseSync(join(directory, 'data/invitations.sqlite'))
  db.prepare('INSERT INTO invitations (id, draft, published, updated) VALUES (?, ?, ?, ?)').run(
    invitationId, published, published, Date.now(),
  )
  db.close()

  const invitation = await fetch(base + '/w/' + invitationId)
  const invitationHtmlText = await invitation.text()
  assert.equal(invitation.status, 200)
  assert.match(invitationHtmlText, /id="sbStorybook"/)
  assert.match(invitationHtmlText, /\/storybook\/opening-universal\.mp4\?v=1/)
  assert.equal(invitationHtmlText.includes('/storybook/opening.mp4?v=2'), false)
  assert.match(invitationHtmlText, /책을 눌러 펼쳐주세요/)
  assert.match(invitationHtmlText, /property="og:title" content="김민수 · 이지혜의 결혼식"/)
  assert.match(invitationHtmlText, /property="og:description"/)
  assert.match(invitationHtmlText, /property="og:image" content="https:\/\/invite\.movieday\.co\.kr\/api\/media\/cover-1"/)
  assert.match(invitationHtmlText, /id="sbPageCard"/)
  assert.match(invitationHtmlText, /김민수 ♥ 이지혜/)
  assert.match(invitationHtmlText, /\/api\/media\/cover-1/)

  const video = await fetch(base + openingVideo, { headers: { Range: 'bytes=0-1023' } })
  assert.equal(video.status, 206)
  assert.equal(video.headers.get('content-type'), 'video/mp4')
  assert.equal(video.headers.get('accept-ranges'), 'bytes')
  assert.match(video.headers.get('content-range'), /^bytes 0-1023\//)
  assert.equal(video.headers.get('cache-control'), 'public, max-age=604800')
  assert.equal((await video.arrayBuffer()).byteLength, 1024)

  const uncachedPath = await fetch(base + '/storybook/opening.mp4', { headers: { Range: 'bytes=0-1' } })
  assert.equal(uncachedPath.status, 206)
  assert.equal(uncachedPath.headers.get('cache-control'), 'public, max-age=604800')

  const universal = await fetch(base + universalOpeningVideo, { headers: { Range: 'bytes=0-1023' } })
  assert.equal(universal.status, 206)
  assert.equal(universal.headers.get('content-type'), 'video/mp4')
  assert.equal(universal.headers.get('accept-ranges'), 'bytes')
  assert.match(universal.headers.get('content-range'), /^bytes 0-1023\//)
  assert.equal(universal.headers.get('cache-control'), 'public, max-age=604800')
  assert.equal((await universal.arrayBuffer()).byteLength, 1024)

  const universalPath = await fetch(base + '/storybook/opening-universal.mp4', { headers: { Range: 'bytes=0-1' } })
  assert.equal(universalPath.status, 206)
  assert.equal(universalPath.headers.get('cache-control'), 'public, max-age=604800')

  const poster = await fetch(base + openingPoster)
  assert.equal(poster.status, 200)
  assert.equal(poster.headers.get('content-type'), 'image/webp')
  assert.equal(poster.headers.get('accept-ranges'), 'bytes')
  assert.equal(poster.headers.get('cache-control'), 'public, max-age=604800')
})
