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

function assertNoStorybook(html, label) {
  assert.equal(html.includes('sbStorybook'), false, label + ' should not include sbStorybook')
  assert.equal(html.includes('sbOverlay'), false, label + ' should not include sbOverlay')
  assert.equal(html.includes('sbPageCard'), false, label + ' should not include sbPageCard')
  assert.equal(html.includes('sb-storybook-arm'), false, label + ' should not include storybook arm script')
  assert.equal(html.includes(openingVideo), false, label + ' should not include sample opening video')
  assert.equal(html.includes(universalOpeningVideo), false, label + ' should not include universal opening video')
  assert.equal(html.includes('/storybook/opening-universal.mp4'), false, label + ' should not include universal opening video')
  assert.equal(html.includes(openingPoster), false, label + ' should not include opening poster')
}

function assertUniversalStorybook(html, label) {
  assert.equal(html.includes('id="sbStorybook"'), true, label + ' should include sbStorybook')
  assert.equal(html.includes('id="sbPageCard"'), false, label + ' should not include sbPageCard')
  assert.equal(html.includes(universalOpeningVideo), true, label + ' should include universal opening video')
  assert.equal(html.includes('/storybook/opening.mp4?v=2'), false, label + ' should not include sample opening video')
  assert.match(html, /책을 눌러 펼쳐주세요/)
  assert.match(html, /건너뛰기/)
  assert.match(html, /playsinline/)
  assert.match(html, /muted/)
  assert.match(html, /video\.muted = false/)
  assert.match(html, /video\.defaultMuted = false/)
  assert.match(html, /video\.volume = 1/)
  assert.match(html, /removeAttribute\('muted'\)/)
}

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
  assert.ok(fromSource.indexOf('id="sb-storybook-arm"') < fromSource.indexOf('id="sbStorybook"'))
  const playAt = fromSource.indexOf('id="sb-storybook-play"')
  assert.ok(fromSource.indexOf('id="sbStorybook"') < playAt)
  assert.ok(playAt < fromSource.indexOf('<div id="app"></div>'))
  assert.match(fromSource, /src="\/src\/main\.js"/)
  const invitation = invitationHtml(template, invitationId, customer)
  const published = customerStorybookHtml(invitation)
  const order = orderPreviewHtml(template)

  assertNoStorybook(template, 'template')
  assert.equal(invitation.includes('__sbWantOpen'), false)
  assertNoStorybook(invitation, 'customer invitation html')
  assert.match(invitation, /김민수 · 이지혜의 결혼식/)
  assert.match(invitation, /property="og:title" content="김민수 · 이지혜의 결혼식"/)
  assertNoStorybook(order, 'order preview')
  assertUniversalStorybook(sample, 'sample invitation')
  assert.equal(sample.includes('다시 보기'), false)
  assert.equal(sample.includes('김민수'), false)
  assert.match(sample, /preload="auto"/)
  assert.match(sample, /playsinline/)
  assert.match(sample, /#sbStorybook \.film\{z-index:0;opacity:1/)
  assert.match(published, /preload="auto"/)
  assert.match(published, /primePlayback/)
  assert.match(published, /requestVideoFrameCallback/)
  assert.match(sample, /webkit-playsinline/)
  assert.match(sample, /muted/)
  assert.match(sample, /object-fit:cover/)
  assert.match(sample, /class="frame"/)
  assert.match(sample, /min-width:32rem/)
  assert.match(sample, /min\(29rem,calc\(100dvh \* 9 \/ 16\),100%\)/)
  assert.match(sample, /aspect-ratio:9\/16/)
  assert.ok(sample.indexOf('id="sb-storybook-arm"') < sample.indexOf('id="sbStorybook"'))
  assert.ok(sample.indexOf('id="sbVideo"') < sample.indexOf('id="sb-storybook-play"'))
  assert.ok(sample.indexOf('id="sb-storybook-play"') < sample.indexOf('<div id="app"></div>'))
  assert.match(sample, /<script type="module" crossorigin src="\/assets\/index-abc123\.js"><\/script>/)
  assert.match(sample, /\/storybook\/opening-universal\.mp4\?v=7/)
  assert.equal(universalOpeningVideo, '/storybook/opening-universal.mp4?v=7')
  assert.match(sample, /cdn\.jsdelivr\.net/)
  assert.match(sample, /method: 'HEAD'/)
  assert.match(sample, /__sbFilmBytes = 2691813/)
  assert.equal(sample.includes('opening-universal.mp4?v=6'), false)
  assert.match(sample, /createObjectURL/)
  assert.equal(sample.includes('opening-universal.mp4?v=5'), false)
  assert.equal(sample.includes('as="fetch"'), false)
  assert.equal(openingVideo, '/storybook/opening.mp4?v=2')
  assert.match(sample, /\/storybook\/opening-book\.webp/)
  assert.match(sample, /fetchpriority="high"/)
  assert.equal(sample.includes('coverLeaf'), false)
  assert.equal(sample.includes('Once upon a time'), false)
  assert.equal(sample.split('id="sbStorybook"').length - 1, 1)
  assert.match(sample, /transform = 'none'/)
  assert.equal(sample.includes('PAGE_TRACK'), false)

  assertUniversalStorybook(published, 'published invitation')
  assert.match(published, /\/storybook\/opening-universal\.mp4\?v=7/)
  assert.match(published, /createObjectURL/)
  assert.match(published, /김민수 · 이지혜의 결혼식/)
  assert.match(published, /property="og:title" content="김민수 · 이지혜의 결혼식"/)
  assert.match(published, /property="og:description"/)
  assert.match(published, /property="og:image" content="https:\/\/invite\.movieday\.co\.kr\/api\/media\/cover-1"/)
  assert.equal(published.split('id="sbStorybook"').length - 1, 1)
  assert.ok(published.indexOf('id="sb-storybook-arm"') < published.indexOf('id="sbStorybook"'))
  assert.ok(published.indexOf('id="sbVideo"') < published.indexOf('id="sb-storybook-play"'))
  assert.ok(published.indexOf('id="sb-storybook-play"') < published.indexOf('<div id="app"></div>'))
  assert.match(published, /class="frame"/)
  assert.match(published, /min-width:32rem/)
  assert.match(published, /min\(29rem,calc\(100dvh \* 9 \/ 16\),100%\)/)
})

test('the universal opening dissolves into the invitation without a page card', () => {
  const sample = sampleStorybookHtml(template)
  const published = customerStorybookHtml(invitationHtml(template, invitationId, customer))
  const css = readFileSync(new URL('./storybook/customer-overlay.css', import.meta.url), 'utf8')
  const stage = readFileSync(new URL('./storybook/customer-stage.html', import.meta.url), 'utf8')
  const script = readFileSync(new URL('./storybook/customer-overlay.js', import.meta.url), 'utf8')

  assert.match(stage, /<div class="frame">/)
  assert.match(stage, /<video class="film" id="sbVideo"/)
  assert.equal(stage.includes('src="/storybook/opening-universal.mp4'), false)
  assert.match(stage, /id="sbWait"/)
  assert.match(stage, /fetchpriority="high"/)
  assert.match(stage, /poster="https:\/\/cdn\.jsdelivr\.net\/gh\/choi9132356-lgtm\/movieday-invitation@feat\/mobile-invitation-mvp\/public\/storybook\/opening-book\.webp"/)
  assert.match(stage, /opening-book\.webp/)
  assert.match(stage, /cdn\.jsdelivr\.net/)
  assert.equal(stage.includes('sbPageCard'), false)
  assert.equal(css.includes('#sbPageCard'), false)
  assert.equal(script.includes('sbPageCard'), false)
  assert.match(css, /#sbStorybook \.stage\{position:fixed;inset:0/)
  assert.match(css, /#sbStorybook \.frame\{position:absolute;inset:0\}/)
  assert.match(css, /#sbStorybook \.film\{z-index:0;opacity:1/)
  assert.match(css, /#sbStorybook \.poster\{z-index:1;opacity:1\}/)
  assert.match(css, /#sbStorybook.sb-playing \.poster\{opacity:0\}/)
  assert.match(css, /#sbStorybook.sb-opening \.prompt\{opacity:0;transition:none\}/)
  assert.match(script, /sb-opening/)
  assert.equal(css.includes('transition:opacity .12s ease'), false)
  assert.equal(css.includes('.film{opacity:0'), false)
  assert.match(css, /object-fit:cover/)
  assert.match(css, /object-position:center center/)
  assert.match(css, /#f4e4c8/)
  assert.match(css, /@media \(min-width:32rem\)/)
  assert.match(css, /width:min\(29rem,calc\(100dvh \* 9 \/ 16\),100%\)/)
  assert.match(css, /height:min\(100dvh,calc\(29rem \* 16 \/ 9\)\)/)
  assert.match(css, /max-width:29rem;max-height:100dvh;aspect-ratio:9\/16/)
  assert.match(css, /#6d5b86/)
  assert.match(script, /prefers-reduced-motion/)
  assert.match(script, /video\.play\(\)/)
  assert.match(script, /video\.muted = false/)
  assert.match(script, /video\.defaultMuted = false/)
  assert.match(script, /video\.volume = 1/)
  assert.match(script, /removeAttribute\('muted'\)/)
  assert.match(script, /playMutedFallback/)
  assert.match(script, /video\.volume = 0/)
  assert.match(script, /fadeOut/)
  assert.match(script, /requestAnimationFrame/)
  assert.match(script, /cancelAnimationFrame/)
  assert.match(script, /FADE_AT = 5\.60/)
  assert.match(script, /FADE_MS = 1100/)
  assert.match(script, /smootherstep/)
  assert.match(script, /scale\(0\.94\)/)
  assert.match(script, /0\.94 \+ 0\.06 \* eased/)
  assert.match(script, /transform = 'none'/)
  assert.match(script, /playbackRate = 1/)
  assert.match(script, /STALL_MS/)
  assert.match(script, /addEventListener\('playing'/)
  assert.match(script, /addEventListener\('ended'/)
  assert.match(script, /addEventListener\('error'/)
  assert.match(script, /requestVideoFrameCallback/)
  assert.match(script, /primePlayback/)
  assert.match(script, /createObjectURL|__sbBlobUrl/)
  assert.match(script, /blob:/)
  assert.match(script, /sb-waiting/)
  assert.match(script, /sb-opening-done/)
  assert.match(sample, /sb-main-media/)
  assert.match(sample, /2500/)
  assert.match(css, /sb-film-ready/)
  assert.match(css, /translateZ\(0\)/)
  assert.match(script, /if \(!video\.paused\)/)
  assert.equal(script.includes('video.load('), false)
  assert.match(css, /sb-waiting/)
  assert.equal(script.includes('currentTime ='), false)
  assert.equal(script.includes('timeupdate'), false)
  assert.match(sample, /__sbPlayArmed/)
  assert.equal(sample.includes('video.load('), false)
  assert.equal(sample.includes('sbStorybook'), true)
  assert.equal(sample.includes('id="sbPageCard"'), false)
  assert.match(sample, /transform = 'none'/)
  assert.equal(sample.includes('PAGE_TRACK'), false)
  assert.match(published, /transform = 'none'/)
  assert.equal(published.includes('PAGE_TRACK'), false)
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
  assert.ok(universalInfo.size > 2_000_000)
  assert.ok(universalInfo.size < 3_500_000)
  const bytes = await readFile(video)
  assert.ok(bytes.indexOf(Buffer.from('moov')) < bytes.indexOf(Buffer.from('mdat')))
  assert.equal(bytes.includes(Buffer.from('mp4a')), false)
  const universalBytes = await readFile(universal)
  assert.ok(universalBytes.indexOf(Buffer.from('moov')) < universalBytes.indexOf(Buffer.from('mdat')))
  assert.equal(universalBytes.includes(Buffer.from('mp4a')), true)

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
  assert.equal((await universalResponse.arrayBuffer()).byteLength, universalInfo.size)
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
    env: {
      ...process.env, PORT: String(port), LISTEN_HOST: '127.0.0.1', DATA_DIR: join(directory, 'data'),
      ADMIN_PASSWORD: 'test-pass',
    },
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
  assertUniversalStorybook(html, 'sample invitation')
  assert.match(html, /id="sbStorybook"/)
  assert.match(html, /\/storybook\/opening-universal\.mp4\?v=7/)
  assert.match(html, /createObjectURL/)
  assert.match(html, /cdn\.jsdelivr\.net/)
  assert.match(html, /__sbFilmBytes = 2691813/)
  assert.match(html, /책을 눌러 펼쳐주세요/)
  assert.match(html, /class="frame"/)
  assert.match(html, /min-width:32rem/)
  assert.equal(html.includes('id="sbPageCard"'), false)
  assert.equal(html.includes(openingVideo), false)
  assert.equal(html.includes('/storybook/opening.mp4?v=2'), false)

  const home = await fetch(base + '/', { redirect: 'manual' })
  const homeHtml = await home.text()
  assertNoStorybook(homeHtml, 'home')

  const order = await fetch(base + '/order')
  const orderHtml = await order.text()
  assertNoStorybook(orderHtml, 'order')

  const adminAuth = { authorization: 'Basic ' + Buffer.from('admin:test-pass').toString('base64') }
  const admin = await fetch(base + '/admin', { headers: adminAuth })
  const adminHtml = await admin.text()
  assert.equal(admin.status, 200)
  assertNoStorybook(adminHtml, 'admin')

  const adminOrders = await fetch(base + '/admin/orders', { headers: adminAuth })
  const adminOrdersHtml = await adminOrders.text()
  assert.equal(adminOrders.status, 200)
  assertNoStorybook(adminOrdersHtml, 'admin orders')

  const missing = await fetch(base + '/w/' + invitationId)
  const missingHtml = await missing.text()
  assert.equal(missing.status, 404)
  assertNoStorybook(missingHtml, 'missing invitation')

  const published = JSON.stringify({ id: invitationId, ...customer, greeting: '초대합니다.', photos: [] })
  const db = new DatabaseSync(join(directory, 'data/invitations.sqlite'))
  db.prepare('INSERT INTO invitations (id, draft, published, updated) VALUES (?, ?, ?, ?)').run(
    invitationId, published, published, Date.now(),
  )
  db.close()

  const invitation = await fetch(base + '/w/' + invitationId)
  const invitationHtmlText = await invitation.text()
  assert.equal(invitation.status, 200)
  assertUniversalStorybook(invitationHtmlText, 'published invitation')
  assert.match(invitationHtmlText, /class="frame"/)
  assert.match(invitationHtmlText, /min\(29rem,calc\(100dvh \* 9 \/ 16\),100%\)/)
  assert.match(invitationHtmlText, /property="og:title" content="김민수 · 이지혜의 결혼식"/)
  assert.match(invitationHtmlText, /property="og:description"/)
  assert.match(invitationHtmlText, /property="og:image" content="https:\/\/invite\.movieday\.co\.kr\/api\/media\/cover-1"/)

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

  const poster = await fetch(base + openingPoster)
  assert.equal(poster.status, 200)
  assert.equal(poster.headers.get('content-type'), 'image/webp')
  assert.equal(poster.headers.get('accept-ranges'), 'bytes')
  assert.equal(poster.headers.get('cache-control'), 'public, max-age=604800')
})
