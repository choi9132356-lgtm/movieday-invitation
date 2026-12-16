import { createHash } from 'node:crypto'
import { mediaSources } from './media-store.js'

const candidateSql = `type = 'video/mp4' AND (
  (source_kind = 'blob' AND length(contents) > 0)
  OR source_kind = 'order_file'
  OR (source_kind = 'drive' AND (
    length(contents) > 0
    OR EXISTS (SELECT 1 FROM order_files WHERE id = media.local_file_id AND length(contents) > 0)
  ))
)`

function md5Of(read, size) {
  const hash = createHash('md5')
  for (let offset = 0; offset < size; offset += 1024 * 1024) {
    hash.update(read(offset, Math.min(1024 * 1024, size - offset)))
  }
  return hash.digest('hex')
}

export async function migrateInvitationVideos({ db, drive, limit = 1 }) {
  const cap = Math.min(20, Math.max(1, Number(limit) || 1))
  const list = db.prepare(`SELECT id, type, source_kind, source_id, local_file_id, length(contents) AS blob_size
    FROM media WHERE ${candidateSql} ORDER BY id LIMIT ?`)
  const count = db.prepare(`SELECT count(*) AS total FROM media WHERE ${candidateSql}`)
  const mediaBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM media WHERE id = ?')
  const fileBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM order_files WHERE id = ?')
  const fileSize = db.prepare('SELECT length(contents) AS size FROM order_files WHERE id = ?')
  const adopt = db.prepare(`UPDATE media SET source_kind = ?, source_id = ?, byte_size = ?, content_md5 = ?,
    contents = zeroblob(0), local_file_id = ? WHERE id = ?`)
  const clearFile = db.prepare('UPDATE order_files SET contents = zeroblob(0) WHERE id = ?')
  const rows = list.all(cap)
  const moved = []
  const cleared = []
  const failed = []

  for (const row of rows) {
    const orderFileId = row.source_kind === mediaSources.orderFile ? row.source_id : row.local_file_id
    const fromOrder = orderFileId && fileSize.get(orderFileId)?.size > 0
    const size = fromOrder ? fileSize.get(orderFileId).size : row.blob_size
    if (!size) {
      failed.push({ id: row.id, error: '서버에 영상 파일이 없습니다.' })
      continue
    }
    const read = fromOrder
      ? (offset, length) => fileBytes.get(offset + 1, length, orderFileId).bytes
      : (offset, length) => mediaBytes.get(offset + 1, length, row.id).bytes
    const md5 = md5Of(read, size)
    try {
      const placed = await drive.putVideo({
        invitationMediaId: row.id,
        orderFileId: orderFileId || '',
        name: row.id + '.mp4',
        mimeType: row.type,
        size,
        md5,
        read,
      })
      if (placed.size !== size || placed.md5 !== md5) throw Object.assign(new Error('mismatch'), { code: 'mismatch' })
      db.exec('BEGIN IMMEDIATE')
      try {
        const already = row.source_kind === mediaSources.drive
        adopt.run(mediaSources.drive, placed.id, size, md5, orderFileId || null, row.id)
        if (orderFileId) clearFile.run(orderFileId)
        db.exec('COMMIT')
        if (already) cleared.push(row.id)
        else moved.push(row.id)
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    } catch (error) {
      const mismatch = error?.code === 'mismatch'
      failed.push({ id: row.id, error: mismatch ? '드라이브 파일이 서버 영상과 달라 서버 파일을 그대로 뒀습니다.' : '드라이브를 사용할 수 없어 서버 파일을 그대로 뒀습니다.' })
    }
  }

  return { moved: moved.length, cleared: cleared.length, failed, pending: count.get().total }
}
