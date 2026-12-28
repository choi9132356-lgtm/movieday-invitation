import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  autoBackgrounds, buildRenderConfig, defaultPolaroidCaptions, photoVideoMaxPhotos,
  photoVideoMinPhotos, photoVideoProduct, photoVideoSlots, photoVideoStatusLabel,
  reuseConflicts, songById,
} from '../src/photo-video.js'
import { seoulDate, seoulMidnight } from '../src/order-shared.js'
import { sendMail, canSendMail } from './mail.js'

const photoBodyBytes = 120 * 1024 * 1024
const hourMs = 60 * 60 * 1000
const attempts = new Map()
const numberAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

class PhotoOrderError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function boundedInt(name, fallback, max) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  if (!/^\d+$/.test(raw)) return fallback
  const value = Number(raw)
  return Number.isSafeInteger(value) && value <= max ? value : fallback
}

function dailyCap() {
  return boundedInt('PHOTO_VIDEO_DAILY_CAP', 8, 10_000)
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for']
  const value = typeof forwarded === 'string' && forwarded ? forwarded.split(',')[0].trim() : req.socket?.remoteAddress
  return (value || 'unknown').slice(0, 64)
}

function allow(ip, now) {
  const recent = (attempts.get(ip) || []).filter(time => now - time < hourMs)
  if (recent.length >= 8) {
    attempts.set(ip, recent)
    return false
  }
  recent.push(now)
  attempts.set(ip, recent)
  return true
}

function validEmail(value) {
  return value.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !/[\r\n]/.test(value)
}

function validPhone(value) {
  const digits = value.replace(/\D/g, '')
  return value.length <= 30 && /^[+\d][\d\s-]{7,28}$/.test(value) && digits.length >= 9 && digits.length <= 15
}

function validDate(value) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
}

function imageKind(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') return 'image/png'
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return ''
}

function isMp4(buffer) {
  return buffer.length > 12 && buffer.toString('ascii', 4, 8) === 'ftyp'
}

function safeName(name) {
  const base = String(name || 'upload').split(/[/\\]/).pop().replace(/[\r\n"]/g, '').slice(0, 180)
  return base || 'upload'
}

function normalizeName(value) {
  return String(value || '').trim().replace(/\s+/g, '').toLowerCase()
}

function phoneDigits(value) {
  return String(value || '').replace(/\D/g, '')
}

async function readBody(req, limit) {
  const declared = Number(req.headers['content-length'] || 0)
  if (declared > limit) throw new PhotoOrderError(413, '첨부 용량이 너무 큽니다. 사진을 줄여 다시 올려 주세요.')
  const chunks = []
  let length = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > limit) {
      req.resume()
      throw new PhotoOrderError(413, '첨부 용량이 너무 큽니다. 사진을 줄여 다시 올려 주세요.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function formFrom(req, limit = photoBodyBytes) {
  const body = await readBody(req, limit)
  return new Response(body, { headers: { 'Content-Type': req.headers['content-type'] || '' } }).formData()
}

async function readJson(req) {
  const body = await readBody(req, 64 * 1024)
  return JSON.parse(body.toString('utf8') || '{}')
}

function orderNumber(now) {
  const day = seoulDate(now).slice(2).replaceAll('-', '')
  const suffix = Array.from(randomBytes(4), byte => numberAlphabet[byte % numberAlphabet.length]).join('')
  return 'PV' + day + '-' + suffix
}

function workerSecret() {
  return process.env.RENDER_WORKER_SECRET || ''
}

function workerAuthorized(req) {
  const secret = workerSecret()
  const header = String(req.headers.authorization || '')
  if (!secret || !header.startsWith('Bearer ')) return false
  const given = Buffer.from(header.slice(7))
  const expected = Buffer.from(secret)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export function photoOrderRoutes({ db, json, sameSite, sendRange }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS photo_orders (
      id TEXT PRIMARY KEY,
      number TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      access_token TEXT NOT NULL UNIQUE,
      groom TEXT NOT NULL,
      bride TEXT NOT NULL,
      wedding_date TEXT NOT NULL,
      orderer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      song TEXT NOT NULL,
      captions TEXT NOT NULL,
      assignments TEXT NOT NULL,
      crops TEXT NOT NULL,
      backgrounds TEXT NOT NULL,
      render_config TEXT NOT NULL,
      failure_note TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS photo_orders_created ON photo_orders(created_at);
    CREATE TABLE IF NOT EXISTS photo_order_files (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      role TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      contents BLOB NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      width INTEGER,
      height INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS photo_order_files_order ON photo_order_files(order_id, role, position);
    CREATE TABLE IF NOT EXISTS photo_render_jobs (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      claimed_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)

  const insertOrder = db.prepare(`INSERT INTO photo_orders (
    id, number, status, access_token, groom, bride, wedding_date, orderer_name, phone, email,
    song, captions, assignments, crops, backgrounds, render_config, failure_note, created_at, updated_at
  ) VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
  const insertFile = db.prepare(`INSERT INTO photo_order_files
    (id, order_id, role, name, type, contents, position, width, height, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const insertJob = db.prepare(`INSERT INTO photo_render_jobs (id, order_id, status, attempts, claimed_at, created_at, updated_at)
    VALUES (?, ?, 'queued', 0, NULL, ?, ?)`)
  const countToday = db.prepare('SELECT count(*) AS total FROM photo_orders WHERE created_at >= ?')
  const numberTaken = db.prepare('SELECT 1 FROM photo_orders WHERE number = ?')
  const readOrder = db.prepare('SELECT * FROM photo_orders WHERE id = ?')
  const readByToken = db.prepare('SELECT * FROM photo_orders WHERE access_token = ?')
  const listOrders = db.prepare('SELECT * FROM photo_orders ORDER BY created_at DESC LIMIT 200')
  const filesFor = db.prepare(`SELECT id, order_id, role, name, type, length(contents) AS size, position, width, height, created_at
    FROM photo_order_files WHERE order_id = ? ORDER BY role, position`)
  const readFile = db.prepare('SELECT * FROM photo_order_files WHERE id = ? AND order_id = ?')
  const lookupRows = db.prepare('SELECT access_token, orderer_name, phone, groom, bride, wedding_date FROM photo_orders ORDER BY created_at DESC')

  function present(order, admin, req) {
    const files = filesFor.all(order.id)
    const video = files.find(file => file.role === 'video')
    const token = order.access_token
    return {
      id: order.id,
      productType: photoVideoProduct,
      productLabel: '포토 식전영상',
      test: true,
      number: order.number,
      status: order.status,
      statusLabel: photoVideoStatusLabel[order.status] || order.status,
      groom: order.groom,
      bride: order.bride,
      weddingDate: order.wedding_date,
      ordererName: order.orderer_name,
      phone: admin ? order.phone : undefined,
      email: admin ? order.email : undefined,
      song: order.song,
      songTitle: songById(order.song).title,
      captions: JSON.parse(order.captions),
      assignments: JSON.parse(order.assignments),
      crops: JSON.parse(order.crops),
      backgrounds: JSON.parse(order.backgrounds),
      failureNote: order.failure_note,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      statusPath: '/order/photo/s/' + token,
      photos: files.filter(file => file.role === 'photo').map(file => ({
        id: file.id,
        name: file.name,
        width: file.width,
        height: file.height,
        url: admin
          ? '/api/admin/photo-orders/' + order.id + '/files/' + file.id
          : '/api/photo-video/access/' + token + '/files/' + file.id,
      })),
      video: video ? {
        id: video.id,
        name: video.name,
        url: admin
          ? '/api/admin/photo-orders/' + order.id + '/files/' + video.id
          : '/api/photo-video/access/' + token + '/video',
      } : null,
      renderConfig: admin ? JSON.parse(order.render_config) : undefined,
      origin: req ? undefined : undefined,
    }
  }

  function info(req, res) {
    const remaining = Math.max(0, dailyCap() - countToday.get(seoulMidnight(new Date())).total)
    json(res, 200, {
      product: photoVideoProduct,
      test: true,
      priceLabel: '테스트 기간 무료',
      turnaround: '요청 후 약 20–40분',
      remainingToday: remaining,
      dailyCap: dailyCap(),
      minPhotos: photoVideoMinPhotos,
      maxPhotos: photoVideoMaxPhotos,
      mailConfigured: canSendMail(),
    })
  }

  async function create(req, res) {
    if (!sameSite(req)) throw new PhotoOrderError(403, '주문 화면에서 신청해 주세요.')
    if (!allow(clientIp(req), Date.now())) throw new PhotoOrderError(429, '잠시 후 다시 신청해 주세요.')
    const form = await formFrom(req)
    const input = JSON.parse(String(form.get('details') || ''))
    const groom = String(input.groom || '').trim()
    const bride = String(input.bride || '').trim()
    const date = String(input.date || '').trim()
    const ordererName = String(input.ordererName || '').trim()
    const phone = String(input.phone || '').trim()
    const email = String(input.email || '').trim().toLowerCase()
    if (!groom || groom.length > 40 || !bride || bride.length > 40) throw new PhotoOrderError(400, '신랑과 신부 이름을 입력해 주세요.')
    if (!validDate(date)) throw new PhotoOrderError(400, '예식일을 확인해 주세요.')
    if (!ordererName || ordererName.length > 40) throw new PhotoOrderError(400, '주문자 이름을 입력해 주세요.')
    if (!validPhone(phone)) throw new PhotoOrderError(400, '휴대폰 번호 형식을 확인해 주세요.')
    if (!validEmail(email)) throw new PhotoOrderError(400, '이메일 형식을 확인해 주세요.')
    const song = songById(input.song).id
    const captions = normalizeCaptions(input.captions)
    const photos = await collectPhotos(form.getAll('photos'), input.photos)
    if (photos.length < photoVideoMinPhotos) throw new PhotoOrderError(400, '사진을 15장 이상 올려 주세요.')
    const assignments = normalizeAssignments(input.assignments, photos)
    const crops = normalizeCrops(input.crops)
    const backgrounds = normalizeBackgrounds(input.backgrounds, photos, assignments)
    const conflicts = reuseConflicts(assignments)
    if (conflicts.length) throw new PhotoOrderError(400, '같은 사진은 바로 이어지는 장면에 다시 넣을 수 없습니다.')
    if (photoVideoSlots.some(slot => !assignments[slot.number])) throw new PhotoOrderError(400, '29개 사진 칸을 모두 채워 주세요.')

    const now = Date.now()
    const id = randomUUID()
    const accessToken = randomBytes(16).toString('hex')
    let number = ''
    db.exec('BEGIN IMMEDIATE')
    try {
      if (countToday.get(seoulMidnight(new Date(now))).total >= dailyCap()) {
        throw new PhotoOrderError(429, '오늘은 식전영상 테스트 신청이 마감되었습니다. 내일 다시 신청해 주세요.')
      }
      for (let attempt = 0; attempt < 5; attempt += 1) {
        number = orderNumber(new Date(now))
        if (!numberTaken.get(number)) break
        number = ''
      }
      if (!number) throw new PhotoOrderError(500, '주문번호를 만들지 못했습니다.')
      const photoFiles = {}
      photos.forEach((photo, position) => {
        const fileId = randomUUID()
        photoFiles[photo.clientId] = photo.name.replace(/\.[^.]+$/, '') + '-' + fileId.slice(0, 8) + '.' + photo.ext
        insertFile.run(fileId, id, 'photo', photoFiles[photo.clientId], photo.type, photo.bytes, position, photo.width, photo.height, now)
        photo.fileId = fileId
      })
      const renderConfig = buildRenderConfig({
        id, number, groom, bride, date, song, captions, assignments, crops, backgrounds,
        photoFiles,
        photos: photos.map(photo => ({ id: photo.clientId, file: photoFiles[photo.clientId], width: photo.width, height: photo.height })),
      })
      insertOrder.run(id, number, accessToken, groom, bride, date, ordererName, phone, email, song,
        JSON.stringify(captions), JSON.stringify(assignments), JSON.stringify(crops), JSON.stringify(backgrounds),
        JSON.stringify(renderConfig), now, now)
      insertJob.run(randomUUID(), id, now, now)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    const statusPath = '/order/photo/s/' + accessToken
    void sendMailSafe(email, {
      subject: number + ' 포토 식전영상 테스트 신청이 접수되었습니다',
      text: [
        '안녕하세요, 무비데이스튜디오입니다.',
        '',
        groom + ' · ' + bride + ' 님의 포토 식전영상 테스트 신청을 받았습니다.',
        '주문번호 ' + number,
        '테스트 기간에는 결제 없이 제작합니다.',
        '',
        '진행 상황은 아래 주소에서 확인할 수 있습니다.',
        originFor(req, statusPath),
        '',
        '영상이 완성되면 다운로드 주소를 이메일로도 보내 드립니다.',
        '',
        '무비데이스튜디오',
      ].join('\n'),
    })
    if (process.env.PHOTO_VIDEO_INLINE_STUB === '1') queueMicrotask(() => runInlineStub(id).catch(error => console.error(error)))
    json(res, 201, { number, status: 'queued', statusLabel: '대기', statusPath, test: true })
  }

  function normalizeCaptions(value) {
    const source = Array.isArray(value) ? value : defaultPolaroidCaptions
    return defaultPolaroidCaptions.map((fallback, index) => {
      const item = source[index] || fallback
      const kr = String(item.kr || fallback.kr).trim().slice(0, 40)
      const en = String(item.en || fallback.en).trim().slice(0, 60)
      if (!kr || !en) throw new PhotoOrderError(400, '폴라로이드 문구를 확인해 주세요.')
      return { kr, en }
    })
  }

  async function collectPhotos(files, meta) {
    if (!Array.isArray(files) || files.length > photoVideoMaxPhotos) throw new PhotoOrderError(400, '사진은 최대 40장까지 올릴 수 있습니다.')
    const widths = Array.isArray(meta) ? meta : []
    const photos = []
    for (const [index, file] of files.entries()) {
      if (!file || typeof file.arrayBuffer !== 'function') throw new PhotoOrderError(400, '사진을 확인해 주세요.')
      const bytes = Buffer.from(await file.arrayBuffer())
      if (bytes.length > 12 * 1024 * 1024) throw new PhotoOrderError(400, '사진 한 장은 12MB 이하여야 합니다.')
      const type = imageKind(bytes)
      if (!type) throw new PhotoOrderError(400, 'JPEG, PNG, WebP 사진만 올릴 수 있어요.')
      const info = widths[index] || {}
      photos.push({
        clientId: String(info.id || 'p' + index),
        name: safeName(file.name),
        type,
        ext: type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg',
        bytes,
        width: Number(info.width) || null,
        height: Number(info.height) || null,
      })
    }
    return photos
  }

  function normalizeAssignments(value, photos) {
    const ids = new Set(photos.map(photo => photo.clientId))
    const assignments = {}
    for (const slot of photoVideoSlots) {
      const photoId = value?.[slot.number] || value?.[String(slot.number)]
      if (!ids.has(photoId)) throw new PhotoOrderError(400, slot.number + '번 칸의 사진을 확인해 주세요.')
      assignments[slot.number] = photoId
    }
    return assignments
  }

  function normalizeCrops(value) {
    const crops = {}
    for (const slot of photoVideoSlots) {
      const crop = value?.[slot.number] || value?.[String(slot.number)] || {}
      crops[slot.number] = {
        focusX: clamp(crop.focusX, 0.5),
        focusY: clamp(crop.focusY, 0.38),
      }
    }
    return crops
  }

  function normalizeBackgrounds(value, photos, assignments) {
    const ids = new Set(photos.map(photo => photo.clientId))
    const chosen = Array.isArray(value) ? value.filter(id => ids.has(id)).slice(0, 4) : []
    if (chosen.length === 4) return chosen
    return autoBackgrounds(photos.map(photo => ({ id: photo.clientId })), assignments)
  }

  function clamp(value, fallback) {
    const number = Number(value)
    if (!Number.isFinite(number)) return fallback
    return Math.min(1, Math.max(0, number))
  }

  function publicStatus(req, res, token) {
    const order = readByToken.get(token)
    if (!order) throw new PhotoOrderError(404, '주문을 찾을 수 없습니다.')
    json(res, 200, present(order, false, req))
  }

  async function lookup(req, res) {
    if (!sameSite(req)) throw new PhotoOrderError(403, '주문 찾기 화면에서 조회해 주세요.')
    const input = await readJson(req)
    const name = normalizeName(input.ordererName)
    const digits = phoneDigits(input.phone)
    const matches = name && digits.length >= 9
      ? lookupRows.all().filter(order => normalizeName(order.orderer_name) === name && phoneDigits(order.phone) === digits)
      : []
    if (!matches.length) throw new PhotoOrderError(404, '주문자 이름과 휴대폰 번호가 일치하는 주문을 찾지 못했습니다.')
    json(res, 200, {
      statusPath: '/order/photo/s/' + matches[0].access_token,
      matches: matches.map(order => ({
        statusPath: '/order/photo/s/' + order.access_token,
        groom: order.groom,
        bride: order.bride,
        weddingDate: order.wedding_date,
        productLabel: '포토 식전영상',
      })),
    })
  }

  function sendStored(req, res, file, download) {
    if (!file) throw new PhotoOrderError(404, '파일을 찾을 수 없습니다.')
    const bytes = Buffer.from(file.contents)
    sendRange(req, res, file.type, bytes.length, {
      'Content-Disposition': (download ? 'attachment' : 'inline') + '; filename="' + safeName(file.name).replace(/"/g, '') + '"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }, (start, end) => {
      res.end(bytes.subarray(start, end + 1))
    })
  }

  function adminList(req, res) {
    json(res, 200, { orders: listOrders.all().map(order => present(order, true, req)) })
  }

  function claim(req, res) {
    if (!workerAuthorized(req)) throw new PhotoOrderError(401, '렌더 작업자 인증이 필요합니다.')
    const now = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      const job = db.prepare(`SELECT * FROM photo_render_jobs WHERE status = 'queued' OR (status = 'rendering' AND claimed_at < ?)
        ORDER BY created_at ASC LIMIT 1`).get(now - 50 * 60 * 1000)
      if (!job) {
        db.exec('COMMIT')
        return json(res, 200, { job: null })
      }
      db.prepare(`UPDATE photo_render_jobs SET status = 'rendering', attempts = attempts + 1, claimed_at = ?, updated_at = ? WHERE id = ?`)
        .run(now, now, job.id)
      db.prepare(`UPDATE photo_orders SET status = 'rendering', updated_at = ? WHERE id = ?`).run(now, job.order_id)
      db.exec('COMMIT')
      const order = readOrder.get(job.order_id)
      const photos = db.prepare(`SELECT id, name FROM photo_order_files WHERE order_id = ? AND role = 'photo' ORDER BY position`).all(order.id)
      json(res, 200, {
        job: {
          id: job.id,
          orderId: order.id,
          number: order.number,
          config: JSON.parse(order.render_config),
          photos: photos.map(photo => ({
            id: photo.id,
            name: photo.name,
            url: '/api/render-worker/jobs/' + job.id + '/photos/' + photo.id,
          })),
        },
      })
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function workerPhoto(req, res, jobId, fileId) {
    if (!workerAuthorized(req)) throw new PhotoOrderError(401, '렌더 작업자 인증이 필요합니다.')
    const job = db.prepare('SELECT * FROM photo_render_jobs WHERE id = ?').get(jobId)
    if (!job) throw new PhotoOrderError(404, '작업을 찾을 수 없습니다.')
    sendStored(req, res, readFile.get(fileId, job.order_id), false)
  }

  async function complete(req, res, jobId) {
    if (!workerAuthorized(req)) throw new PhotoOrderError(401, '렌더 작업자 인증이 필요합니다.')
    const job = db.prepare('SELECT * FROM photo_render_jobs WHERE id = ?').get(jobId)
    if (!job) throw new PhotoOrderError(404, '작업을 찾을 수 없습니다.')
    const form = await formFrom(req, 400 * 1024 * 1024)
    const file = form.get('video')
    if (!file || typeof file.arrayBuffer !== 'function') throw new PhotoOrderError(400, '완성 영상을 올려 주세요.')
    const bytes = Buffer.from(await file.arrayBuffer())
    if (!isMp4(bytes) || bytes.length > 400 * 1024 * 1024) throw new PhotoOrderError(400, 'MP4 영상을 확인해 주세요.')
    const now = Date.now()
    db.prepare(`DELETE FROM photo_order_files WHERE order_id = ? AND role = 'video'`).run(job.order_id)
    insertFile.run(randomUUID(), job.order_id, 'video', 'photo-ceremony.mp4', 'video/mp4', bytes, 0, null, null, now)
    db.prepare(`UPDATE photo_render_jobs SET status = 'completed', updated_at = ? WHERE id = ?`).run(now, job.id)
    db.prepare(`UPDATE photo_orders SET status = 'completed', failure_note = NULL, updated_at = ? WHERE id = ?`).run(now, job.order_id)
    const order = readOrder.get(job.order_id)
    void sendMailSafe(order.email, {
      subject: order.number + ' 포토 식전영상이 완성되었습니다',
      text: [
        '안녕하세요, 무비데이스튜디오입니다.',
        '',
        order.groom + ' · ' + order.bride + ' 님의 포토 식전영상이 완성되었습니다.',
        '아래 주소에서 영상을 내려받을 수 있습니다.',
        originFor(req, '/order/photo/s/' + order.access_token),
        '',
        '음악: ' + songById(order.song).credit,
        '',
        '무비데이스튜디오',
      ].join('\n'),
    })
    json(res, 200, { ok: true })
  }

  async function fail(req, res, jobId) {
    if (!workerAuthorized(req)) throw new PhotoOrderError(401, '렌더 작업자 인증이 필요합니다.')
    const job = db.prepare('SELECT * FROM photo_render_jobs WHERE id = ?').get(jobId)
    if (!job) throw new PhotoOrderError(404, '작업을 찾을 수 없습니다.')
    const input = await readJson(req)
    const note = String(input.note || '제작에 실패했습니다.').slice(0, 300)
    const now = Date.now()
    db.prepare(`UPDATE photo_render_jobs SET status = 'failed', updated_at = ? WHERE id = ?`).run(now, job.id)
    db.prepare(`UPDATE photo_orders SET status = 'failed', failure_note = ?, updated_at = ? WHERE id = ?`).run(note, now, job.order_id)
    json(res, 200, { ok: true })
  }

  async function runInlineStub(orderId) {
    const order = readOrder.get(orderId)
    if (!order || order.status !== 'queued') return
    const now = Date.now()
    db.prepare(`UPDATE photo_orders SET status = 'rendering', updated_at = ? WHERE id = ?`).run(now, orderId)
    db.prepare(`UPDATE photo_render_jobs SET status = 'rendering', claimed_at = ?, updated_at = ? WHERE order_id = ?`).run(now, now, orderId)
    const { spawn } = await import('node:child_process')
    const { mkdtemp, readFile, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = await mkdtemp(join(tmpdir(), 'photo-stub-'))
    const output = join(dir, 'stub.mp4')
    try {
      await new Promise((resolve, reject) => {
        const child = spawn('ffmpeg', [
          '-y', '-f', 'lavfi', '-i', 'color=c=0x243830:s=1280x720:d=3',
          '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
          '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', output,
        ], { stdio: 'ignore' })
        child.on('exit', code => code === 0 ? resolve() : reject(new Error('stub ffmpeg failed')))
        child.on('error', reject)
      })
      const bytes = await readFile(output)
      const done = Date.now()
      db.prepare(`DELETE FROM photo_order_files WHERE order_id = ? AND role = 'video'`).run(orderId)
      insertFile.run(randomUUID(), orderId, 'video', 'photo-ceremony-test-stub.mp4', 'video/mp4', bytes, 0, null, null, done)
      db.prepare(`UPDATE photo_render_jobs SET status = 'completed', updated_at = ? WHERE order_id = ?`).run(done, orderId)
      db.prepare(`UPDATE photo_orders SET status = 'completed', updated_at = ? WHERE id = ?`).run(done, orderId)
    } catch (error) {
      const failed = Date.now()
      db.prepare(`UPDATE photo_orders SET status = 'failed', failure_note = ?, updated_at = ? WHERE id = ?`)
        .run('테스트 미리보기 영상을 만들지 못했습니다.', failed, orderId)
      db.prepare(`UPDATE photo_render_jobs SET status = 'failed', updated_at = ? WHERE order_id = ?`).run(failed, orderId)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  return async (req, res, path) => {
    try {
      if (path === '/api/photo-video/info' && req.method === 'GET') return info(req, res), true
      if (path === '/api/photo-video/orders' && req.method === 'POST') return await create(req, res), true
      if (path === '/api/photo-video/lookup' && req.method === 'POST') return await lookup(req, res), true
      const access = /^\/api\/photo-video\/access\/([a-f0-9]{32})(?:\/(video|files\/([0-9a-f-]{36})))?$/.exec(path)
      if (access && req.method === 'GET') {
        const order = readByToken.get(access[1])
        if (!order) throw new PhotoOrderError(404, '주문을 찾을 수 없습니다.')
        if (!access[2]) return publicStatus(req, res, access[1]), true
        if (access[2] === 'video') {
          const video = db.prepare(`SELECT * FROM photo_order_files WHERE order_id = ? AND role = 'video'`).get(order.id)
          return sendStored(req, res, video, new URL(req.url, 'http://localhost').searchParams.has('download')), true
        }
        return sendStored(req, res, readFile.get(access[3], order.id), false), true
      }
      if (path === '/api/admin/photo-orders' && req.method === 'GET') return adminList(req, res), true
      const adminFile = /^\/api\/admin\/photo-orders\/([0-9a-f-]{36})\/files\/([0-9a-f-]{36})$/.exec(path)
      if (adminFile && req.method === 'GET') {
        return sendStored(req, res, readFile.get(adminFile[2], adminFile[1]), new URL(req.url, 'http://localhost').searchParams.has('download')), true
      }
      if (path === '/api/render-worker/claim' && req.method === 'POST') return claim(req, res), true
      const workerPhotoPath = /^\/api\/render-worker\/jobs\/([0-9a-f-]{36})\/photos\/([0-9a-f-]{36})$/.exec(path)
      if (workerPhotoPath && req.method === 'GET') return workerPhoto(req, res, workerPhotoPath[1], workerPhotoPath[2]), true
      const workerDone = /^\/api\/render-worker\/jobs\/([0-9a-f-]{36})\/(complete|fail)$/.exec(path)
      if (workerDone && req.method === 'POST') {
        if (workerDone[2] === 'complete') await complete(req, res, workerDone[1])
        else await fail(req, res, workerDone[1])
        return true
      }
      if (path.startsWith('/api/photo-video/') || path.startsWith('/api/admin/photo-orders') || path.startsWith('/api/render-worker/')) {
        json(res, 405, { error: '지원하지 않는 요청입니다.' })
        return true
      }
      return false
    } catch (error) {
      if (res.headersSent) {
        res.destroy()
        return true
      }
      if (error instanceof PhotoOrderError) {
        json(res, error.status, { error: error.message })
        return true
      }
      if (error instanceof SyntaxError || error instanceof TypeError) {
        json(res, 400, { error: '입력 내용을 확인해 주세요.' })
        return true
      }
      console.error(error)
      json(res, 500, { error: '요청을 처리하지 못했습니다.' })
      return true
    }
  }
}

function originFor(req, path) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost'
  const proto = req.headers['x-forwarded-proto'] || 'http'
  return proto + '://' + host + path
}

async function sendMailSafe(to, letter) {
  if (!canSendMail()) return
  try {
    await sendMail({ to, ...letter })
  } catch (error) {
    console.error('포토 식전영상 메일을 보내지 못했습니다.')
  }
}
