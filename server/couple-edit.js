import { randomUUID, timingSafeEqual } from 'node:crypto'
import { validatedAccounts } from './guestbook.js'
import { storeCouplePhotoOnDrive } from './photo-drive.js'
import { customerImageBytes, galleryPhotoLimit } from '../src/order-shared.js'

const hourMs = 60 * 60 * 1000
const writes = new Map()
const textLimits = { venue: 100, hall: 100, address: 200, greeting: 1000, subway: 300, bus: 300, parking: 500, meal: 500 }
const lockedNote = '표지, 캐릭터, 영상, 이름, 예식 일시는 여기서 바꿀 수 없습니다.'

export function resetCoupleEditLimits() {
  writes.clear()
}

function editsPerHour() {
  const value = Number(process.env.COUPLE_EDIT_PER_HOUR || 20)
  return Number.isInteger(value) && value > 0 ? value : 20
}

function allowWrite(ip, now) {
  const recent = (writes.get(ip) || []).filter(time => now - time < hourMs)
  if (recent.length >= editsPerHour()) {
    writes.set(ip, recent)
    return false
  }
  recent.push(now)
  writes.set(ip, recent)
  return true
}

function clientIp(req) {
  return req.socket?.remoteAddress || 'local'
}

function sameSite(req) {
  const origin = req.headers.origin
  return req.headers['sec-fetch-site'] !== 'cross-site' &&
    (!origin || URL.parse(origin)?.host === req.headers.host)
}

function plain(value, limit) {
  if (typeof value !== 'string') throw new TypeError()
  const text = value.replace(/<[^>]*>/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim()
  if (text.length > limit) throw new TypeError()
  return text
}

function imageKind(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') return 'image/png'
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return ''
}

function safeName(name) {
  const base = String(name || 'photo').split(/[/\\]/).pop().replace(/[\r\n"<>]/g, '').slice(0, 180)
  return base || 'photo'
}

function referencedMedia(data) {
  if (!data) return []
  const extra = ['video', 'videoPoster', 'cover', 'ending', 'mapPin', 'groomPortrait', 'bridePortrait',
    'groomProfileVideo', 'brideProfileVideo', 'groomProfileImage', 'brideProfileImage']
  return [...(data.photos || []).map(photo => photo.id), ...extra.map(field => data[field]?.id)].filter(Boolean)
}

export function coupleEditRoutes({ db, json, record, upsert, insertMedia, removeMedia, mediaList, drive = null }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS invitation_edits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invitation TEXT NOT NULL,
      section TEXT NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS invitation_edits_invitation ON invitation_edits(invitation, id DESC);
  `)
  const keyFor = db.prepare('SELECT key FROM guestbook_access WHERE invitation = ?')
  const orderNumberFor = db.prepare('SELECT number FROM orders WHERE invitation_id = ?')
  const addEdit = db.prepare('INSERT INTO invitation_edits (invitation, section, created) VALUES (?, ?, ?)')
  const recentEdits = db.prepare('SELECT section, created FROM invitation_edits WHERE invitation = ? ORDER BY id DESC LIMIT 20')
  const pathPattern = /^\/api\/invitations\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/edit(?:\/(greeting|accounts|venue|photos))?$/

  function publishedOf(id) {
    const row = record.get(id)
    const published = JSON.parse(row?.published ?? 'null')
    return published && typeof published === 'object' ? published : null
  }

  function authorized(req, id) {
    const token = req.headers['x-guestbook-key']
    const stored = keyFor.get(id)?.key
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || typeof stored !== 'string' || stored.length !== token.length) return false
    return timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(stored, 'hex'))
  }

  function view(data, id) {
    return {
      greeting: data.greeting || '',
      venue: data.venue || '',
      hall: data.hall || '',
      address: data.address || '',
      subway: data.subway || '',
      bus: data.bus || '',
      parking: data.parking || '',
      meal: data.meal || '',
      accounts: data.accounts || {},
      photos: (data.photos || []).map(photo => ({ id: photo.id, name: photo.name })),
      photoPositions: data.photoPositions || [],
      updatedAt: data.updatedAt || null,
      edits: recentEdits.all(id),
      note: lockedNote,
    }
  }

  function persist(id, next, section, now) {
    next.id = id
    next.updatedAt = now
    const serialized = JSON.stringify(next)
    upsert.run(id, serialized, serialized, now)
    addEdit.run(id, section, now)
    const keep = new Set(referencedMedia(next))
    for (const item of mediaList.all(id)) if (!keep.has(item.id)) removeMedia.run(item.id)
  }

  async function readBody(req, limit) {
    const chunks = []
    let length = 0
    for await (const chunk of req) {
      length += chunk.length
      if (length > limit) {
        req.resume?.()
        const error = new Error('첨부가 너무 큽니다.')
        error.status = 413
        throw error
      }
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }

  return (req, res, path) => {
    const match = pathPattern.exec(path)
    if (!match) return
    return handle(req, res, match[1], match[2] || '').catch(error => {
      if (error.status) return json(res, error.status, { error: error.message })
      if (error instanceof SyntaxError || error instanceof TypeError) return json(res, 400, { error: '입력 내용을 확인해 주세요.' })
      throw error
    })
  }

  async function handle(req, res, id, section) {
    const data = publishedOf(id)
    if (!data) return json(res, 404, { error: '청첩장을 찾을 수 없습니다.' })
    if (!authorized(req, id)) return json(res, 403, { error: '청첩장 수정 링크에서만 바꿀 수 있어요.' })
    if (req.method === 'GET' && !section) return json(res, 200, view(data, id))
    if (req.method !== 'PUT' && !(req.method === 'POST' && section === 'photos')) return json(res, 405, { error: '지원하지 않는 요청입니다.' })
    if (!sameSite(req)) return json(res, 403, { error: '같은 사이트에서만 변경할 수 있습니다.' })
    if (!allowWrite(clientIp(req), Date.now())) return json(res, 429, { error: '잠시 후 다시 저장해 주세요.' })
    const now = Date.now()
    if (section === 'greeting' && req.method === 'PUT') {
      const input = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}')
      data.greeting = plain(input.greeting ?? '', textLimits.greeting)
      persist(id, data, 'greeting', now)
      return json(res, 200, view(publishedOf(id), id))
    }
    if (section === 'venue' && req.method === 'PUT') {
      const input = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}')
      const venue = plain(input.venue ?? '', textLimits.venue)
      const address = plain(input.address ?? '', textLimits.address)
      if (!venue || !address) return json(res, 400, { error: '예식장 이름과 주소를 입력해 주세요.' })
      data.venue = venue
      data.hall = plain(input.hall ?? '', textLimits.hall)
      data.address = address
      data.subway = plain(input.subway ?? '', textLimits.subway)
      data.bus = plain(input.bus ?? '', textLimits.bus)
      data.parking = plain(input.parking ?? '', textLimits.parking)
      data.meal = plain(input.meal ?? '', textLimits.meal)
      persist(id, data, 'venue', now)
      return json(res, 200, view(publishedOf(id), id))
    }
    if (section === 'accounts' && req.method === 'PUT') {
      const input = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}')
      data.accounts = validatedAccounts(input.accounts)
      persist(id, data, 'accounts', now)
      return json(res, 200, view(publishedOf(id), id))
    }
    if (section === 'photos' && req.method === 'POST') {
      const form = await new Response(await readBody(req, 48 * 1024 * 1024), {
        headers: { 'Content-Type': req.headers['content-type'] || '' },
      }).formData()
      const order = JSON.parse(String(form.get('order') || '[]'))
      if (!Array.isArray(order) || order.some(item => typeof item !== 'string')) throw new TypeError()
      const known = new Map((data.photos || []).map(photo => [photo.id, photo]))
      if (new Set(order).size !== order.length || order.some(item => !known.has(item))) {
        return json(res, 400, { error: '사진 순서를 확인해 주세요.' })
      }
      const incoming = []
      const added = []
      const stored = []
      for (const entry of form.getAll('photos')) {
        if (!entry || typeof entry === 'string') continue
        if (entry.size > customerImageBytes) return json(res, 400, { error: '사진은 한 장에 8MB 이하로 올려 주세요.' })
        const bytes = Buffer.from(await entry.arrayBuffer())
        const type = imageKind(bytes)
        if (!type) return json(res, 400, { error: 'JPEG, PNG, WebP 사진만 올릴 수 있어요.' })
        const media = { id: randomUUID(), name: safeName(entry.name) }
        incoming.push([media.id, id, type, bytes])
        added.push(media)
        stored.push({ id: media.id, owner: id, name: media.name, type, bytes })
      }
      const photos = [...order.map(item => known.get(item)), ...added]
      if (photos.length > galleryPhotoLimit) return json(res, 400, { error: '사진은 최대 20장까지입니다.' })
      for (const row of incoming) insertMedia.run(...row)
      const positions = new Map((data.photos || []).map((photo, index) => [photo.id, data.photoPositions?.[index] || [50, 50]]))
      data.photos = photos
      data.photoPositions = photos.map(photo => positions.get(photo.id) || [50, 50])
      persist(id, data, 'photos', now)
      if (drive?.putPhoto && stored.length) {
        const orderFolder = orderNumberFor.get(id)?.number || id
        for (const photo of stored) await storeCouplePhotoOnDrive({ db, drive, photo, orderFolder })
      }
      return json(res, 200, view(publishedOf(id), id))
    }
    return json(res, 404, { error: '수정할 항목을 확인해 주세요.' })
  }
}
