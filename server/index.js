import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { invitationRoutes, sendRange } from './invitations.js'
import { resolvePublicPath } from './public-paths.js'

import { invitationHtml } from './invitation-html.js'
import { logMailEnv } from './mail.js'
import { logOrderSheetEnv } from './order-sheet.js'
import { orderPreviewHtml } from './order-preview.js'
import { customerStorybookHtml } from './storybook-overlay.js'

logMailEnv()
logOrderSheetEnv()

const root = resolve('dist')
const password = process.env.ADMIN_PASSWORD
const route = invitationRoutes({ directory: process.env.DATA_DIR || '.invitation-data', password, renderInvitationPage })
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
}

async function renderInvitationPage(req, res, id, invitation) {
  const template = await readFile(resolve(root, 'index.html'), 'utf8')
  const page = invitationHtml(template, id, invitation)
  const legacyBookOpening = invitation && invitation.theme !== 'theater' && invitation.theme !== 'popup' && invitation.opening !== 'tap'
  const html = legacyBookOpening ? customerStorybookHtml(page) : page
  res.writeHead(invitation ? 200 : 404, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(req.method === 'HEAD' ? undefined : html)
}

async function staticPage(req, res) {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  const admin = /^\/admin(?:\/orders)?\/?$/.test(path)
  if (admin && !password) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
    return res.end('관리자 비밀번호 설정이 필요합니다.')
  }
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405)
    return res.end()
  }
  const route = resolvePublicPath(path)
  const orderPage = path.replace(/\/$/, '') === '/order' || path === '/'
  if (orderPage && ['GET', 'HEAD'].includes(req.method)) {
    const template = await readFile(resolve(root, 'index.html'), 'utf8')
    const html = orderPreviewHtml(template)
    const body = Buffer.from(html)
    const headers = {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (route.type === 'redirect') headers.Location = route.location
    res.writeHead(route.type === 'redirect' ? 302 : 200, headers)
    return res.end(req.method === 'HEAD' ? undefined : body)
  }
  const samplePath = path.replace(/\/$/, '')
  const sampleTheme = new URL(req.url, 'http://localhost').searchParams.get('theme')
  const extraSample = samplePath === '/sample/theater' || samplePath === '/sample/popup' || (samplePath === '/sample' && (sampleTheme === 'theater' || sampleTheme === 'popup'))
  if (samplePath === '/sample' || extraSample) {
    const template = await readFile(resolve(root, 'index.html'), 'utf8')
    const html = template
    const body = Buffer.from(html)
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    return res.end(req.method === 'HEAD' ? undefined : body)
  }
  const appPage = route.type === 'app'
  const file = resolve(root, appPage ? 'index.html' : '.' + path)
  const info = file.startsWith(root + sep) && await stat(file).catch(() => null)
  if (!info?.isFile()) {
    res.writeHead(404)
    return res.end()
  }
  const openingAsset = path === '/storybook/opening.mp4' || path === '/storybook/opening-universal.mp4' || path === '/storybook/opening-book.webp'
  const previewAsset = path.startsWith('/wedding-preview/')
  return sendRange(req, res, types[extname(file)] || 'application/octet-stream', info.size,
    { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': appPage ? 'no-store' : openingAsset || previewAsset ? 'public, max-age=604800' : 'no-cache' },
    (start, end) => createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res))
}

createServer(async (req, res) => {
  try {
    await route(req, res, () => staticPage(req, res))
  } catch (error) {
    if (res.headersSent) return res.destroy()
    res.writeHead(error instanceof URIError ? 400 : 500)
    res.end()
  }
}).listen(Number(process.env.PORT || 8080), process.env.LISTEN_HOST || '0.0.0.0')
