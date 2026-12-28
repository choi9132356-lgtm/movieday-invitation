import { defaultInvitationDesign, invitationDesign } from '../src/invitation-designs.js'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { bytesPerMiB, uploadLimitMiB } from '../src/upload-limit.js'
import { guestbookRoutes, validatedAccounts } from './guestbook.js'
import { downloadKeepsake } from './keepsake.js'
import { orderRoutes } from './orders.js'
import { activeTransport } from './mail.js'
import { createGmailRoutes, runWithMailDirectory, useMailDirectory } from './gmail.js'
import { coupleEditRoutes } from './couple-edit.js'
import { storeInvitationMediaOnDrive } from './archive-drive.js'
import { ensureMediaStorage, openMedia } from './media-store.js'
import { createDriveClient, driveSettings, ensureDriveQueue, flushDriveRetire, queueDriveRetire } from './drive.js'
import { compileProfile } from '../src/order-shared.js'

const idPattern = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const sampleInvitationId = 'f9e4b88d-69c0-494d-b825-a7090dbbe9d5'
const draftPath = new RegExp(`^/api/admin/drafts/(${idPattern})$`)
const keepsakePath = new RegExp(`^/api/admin/drafts/(${idPattern})/keepsake\\.zip$`)
const invitationPagePath = new RegExp(`^/w/(${idPattern})/?$`)
const publicPath = new RegExp(`^/api/invitations/(${idPattern})$`)
const mediaPath = new RegExp(`^/api/(admin/)?media/(${idPattern})$`)
const supportedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'video/mp4'])
const maxBody = uploadLimitMiB * bytesPerMiB
const fields = { groom: 40, bride: 40, date: 10, time: 5, venue: 100, hall: 100, address: 200, greeting: 1000,
  subway: 300, bus: 300, parking: 500, meal: 500 }
const hash = value => createHash('sha256').update(value).digest()

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

function validSchedule({ date, time }) {
  return /^\d{4}-\d\d-\d\d$/.test(date) &&
    !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
}

export function invitationRoutes({ directory, password, renderInvitationPage, drive } = {}) {
  mkdirSync(directory, { recursive: true })
  useMailDirectory(directory)
  const databasePath = join(directory, 'invitations.sqlite')
  const db = new DatabaseSync(databasePath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS invitations (id TEXT PRIMARY KEY, draft TEXT NOT NULL, published TEXT, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, owner TEXT NOT NULL, type TEXT NOT NULL, contents BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS media_owner ON media(owner);
  `)
  ensureMediaStorage(db)
  ensureDriveQueue(db)
  const driveClient = drive === undefined ? driveFromEnv() : drive
  db.exec(`
    CREATE TABLE IF NOT EXISTS deleted_invitations (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
  db.prepare(`UPDATE invitations SET
    draft = CASE WHEN json_type(draft, '$.design') IS NULL OR json_type(draft, '$.design') = 'null'
      THEN json_set(draft, '$.design', ?) ELSE draft END,
    published = CASE WHEN published IS NOT NULL AND (json_type(published, '$.design') IS NULL OR json_type(published, '$.design') = 'null')
      THEN json_set(published, '$.design', ?) ELSE published END
    WHERE json_type(draft, '$.design') IS NULL OR json_type(draft, '$.design') = 'null'
      OR (published IS NOT NULL AND (json_type(published, '$.design') IS NULL OR json_type(published, '$.design') = 'null'))
  `).run(defaultInvitationDesign, defaultInvitationDesign)
  const secret = password && hash(`admin:${password}`)
  const record = db.prepare('SELECT draft, published FROM invitations WHERE id = ?')
  function theaterSampleId() {
    return db.prepare(`SELECT value FROM settings WHERE key = 'theater_sample_id'`).get()?.value || ''
  }
  function theaterSamplePlaceholder() {
    return {
      theme: 'theater',
      groom: '김민수', bride: '이지혜', date: '2026-12-23', time: '11:30',
      venue: '메이 가든 웨딩홀', hall: '3층 그랜드볼룸',
      address: '', greeting: '서로의 가장 다정한 사람이 되어\n앞으로의 모든 계절을 함께하려 합니다.',
      photos: [], accounts: null, design: 'burgundy',
    }
  }
  function popupSampleId() {
    return db.prepare(`SELECT value FROM settings WHERE key = 'popup_sample_id'`).get()?.value || ''
  }
  function popupSamplePlaceholder() {
    return { ...theaterSamplePlaceholder(), theme: 'popup', opening: 'tap', cover: '/popup/hero-popup.jpg' }
  }
  const guestbook = guestbookRoutes(db, record, idPattern, json)
  const orders = orderRoutes({ db, json, sameSite, databasePath, sendRange, drive: driveClient })
  const gmail = createGmailRoutes({ json, sameSite, transport: activeTransport })
  const list = db.prepare('SELECT draft, published IS NOT NULL AS published FROM invitations ORDER BY updated DESC')
  const upsert = db.prepare(`INSERT INTO invitations VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE
    SET draft = excluded.draft, published = excluded.published, updated = excluded.updated`)
  const owned = db.prepare('SELECT id FROM media WHERE id = ? AND owner = ? AND type LIKE ?')
  const insert = db.prepare('INSERT INTO media (id, owner, type, contents) VALUES (?, ?, ?, ?)')
  const storedMedia = openMedia(db, driveClient)
  const mediaList = db.prepare('SELECT id FROM media WHERE owner = ?')
  const removeRow = db.prepare('DELETE FROM media WHERE id = ?')
  const driveSource = db.prepare(`SELECT source_id FROM media WHERE id = ? AND source_kind = 'drive'`)
  const remove = {
    run(id) {
      const sourceId = driveSource.get(id)?.source_id
      if (sourceId) queueDriveRetire(db, sourceId)
      removeRow.run(id)
    },
  }
  const couple = coupleEditRoutes({ db, json, record, upsert, insertMedia: insert, removeMedia: remove, mediaList, drive: driveClient })

  const deleted = db.prepare('SELECT id FROM deleted_invitations WHERE id = ?')
  const rememberDeletion = db.prepare('INSERT INTO deleted_invitations VALUES (?)')
  const deleteInvitation = db.prepare('DELETE FROM invitations WHERE id = ?')
  const deleteMedia = db.prepare('DELETE FROM media WHERE owner = ?')
  const deleteComments = db.prepare('DELETE FROM guestbook WHERE invitation = ?')
  const deleteAccess = db.prepare('DELETE FROM guestbook_access WHERE invitation = ?')

  function sameSite(req) {
    const origin = req.headers.origin
    return req.headers['sec-fetch-site'] !== 'cross-site' &&
      (!origin || URL.parse(origin)?.host === req.headers.host)
  }

  const invitationDriveFiles = db.prepare(`SELECT source_id FROM media WHERE owner = ? AND source_kind = 'drive' AND source_id IS NOT NULL`)

  function deleteDraft(req, res, id) {
    if (!sameSite(req)) return json(res, 403, { error: '같은 사이트에서만 삭제할 수 있습니다.' })
    db.exec('BEGIN IMMEDIATE')
    try {
      if (deleteInvitation.run(id).changes) {
        for (const row of invitationDriveFiles.all(id)) queueDriveRetire(db, row.source_id)
        rememberDeletion.run(id)
        deleteMedia.run(id)
        deleteComments.run(id)
        deleteAccess.run(id)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return json(res, 200, { deleted: true })
  }

  async function save(req, res, id) {
    if (!sameSite(req)) {
      return json(res, 403, { error: '같은 사이트에서만 저장할 수 있습니다.' })
    }
    const chunks = []
    let length = 0
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length
      if (length > maxBody) {
        req.resume()
        return json(res, 413, { error: '한 번에 최대 ' + uploadLimitMiB + ' MiB까지 저장할 수 있습니다.' })
      }
      chunks.push(chunk)
    }
    const form = await new Response(Buffer.concat(chunks), {
      headers: { 'Content-Type': req.headers['content-type'] || '' },
    }).formData()
    const input = JSON.parse(form.get('details'))
    const previous = record.get(id)
    const previousDraft = previous ? JSON.parse(previous.draft) : null
    const design = input.design ?? previousDraft?.design
    const requestedTheme = input.theme === 'theater' || input.theme === 'storybook' || input.theme === 'popup' ? input.theme : null
    const theme = requestedTheme || (previousDraft?.theme === 'theater' || previousDraft?.theme === 'popup' ? previousDraft.theme : 'storybook')
    const requestedOpening = input.opening === 'tap' || input.opening === 'book' ? input.opening : null
    const opening = requestedOpening || (previousDraft ? previousDraft.opening : 'tap')
    const draft = { id, design: invitationDesign(design).id, theme, updatedAt: Date.now() }
    if (opening === 'tap' || opening === 'book') draft.opening = opening
    for (const [field, limit] of Object.entries(fields)) {
      const value = ['subway', 'bus', 'parking', 'meal'].includes(field) ? input[field] ?? '' : input[field]
      if (typeof value !== 'string' || value.length > limit) {
        return json(res, 400, { error: '입력 항목을 확인해 주세요.' })
      }
      draft[field] = value.trim()
    }
    try {
      draft.accounts = validatedAccounts(input.accounts)
    } catch (error) {
      if (!(error instanceof TypeError)) throw error
      return json(res, 400, { error: '등록한 계좌 정보를 확인해 주세요. 은행과 예금주는 40자, 계좌번호는 60자까지 입력할 수 있습니다.' })
    }
    const publish = form.get('publish') === 'true'
    if (publish && (!draft.groom || !draft.bride || !draft.venue || !draft.address || !validSchedule(draft))) {
      return json(res, 400, { error: '공개하려면 이름, 예식 일시, 장소와 주소를 입력해 주세요.' })
    }
    const incoming = []
    async function readMedia(entry, category) {
      if (typeof entry === 'string') {
        const { id: mediaId, name } = JSON.parse(entry)
        if (!owned.get(mediaId, id, category + '/%') || typeof name !== 'string' || name.length > 255) throw new TypeError()
        return { id: mediaId, name }
      }
      if (!supportedTypes.has(entry.type) || !entry.type.startsWith(category + '/') || !entry.size || entry.name.length > 255) {
        throw new TypeError()
      }
      const media = { id: randomUUID(), name: entry.name }
      incoming.push([media.id, id, entry.type, Buffer.from(await entry.arrayBuffer()), entry.name])
      return media
    }

    const photos = form.getAll('photos')
    if (photos.length > 20) return json(res, 400, { error: '사진은 최대 20장까지 등록할 수 있습니다.' })
    const keepPhotos = !photos.length && !form.has('photos') && Array.isArray(previousDraft?.photos)
    if (input.photoPositions !== undefined) {
      const positions = input.photoPositions
      if (!Array.isArray(positions) || positions.length !== photos.length || positions.some(position =>
        !Array.isArray(position) || position.length !== 2 || position.some(value =>
          !Number.isInteger(value) || value < 0 || value > 100))) {
        return json(res, 400, { error: '사진 위치를 확인하고 다시 저장해 주세요.' })
      }
      draft.photoPositions = positions
    }
    try {
      draft.photos = keepPhotos ? previousDraft.photos : await Promise.all(photos.map(photo => readMedia(photo, 'image')))
      if (keepPhotos && input.photoPositions === undefined) {
        draft.photoPositions = previousDraft.photoPositions || previousDraft.photos.map(() => [50, 50])
      }
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error
      return json(res, 400, { error: '웨딩 사진을 저장할 수 없습니다. JPEG, PNG, WebP, GIF 또는 AVIF 파일인지 확인하고 다시 첨부해 주세요.' })
    }
    const video = form.get('video')
    try {
      draft.video = video ? await readMedia(video, 'video') : null
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error
      return json(res, 400, { error: '초대 영상을 저장할 수 없습니다. 비어 있지 않은 MP4 파일을 다시 첨부해 주세요.' })
    }
    const videoPoster = form.get('videoPoster')
    try {
      // Older editors do not send a poster field. Preserve the saved one unless explicitly removed.
      draft.videoPoster = videoPoster ? await readMedia(videoPoster, 'image')
        : form.has('videoPoster') ? null : previousDraft?.videoPoster ?? null
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error
      return json(res, 400, { error: '영상 썸네일을 저장할 수 없습니다. JPEG, PNG, WebP, GIF 또는 AVIF 파일을 다시 첨부해 주세요.' })
    }
    if (input.profiles === undefined) {
      draft.profiles = previousDraft?.profiles ?? null
    } else {
      try {
        draft.profiles = {
          groom: compileProfile(input.profiles?.groom, { required: false, who: '신랑' }),
          bride: compileProfile(input.profiles?.bride, { required: false, who: '신부' }),
        }
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : '프로필 카드 문구를 확인해 주세요.' })
      }
    }
    async function assignMedia(field, category) {
      if (!form.has(field)) {
        draft[field] = previousDraft?.[field] ?? null
        return
      }
      const entry = form.get(field)
      if (typeof entry === 'string') {
        if (!entry) {
          draft[field] = null
          return
        }
        const parsed = JSON.parse(entry)
        if (!owned.get(parsed.id, id, category + '/%') || typeof parsed.name !== 'string' || parsed.name.length > 255) {
          throw new TypeError()
        }
        draft[field] = { id: parsed.id, name: parsed.name }
        return
      }
      draft[field] = await readMedia(entry, category)
    }
    try {
      for (const field of ['cover', 'ending', 'mapPin', 'groomPortrait', 'bridePortrait', 'groomProfileImage', 'brideProfileImage']) {
        await assignMedia(field, 'image')
      }
      for (const field of ['groomProfileVideo', 'brideProfileVideo']) await assignMedia(field, 'video')
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error
      return json(res, 400, { error: '추가 이미지 또는 소개 영상을 저장할 수 없습니다. 형식과 용량을 확인해 주세요.' })
    }
    const serialized = JSON.stringify(draft)
    const published = publish ? serialized : record.get(id)?.published ?? null
    const keep = new Set([...mediaIds(draft), ...mediaIds(JSON.parse(published))])
    db.exec('BEGIN IMMEDIATE')
    try {
      if (deleted.get(id)) {
        db.exec('ROLLBACK')
        return json(res, 410, { error: '이미 삭제된 청첩장입니다. 새 청첩장을 만들어 주세요.' })
      }
      for (const [mediaId, owner, type, bytes] of incoming) insert.run(mediaId, owner, type, bytes)
      upsert.run(id, serialized, published, draft.updatedAt)
      for (const item of mediaList.all(id)) if (!keep.has(item.id)) remove.run(item.id)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    if (driveClient && incoming.length) {
      for (const [mediaId, owner, type, bytes, name] of incoming) {
        try {
          await storeInvitationMediaOnDrive({
            db, drive: driveClient, row: { id: mediaId, owner, type, size: bytes.length, name },
          })
        } catch (error) {
          console.error('청첩장 파일을 드라이브에 올리지 못했습니다. 서버 파일을 그대로 둡니다.')
        }
      }
    }
    return json(res, 200, { ...draft, published: Boolean(published) })
  }

  const route = async (req, res, next) => runWithMailDirectory(directory, async () => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (req.method === 'GET' && path === '/api/admin/gmail/callback') return gmail(req, res, path)
    const admin = /^\/admin(?:\/orders)?\/?$/.test(path) || path.startsWith('/api/admin/')
    if (admin && !secret) {
      if (path.startsWith('/api/admin/')) return json(res, 503, { error: '관리자 비밀번호 설정이 필요합니다.' })
      return next()
    }
    if (admin) {
      const header = req.headers.authorization || ''
      if (!header.startsWith('Basic ') || !timingSafeEqual(hash(Buffer.from(header.slice(6), 'base64')), secret)) {
        res.setHeader('WWW-Authenticate', 'Basic realm="Movieday", charset="UTF-8"')
        return json(res, 401, { error: '관리자 로그인이 필요합니다.' })
      }
      res.setHeader('Cache-Control', 'no-store')
    }
    if (path.startsWith('/api/admin/gmail/')) return gmail(req, res, path)
    const coupleResponse = couple(req, res, path)
    if (coupleResponse) return coupleResponse
    if (await orders(req, res, path)) return
    if (req.method === 'GET' && path === '/api/admin/drafts') {
      return json(res, 200, list.all().map(row => ({ ...JSON.parse(row.draft), published: Boolean(row.published) })))
    }
    const guestbookResponse = guestbook(req, res, path)
    if (guestbookResponse) return guestbookResponse
    const keepsake = keepsakePath.exec(path)
    if (req.method === 'GET' && keepsake) return downloadKeepsake({ databasePath, id: keepsake[1], res, json, drive: driveClient })
    const draft = draftPath.exec(path)
    if (req.method === 'DELETE' && draft) return deleteDraft(req, res, draft[1])
    if (req.method === 'PUT' && draft) {
      try {
        return await save(req, res, draft[1])
      } catch (error) {
        if (error instanceof TypeError || error instanceof SyntaxError) return json(res, 400, { error: '첨부 형식 또는 입력값을 확인해 주세요.' })
        console.error(error)
        return json(res, 500, { error: '저장할 수 없습니다.' })
      }
    }
    const page = invitationPagePath.exec(path)
    if (renderInvitationPage && page && ['GET', 'HEAD'].includes(req.method)) {
      const id = page[1]
      return renderInvitationPage(req, res, id, JSON.parse(record.get(id)?.published ?? null))
    }
    if (req.method === 'GET' && path === '/api/sample-invitation') {
      const theme = new URL(req.url, 'http://localhost').searchParams.get('theme')
      if (theme === 'theater' || theme === 'popup') {
        const sampleId = theme === 'popup' ? popupSampleId() : theaterSampleId()
        const data = sampleId ? JSON.parse(record.get(sampleId)?.published ?? null) : null
        if (!data) return json(res, 200, theme === 'popup' ? popupSamplePlaceholder() : theaterSamplePlaceholder())
        return json(res, 200, { ...publicInvitation(data), accounts: null, theme })
      }
      const data = JSON.parse(record.get(sampleInvitationId)?.published ?? null)
      if (!data) return json(res, 404, null)
      return json(res, 200, { ...publicInvitation(data), accounts: null })
    }
    if (path === '/api/admin/theater-sample' && ['GET', 'PUT'].includes(req.method)) {
      if (req.method === 'GET') return json(res, 200, { invitationId: theaterSampleId() })
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks).toString() || '{}')
      const invitationId = typeof input.invitationId === 'string' ? input.invitationId : ''
      if (!new RegExp(`^${idPattern}$`).test(invitationId) || !record.get(invitationId)?.published) {
        return json(res, 400, { error: '공개된 청첩장을 지정해 주세요.' })
      }
      db.prepare(`INSERT INTO settings (key, value) VALUES ('theater_sample_id', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(invitationId)
      return json(res, 200, { invitationId })
    }
    if (path === '/api/admin/popup-sample' && ['GET', 'PUT'].includes(req.method)) {
      if (req.method === 'GET') return json(res, 200, { invitationId: popupSampleId() })
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks).toString() || '{}')
      const invitationId = typeof input.invitationId === 'string' ? input.invitationId : ''
      if (!new RegExp(`^${idPattern}$`).test(invitationId) || !record.get(invitationId)?.published) {
        return json(res, 400, { error: '공개된 청첩장을 지정해 주세요.' })
      }
      db.prepare(`INSERT INTO settings (key, value) VALUES ('popup_sample_id', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(invitationId)
      return json(res, 200, { invitationId })
    }
    const published = publicPath.exec(path)
    if (req.method === 'GET' && published) {
      const data = JSON.parse(record.get(published[1])?.published ?? null)
      return json(res, data ? 200 : 404, data ? publicInvitation(data) : data)
    }
    const media = mediaPath.exec(path)
    if (media && ['HEAD', 'GET'].includes(req.method)) {
      const [, privateMedia, id] = media
      const item = storedMedia.describe(id)
      const publicData = item && JSON.parse(record.get(item.owner)?.published ?? null)
      if (!item || (!privateMedia && !mediaIds(publicData).includes(id))) return json(res, 404, null)
      const headers = { 'Cache-Control': privateMedia ? 'no-store' : 'public, max-age=604800', 'X-Content-Type-Options': 'nosniff' }
      if (req.method === 'HEAD' || item.sourceKind !== 'drive') {
        return sendRange(req, res, item.type, item.size, headers, (start, end) => res.end(item.read(start + 1, end - start + 1)))
      }
      const bounds = byteRange(req.headers.range, item.size)
      if (bounds.unsatisfiable) {
        res.writeHead(416, { 'Content-Range': `bytes */${item.size}` })
        return res.end()
      }
      let bytes
      try {
        bytes = await item.read(bounds.start + 1, bounds.end - bounds.start + 1)
      } catch (error) {
        return json(res, error.status || 503, null)
      }
      return sendRange(req, res, item.type, item.size, headers, () => res.end(bytes))
    }
    if (path.startsWith('/api/')) return json(res, 404, null)
    next()
  }).finally(() => flushDriveRetire(db, driveClient))
  route.close = () => db.close()
  return route
}

export function publicInvitation(data) {
  const copy = { ...data }
  for (const key of ['email', 'phone', 'ordererName', 'orderer']) delete copy[key]
  return copy
}

function mediaIds(data) {
  if (!data) return []
  const extra = ['video', 'videoPoster', 'cover', 'ending', 'mapPin', 'groomPortrait', 'bridePortrait',
    'groomProfileVideo', 'brideProfileVideo', 'groomProfileImage', 'brideProfileImage']
  return [...data.photos.map(photo => photo.id), ...extra.map(field => data[field]?.id)].filter(Boolean)
}

function driveFromEnv() {
  const settings = driveSettings()
  return settings ? createDriveClient(settings) : null
}

function byteRange(header, size) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(header || '')
  if (!range) return { start: 0, end: Math.max(0, size - 1) }
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
  const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1
  if (start >= size || end < start) return { unsatisfiable: true }
  return { start, end }
}

export function sendRange(req, res, type, size, headers, send) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')
  const start = range ? range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])) : 0
  const end = range?.[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1
  if (range && (start >= size || end < start)) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` })
    return res.end()
  }
  res.writeHead(range ? 206 : 200, { ...headers, 'Content-Type': type, 'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1, ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }) })
  if (req.method === 'HEAD') return res.end()
  send(start, end)
}
