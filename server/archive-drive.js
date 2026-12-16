import { createHash } from 'node:crypto'
import { customerRoles } from '../src/order-shared.js'
import { queueDriveRetire } from './drive.js'
import { mediaSources } from './media-store.js'

// Production images and invitation files live beside the videos and customer photos,
// in their own folders under the same private root. Nothing here is link-shared.
export const productionFolderName = '제작 이미지'
export const invitationFolderName = '청첩장 이미지'

const customerRoleSql = customerRoles.map(role => `'${role}'`).join(', ')
// Customer photos and finished videos already have their own moves. Everything else
// with server bytes is a production image, a character draft, an invitation copy,
// an admin-editor upload, or a row nothing currently displays.
const serverOrderFileSql = `length(order_files.contents) > 0 AND order_files.role NOT IN (${customerRoleSql}) AND order_files.type NOT LIKE 'video/%'`
const serverMediaSql = `length(contents) > 0 AND type NOT LIKE 'video/%'`

function md5Of(read, size) {
  const hash = createHash('md5')
  for (let offset = 0; offset < size; offset += 1024 * 1024) {
    hash.update(read(offset, Math.min(1024 * 1024, size - offset)))
  }
  return hash.digest('hex')
}

function kept(error) {
  const mismatch = error?.code === 'mismatch'
  return {
    ok: false,
    kept: true,
    error: mismatch
      ? '드라이브 파일이 서버 파일과 달라 서버 파일을 그대로 뒀습니다.'
      : '드라이브를 사용할 수 없어 서버 파일을 그대로 뒀습니다.',
  }
}

function referenced(db, driveId) {
  if (!driveId) return false
  return Boolean(
    db.prepare('SELECT 1 FROM order_files WHERE drive_file_id = ? LIMIT 1').get(driveId) ||
    db.prepare(`SELECT 1 FROM media WHERE source_kind = ? AND source_id = ? LIMIT 1`).get(mediaSources.drive, driveId)
  )
}

function abandon(db, placed, reused) {
  if (reused || !placed?.id || referenced(db, placed.id)) return
  queueDriveRetire(db, placed.id)
}

// An invitation copy often matches an order file already on Drive. Reuse that file
// only after Drive itself reports the same size and MD5. The server copy stays
// until that check passes. Sharing is safe because a Drive file is removed only
// when neither an order file nor a media row still points at it.
async function findVerifiedDriveId(db, drive, { md5, size, exceptMediaId }) {
  if (typeof drive?.stat !== 'function') return null
  const ids = []
  for (const row of db.prepare(`SELECT drive_file_id AS id FROM order_files
      WHERE content_md5 = ? AND byte_size = ? AND drive_file_id IS NOT NULL`).all(md5, size)) {
    if (row.id && !ids.includes(row.id)) ids.push(row.id)
  }
  for (const row of db.prepare(`SELECT source_id AS id FROM media
      WHERE content_md5 = ? AND byte_size = ? AND source_kind = ? AND source_id IS NOT NULL AND id != ?`).all(
    md5, size, mediaSources.drive, exceptMediaId || '',
  )) {
    if (row.id && !ids.includes(row.id)) ids.push(row.id)
  }
  for (const id of ids) {
    try {
      const stat = await drive.stat(id)
      if (stat && !stat.trashed && Number(stat.size) === size && stat.md5 === md5) return id
    } catch (error) {
      // A missing or unread candidate is not a reason to drop the server copy.
    }
  }
  return null
}

async function placeImage({ db, drive, md5, size, exceptMediaId, upload }) {
  const existingId = await findVerifiedDriveId(db, drive, { md5, size, exceptMediaId })
  if (existingId) return { id: existingId, size, md5, reused: true }
  const placed = await upload()
  if (placed.size !== size || placed.md5 !== md5) {
    const error = new Error('mismatch')
    error.code = 'mismatch'
    throw error
  }
  return placed
}

export async function storeProductionImageOnDrive({ db, drive, file, orderNumber }) {
  if (!drive?.putPhoto || !file?.size) return kept()
  const fileBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM order_files WHERE id = ?')
  const read = (offset, length) => fileBytes.get(offset + 1, length, file.id).bytes
  let placed
  let reused = false
  try {
    const md5 = md5Of(read, file.size)
    // Production files keep their own Drive object. Byte-identical invitation copies
    // reuse a verified file later; a new cover or draft does not borrow a customer photo.
    placed = await drive.putPhoto({
      orderFileId: file.id,
      orderFolder: orderNumber,
      parentFolder: productionFolderName,
      kind: 'production-image',
      role: file.role,
      name: file.name || 'image',
      mimeType: file.type,
      size: file.size,
      md5,
      read,
    })
    if (placed.size !== file.size || placed.md5 !== md5) {
      const error = new Error('mismatch')
      error.code = 'mismatch'
      throw error
    }
    reused = Boolean(placed.reused)
    db.exec('BEGIN IMMEDIATE')
    try {
      const current = db.prepare('SELECT length(contents) AS size, drive_file_id FROM order_files WHERE id = ?').get(file.id)
      if (!current || current.size !== file.size) {
        db.exec('ROLLBACK')
        abandon(db, placed, reused)
        return kept({ code: 'mismatch' })
      }
      db.prepare(`UPDATE order_files SET contents = zeroblob(0), drive_file_id = ?, byte_size = ?, content_md5 = ? WHERE id = ?`)
        .run(placed.id, file.size, md5, file.id)
      if (current.drive_file_id && current.drive_file_id !== placed.id) queueDriveRetire(db, current.drive_file_id)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return { ok: true, reused, driveId: placed.id }
  } catch (error) {
    abandon(db, placed, reused)
    if (error?.code !== 'mismatch') console.error('제작 이미지를 드라이브에 올리지 못했습니다. 서버 파일을 그대로 둡니다.')
    return kept(error)
  }
}

export async function storeInvitationMediaOnDrive({ db, drive, row }) {
  if (!row?.size) return kept()
  const video = row.type === 'video/mp4'
  if (video ? !drive?.putVideo : !drive?.putPhoto) return kept()
  const mediaBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM media WHERE id = ?')
  const read = (offset, length) => mediaBytes.get(offset + 1, length, row.id).bytes
  let placed
  let reused = false
  try {
    const md5 = md5Of(read, row.size)
    if (!video && row.source_kind === mediaSources.drive && row.source_id) {
      const stat = typeof drive.stat === 'function' ? await drive.stat(row.source_id).catch(() => null) : null
      if (stat && !stat.trashed && Number(stat.size) === row.size && stat.md5 === md5) {
        const cleared = db.prepare(`UPDATE media SET byte_size = ?, content_md5 = ?, contents = zeroblob(0)
          WHERE id = ? AND source_kind = ? AND source_id = ? AND length(contents) = ?`)
          .run(row.size, md5, row.id, mediaSources.drive, row.source_id, row.size)
        if (!cleared.changes) return kept({ code: 'mismatch' })
        return { ok: true, cleared: true, reused: true, driveId: row.source_id }
      }
    }
    placed = video
      ? await drive.putVideo({
        invitationMediaId: row.id,
        name: row.name || row.id + '.mp4',
        mimeType: row.type,
        size: row.size,
        md5,
        read,
      })
      : await placeImage({
        db,
        drive,
        md5,
        size: row.size,
        exceptMediaId: row.id,
        upload: () => drive.putPhoto({
          invitationMediaId: row.id,
          orderFolder: row.owner,
          parentFolder: invitationFolderName,
          kind: 'invitation-image',
          name: row.name || 'image',
          mimeType: row.type,
          size: row.size,
          md5,
          read,
        }),
      })
    if (placed.size !== row.size || placed.md5 !== md5) {
      const error = new Error('mismatch')
      error.code = 'mismatch'
      throw error
    }
    reused = Boolean(placed.reused)
    const previous = db.prepare('SELECT source_kind, source_id FROM media WHERE id = ?').get(row.id)
    const updated = db.prepare(`UPDATE media SET source_kind = ?, source_id = ?, byte_size = ?, content_md5 = ?, contents = zeroblob(0)
      WHERE id = ? AND length(contents) = ?`)
      .run(mediaSources.drive, placed.id, row.size, md5, row.id, row.size)
    if (!updated.changes) {
      abandon(db, placed, reused)
      return kept({ code: 'mismatch' })
    }
    if (previous?.source_kind === mediaSources.drive && previous.source_id && previous.source_id !== placed.id) {
      queueDriveRetire(db, previous.source_id)
    }
    return {
      ok: true,
      reused,
      cleared: previous?.source_kind === mediaSources.drive && previous.source_id === placed.id,
      driveId: placed.id,
    }
  } catch (error) {
    abandon(db, placed, reused)
    if (error?.code !== 'mismatch') console.error('청첩장 파일을 드라이브에 올리지 못했습니다. 서버 파일을 그대로 둡니다.')
    return kept(error)
  }
}

export async function migrateRemainingFiles({ db, drive, limit = 1 }) {
  const cap = Math.min(20, Math.max(1, Number(limit) || 1))
  const orderRows = db.prepare(`SELECT order_files.id, order_files.role, order_files.name, order_files.type,
      length(order_files.contents) AS size, COALESCE(orders.number, order_files.order_id) AS order_number
    FROM order_files LEFT JOIN orders ON orders.id = order_files.order_id
    WHERE ${serverOrderFileSql} ORDER BY order_files.created_at, order_files.id LIMIT ?`).all(cap)
  const moved = []
  const cleared = []
  const reused = []
  const failed = []
  for (const row of orderRows) {
    const result = await storeProductionImageOnDrive({ db, drive, file: row, orderNumber: row.order_number })
    if (result.ok) {
      moved.push(row.id)
      if (result.reused) reused.push(row.id)
    } else failed.push({ id: row.id, error: result.error })
  }
  const room = cap - orderRows.length
  if (room > 0) {
    const mediaRows = db.prepare(`SELECT id, owner, type, source_kind, source_id, length(contents) AS size
      FROM media WHERE ${serverMediaSql} ORDER BY id LIMIT ?`).all(room)
    for (const row of mediaRows) {
      const result = await storeInvitationMediaOnDrive({ db, drive, row })
      if (!result.ok) {
        failed.push({ id: row.id, error: result.error })
        continue
      }
      if (result.cleared) cleared.push(row.id)
      else moved.push(row.id)
      if (result.reused) reused.push(row.id)
    }
  }
  const pendingOrders = db.prepare(`SELECT count(*) AS total FROM order_files WHERE ${serverOrderFileSql}`).get().total
  const pendingMedia = db.prepare(`SELECT count(*) AS total FROM media WHERE ${serverMediaSql}`).get().total
  return { moved: moved.length, cleared: cleared.length, reused: reused.length, failed, pending: pendingOrders + pendingMedia }
}
