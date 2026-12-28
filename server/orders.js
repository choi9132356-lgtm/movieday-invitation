import { checkout, paymentConfig, verifyCard } from './portone.js'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { validatedAccounts } from './guestbook.js'
import { sendMail, canSendMail, logMailFailure, mailFailureFields } from './mail.js'
import { backfillOrderSheet, recordOrderOnSheet } from './order-sheet.js'
import { defaultInvitationDesign, isInvitationDesign } from '../src/invitation-designs.js'
import { invitationUrl } from '../src/invitation-url.js'
import { contactChannelsText, studioContacts } from '../src/contacts.js'
import {
  addMonths, compileProfile, consentVersion, customerImageBytes, defaultGreeting, deliverableStatuses,
  facePhotoLimit, fileRetentionMs, formatKrw, freeRevisions, galleryPhotoLimit, generatedImageBytes,
  generatedImageRoles, generatedVideoBytes, generatedVideoRoles, optionalText, orderBodyBytes,
  directProductionTheme, invitationTheme, orderStatuses, pageRetentionMonths, productionTimeNotice, roleLabels, seoulDate, seoulMidnight, statusHint, statusLabel, textLimits, themeLabel,
} from '../src/order-shared.js'
import { mediaSources } from './media-store.js'
import { flushDriveRetire, queueDriveRetire } from './drive.js'
import { migrateInvitationVideos } from './drive-migrate.js'
import { migrateRemainingFiles, storeProductionImageOnDrive } from './archive-drive.js'
import { customerPhotoSql, migrateCustomerPhotos, storeCustomerPhotoOnDrive } from './photo-drive.js'
import { zipEntries } from './zip.js'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const extensions = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'], ['video/mp4', 'mp4']])
const numberAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const hourMs = 60 * 60 * 1000
const attempts = new Map()
const successes = new Map()
const cardAttempts = new Map()
const lookups = new Map()
let lastSweep = 0

export function resetOrderLimits() {
  attempts.clear()
  successes.clear()
  cardAttempts.clear()
  lookups.clear()
  lastSweep = 0
}

export function signOrderWebhook(body, secret) {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')
}

class OrderError extends Error {
  constructor(status, message, extra) {
    super(message)
    this.status = status
    this.extra = extra
  }
}

function boundedInt(name, fallback, max) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  if (!/^\d+$/.test(raw)) return fallback
  const value = Number(raw)
  return Number.isSafeInteger(value) && value <= max ? value : fallback
}

function checkedPrice(amount) {
  if (!amount || amount === 1004) throw new OrderError(503, '판매 가격 설정을 확인해 주세요.')
  return amount
}

function orderPriceKrw(theme = 'storybook') {
  const base = checkedPrice(boundedInt('ORDER_PRICE_KRW', 10000, 10_000_000))
  if (theme === 'popup' && !process.env.ORDER_PRICE_POPUP_KRW) return orderPriceKrw('theater')
  const key = theme === 'theater' ? 'ORDER_PRICE_THEATER_KRW' : theme === 'popup' ? 'ORDER_PRICE_POPUP_KRW' : 'ORDER_PRICE_STORYBOOK_KRW'
  if (!process.env[key]) return base
  return checkedPrice(boundedInt(key, base, 10_000_000))
}

function themePrices() {
  return Object.fromEntries(['storybook', 'theater', 'popup'].map(theme => {
    const priceKrw = orderPriceKrw(theme)
    return [theme, { priceKrw, priceLabel: formatKrw(priceKrw) }]
  }))
}

function dailyOrderCap() {
  return boundedInt('ORDER_DAILY_CAP', 20, 10_000)
}

function ordersPerHour() {
  return boundedInt('ORDER_RATE_PER_HOUR', 5, 1000)
}

function attemptsPerHour() {
  return boundedInt('ORDER_ATTEMPT_PER_HOUR', 30, 5000)
}

function lookupsPerHour() {
  return boundedInt('ORDER_LOOKUP_PER_HOUR', 10, 200)
}

function bankInstructions() {
  const name = (process.env.ORDER_BANK_NAME || '').trim().slice(0, 40)
  const account = (process.env.ORDER_ACCOUNT_NUMBER || '').trim().slice(0, 60)
  const holder = (process.env.ORDER_ACCOUNT_HOLDER || '').trim().slice(0, 40)
  return { name, account, holder, configured: Boolean(name && account && holder) }
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for']
  const value = typeof forwarded === 'string' && forwarded ? forwarded.split(',')[0].trim() : req.socket?.remoteAddress
  return (value || 'unknown').slice(0, 64)
}

function allow(map, ip, now, limit) {
  const recent = (map.get(ip) || []).filter(time => now - time < hourMs)
  if (recent.length >= limit) {
    map.set(ip, recent)
    return false
  }
  recent.push(now)
  map.set(ip, recent)
  return true
}

function validSchedule({ date, time }) {
  return /^\d{4}-\d\d-\d\d$/.test(date) &&
    !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
}

function validEmail(value) {
  return value.length <= textLimits.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !/[\r\n]/.test(value)
}

function validPhone(value) {
  const digits = value.replace(/\D/g, '')
  return value.length <= textLimits.phone && /^[+\d][\d\s-]{7,28}$/.test(value) && digits.length >= 9 && digits.length <= 15
}

function normalizeOrdererName(value) {
  return String(value || '').trim().replace(/\s+/g, '').toLowerCase()
}

function lookupNameMatches(order, name) {
  const orderer = normalizeOrdererName(order.orderer_name)
  if (orderer) return orderer === name
  return normalizeOrdererName(order.groom) === name || normalizeOrdererName(order.bride) === name
}

function phoneDigits(value) {
  return String(value || '').replace(/\D/g, '')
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

function contentDisposition(name, download) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_') || 'file'
  const encoded = encodeURIComponent(name).replace(/['()*]/g, character =>
    '%' + character.charCodeAt(0).toString(16).toUpperCase())
  const kind = download ? 'attachment' : 'inline'
  return kind + '; filename="' + ascii.replace(/"/g, '') + "\"; filename*=UTF-8''" + encoded
}

function orderNumber(now) {
  const day = seoulDate(now).slice(2).replaceAll('-', '')
  const suffix = Array.from(randomBytes(4), byte => numberAlphabet[byte % numberAlphabet.length]).join('')
  return 'MD' + day + '-' + suffix
}

async function readBody(req, limit) {
  const declared = Number(req.headers['content-length'] || 0)
  if (declared > limit) throw new OrderError(413, '첨부 용량이 너무 큽니다. 사진을 줄여 다시 올려 주세요.')
  const chunks = []
  let length = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > limit) {
      req.resume()
      throw new OrderError(413, '첨부 용량이 너무 큽니다. 사진을 줄여 다시 올려 주세요.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function formFrom(req, limit) {
  const body = await readBody(req, limit)
  return new Response(body, { headers: { 'Content-Type': req.headers['content-type'] || '' } }).formData()
}

export function statusLetter({ groom, bride, number, statusUrl, bank, priceLabel, card, theme }) {
  const theater = directProductionTheme(theme)
  const payment = card ? '신용카드 결제 금액 ' + priceLabel + '\n아래 진행 화면에서 결제를 완료해 주세요.' : bank?.configured
    ? ['입금 계좌', bank.name, bank.account, bank.holder, '금액 ' + priceLabel, '입금 메모 ' + number].join('\n')
    : '입금 계좌는 진행 화면에서 안내됩니다.'
  return {
    subject: number + ' 청첩장 신청이 접수되었습니다',
    text: [
      '안녕하세요, 무비데이스튜디오입니다.',
      '',
      groom + ' · ' + bride + ' 님의 청첩장 신청을 받았습니다.',
      '주문번호 ' + number,
      '',
      payment,
      '',
      theater ? '진행 상황은 아래 주소에서만 확인할 수 있습니다. 다른 분에게는 보내지 마세요.' : '진행 상황과 시안 선택은 아래 주소에서만 확인할 수 있습니다. 다른 분에게는 보내지 마세요.',
      statusUrl,
      '',
      theater ? '청첩장은 결제 확인 후 24시간 이내에 완성됩니다.' : productionTimeNotice,
      '',
      '무비데이스튜디오',
    ].join('\n'),
  }
}

export function paymentReceivedLetter({ groom, bride, number, statusUrl, priceLabel, theme }) {
  const theater = directProductionTheme(theme)
  return {
    subject: number + ' 청첩장 주문 접수가 완료되었습니다',
    text: [
      '안녕하세요, 무비데이스튜디오입니다.',
      '',
      groom + ' · ' + bride + ' 님의 청첩장 주문이 접수되었습니다.',
      '주문번호 ' + number,
      '',
      '신용카드 결제가 확인되었습니다. 금액 ' + priceLabel,
      theater ? '이제 ' + themeLabel(theme) + ' 제작을 시작합니다. 완성되면 아래 진행 화면과 이메일로 안내드립니다.' : '이제 캐릭터 시안 2장을 준비합니다. 시안이 준비되면 아래 진행 화면과 이메일로 안내드립니다.',
      '',
      theater ? '진행 상황은 아래 주소에서만 확인할 수 있습니다. 다른 분에게는 보내지 마세요.' : '진행 상황과 시안 선택은 아래 주소에서만 확인할 수 있습니다. 다른 분에게는 보내지 마세요.',
      statusUrl,
      '',
      productionTimeNotice,
      '',
      '무비데이스튜디오',
    ].join('\n'),
  }
}

export function customerLetter({ groom, bride, guestUrl, manageUrl }) {
  return {
    subject: groom + ' · ' + bride + ' 님의 모바일 청첩장',
    text: [
      '안녕하세요, 무비데이스튜디오입니다.',
      '',
      groom + ' · ' + bride + ' 님의 모바일 청첩장 링크입니다.',
      '',
      '하객에게 보내실 링크',
      guestUrl,
      '',
      '청첩장 수정·방명록 관리 링크입니다. 다른 분에게는 전달하지 마세요.',
      manageUrl,
      '',
      '청첩장 페이지는 예식일로부터 6개월간 유지됩니다.',
      '문의가 있으면 이 메일로 답장해 주세요.',
      '',
      '무비데이스튜디오',
    ].join('\n'),
  }
}

export function orderRoutes({ db, json, sameSite, databasePath, sendRange, drive = null }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      number TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      payload TEXT NOT NULL,
      consents TEXT NOT NULL,
      amount INTEGER NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      groom TEXT NOT NULL,
      bride TEXT NOT NULL,
      wedding_date TEXT NOT NULL,
      invitation_id TEXT,
      revision_count INTEGER NOT NULL DEFAULT 0,
      customer_notified_at INTEGER,
      files_purge_at INTEGER,
      files_purged_at INTEGER,
      page_purged_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS orders_status ON orders(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS orders_created ON orders(created_at);
  `)
  for (const [name, ddl] of [
    ['access_token', 'TEXT'],
    ['selected_draft_id', 'TEXT'],
    ['failure_note', 'TEXT'],
    ['orderer_name', 'TEXT'],
  ]) {
    const columns = db.prepare('PRAGMA table_info(orders)').all()
    if (!columns.some(column => column.name === name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${ddl}`)
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS orders_access_token ON orders(access_token);
    CREATE TABLE IF NOT EXISTS order_files (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      role TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      contents BLOB NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS order_files_order ON order_files(order_id, role, position);
    CREATE TABLE IF NOT EXISTS order_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      detail TEXT,
      created_at INTEGER NOT NULL
    );
  `)

  const insertOrder = db.prepare(`INSERT INTO orders (
    id, number, status, payload, consents, amount, email, phone, orderer_name, groom, bride, wedding_date,
    invitation_id, revision_count, customer_notified_at, files_purge_at, files_purged_at, page_purged_at,
    created_at, updated_at, access_token
  ) VALUES (?, ?, 'awaiting_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL, NULL, NULL, NULL, ?, ?, ?)`)
  const orderFileColumns = db.prepare('PRAGMA table_info(order_files)').all()
  for (const [name, ddl] of [
    ['drive_file_id', 'drive_file_id TEXT'],
    ['byte_size', 'byte_size INTEGER'],
    ['content_md5', 'content_md5 TEXT'],
  ]) {
    if (!orderFileColumns.some(column => column.name === name)) db.exec(`ALTER TABLE order_files ADD COLUMN ${ddl}`)
  }
  db.exec(`CREATE INDEX IF NOT EXISTS order_files_drive ON order_files(drive_file_id) WHERE drive_file_id IS NOT NULL`)
  db.exec(`CREATE INDEX IF NOT EXISTS order_files_content_md5 ON order_files(content_md5) WHERE content_md5 IS NOT NULL`)
  const insertFile = db.prepare(`INSERT INTO order_files (id, order_id, role, name, type, contents, position, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  const insertEvent = db.prepare('INSERT INTO order_events (order_id, kind, detail, created_at) VALUES (?, ?, ?, ?)')
  const countToday = db.prepare('SELECT count(*) AS total FROM orders WHERE created_at >= ?')
  const numberTaken = db.prepare('SELECT 1 FROM orders WHERE number = ?')
  const listOrders = db.prepare(`SELECT * FROM orders WHERE (? = '' OR status = ?) ORDER BY created_at DESC LIMIT 200`)
  const allOrders = db.prepare('SELECT * FROM orders ORDER BY created_at ASC')
  const readOrder = db.prepare('SELECT * FROM orders WHERE id = ?')
  const readByToken = db.prepare('SELECT * FROM orders WHERE access_token = ?')
  const fileListColumns = `id, order_id, role, name, type,
    CASE WHEN length(contents) > 0 THEN length(contents) ELSE COALESCE(byte_size, 0) END AS size,
    position, created_at`
  const filesFor = db.prepare(`SELECT ${fileListColumns} FROM order_files WHERE order_id = ? ORDER BY role, position, created_at`)
  const filesForMany = orderIds => orderIds.length
    ? db.prepare(`SELECT ${fileListColumns}
        FROM order_files WHERE order_id IN (${orderIds.map(() => '?').join(',')}) ORDER BY role, position, created_at`).all(...orderIds)
    : []
  const eventsFor = db.prepare('SELECT kind, detail, created_at FROM order_events WHERE order_id = ? ORDER BY id')
  const fileInfo = db.prepare(`SELECT name, type, length(contents) AS size, drive_file_id, byte_size
    FROM order_files WHERE id = ? AND order_id = ?`)
  const fileBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM order_files WHERE id = ?')
  const updateStatus = db.prepare(`UPDATE orders SET status = ?, revision_count = ?, files_purge_at = ?, failure_note = ?, updated_at = ? WHERE id = ?`)
  const chooseDraft = db.prepare(`UPDATE orders SET status = 'producing', selected_draft_id = ?, updated_at = ? WHERE id = ?`)
  const writeInvitation = db.prepare(`INSERT INTO invitations (id, draft, published, updated) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET draft = excluded.draft, published = excluded.published, updated = excluded.updated`)
  const markNotified = db.prepare('UPDATE orders SET customer_notified_at = ?, updated_at = ? WHERE id = ?')
  const linkInvitation = db.prepare('UPDATE orders SET invitation_id = ?, updated_at = ? WHERE id = ?')
  const linkMedia = db.prepare(`INSERT INTO media (id, owner, type, contents, source_kind, source_id)
    SELECT ?, ?, type, zeroblob(0), '${mediaSources.orderFile}', id FROM order_files WHERE id = ?`)
  const linkDrive = db.prepare(`INSERT INTO media (id, owner, type, contents, source_kind, source_id, byte_size, content_md5, local_file_id)
    SELECT ?, ?, type, zeroblob(0), '${mediaSources.drive}', ?, ?, ?, id FROM order_files WHERE id = ?`)
  const clearVideoBytes = db.prepare('UPDATE order_files SET contents = zeroblob(0) WHERE id = ?')
  const savedDrive = db.prepare(`SELECT source_id, byte_size, content_md5 FROM media
    WHERE local_file_id = ? AND source_kind = '${mediaSources.drive}' AND byte_size > 0 LIMIT 1`)
  const videoInfo = db.prepare('SELECT type, length(contents) AS size FROM order_files WHERE id = ?')
  const insertInvitation = db.prepare('INSERT INTO invitations (id, draft, published, updated) VALUES (?, ?, NULL, ?)')
  const invitationRow = db.prepare('SELECT id, published FROM invitations WHERE id = ?')
  const rememberDeletion = db.prepare('INSERT OR IGNORE INTO deleted_invitations (id) VALUES (?)')
  const deleteInvitation = db.prepare('DELETE FROM invitations WHERE id = ?')
  const deleteMedia = db.prepare('DELETE FROM media WHERE owner = ?')
  const deleteComments = db.prepare('DELETE FROM guestbook WHERE invitation = ?')
  const deleteAccess = db.prepare('DELETE FROM guestbook_access WHERE invitation = ?')
  const accessKey = db.prepare('SELECT key FROM guestbook_access WHERE invitation = ?')
  const addAccess = db.prepare('INSERT OR IGNORE INTO guestbook_access (invitation, key) VALUES (?, ?)')
  const expiredFiles = db.prepare(`SELECT id FROM orders WHERE files_purge_at IS NOT NULL AND files_purge_at <= ? AND files_purged_at IS NULL`)
  const deleteUnreferencedFiles = db.prepare(`DELETE FROM order_files WHERE order_id = ? AND NOT EXISTS (
    SELECT 1 FROM media WHERE (media.source_kind = '${mediaSources.orderFile}' AND media.source_id = order_files.id)
      OR media.local_file_id = order_files.id)`)
  const deleteOrderFileById = db.prepare('DELETE FROM order_files WHERE id = ?')
  const driveOfFile = db.prepare('SELECT drive_file_id FROM order_files WHERE id = ?')
  const driveOfOrderFile = db.prepare('SELECT drive_file_id FROM order_files WHERE id = ? AND order_id = ?')
  const unreferencedDriveFiles = db.prepare(`SELECT drive_file_id FROM order_files
    WHERE order_id = ? AND drive_file_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM media WHERE (media.source_kind = '${mediaSources.orderFile}' AND media.source_id = order_files.id)
        OR media.local_file_id = order_files.id)`)
  const countOrderFiles = db.prepare('SELECT count(*) AS total FROM order_files WHERE order_id = ?')
  const fileRetentionState = db.prepare('SELECT files_purge_at, files_purged_at FROM orders WHERE id = ?')
  const markFilesPurged = db.prepare('UPDATE orders SET files_purged_at = ? WHERE id = ?')
  const linkedSources = db.prepare(`SELECT source_id FROM media WHERE owner = ? AND source_kind = '${mediaSources.orderFile}' AND source_id IS NOT NULL`)
  const fileInUse = db.prepare(`SELECT 1 FROM media WHERE (source_kind = '${mediaSources.orderFile}' AND source_id = ?)
    OR local_file_id = ? LIMIT 1`)
  const invitationDriveFiles = db.prepare(`SELECT source_id FROM media WHERE owner = ? AND source_kind = '${mediaSources.drive}' AND source_id IS NOT NULL`)
  const filesWithRole = db.prepare('SELECT id FROM order_files WHERE order_id = ? AND role = ?')
  const deleteOrderFile = db.prepare('DELETE FROM order_files WHERE id = ? AND order_id = ?')
  const completedPages = db.prepare(`SELECT id, invitation_id, wedding_date FROM orders
    WHERE status = 'completed' AND invitation_id IS NOT NULL AND page_purged_at IS NULL`)
  const markPagePurged = db.prepare('UPDATE orders SET page_purged_at = ? WHERE id = ?')

  function present(order, files, events, withBody, req) {
    const summary = {
      id: order.id,
      number: order.number,
      status: order.status,
      statusLabel: statusLabel(order.status),
      amount: order.amount,
      priceLabel: formatKrw(order.amount),
      groom: order.groom,
      bride: order.bride,
      weddingDate: order.wedding_date,
      email: order.email,
      phone: order.phone,
      ordererName: order.orderer_name || '',
      invitationId: order.invitation_id,
      revisionCount: order.revision_count,
      freeRevisionsLeft: Math.max(0, freeRevisions - order.revision_count),
      customerNotifiedAt: order.customer_notified_at,
      filesPurgeAt: order.files_purge_at,
      filesPurgedAt: order.files_purged_at,
      pagePurgeOn: addMonths(order.wedding_date, pageRetentionMonths),
      pagePurgedAt: order.page_purged_at,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      statusUrl: order.access_token ? originFor(req, '/order/s/' + order.access_token) : '',
      files: files.map(file => ({
        id: file.id, role: file.role, roleLabel: roleLabels[file.role] || file.role,
        name: file.name, type: file.type, size: file.size, position: file.position,
      })),
      profiles: JSON.parse(order.payload).profiles || null,
      theme: orderTheme(order),
      themeLabel: themeLabel(orderTheme(order)),
      webhookLog: webhookRows.all(order.id).map(row => {
        let detail = {}
        try { detail = JSON.parse(row.detail || '{}') } catch { detail = {} }
        const mailSent = row.kind === 'mail' && row.detail === 'sent'
        return {
          event: detail.event || (row.kind === 'mail' ? 'mail' : ''),
          ok: mailSent || Boolean(detail.ok),
          error: detail.error || '',
          attempts: detail.attempts || 0,
          to: detail.to || '',
          createdAt: row.created_at,
        }
      }),
    }
    if (!withBody) return summary
    return { ...summary, payload: JSON.parse(order.payload), consents: JSON.parse(order.consents), events }
  }

  function finishFilePurge(orderId, now) {
    const state = fileRetentionState.get(orderId)
    if (!state?.files_purge_at || state.files_purged_at || state.files_purge_at > now) return
    if (countOrderFiles.get(orderId).total !== 0) return
    markFilesPurged.run(now, orderId)
    insertEvent.run(orderId, 'files_purged', null, now)
  }

  function removeStoredFile(fileId, orderId) {
    const row = orderId ? driveOfOrderFile.get(fileId, orderId) : driveOfFile.get(fileId)
    if (row?.drive_file_id) queueDriveRetire(db, row.drive_file_id)
    if (orderId) deleteOrderFile.run(fileId, orderId)
    else deleteOrderFileById.run(fileId)
  }

  function releaseLinkedFiles(invitationId) {
    for (const row of invitationDriveFiles.all(invitationId)) queueDriveRetire(db, row.source_id)
    const sources = linkedSources.all(invitationId).map(row => row.source_id)
    const locals = db.prepare(`SELECT local_file_id FROM media WHERE owner = ? AND local_file_id IS NOT NULL`).all(invitationId)
    deleteMedia.run(invitationId)
    for (const sourceId of sources) {
      if (!fileInUse.get(sourceId, sourceId)) removeStoredFile(sourceId)
    }
    for (const row of locals) {
      if (row.local_file_id && !fileInUse.get(row.local_file_id, row.local_file_id)) removeStoredFile(row.local_file_id)
    }
  }

  async function sweep(now) {
    if (now - lastSweep < 10 * 60 * 1000) return
    lastSweep = now
    const today = seoulDate(new Date(now))
    for (const order of expiredFiles.all(now)) {
      for (const row of unreferencedDriveFiles.all(order.id)) queueDriveRetire(db, row.drive_file_id)
      deleteUnreferencedFiles.run(order.id)
      finishFilePurge(order.id, now)
    }
    for (const order of completedPages.all()) {
      if (!/^\d{4}-\d\d-\d\d$/.test(order.wedding_date || '')) continue
      if (addMonths(order.wedding_date, pageRetentionMonths) >= today) continue
      if (deleteInvitation.run(order.invitation_id).changes) rememberDeletion.run(order.invitation_id)
      releaseLinkedFiles(order.invitation_id)
      deleteComments.run(order.invitation_id)
      deleteAccess.run(order.invitation_id)
      markPagePurged.run(now, order.id)
      insertEvent.run(order.id, 'page_purged', order.invitation_id, now)
      finishFilePurge(order.id, now)
    }
    await flushDriveRetire(db, drive)
  }

  function requireOrder(id) {
    const order = readOrder.get(id)
    if (!order) throw new OrderError(404, '주문을 찾을 수 없습니다.')
    return order
  }

  async function orderInfo(_req, res) {
    await sweep(Date.now())
    const prices = themePrices()
    const priceKrw = prices.storybook.priceKrw
    const cap = dailyOrderCap()
    const used = countToday.get(seoulMidnight()).total
    json(res, 200, {
      cardMode: paymentConfig()?.type || null,
      priceKrw,
      priceLabel: formatKrw(priceKrw),
      themePrices: prices,
      bankConfigured: bankInstructions().configured,
      dailyCap: cap,
      remainingToday: Math.max(0, cap - used),
      consentVersion,
      defaultGreeting,
      fileRetentionDays: 30,
      pageRetentionMonths,
      freeRevisions,
      contacts: studioContacts(),
    })
  }

  async function createOrder(req, res) {
    const now = Date.now()
    await sweep(now)
    if (!sameSite(req)) {
      req.resume()
      throw new OrderError(403, '청첩장 신청 화면에서 제출해 주세요.')
    }
    const ip = clientIp(req)
    if (!allow(attempts, ip, now, attemptsPerHour())) {
      req.resume()
      throw new OrderError(429, '잠시 후 다시 신청해 주세요.', { reason: 'rate' })
    }
    const recentOrders = (successes.get(ip) || []).filter(time => now - time < hourMs)
    if (recentOrders.length >= ordersPerHour()) {
      req.resume()
      throw new OrderError(429, '잠시 후 다시 신청해 주세요.', { reason: 'rate' })
    }
    const form = await formFrom(req, orderBodyBytes)
    const input = JSON.parse(String(form.get('details') || ''))
    const design = input.design ?? defaultInvitationDesign
    if (!isInvitationDesign(design)) throw new OrderError(400, '청첩장 색상을 확인해 주세요.')
    const theme = input.theme === undefined || input.theme === null || input.theme === '' ? 'storybook' : input.theme
    if (theme !== 'storybook' && theme !== 'theater' && theme !== 'popup') throw new OrderError(400, '청첩장 테마를 확인해 주세요.')
    const payload = { design, theme, opening: 'tap' }
    if (input.paymentMethod === 'card') {
      if (paymentConfig()?.type !== 'LIVE') throw new OrderError(409, '현재 신용카드 주문을 받을 수 없습니다.')
      payload.cardId = 'mdi' + randomBytes(16).toString('hex')
    } else if ((input.paymentMethod ?? 'bank') !== 'bank') {
      throw new OrderError(400, '결제 수단을 확인해 주세요.')
    }
    for (const [field, limit] of Object.entries(textLimits)) {
      const missing = input[field] === undefined || input[field] === null
      const value = missing ? '' : input[field]
      if (typeof value !== 'string' || value.length > limit) throw new OrderError(400, '입력 내용을 확인해 주세요.')
      payload[field] = value.trim()
    }
    try {
      payload.profiles = {
        groom: compileProfile(input.profiles?.groom, { required: true, who: '신랑' }),
        bride: compileProfile(input.profiles?.bride, { required: true, who: '신부' }),
      }
    } catch (error) {
      throw new OrderError(400, error instanceof Error ? error.message : '프로필 카드를 확인해 주세요.')
    }
    payload.groom = payload.profiles.groom.name
    payload.bride = payload.profiles.bride.name
    if (!payload.venue || !payload.address) throw new OrderError(400, '예식장과 주소는 필수입니다.')
    if (!validSchedule(payload)) throw new OrderError(400, '예식 날짜와 시간을 확인해 주세요.')
    if (!payload.ordererName) throw new OrderError(400, '주문자 이름을 입력해 주세요.')
    if (!validEmail(payload.email)) throw new OrderError(400, '이메일 형식을 확인해 주세요.')
    if (!validPhone(payload.phone)) throw new OrderError(400, '휴대폰 번호 형식을 확인해 주세요.')
    payload.email = payload.email.toLowerCase()
    if (!payload.greeting) {
      payload.greeting = defaultGreeting
      payload.greetingIsDefault = true
    } else payload.greetingIsDefault = false
    try {
      payload.accounts = validatedAccounts(input.accounts)
    } catch (error) {
      if (!(error instanceof TypeError)) throw error
      throw new OrderError(400, '계좌 정보를 확인해 주세요. 은행과 예금주는 40자, 계좌번호는 60자까지입니다.')
    }
    const consents = input.consents
    if (consents?.version !== consentVersion || consents.terms !== true || consents.privacy !== true || consents.refund !== true) {
      throw new OrderError(400, '약관, 개인정보, 환불 정책에 모두 동의해 주세요.')
    }
    const consentRecord = {
      version: consentVersion,
      terms: true,
      privacy: true,
      refund: true,
      acceptedAt: now,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
    }
    const groomFaces = await collectImages(form.getAll('groomFaces'), facePhotoLimit, '신랑 얼굴 사진')
    const brideFaces = await collectImages(form.getAll('brideFaces'), facePhotoLimit, '신부 얼굴 사진')
    const gallery = await collectImages(form.getAll('gallery'), galleryPhotoLimit, '갤러리 사진')
    if (!groomFaces.length || !brideFaces.length) {
      throw new OrderError(400, '신랑과 신부 얼굴 사진을 각각 1장 이상 올려 주세요.')
    }
    const amount = orderPriceKrw(payload.theme)
    const id = randomUUID()
    const accessToken = randomBytes(16).toString('hex')
    let number = ''
    db.exec('BEGIN IMMEDIATE')
    try {
      const cap = dailyOrderCap()
      if (countToday.get(seoulMidnight(new Date(now))).total >= cap) {
        throw new OrderError(429, '오늘은 신청이 마감되었습니다. 내일 다시 신청해 주세요.', { reason: 'daily' })
      }
      for (let attempt = 0; attempt < 5; attempt += 1) {
        number = orderNumber(new Date(now))
        if (!numberTaken.get(number)) break
        number = ''
      }
      if (!number) throw new OrderError(500, '주문번호를 만들지 못했습니다. 다시 신청해 주세요.')
      insertOrder.run(id, number, JSON.stringify(payload), JSON.stringify(consentRecord), amount,
        payload.email, payload.phone, payload.ordererName, payload.groom, payload.bride, payload.date, now, now, accessToken)
      storeFiles(id, 'groom-face', groomFaces, now)
      storeFiles(id, 'bride-face', brideFaces, now)
      storeFiles(id, 'gallery', gallery, now)
      insertEvent.run(id, 'created', number, now)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    await mirrorCustomerPhotos(id, number)
    const recorded = (successes.get(ip) || []).filter(time => Date.now() - time < hourMs)
    recorded.push(Date.now())
    successes.set(ip, recorded)
    const bank = payload.cardId ? { configured: false } : bankInstructions()
    deliverWebhook(id, { event: 'order.created', orderId: id, number, createdAt: now, theme })
    rememberSheet(readOrder.get(id), req)
    const statusPath = '/order/s/' + accessToken
    void sendOrderMail(req, payload.email, statusLetter({
      groom: payload.groom, bride: payload.bride, number, statusUrl: originFor(req, statusPath),
      card: Boolean(payload.cardId), bank, priceLabel: formatKrw(amount), theme: payload.theme,
    }), id)
    json(res, 201, {
      number,
      status: 'awaiting_payment',
      statusLabel: statusLabel('awaiting_payment'),
      amount,
      priceLabel: formatKrw(amount),
      bank,
      memo: number,
      greetingIsDefault: payload.greetingIsDefault,
      statusPath,
      draftEmailEnabled: canSendMail(),
    })
  }

  async function mirrorCustomerPhotos(orderId, orderNumber) {
    if (!drive?.putPhoto) return
    try {
      const rows = db.prepare(`SELECT id, name, type, length(contents) AS size FROM order_files
        WHERE order_id = ? AND ${customerPhotoSql}`).all(orderId)
      for (const row of rows) {
        await storeCustomerPhotoOnDrive({ db, drive, file: row, orderNumber })
      }
    } catch (error) {
      console.error('고객 사진을 드라이브에 올리지 못했습니다. 서버 파일을 그대로 둡니다.')
    }
  }

  function storeFiles(orderId, role, files, now) {
    files.forEach((file, position) => {
      insertFile.run(randomUUID(), orderId, role, file.name, file.type, file.bytes, position, now)
    })
  }

  async function collectImages(entries, limit, label) {
    const files = []
    for (const entry of entries) {
      if (!entry || typeof entry === 'string') continue
      if (!entry.size) continue
      if (entry.size > customerImageBytes) throw new OrderError(400, label + '은 한 장에 8MB 이하로 올려 주세요.')
      const bytes = Buffer.from(await entry.arrayBuffer())
      const type = imageKind(bytes)
      if (!type) throw new OrderError(400, label + '은 JPEG, PNG, WebP 파일만 올릴 수 있어요.')
      files.push({ name: safeName(entry.name), type, bytes })
    }
    if (files.length > limit) throw new OrderError(400, label + '은 ' + limit + '장까지 올릴 수 있어요.')
    return files
  }

  const statusWebhookTargets = new Set(['payment_confirmed', 'revision_requested'])
  const webhookRows = db.prepare(`SELECT kind, detail, created_at FROM order_events WHERE order_id = ? AND kind IN ('webhook', 'mail') ORDER BY id DESC LIMIT 8`)

  function recordWebhook(orderId, payload, ok, error, attempts) {
    insertEvent.run(orderId, 'webhook', JSON.stringify({
      event: payload.event,
      ok,
      error: error ? String(error).slice(0, 300) : '',
      attempts,
      to: payload.to || '',
    }), Date.now())
  }

  function deliverWebhook(orderId, payload, { required = false } = {}) {
    const url = process.env.ORDER_WEBHOOK_URL?.trim() || ''
    const secret = process.env.ORDER_WEBHOOK_SECRET || ''
    if (!url || !secret) {
      if (required || (url && !secret)) {
        recordWebhook(orderId, payload, false, url ? '서명 비밀키(ORDER_WEBHOOK_SECRET)가 없습니다.' : '웹훅 주소(ORDER_WEBHOOK_URL)가 없습니다.', 0)
      }
      return
    }
    const order = readOrder.get(orderId)
    const body = JSON.stringify({ ...payload, theme: order ? orderTheme(order) : (payload.theme || 'storybook') })
    const signature = signOrderWebhook(body, secret)
    void (async () => {
      let error = ''
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Movieday-Signature': signature,
              'X-Hub-Signature-256': signature,
            },
            body,
            signal: AbortSignal.timeout(2000),
          })
          if (response.ok) {
            recordWebhook(orderId, payload, true, '', attempt)
            return
          }
          error = 'HTTP ' + response.status
        } catch (cause) {
          error = cause instanceof Error ? cause.message : '웹훅을 보내지 못했습니다.'
        }
        if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 300 * attempt))
      }
      console.error('주문 웹훅을 보내지 못했습니다.', payload.event, error)
      recordWebhook(orderId, payload, false, error, 3)
    })()
  }

  async function list(req, res) {
    await sweep(Date.now())
    const status = new URL(req.url, 'http://localhost').searchParams.get('status') || ''
    if (status && !orderStatuses.some(item => item.id === status)) throw new OrderError(400, '주문 상태를 확인해 주세요.')
    const orders = listOrders.all(status, status)
    const grouped = new Map()
    for (const file of filesForMany(orders.map(order => order.id))) {
      const listForOrder = grouped.get(file.order_id) || []
      listForOrder.push(file)
      grouped.set(file.order_id, listForOrder)
    }
    json(res, 200, {
      statuses: orderStatuses,
      bank: bankInstructions(),
      mailConfigured: canSendMail(),
      orders: orders.map(order => present(order, grouped.get(order.id) || [], [], true, req)),
    })
  }

  async function detail(req, res, id) {
    await sweep(Date.now())
    const order = requireOrder(id)
    json(res, 200, present(order, filesFor.all(id), eventsFor.all(id).map(event => ({
      kind: event.kind,
      detail: event.detail,
      createdAt: event.created_at,
    })), true, req))
  }

  function changeSource(req) {
    const site = req.headers['sec-fetch-site']
    if (site === 'same-origin' || site === 'same-site') return 'admin'
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
    if (origin && URL.parse(origin)?.host === req.headers.host) return 'admin'
    return 'api'
  }

  function setStatus(req, res, id) {
    return readJson(req).then(input => {
      if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 변경해 주세요.')
      const order = requireOrder(id)
      const status = input?.status
      if (parsedPayload(order).cardId && ((order.status === 'awaiting_payment' && !['awaiting_payment', 'cancelled'].includes(status)) ||
        (order.status !== 'awaiting_payment' && ['awaiting_payment', 'payment_confirmed'].includes(status)))) {
        throw new OrderError(409, '카드 결제는 포트원 승인 확인 후 자동 처리됩니다.')
      }
      if (!orderStatuses.some(item => item.id === status)) throw new OrderError(400, '주문 상태를 확인해 주세요.')
      const note = input?.note ?? ''
      if (typeof note !== 'string' || note.length > 500) throw new OrderError(400, '메모는 500자까지 입력할 수 있습니다.')
      const now = Date.now()
      const directStart = directProductionTheme(orderTheme(order)) && order.status === 'awaiting_payment' && status === 'payment_confirmed'
      const nextStatus = directStart ? 'producing' : status
      if (directProductionTheme(orderTheme(order)) && ['generating_drafts', 'awaiting_selection'].includes(nextStatus)) {
        throw new OrderError(409, themeLabel(orderTheme(order)) + '은 시안 단계가 없습니다.')
      }
      const revisionCount = nextStatus === 'revision_requested' && order.status !== 'revision_requested'
        ? order.revision_count + 1 : order.revision_count
      const filesPurgeAt = (nextStatus === 'completed' || nextStatus === 'cancelled') && !order.files_purge_at
        ? now + fileRetentionMs : order.files_purge_at
      const failureNote = nextStatus === 'failed' ? note.trim().slice(0, 500) : ''
      updateStatus.run(nextStatus, revisionCount, filesPurgeAt, failureNote, now, id)
      insertEvent.run(id, 'status', JSON.stringify({ from: order.status, to: nextStatus, note: note.trim() }), now)
      if (directStart) {
        deliverWebhook(id, {
          event: orderTheme(order) === 'popup' ? 'popup_production_requested' : 'theater_production_requested',
          orderId: id,
          from: order.status,
          to: 'producing',
          changedAt: now,
          source: changeSource(req),
        }, { required: true })
      } else if (order.status !== nextStatus && statusWebhookTargets.has(nextStatus)) {
        deliverWebhook(id, {
          event: nextStatus,
          orderId: id,
          from: order.status,
          to: nextStatus,
          changedAt: now,
          ...(nextStatus === 'payment_confirmed' ? { source: changeSource(req) } : {}),
          ...(nextStatus === 'revision_requested' && note.trim() ? { note: note.trim().slice(0, 300) } : {}),
        }, { required: true })
      }
      rememberSheet(readOrder.get(id), req)
      return detail(req, res, id)
    })
  }

  async function uploadGenerated(req, res, id) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 올려 주세요.')
    requireOrder(id)
    const form = await formFrom(req, generatedVideoBytes + 2 * 1024 * 1024)
    const role = String(form.get('role') || '')
    const image = generatedImageRoles.includes(role)
    const video = generatedVideoRoles.includes(role)
    if (!image && !video) throw new OrderError(400, '올릴 파일의 종류를 확인해 주세요.')
    const entry = form.get('file')
    if (!entry || typeof entry === 'string' || !entry.size) throw new OrderError(400, '파일을 첨부해 주세요.')
    const limit = video ? generatedVideoBytes : generatedImageBytes
    if (entry.size > limit) {
      throw new OrderError(413, video ? '영상은 60MB까지 올릴 수 있습니다.' : '이미지는 12MB까지 올릴 수 있습니다.')
    }
    const bytes = Buffer.from(await entry.arrayBuffer())
    const type = image ? imageKind(bytes) : isMp4(bytes) ? 'video/mp4' : ''
    if (!type) throw new OrderError(400, image ? 'JPEG, PNG, WebP 이미지를 올려 주세요.' : 'MP4 영상을 올려 주세요.')
    const now = Date.now()
    const fileId = randomUUID()
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const existing of filesWithRole.all(id, role)) {
        if (!fileInUse.get(existing.id, existing.id)) removeStoredFile(existing.id, id)
      }
      insertFile.run(fileId, id, role, safeName(entry.name), type, bytes, 0, now)
      insertEvent.run(id, 'file', role, now)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    if (image) await mirrorProductionFile(id, fileId)
    await detail(req, res, id)
  }

  async function mirrorProductionFile(orderId, fileId) {
    if (!drive?.putPhoto) return
    try {
      const order = readOrder.get(orderId)
      const row = db.prepare(`SELECT id, role, name, type, length(contents) AS size FROM order_files WHERE id = ? AND order_id = ?`).get(fileId, orderId)
      if (!row?.size || String(row.type || '').startsWith('video/')) return
      await storeProductionImageOnDrive({ db, drive, file: row, orderNumber: order?.number || orderId })
    } catch (error) {
      console.error('제작 이미지를 드라이브에 올리지 못했습니다. 서버 파일을 그대로 둡니다.')
    }
  }

  function byteBounds(header, size) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(header || '')
    if (!range) return { start: 0, end: Math.max(0, size - 1) }
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
    const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1
    if (start >= size || end < start) return { unsatisfiable: true }
    return { start, end }
  }

  async function sendStoredOrderFile(req, res, fileId, info, headers) {
    if (info.size > 0) {
      return sendRange(req, res, info.type, info.size, headers, (start, end) => res.end(fileBytes.get(start + 1, end - start + 1, fileId).bytes))
    }
    if (info.drive_file_id && info.byte_size > 0) {
      if (!drive) return json(res, 503, { error: '사진을 불러오지 못했습니다.' })
      const bounds = byteBounds(req.headers.range, info.byte_size)
      if (bounds.unsatisfiable) {
        res.writeHead(416, { 'Content-Range': `bytes */${info.byte_size}` })
        return res.end()
      }
      try {
        const bytes = await drive.readRange(info.drive_file_id, bounds.start, bounds.end)
        if (!bytes || bytes.length !== bounds.end - bounds.start + 1) throw new Error('short drive read')
        return sendRange(req, res, info.type, info.byte_size, headers, () => res.end(bytes))
      } catch (error) {
        console.error('드라이브 파일을 읽지 못했습니다. 서버 사본이 없습니다.')
        return json(res, 503, { error: '사진을 불러오지 못했습니다.' })
      }
    }
    return sendRange(req, res, info.type, info.size, headers, (start, end) => res.end(fileBytes.get(start + 1, end - start + 1, fileId).bytes))
  }

  async function downloadFile(req, res, orderId, fileId) {
    const info = fileInfo.get(fileId, orderId)
    if (!info) return json(res, 404, { error: '파일을 찾을 수 없습니다.' })
    const download = new URL(req.url, 'http://localhost').searchParams.has('download')
    return sendStoredOrderFile(req, res, fileId, info, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': contentDisposition(info.name, download),
    })
  }

  async function downloadPhotos(res, id) {
    requireOrder(id)
    const snapshot = new DatabaseSync(databasePath, { readOnly: true })
    try {
      snapshot.exec('BEGIN')
      const rows = snapshot.prepare(`SELECT id, role, name, type, length(contents) AS local_size, byte_size, drive_file_id, position
        FROM order_files WHERE order_id = ? AND role IN ('groom-face', 'bride-face', 'gallery') ORDER BY role, position`).all(id)
      if (!rows.length) return json(res, 404, { error: '고객이 올린 사진이 없거나 보관 기간이 지나 삭제되었습니다.' })
      const read = snapshot.prepare(`SELECT substr(contents, ?, ?) AS bytes FROM order_files WHERE id = ?`)
      const used = new Map()
      const files = rows.map(row => {
        const extension = extensions.get(row.type) || 'bin'
        const stem = row.role + '-' + String(row.position + 1).padStart(2, '0')
        const count = used.get(stem) || 0
        used.set(stem, count + 1)
        const filename = 'photos/' + stem + (count ? '-' + count : '') + '.' + extension
        const size = row.local_size > 0 ? row.local_size : (row.drive_file_id && row.byte_size > 0 ? row.byte_size : row.local_size)
        return { name: filename, size, async *chunks() {
          for (let offset = 0; offset < size; offset += 1024 * 1024) {
            const length = Math.min(1024 * 1024, size - offset)
            if (row.local_size > 0) yield read.get(offset + 1, length, row.id).bytes
            else {
              if (!drive) throw new OrderError(503, '사진을 불러오지 못했습니다.')
              yield await drive.readRange(row.drive_file_id, offset, offset + length - 1)
            }
          }
        } }
      })
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="movieday-order-photos.zip"',
        'Cache-Control': 'no-store',
      })
      await pipeline(Readable.from(zipEntries(files)), res)
    } finally {
      snapshot.close()
    }
  }

  function oneFile(orderId, role) {
    return db.prepare(`SELECT id, name FROM order_files WHERE order_id = ? AND role = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(orderId, role)
  }

  function hashOrderFile(fileId, size) {
    const hash = createHash('md5')
    for (let offset = 0; offset < size; offset += 1024 * 1024) {
      hash.update(fileBytes.get(offset + 1, Math.min(1024 * 1024, size - offset), fileId).bytes)
    }
    return hash.digest('hex')
  }

  async function stageVideo(file) {
    if (!file) return null
    const info = videoInfo.get(file.id)
    if (!info || info.type !== 'video/mp4') return null
    if (!info.size) {
      const saved = savedDrive.get(file.id)
      if (!saved) return null
      return { orderFileId: file.id, driveId: saved.source_id, size: saved.byte_size, md5: saved.content_md5, reused: true }
    }
    if (!drive) return null
    const md5 = hashOrderFile(file.id, info.size)
    try {
      const placed = await drive.putVideo({
        invitationMediaId: randomUUID(),
        orderFileId: file.id,
        name: file.name || 'invitation.mp4',
        mimeType: 'video/mp4',
        size: info.size,
        md5,
        read: (offset, length) => fileBytes.get(offset + 1, length, file.id).bytes,
      })
      if (placed.size !== info.size || placed.md5 !== md5) return null
      return { orderFileId: file.id, driveId: placed.id, size: info.size, md5, reused: false }
    } catch (error) {
      console.error('청첩장 영상을 드라이브에 올리지 못했습니다. 서버 파일을 그대로 연결합니다.')
      return null
    }
  }

  async function stageVideos(files) {
    const staged = new Map()
    for (const file of files) {
      if (!file || staged.has(file.id)) continue
      const place = await stageVideo(file)
      if (place) staged.set(file.id, place)
    }
    return staged
  }

  function linkFile(file, invitationId, staged) {
    if (!file) return null
    const place = staged?.get(file.id)
    const mediaId = randomUUID()
    if (place) {
      if (!linkDrive.run(mediaId, invitationId, place.driveId, place.size, place.md5, file.id).changes) {
        throw new OrderError(409, '청첩장에 연결할 파일을 찾지 못했습니다.')
      }
      return { id: mediaId, name: file.name }
    }
    if (!linkMedia.run(mediaId, invitationId, file.id).changes) {
      throw new OrderError(409, '청첩장에 연결할 파일을 찾지 못했습니다.')
    }
    return { id: mediaId, name: file.name }
  }

  function clearStaged(staged) {
    for (const place of staged.values()) clearVideoBytes.run(place.orderFileId)
  }

  function retireReplacedDrive(invitationId, staged) {
    const keep = new Set([...staged.values()].map(place => place.driveId))
    for (const row of invitationDriveFiles.all(invitationId)) {
      if (!keep.has(row.source_id)) queueDriveRetire(db, row.source_id)
    }
  }

  async function createDraft(req, res, id) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 만들어 주세요.')
    const order = requireOrder(id)
    const makeNew = new URL(req.url, 'http://localhost').searchParams.get('new') === '1'
    if (!makeNew && order.invitation_id && invitationRow.get(order.invitation_id)) {
      return json(res, 200, { invitationId: order.invitation_id, existed: true })
    }
    const payload = JSON.parse(order.payload)
    const invitationId = randomUUID()
    const now = Date.now()
    const gallery = db.prepare(`SELECT id, name FROM order_files WHERE order_id = ? AND role = 'gallery' ORDER BY position, created_at`).all(id)
    const poster = oneFile(id, 'video-poster') || oneFile(id, 'mansion')
    const draft = {
      id: invitationId,
      design: payload.design ?? defaultInvitationDesign,
      theme: invitationTheme(payload.theme),
      opening: 'tap',
      updatedAt: now,
      groom: payload.groom,
      bride: payload.bride,
      date: payload.date,
      time: payload.time,
      venue: payload.venue,
      hall: payload.hall,
      address: payload.address,
      greeting: payload.greeting,
      subway: payload.subway,
      bus: payload.bus,
      parking: payload.parking,
      meal: payload.meal,
      accounts: payload.accounts,
      profiles: payload.profiles,
      photos: [],
      photoPositions: [],
    }
    const staged = await stageVideos([
      ...gallery, oneFile(id, 'main'), oneFile(id, 'ending'), oneFile(id, 'map-pin'),
      oneFile(id, 'groom-portrait'), oneFile(id, 'bride-portrait'),
      oneFile(id, 'assembled-video') || oneFile(id, 'invitation-video'), poster,
      oneFile(id, 'groom-video'), oneFile(id, 'bride-video'),
      oneFile(id, 'groom-card'), oneFile(id, 'bride-card'),
    ])
    db.exec('BEGIN IMMEDIATE')
    try {
      draft.photos = gallery.map(file => linkFile(file, invitationId, staged))
      draft.photoPositions = draft.photos.map(() => [50, 50])
      draft.cover = linkFile(oneFile(id, 'main'), invitationId, staged)
      draft.ending = linkFile(oneFile(id, 'ending'), invitationId, staged)
      draft.mapPin = linkFile(oneFile(id, 'map-pin'), invitationId, staged)
      draft.groomPortrait = linkFile(oneFile(id, 'groom-portrait'), invitationId, staged)
      draft.bridePortrait = linkFile(oneFile(id, 'bride-portrait'), invitationId, staged)
      draft.video = linkFile(oneFile(id, 'assembled-video') || oneFile(id, 'invitation-video'), invitationId, staged)
      draft.videoPoster = linkFile(poster, invitationId, staged)
      draft.groomProfileVideo = linkFile(oneFile(id, 'groom-video'), invitationId, staged)
      draft.brideProfileVideo = linkFile(oneFile(id, 'bride-video'), invitationId, staged)
      draft.groomProfileImage = linkFile(oneFile(id, 'groom-card'), invitationId, staged)
      draft.brideProfileImage = linkFile(oneFile(id, 'bride-card'), invitationId, staged)
      for (const field of optionalText) if (draft[field] === undefined) draft[field] = ''
      insertInvitation.run(invitationId, JSON.stringify(draft), now)
      linkInvitation.run(invitationId, now, id)
      insertEvent.run(id, 'draft', invitationId, now)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    clearStaged(staged)
    json(res, 201, { invitationId, existed: false })
  }

  function orderTheme(order) {
    return invitationTheme(parsedPayload(order).theme)
  }

  function parsedPayload(order) {
    try {
      const payload = JSON.parse(order.payload)
      return payload && typeof payload === 'object' ? payload : {}
    } catch {
      return {}
    }
  }

  function sheetOrder(order, req) {
    const payload = parsedPayload(order)
    let paymentConfirmedAt = 0
    let note = ''
    for (const event of eventsFor.all(order.id)) {
      if (event.kind !== 'status' || !event.detail) continue
      let detail = null
      try { detail = JSON.parse(event.detail) } catch { detail = null }
      if (!detail || typeof detail !== 'object') continue
      if (!paymentConfirmedAt && detail.to === 'payment_confirmed') paymentConfirmedAt = event.created_at
      if (typeof detail.note === 'string' && detail.note.trim()) note = detail.note.trim()
    }
    if (!note && order.status === 'failed' && order.failure_note) note = String(order.failure_note).trim()
    let invitationHref = ''
    if (order.invitation_id && invitationRow.get(order.invitation_id)?.published) {
      invitationHref = originFor(req, '/w/' + order.invitation_id)
    }
    return {
      number: order.number,
      createdAt: order.created_at,
      groom: order.groom,
      bride: order.bride,
      phone: order.phone,
      email: order.email,
      weddingDate: payload.date || order.wedding_date || '',
      weddingTime: payload.time || '',
      venue: payload.venue || '',
      hall: payload.hall || '',
      amount: order.amount,
      ordererName: order.orderer_name || '',
      status: order.status,
      paymentConfirmedAt: paymentConfirmedAt || null,
      note,
      adminUrl: originFor(req, '/admin/orders?order=' + order.id),
      invitationUrl: invitationHref,
    }
  }

  function rememberSheet(order, req) {
    if (!order) return
    try {
      recordOrderOnSheet(sheetOrder(order, req))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || '')
      console.error('주문 시트 기록 실패 ' + (order.number || '') + ': ' + message.slice(0, 200))
    }
  }

  async function backfillSheet(req, res) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 실행해 주세요.')
    const orders = allOrders.all()
    json(res, 200, await backfillOrderSheet(orders.map(order => sheetOrder(order, req))))
  }

  function originFor(req, path) {
    const host = req.headers.host || 'localhost'
    const protoHeader = req.headers['x-forwarded-proto']
    const proto = typeof protoHeader === 'string' && protoHeader ? protoHeader.split(',')[0].trim() : 'http'
    return invitationUrl(path, proto + '://' + host).href
  }

  function deliveryLinks(req, order) {
    if (!deliverableStatuses.has(order.status)) {
      throw new OrderError(409, '공개 승인 대기 또는 완료 상태에서만 고객에게 전달할 수 있습니다.')
    }
    if (!order.invitation_id) throw new OrderError(409, '먼저 청첩장 초안을 만들어 주세요.')
    const row = invitationRow.get(order.invitation_id)
    if (!row?.published) throw new OrderError(409, '청첩장을 공개한 뒤에 고객에게 보낼 수 있습니다.')
    let key = accessKey.get(order.invitation_id)?.key
    if (!key) {
      addAccess.run(order.invitation_id, randomBytes(32).toString('hex'))
      key = accessKey.get(order.invitation_id).key
    }
    const guestUrl = originFor(req, '/w/' + order.invitation_id)
    const manageUrl = guestUrl + '#manage=' + key
    return customerLetter({ groom: order.groom, bride: order.bride, guestUrl, manageUrl })
  }

  async function sendLink(req, res, id) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 보내 주세요.')
    const order = requireOrder(id)
    const letter = { to: order.email, ...deliveryLinks(req, order) }
    if (!canSendMail()) {
      return json(res, 200, { sent: false, configured: false, ...letter })
    }
    try {
      await sendMail(letter)
    } catch (error) {
      logMailFailure(error)
      throw new OrderError(502, '메일을 보내지 못했습니다. 설정을 확인해 주세요.')
    }
    const now = Date.now()
    markNotified.run(now, now, id)
    insertEvent.run(id, 'mail', order.email, now)
    json(res, 200, { sent: true, configured: true, customerNotifiedAt: now })
  }

  async function markDelivered(req, res, id) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 표시해 주세요.')
    const order = requireOrder(id)
    deliveryLinks(req, order)
    const now = Date.now()
    markNotified.run(now, now, id)
    insertEvent.run(id, 'delivered', 'manual', now)
    await detail(req, res, id)
  }

  async function readJson(req) {
    const body = await readBody(req, 8192)
    return JSON.parse(body.toString('utf8') || '{}')
  }

  function sendOrderMail(req, to, letter, orderId, { markDelivery = true } = {}) {
    if (!canSendMail()) return
    void sendMail({ to, ...letter }).then(() => {
      const now = Date.now()
      if (markDelivery) markNotified.run(now, now, orderId)
      insertEvent.run(orderId, 'mail', 'sent', now)
    }).catch(error => {
      const fields = mailFailureFields(error)
      logMailFailure(error)
      insertEvent.run(orderId, 'mail', JSON.stringify({ ok: false, error: [fields.code, fields.command, fields.responseCode, fields.response].filter(Boolean).join(' ').slice(0, 300) }), Date.now())
    })
  }

  const lookupMiss = '주문자 이름과 휴대폰 번호가 일치하는 주문을 찾지 못했습니다.'
  const ordersForLookup = db.prepare(`SELECT id, access_token, orderer_name, phone, groom, bride, wedding_date, created_at
    FROM orders ORDER BY created_at DESC`)
  const readAccessToken = db.prepare('SELECT access_token FROM orders WHERE id = ?')
  const setAccessToken = db.prepare(`UPDATE orders SET access_token = ? WHERE id = ? AND (access_token IS NULL OR access_token = '')`)

  function ensureAccessToken(order) {
    if (/^[a-f0-9]{32}$/.test(order.access_token || '')) return order.access_token
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const token = randomBytes(16).toString('hex')
      try {
        if (setAccessToken.run(token, order.id).changes) return token
      } catch (error) {
        if (!/UNIQUE/i.test(error?.message || '')) throw error
        continue
      }
      const current = readAccessToken.get(order.id)?.access_token
      if (/^[a-f0-9]{32}$/.test(current || '')) return current
    }
    throw new OrderError(500, '진행 주소를 만들지 못했습니다. 다시 조회해 주세요.')
  }

  async function lookupOrder(req, res) {
    if (!sameSite(req)) throw new OrderError(403, '주문 찾기 화면에서 조회해 주세요.')
    if (!allow(lookups, clientIp(req), Date.now(), lookupsPerHour())) {
      req.resume()
      throw new OrderError(429, '잠시 후 다시 시도해 주세요.', { reason: 'rate' })
    }
    const input = await readJson(req)
    const name = normalizeOrdererName(typeof input?.ordererName === 'string' ? input.ordererName : '')
    const digits = phoneDigits(typeof input?.phone === 'string' ? input.phone : '')
    const matches = name && digits.length >= 9
      ? ordersForLookup.all().filter(order =>
        lookupNameMatches(order, name) && phoneDigits(order.phone) === digits)
      : []
    if (!matches.length) throw new OrderError(404, lookupMiss)
    const withTokens = matches.map(order => ({ ...order, access_token: ensureAccessToken(order) }))
    json(res, 200, {
      statusPath: '/order/s/' + withTokens[0].access_token,
      matches: withTokens.map(order => ({
        statusPath: '/order/s/' + order.access_token,
        groom: order.groom,
        bride: order.bride,
        weddingDate: order.wedding_date,
      })),
    })
  }

  function orderFromToken(token) {
    if (!/^[a-f0-9]{32}$/.test(token)) throw new OrderError(404, '주문을 찾을 수 없습니다.')
    const order = readByToken.get(token)
    if (!order) throw new OrderError(404, '주문을 찾을 수 없습니다.')
    return order
  }

  function publicOrder(order, req) {
    const drafts = filesFor.all(order.id).filter(file => file.role === 'character-draft')
    const delivered = order.invitation_id && ['completed', 'revision_requested'].includes(order.status)
    const invitationUrl = delivered ? originFor(req, '/w/' + order.invitation_id) : ''
    let manageUrl = ''
    if (invitationUrl) {
      let key = accessKey.get(order.invitation_id)?.key
      if (!key) {
        addAccess.run(order.invitation_id, randomBytes(32).toString('hex'))
        key = accessKey.get(order.invitation_id).key
      }
      manageUrl = invitationUrl + '#manage=' + key
    }
    return {
      number: order.number,
      status: order.status,
      statusLabel: statusLabel(order.status),
      hint: directProductionTheme(orderTheme(order)) && order.status === 'producing'
        ? '사진으로 ' + themeLabel(orderTheme(order)) + '과 영상을 만들고 있습니다.'
        : statusHint[order.status] || '',
      theme: orderTheme(order),
      draftEmailEnabled: canSendMail(),
      groom: order.groom,
      bride: order.bride,
      weddingDate: order.wedding_date,
      amount: order.amount,
      priceLabel: formatKrw(order.amount),
      card: Boolean(parsedPayload(order).cardId),
      bank: !parsedPayload(order).cardId && order.status === 'awaiting_payment' ? bankInstructions() : { configured: false },
      memo: order.number,
      drafts: order.status === 'awaiting_selection' ? drafts.map(file => ({ id: file.id })) : [],
      selectedDraftId: order.selected_draft_id || '',
      invitationUrl,
      manageUrl,
      failureNote: order.status === 'failed' ? (order.failure_note || '') : '',
      revisionCount: order.revision_count,
      canRevise: order.status === 'completed' && order.revision_count < freeRevisions,
    }
  }

  function publicStatus(req, res, token) {
    json(res, 200, publicOrder(orderFromToken(token), req))
  }

  function publicFile(req, res, token, fileId) {
    const order = orderFromToken(token)
    const info = fileInfo.get(fileId, order.id)
    if (!info || !filesFor.all(order.id).some(file => file.id === fileId && file.role === 'character-draft')) {
      return json(res, 404, { error: '시안을 찾을 수 없습니다.' })
    }
    return sendStoredOrderFile(req, res, fileId, info, {
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    })
  }

  async function selectDraft(req, res, token) {
    const order = orderFromToken(token)
    if (order.status !== 'awaiting_selection') throw new OrderError(409, '지금 고를 수 있는 시안이 없습니다.')
    const input = await readJson(req)
    const draftId = input?.draftId
    const drafts = filesFor.all(order.id).filter(file => file.role === 'character-draft')
    if (!drafts.some(file => file.id === draftId)) throw new OrderError(400, '고른 시안을 찾을 수 없습니다.')
    const now = Date.now()
    chooseDraft.run(draftId, now, order.id)
    insertEvent.run(order.id, 'draft_selected', draftId, now)
    deliverWebhook(order.id, { event: 'draft_selected', orderId: order.id, draftId, changedAt: now }, { required: true })
    rememberSheet(readOrder.get(order.id), req)
    json(res, 200, publicOrder(readOrder.get(order.id), req))
  }

  async function requestRevision(req, res, token) {
    await readJson(req).catch(() => null)
    orderFromToken(token)
    const channels = contactChannelsText(studioContacts())
    throw new OrderError(403, '고객 화면에서는 수정을 신청할 수 없습니다. 이미지·영상이 깨졌거나 입력하신 이름, 날짜, 장소와 다르게 나온 경우에만 ' + channels + ' 로 알려 주세요. 입력 실수는 다시 만들지 않습니다.')
  }

  async function uploadCharacterDraft(req, res, id) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 올려 주세요.')
    const order = requireOrder(id)
    if (directProductionTheme(orderTheme(order))) throw new OrderError(409, themeLabel(orderTheme(order)) + '은 시안을 올리지 않습니다.')
    const form = await formFrom(req, generatedImageBytes + 1024 * 1024)
    const entry = form.get('file')
    if (!entry || typeof entry === 'string' || !entry.size) throw new OrderError(400, '시안 이미지를 첨부해 주세요.')
    if (entry.size > generatedImageBytes) throw new OrderError(413, '이미지는 12MB까지 올릴 수 있습니다.')
    const bytes = Buffer.from(await entry.arrayBuffer())
    const type = imageKind(bytes)
    if (!type) throw new OrderError(400, 'JPEG, PNG, WebP 이미지를 올려 주세요.')
    const replace = String(form.get('replace') || '')
    const existing = filesFor.all(id).filter(file => file.role === 'character-draft')
    if (!replace && existing.length >= 2) throw new OrderError(409, '시안은 2장까지입니다. 바꾸려면 replace에 기존 시안 id를 넣어 주세요.')
    if (replace && !existing.some(file => file.id === replace)) throw new OrderError(404, '바꿀 시안을 찾을 수 없습니다.')
    if (replace && fileInUse.get(replace, replace)) throw new OrderError(409, '청첩장에 연결된 파일은 여기서 바꿀 수 없습니다.')
    const now = Date.now()
    const fileId = randomUUID()
    const position = replace ? existing.find(file => file.id === replace).position : existing.length
    let movedToSelection = false
    db.exec('BEGIN IMMEDIATE')
    try {
      if (replace) removeStoredFile(replace, id)
      insertFile.run(fileId, id, 'character-draft', safeName(entry.name), type, bytes, position, now)
      const count = filesFor.all(id).filter(file => file.role === 'character-draft').length
      if (count >= 2 && ['payment_confirmed', 'generating_drafts'].includes(order.status)) {
        updateStatus.run('awaiting_selection', order.revision_count, order.files_purge_at, '', now, id)
        insertEvent.run(id, 'status', JSON.stringify({ from: order.status, to: 'awaiting_selection', note: '' }), now)
        movedToSelection = true
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    await mirrorProductionFile(id, fileId)
    if (movedToSelection) {
      rememberSheet(readOrder.get(id), req)
      if (canSendMail() && order.email) {
        const statusUrl = originFor(req, '/order/s/' + ensureAccessToken(order))
        sendOrderMail(req, order.email, {
          subject: order.number + ' 청첩장 시안을 골라 주세요',
          text: [
            '안녕하세요, 무비데이스튜디오입니다.',
            '',
            '청첩장 시안 2장이 준비됐어요. 아래 주문 진행 페이지에서 마음에 드는 시안 1장을 골라 주세요.',
            statusUrl,
            '',
            '선택하신 시안으로 청첩장과 초대 영상을 제작합니다.',
          ].join('\n'),
        }, id, { markDelivery: false })
      }
    }
    await detail(req, res, id)
  }

  function asset(orderId, ...roles) {
    for (const role of roles) {
      const file = oneFile(orderId, role)
      if (file) return file
    }
    return null
  }

  async function deliverOrder(req, res, id) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 전달해 주세요.')
    const order = requireOrder(id)
    if (!['producing', 'revision_requested'].includes(order.status)) {
      throw new OrderError(409, '고객이 시안을 고른 뒤의 제작 단계에서만 공개할 수 있습니다.')
    }
    const payload = JSON.parse(order.payload)
    const cover = asset(id, 'cover', 'main')
    const groomCard = asset(id, 'groom-card')
    const brideCard = asset(id, 'bride-card')
    const video = asset(id, 'invitation-video', 'assembled-video')
    const missing = [
      !cover && '표지 이미지',
      !groomCard && '신랑 프로필 카드',
      !brideCard && '신부 프로필 카드',
      !video && '초대 영상',
    ].filter(Boolean)
    if (missing.length) throw new OrderError(409, '아직 없는 파일: ' + missing.join(', '))
    const now = Date.now()
    let invitationId = order.invitation_id
    const alive = invitationId && invitationRow.get(invitationId) && !db.prepare('SELECT id FROM deleted_invitations WHERE id = ?').get(invitationId)
    if (!alive) invitationId = randomUUID()
    const gallery = db.prepare(`SELECT id, name FROM order_files WHERE order_id = ? AND role = 'gallery' ORDER BY position, created_at`).all(id)
    const poster = asset(id, 'video-poster', 'mansion')
    const draft = {
      id: invitationId,
      design: payload.design ?? defaultInvitationDesign,
      theme: invitationTheme(payload.theme),
      opening: 'tap',
      updatedAt: now,
      groom: payload.groom,
      bride: payload.bride,
      date: payload.date,
      time: payload.time,
      venue: payload.venue,
      hall: payload.hall,
      address: payload.address,
      greeting: payload.greeting,
      subway: payload.subway,
      bus: payload.bus,
      parking: payload.parking,
      meal: payload.meal,
      accounts: payload.accounts,
      profiles: payload.profiles,
      photos: [],
      photoPositions: [],
    }
    if (alive) {
      const previousPublished = JSON.parse(invitationRow.get(invitationId)?.published || 'null')
      if (previousPublished?.opening === 'tap' || previousPublished?.opening === 'book') draft.opening = previousPublished.opening
      else delete draft.opening
    }
    const staged = await stageVideos([
      ...gallery, cover, video, poster, groomCard, brideCard,
      asset(id, 'groom-portrait'), asset(id, 'bride-portrait'), asset(id, 'ending'), asset(id, 'map-pin'),
      asset(id, 'groom-video'), asset(id, 'bride-video'),
    ])
    db.exec('BEGIN IMMEDIATE')
    try {
      if (alive) {
        retireReplacedDrive(invitationId, staged)
        deleteMedia.run(invitationId)
      }
      draft.photos = gallery.map(file => linkFile(file, invitationId, staged))
      draft.photoPositions = draft.photos.map(() => [50, 50])
      draft.cover = linkFile(cover, invitationId, staged)
      draft.video = linkFile(video, invitationId, staged)
      draft.videoPoster = linkFile(poster, invitationId, staged)
      draft.groomProfileImage = linkFile(groomCard, invitationId, staged)
      draft.brideProfileImage = linkFile(brideCard, invitationId, staged)
      draft.groomPortrait = linkFile(asset(id, 'groom-portrait'), invitationId, staged)
      draft.bridePortrait = linkFile(asset(id, 'bride-portrait'), invitationId, staged)
      draft.ending = linkFile(asset(id, 'ending'), invitationId, staged)
      draft.mapPin = linkFile(asset(id, 'map-pin'), invitationId, staged)
      draft.groomProfileVideo = linkFile(asset(id, 'groom-video'), invitationId, staged)
      draft.brideProfileVideo = linkFile(asset(id, 'bride-video'), invitationId, staged)
      const serialized = JSON.stringify(draft)
      writeInvitation.run(invitationId, serialized, serialized, now)
      linkInvitation.run(invitationId, now, id)
      updateStatus.run('completed', order.revision_count, now + fileRetentionMs, '', now, id)
      insertEvent.run(id, 'delivered', invitationId, now)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    clearStaged(staged)
    await flushDriveRetire(db, drive)
    const saved = readOrder.get(id)
    const guestUrl = originFor(req, '/w/' + invitationId)
    let manageKey = accessKey.get(invitationId)?.key
    if (!manageKey) {
      addAccess.run(invitationId, randomBytes(32).toString('hex'))
      manageKey = accessKey.get(invitationId).key
    }
    sendOrderMail(req, saved.email, customerLetter({
      groom: saved.groom, bride: saved.bride, guestUrl, manageUrl: guestUrl + '#manage=' + manageKey,
    }), id)
    rememberSheet(saved, req)
    json(res, 200, { invitationId, invitationUrl: guestUrl, status: 'completed', emailed: canSendMail() })
  }

  const confirmCard = db.prepare("UPDATE orders SET status = 'payment_confirmed', updated_at = ? WHERE id = ? AND status = 'awaiting_payment'")
  const findCard = db.prepare("SELECT * FROM orders WHERE json_extract(payload, '$.cardId') = ? LIMIT 1")
  const paymentMailClaimed = db.prepare("SELECT 1 FROM order_events WHERE order_id = ? AND kind = 'payment_mail' LIMIT 1")

  async function cardPayment(req, res, action, token) {
    res.setHeader('Cache-Control', 'no-store')
    const hook = action === 'notify'
    if (!hook && !sameSite(req)) throw new OrderError(403, '주문 화면에서 다시 시도해 주세요.')
    if (!allow(cardAttempts, clientIp(req), Date.now(), hook ? 600 : 120)) throw new OrderError(429, '잠시 후 다시 시도해 주세요.')
    const config = paymentConfig()
    if (!config || (token || hook ? 'LIVE' : 'TEST') !== config.type) throw new OrderError(503, '결제 채널을 사용할 수 없습니다.')
    const input = await readJson(req)
    if (config.type === 'TEST') {
      if (action !== 'start' || !isInvitationDesign(input?.design)) throw new OrderError(400, '청첩장 색상을 선택해 주세요.')
      const theme = invitationTheme(input?.theme)
      return json(res, 200, checkout(config, 'mdt' + randomBytes(16).toString('hex'), orderPriceKrw(theme), input.design))
    }
    let order
    if (hook) {
      // Notifications only trigger an authenticated lookup. Never trust event amounts or status.
      const id = input?.data?.paymentId
      if (input?.type !== 'Transaction.Paid' || !/^mdi[a-f0-9]{32}$/.test(id) || !(order = findCard.get(id))) {
        return json(res, 200, { received: true })
      }
    } else if (token) order = orderFromToken(token)
    const { cardId: id, design } = parsedPayload(order)
    if (!id) throw new OrderError(409, '카드 결제 주문이 아닙니다.')
    if (order.status !== 'awaiting_payment') {
      if (hook) return json(res, 200, { received: true })
      throw new OrderError(409, '주문 상태가 변경되었습니다. 진행 화면을 확인해 주세요.')
    }
    const amount = order.amount
    if (action === 'start') return json(res, 200, checkout(config, id, amount, design))
    let paid
    try { paid = await verifyCard(config, id, amount) }
    catch { throw new OrderError(502, '결제 조회가 지연되고 있습니다. 다시 확인해 주세요.') }
    if (!paid) throw new OrderError(409, '승인이 확인되지 않았습니다. 카드 승인 문자를 받으셨다면 다시 결제하지 말고 결제 결과를 조회해 주세요.')
    const now = Date.now()
    const theater = directProductionTheme(orderTheme(order))
    const event = { from: 'awaiting_payment', to: theater ? 'producing' : 'payment_confirmed', note: '이지페이 신용카드 ' + id }
    db.exec('BEGIN IMMEDIATE')
    try {
      const changed = theater
        ? db.prepare("UPDATE orders SET status = 'producing', updated_at = ? WHERE id = ? AND status = 'awaiting_payment'").run(now, order.id).changes
        : confirmCard.run(now, order.id).changes
      if (changed) {
        insertEvent.run(order.id, 'status', JSON.stringify(event), now)
        if (!paymentMailClaimed.get(order.id)) insertEvent.run(order.id, 'payment_mail', 'queued', now)
      }
      db.exec('COMMIT')
      if (!changed) return json(res, 200, { received: true })
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    deliverWebhook(order.id, {
      event: theater ? (orderTheme(order) === 'popup' ? 'popup_production_requested' : 'theater_production_requested') : event.to,
      orderId: order.id, from: event.from, to: event.to,
      changedAt: now, source: 'portone',
    }, { required: true })
    const confirmed = readOrder.get(order.id)
    rememberSheet(confirmed, req)
    sendCardPaymentMail(req, confirmed)
    json(res, 200, { verified: true })
  }

  function sendCardPaymentMail(req, order) {
    if (!order?.email) return
    try {
      const token = ensureAccessToken(order)
      sendOrderMail(req, order.email, paymentReceivedLetter({
        groom: order.groom, bride: order.bride, number: order.number,
        statusUrl: originFor(req, '/order/s/' + token),
        priceLabel: formatKrw(order.amount), theme: orderTheme(order),
      }), order.id, { markDelivery: false })
    } catch (error) {
      const fields = mailFailureFields(error)
      logMailFailure(error)
      insertEvent.run(order.id, 'mail', JSON.stringify({
        ok: false,
        error: [fields.code, fields.command, fields.responseCode, fields.response].filter(Boolean).join(' ').slice(0, 300),
      }), Date.now())
    }
  }

  const orderPath = /^\/api\/admin\/orders\/([0-9a-f-]{36})$/
  const filesPath = /^\/api\/admin\/orders\/([0-9a-f-]{36})\/files$/
  const filePath = /^\/api\/admin\/orders\/([0-9a-f-]{36})\/files\/([0-9a-f-]{36})$/
  const photosPath = /^\/api\/admin\/orders\/([0-9a-f-]{36})\/photos\.zip$/
  const draftPath = /^\/api\/admin\/orders\/([0-9a-f-]{36})\/draft$/
  const mailPath = /^\/api\/admin\/orders\/([0-9a-f-]{36})\/send-link$/
  const deliveredPath = /^\/api\/admin\/orders\/([0-9a-f-]{36})\/mark-delivered$/

  async function moveVideosToDrive(req, res) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 실행해 주세요.')
    if (!drive) {
      throw new OrderError(409, '드라이브가 설정되지 않았습니다. ORDER_DRIVE_CLIENT_ID, ORDER_DRIVE_CLIENT_SECRET, ORDER_DRIVE_REFRESH_TOKEN을 넣은 뒤 다시 실행하세요.')
    }
    const limit = Number(new URL(req.url, 'http://localhost').searchParams.get('limit') || 1)
    const result = await migrateInvitationVideos({ db, drive, limit })
    await flushDriveRetire(db, drive)
    json(res, 200, { configured: true, ...result })
  }

  async function movePhotosToDrive(req, res) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 실행해 주세요.')
    if (!drive?.putPhoto) {
      throw new OrderError(409, '드라이브가 설정되지 않았습니다. ORDER_DRIVE_CLIENT_ID, ORDER_DRIVE_CLIENT_SECRET, ORDER_DRIVE_REFRESH_TOKEN을 넣은 뒤 다시 실행하세요.')
    }
    const limit = Number(new URL(req.url, 'http://localhost').searchParams.get('limit') || 1)
    const result = await migrateCustomerPhotos({ db, drive, limit })
    await flushDriveRetire(db, drive)
    json(res, 200, { configured: true, ...result })
  }

  async function moveRemainingToDrive(req, res) {
    if (!sameSite(req)) throw new OrderError(403, '관리자 화면에서 실행해 주세요.')
    if (!drive?.putPhoto) {
      throw new OrderError(409, '드라이브가 설정되지 않았습니다. ORDER_DRIVE_CLIENT_ID, ORDER_DRIVE_CLIENT_SECRET, ORDER_DRIVE_REFRESH_TOKEN을 넣은 뒤 다시 실행하세요.')
    }
    const limit = Number(new URL(req.url, 'http://localhost').searchParams.get('limit') || 1)
    const result = await migrateRemainingFiles({ db, drive, limit })
    await flushDriveRetire(db, drive)
    json(res, 200, { configured: true, ...result })
  }

  return async (req, res, path) => {
    try {
      const card = /^\/api\/orders\/(?:access\/([a-f0-9]{32})\/)?card\/(start|verify)$/.exec(path)
      if (req.method === 'POST' && (card || path === '/api/orders/card/notify')) {
        await cardPayment(req, res, card?.[2] || 'notify', card?.[1])
        return true
      }
      if (path === '/api/order-info' && req.method === 'GET') {
        await orderInfo(req, res)
        return true
      }
      if (path === '/api/orders' && req.method === 'POST') {
        await createOrder(req, res)
        return true
      }
      if (path === '/api/orders/lookup' && req.method === 'POST') {
        await lookupOrder(req, res)
        return true
      }
      const access = /^\/api\/orders\/access\/([a-f0-9]{32})(?:\/(select|revision|files\/([0-9a-f-]{36})))?$/.exec(path)
      if (access) {
        const [, token, action, fileId] = access
        if (!action && req.method === 'GET') {
          publicStatus(req, res, token)
          return true
        }
        if (action === 'select' && req.method === 'POST') {
          await selectDraft(req, res, token)
          return true
        }
        if (action === 'revision' && req.method === 'POST') {
          await requestRevision(req, res, token)
          return true
        }
        if (fileId && req.method === 'GET') {
          await publicFile(req, res, token, fileId)
          return true
        }
        json(res, 405, { error: '지원하지 않는 요청입니다.' })
        return true
      }
      if (path === '/api/admin/orders/sheet-backfill' && req.method === 'POST') {
        await backfillSheet(req, res)
        return true
      }
      if (path === '/api/admin/orders/drive-videos' && req.method === 'POST') {
        await moveVideosToDrive(req, res)
        return true
      }
      if (path === '/api/admin/orders/drive-photos' && req.method === 'POST') {
        await movePhotosToDrive(req, res)
        return true
      }
      if (path === '/api/admin/orders/drive-files' && req.method === 'POST') {
        await moveRemainingToDrive(req, res)
        return true
      }
      if (path === '/api/admin/orders' && req.method === 'GET') {
        await list(req, res)
        return true
      }
      const photos = photosPath.exec(path)
      if (photos && req.method === 'GET') {
        await downloadPhotos(res, photos[1])
        return true
      }
      const files = filesPath.exec(path)
      if (files && req.method === 'POST') {
        await uploadGenerated(req, res, files[1])
        return true
      }
      const file = filePath.exec(path)
      if (file && req.method === 'GET') {
        await downloadFile(req, res, file[1], file[2])
        return true
      }
      const order = orderPath.exec(path)
      if (order && req.method === 'GET') {
        await detail(req, res, order[1])
        return true
      }
      if (order && req.method === 'PUT') {
        await setStatus(req, res, order[1])
        return true
      }
      const draft = draftPath.exec(path)
      if (draft && req.method === 'POST') {
        await createDraft(req, res, draft[1])
        return true
      }
      const characterDrafts = /^\/api\/admin\/orders\/([0-9a-f-]{36})\/character-drafts$/.exec(path)
      if (characterDrafts && req.method === 'POST') {
        await uploadCharacterDraft(req, res, characterDrafts[1])
        return true
      }
      const deliver = /^\/api\/admin\/orders\/([0-9a-f-]{36})\/deliver$/.exec(path)
      if (deliver && req.method === 'POST') {
        await deliverOrder(req, res, deliver[1])
        return true
      }
      const mail = mailPath.exec(path)
      if (mail && req.method === 'POST') {
        await sendLink(req, res, mail[1])
        return true
      }
      const delivered = deliveredPath.exec(path)
      if (delivered && req.method === 'POST') {
        await markDelivered(req, res, delivered[1])
        return true
      }
      if (path === '/api/orders' || path === '/api/orders/lookup' || path === '/api/order-info' || path.startsWith('/api/orders/access/') || path.startsWith('/api/admin/orders')) {
        json(res, 405, { error: '지원하지 않는 요청입니다.' })
        return true
      }
      return false
    } catch (error) {
      if (res.headersSent) {
        res.destroy()
        return true
      }
      if (error instanceof OrderError) {
        json(res, error.status, { error: error.message, ...error.extra })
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
