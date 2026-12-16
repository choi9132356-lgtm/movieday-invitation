import { createHash } from 'node:crypto'
import { customerRoles } from '../src/order-shared.js'
import { queueDriveRetire } from './drive.js'
import { mediaSources } from './media-store.js'

const roleSql = customerRoles.map(role => `'${role}'`).join(', ')
export const customerPhotoSql = `role IN (${roleSql}) AND length(contents) > 0`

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
      ? '드라이브 파일이 서버 사진과 달라 서버 파일을 그대로 뒀습니다.'
      : '드라이브를 사용할 수 없어 서버 파일을 그대로 뒀습니다.',
  }
}

// Clears the server bytes only after Drive reports the same size and MD5 and the row still holds that file.
export async function storeCustomerPhotoOnDrive({ db, drive, file, orderNumber }) {
  const fileBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM order_files WHERE id = ?')
  const read = (offset, length) => fileBytes.get(offset + 1, length, file.id).bytes
  let placed
  try {
    const md5 = md5Of(read, file.size)
    placed = await drive.putPhoto({
      orderFileId: file.id,
      orderFolder: orderNumber,
      name: file.name || 'photo',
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
    db.exec('BEGIN IMMEDIATE')
    try {
      const current = db.prepare('SELECT length(contents) AS size FROM order_files WHERE id = ?').get(file.id)
      if (!current || current.size !== file.size) {
        db.exec('ROLLBACK')
        if (!db.prepare('SELECT 1 FROM order_files WHERE drive_file_id = ? LIMIT 1').get(placed.id)) {
          queueDriveRetire(db, placed.id)
        }
        return kept({ code: 'mismatch' })
      }
      db.prepare(`UPDATE order_files SET contents = zeroblob(0), drive_file_id = ?, byte_size = ?, content_md5 = ? WHERE id = ?`)
        .run(placed.id, file.size, md5, file.id)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return { ok: true, reused: Boolean(placed.reused), driveId: placed.id }
  } catch (error) {
    if (error?.code !== 'mismatch') console.error('고객 사진을 드라이브에 올리지 못했습니다. 서버 파일을 그대로 둡니다.')
    return kept(error)
  }
}

export async function storeCouplePhotoOnDrive({ db, drive, photo, orderFolder }) {
  const md5 = createHash('md5').update(photo.bytes).digest('hex')
  let placed
  try {
    placed = await drive.putPhoto({
      invitationMediaId: photo.id,
      orderFolder,
      name: photo.name || 'photo',
      mimeType: photo.type,
      size: photo.bytes.length,
      md5,
      read: (offset, length) => photo.bytes.subarray(offset, offset + length),
    })
    if (placed.size !== photo.bytes.length || placed.md5 !== md5) {
      const error = new Error('mismatch')
      error.code = 'mismatch'
      throw error
    }
  } catch (error) {
    if (error?.code !== 'mismatch') console.error('고객이 추가한 사진을 드라이브에 올리지 못했습니다. 서버 파일을 그대로 둡니다.')
    return kept(error)
  }
  const updated = db.prepare(`UPDATE media SET source_kind = ?, source_id = ?, byte_size = ?, content_md5 = ?, contents = zeroblob(0)
    WHERE id = ? AND owner = ? AND length(contents) = ?`)
    .run(mediaSources.drive, placed.id, photo.bytes.length, md5, photo.id, photo.owner, photo.bytes.length)
  if (!updated.changes) {
    queueDriveRetire(db, placed.id)
    return kept({ code: 'mismatch' })
  }
  return { ok: true, driveId: placed.id }
}

export async function migrateCustomerPhotos({ db, drive, limit = 1 }) {
  const cap = Math.min(20, Math.max(1, Number(limit) || 1))
  const rows = db.prepare(`SELECT order_files.id, order_files.name, order_files.type, length(order_files.contents) AS size, orders.number AS order_number
    FROM order_files JOIN orders ON orders.id = order_files.order_id
    WHERE ${customerPhotoSql} ORDER BY order_files.created_at, order_files.id LIMIT ?`).all(cap)
  const moved = []
  const failed = []
  for (const row of rows) {
    const result = await storeCustomerPhotoOnDrive({
      db,
      drive,
      file: row,
      orderNumber: row.order_number,
    })
    if (result.ok) moved.push(row.id)
    else failed.push({ id: row.id, error: result.error })
  }
  const pending = db.prepare(`SELECT count(*) AS total FROM order_files WHERE ${customerPhotoSql}`).get().total
  return { moved: moved.length, failed, pending }
}
