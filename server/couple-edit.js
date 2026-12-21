import { randomUUID, timingSafeEqual } from 'node:crypto'
import { validatedAccounts } from './guestbook.js'
import { storeCouplePhotoOnDrive } from './photo-drive.js'
import {
  animationEditLockedNotice, animationMediaSnapshot, customerAnimationAssetKeys,
  customerImageBytes, galleryPhotoLimit, invitationAnimationCreated, traitSentences,
} from '../src/order-shared.js'

const hourMs = 60 * 60 * 1000
const writes = new Map()
const textLimits = { venue: 100, hall: 100, address: 200, greeting: 1000, subway: 300, bus: 300, parking: 500, meal: 500 }
const lockedNote = animationEditLockedNotice + ' 갤러리 사진, 인사말, 계좌, 주소와 오시는 길 안내는 수정할 수 있습니다.'
const allowedSections = new Set(['greeting', 'accounts', 'venue', 'photos', 'files'])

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

function textOf(value) {
  return typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim()
}

function profileKey(profile) {
  const hobbies = Array.isArray(profile?.hobbies)
    ? profile.hobbies.map(item => textOf(item)).filter(Boolean)
    : []
  const traits = Array.isArray(profile?.traits) ? profile.traits.map(item => textOf(item)).filter(Boolean)
    : traitSentences(profile?.traits || '')
  return JSON.stringify({
    name: textOf(profile?.name),
    job: textOf(profile?.job),
    hobbies,
    traits,
  })
}

function mediaId(value) {
  if (!value) return null
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return parsed?.id || value
    } catch {
      return value
    }
  }
  return value.id || value.src || null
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
  const orderForInvitation = db.prepare('SELECT id, number FROM orders WHERE invitation_id = ?')
  const orderFaces = db.prepare(`SELECT id, role, name, type, length(contents) AS size, drive_file_id, byte_size
    FROM order_files WHERE order_id = ? AND role IN ('groom-face', 'bride-face') ORDER BY role, position, created_at`)
  const orderFaceFile = db.prepare(`SELECT id, role, name, type, contents, drive_file_id, byte_size
    FROM order_files WHERE id = ? AND order_id = ? AND role IN ('groom-face', 'bride-face')`)
  const addEdit = db.prepare('INSERT INTO invitation_edits (invitation, section, created) VALUES (?, ?, ?)')
  const recentEdits = db.prepare('SELECT section, created FROM invitation_edits WHERE invitation = ? ORDER BY id DESC LIMIT 20')
  const pathPattern = /^\/api\/invitations\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/edit(?:\/([A-Za-z0-9_-]+)(?:\/([a-f0-9-]{36}))?)?$/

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

  function basePhotos(invitationId) {
    const order = orderForInvitation.get(invitationId)
    const faces = order ? orderFaces.all(order.id) : []
    const grouped = { groom: [], bride: [] }
    for (const file of faces) {
      const side = file.role === 'groom-face' ? 'groom' : 'bride'
      grouped[side].push({
        id: file.id,
        name: file.name,
        src: '/api/invitations/' + invitationId + '/edit/files/' + file.id,
      })
    }
    return grouped
  }

  function view(data, id) {
    const locked = invitationAnimationCreated(data)
    return {
      greeting: data.greeting || '',
      groom: data.groom || '',
      bride: data.bride || '',
      date: data.date || '',
      time: data.time || '',
      venue: data.venue || '',
      hall: data.hall || '',
      address: data.address || '',
      subway: data.subway || '',
      bus: data.bus || '',
      parking: data.parking || '',
      meal: data.meal || '',
      profiles: data.profiles || null,
      accounts: data.accounts || {},
      photos: (data.photos || []).map(photo => ({ id: photo.id, name: photo.name })),
      photoPositions: data.photoPositions || [],
      basePhotos: basePhotos(id),
      portraits: {
        groom: data.groomPortrait?.id ? '/api/media/' + data.groomPortrait.id : '',
        bride: data.bridePortrait?.id ? '/api/media/' + data.bridePortrait.id : '',
      },
      updatedAt: data.updatedAt || null,
      edits: recentEdits.all(id),
      note: lockedNote,
      animationLocked: locked,
      animationNote: animationEditLockedNotice,
      lockedFields: locked ? ['basePhotos', 'groom', 'bride', 'venue', 'hall', 'date', 'time', 'profiles'] : [],
      editableSections: ['photos', 'greeting', 'accounts', 'venue'],
    }
  }

  function rejectLockedMutation() {
    const error = new Error(animationEditLockedNotice)
    error.status = 409
    throw error
  }

  function lockedFieldsChanged(data, input) {
    if (!input || typeof input !== 'object') return false
    if (Object.hasOwn(input, 'groom') && textOf(input.groom) !== textOf(data.groom)) return true
    if (Object.hasOwn(input, 'bride') && textOf(input.bride) !== textOf(data.bride)) return true
    if (Object.hasOwn(input, 'date') && textOf(input.date) !== textOf(data.date)) return true
    if (Object.hasOwn(input, 'time') && textOf(input.time) !== textOf(data.time)) return true
    if (Object.hasOwn(input, 'venue') && textOf(input.venue) !== textOf(data.venue)) return true
    if (Object.hasOwn(input, 'hall') && textOf(input.hall) !== textOf(data.hall)) return true
    if (Object.hasOwn(input, 'profiles')) {
      if (profileKey(input.profiles?.groom) !== profileKey(data.profiles?.groom)) return true
      if (profileKey(input.profiles?.bride) !== profileKey(data.profiles?.bride)) return true
    }
    for (const field of customerAnimationAssetKeys) {
      if (!Object.hasOwn(input, field)) continue
      if (['groomFaces', 'brideFaces', 'groomFace', 'brideFace', 'animation', 'regenerate', 'characterDraft', 'character-draft'].includes(field)) {
        return true
      }
      if (mediaId(input[field]) !== mediaId(data[field])) return true
    }
    return false
  }

  function formAttemptsLockedUpload(form, data, locked) {
    for (const key of ['groomFaces', 'brideFaces', 'groomFace', 'brideFace', 'video', 'videoPoster', 'cover',
      'groomProfileVideo', 'brideProfileVideo', 'groomProfileImage', 'brideProfileImage',
      'groomPortrait', 'bridePortrait', 'ending', 'mapPin', 'animation', 'regenerate']) {
      for (const value of form.getAll(key)) {
        if (value && typeof value !== 'string') return true
        if (!locked || typeof value !== 'string' || !value) continue
        if (['groomFaces', 'brideFaces', 'groomFace', 'brideFace', 'animation', 'regenerate'].includes(key)) return true
        if (mediaId(value) !== mediaId(data[key])) return true
      }
    }
    return false
  }

  function assertAnimationUnchanged(before, after) {
    if (JSON.stringify(animationMediaSnapshot(before)) !== JSON.stringify(animationMediaSnapshot(after))) {
      rejectLockedMutation()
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

  async function sendBasePhoto(req, res, invitationId, fileId) {
    const order = orderForInvitation.get(invitationId)
    const file = order && orderFaceFile.get(fileId, order.id)
    if (!file) return json(res, 404, { error: '기본사진을 찾을 수 없습니다.' })
    let bytes = file.contents && file.contents.length ? Buffer.from(file.contents) : null
    if (!bytes && file.drive_file_id && file.byte_size > 0 && drive?.readRange) {
      bytes = await drive.readRange(file.drive_file_id, 0, file.byte_size)
    }
    if (!bytes) return json(res, 404, { error: '기본사진을 찾을 수 없습니다.' })
    res.writeHead(200, {
      'Content-Type': file.type || 'application/octet-stream',
      'Content-Length': bytes.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : bytes)
  }

  return (req, res, path) => {
    const match = pathPattern.exec(path)
    if (!match) return
    return handle(req, res, match[1], match[2] || '', match[3] || '').catch(error => {
      if (error.status) return json(res, error.status, { error: error.message })
      if (error instanceof SyntaxError || error instanceof TypeError) return json(res, 400, { error: '입력 내용을 확인해 주세요.' })
      throw error
    })
  }

  async function handle(req, res, id, section, fileId) {
    const data = publishedOf(id)
    if (!data) return json(res, 404, { error: '청첩장을 찾을 수 없습니다.' })
    if (!authorized(req, id)) return json(res, 403, { error: '청첩장 수정 링크에서만 바꿀 수 있어요.' })
    if (req.method === 'GET' && !section) return json(res, 200, view(data, id))
    if (section === 'files' && fileId && ['GET', 'HEAD'].includes(req.method)) return sendBasePhoto(req, res, id, fileId)
    if (section && !allowedSections.has(section)) return json(res, 409, { error: animationEditLockedNotice })
    if (req.method !== 'PUT' && !(req.method === 'POST' && section === 'photos')) return json(res, 405, { error: '지원하지 않는 요청입니다.' })
    if (!sameSite(req)) return json(res, 403, { error: '같은 사이트에서만 변경할 수 있습니다.' })
    if (!allowWrite(clientIp(req), Date.now())) return json(res, 429, { error: '잠시 후 다시 저장해 주세요.' })
    const now = Date.now()
    const before = structuredClone(data)
    const locked = invitationAnimationCreated(data)
    if (section === 'greeting' && req.method === 'PUT') {
      const input = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}')
      if (locked && lockedFieldsChanged(data, input)) rejectLockedMutation()
      data.greeting = plain(input.greeting ?? '', textLimits.greeting)
      persist(id, data, 'greeting', now)
      assertAnimationUnchanged(before, publishedOf(id))
      return json(res, 200, view(publishedOf(id), id))
    }
    if (section === 'venue' && req.method === 'PUT') {
      const input = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}')
      if (locked && lockedFieldsChanged(data, input)) rejectLockedMutation()
      const venue = locked ? textOf(data.venue) : plain(input.venue ?? '', textLimits.venue)
      const address = plain(input.address ?? '', textLimits.address)
      if (!venue || !address) return json(res, 400, { error: '예식장 이름과 주소를 입력해 주세요.' })
      data.venue = venue
      data.hall = locked ? textOf(data.hall) : plain(input.hall ?? '', textLimits.hall)
      data.address = address
      data.subway = plain(input.subway ?? '', textLimits.subway)
      data.bus = plain(input.bus ?? '', textLimits.bus)
      data.parking = plain(input.parking ?? '', textLimits.parking)
      data.meal = plain(input.meal ?? '', textLimits.meal)
      persist(id, data, 'venue', now)
      assertAnimationUnchanged(before, publishedOf(id))
      return json(res, 200, view(publishedOf(id), id))
    }
    if (section === 'accounts' && req.method === 'PUT') {
      const input = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}')
      if (locked && lockedFieldsChanged(data, input)) rejectLockedMutation()
      data.accounts = validatedAccounts(input.accounts)
      persist(id, data, 'accounts', now)
      assertAnimationUnchanged(before, publishedOf(id))
      return json(res, 200, view(publishedOf(id), id))
    }
    if (section === 'photos' && req.method === 'POST') {
      const form = await new Response(await readBody(req, 48 * 1024 * 1024), {
        headers: { 'Content-Type': req.headers['content-type'] || '' },
      }).formData()
      if (formAttemptsLockedUpload(form, data, locked)) rejectLockedMutation()
      if (locked) {
        const details = form.get('details')
        if (typeof details === 'string' && details) {
          const input = JSON.parse(details)
          if (lockedFieldsChanged(data, input)) rejectLockedMutation()
        }
      }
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
      assertAnimationUnchanged(before, publishedOf(id))
      if (drive?.putPhoto && stored.length) {
        const orderFolder = orderForInvitation.get(id)?.number || id
        for (const photo of stored) await storeCouplePhotoOnDrive({ db, drive, photo, orderFolder })
      }
      return json(res, 200, view(publishedOf(id), id))
    }
    return json(res, 404, { error: '수정할 항목을 확인해 주세요.' })
  }
}
