// Public URLs stay /api/media/<id>. The row records where the bytes live:
// - blob: media.contents. Existing invitation copies, and later couple or admin uploads.
// - order_file: the order_files row in source_id. Photos and files kept on the server.
// - drive: a private Google Drive file in source_id. Finished videos use this when Drive is configured.
//   byte_size is the verified length. local_file_id keeps the order file until its bytes are cleared,
//   and those bytes are the fallback if Drive cannot be read.
export const mediaSources = {
  blob: 'blob',
  orderFile: 'order_file',
  drive: 'drive',
}

export function ensureMediaStorage(db) {
  const columns = db.prepare('PRAGMA table_info(media)').all()
  const add = (name, ddl) => {
    if (!columns.some(column => column.name === name)) db.exec(`ALTER TABLE media ADD COLUMN ${ddl}`)
  }
  add('source_kind', `source_kind TEXT NOT NULL DEFAULT 'blob'`)
  add('source_id', 'source_id TEXT')
  add('byte_size', 'byte_size INTEGER')
  add('content_md5', 'content_md5 TEXT')
  add('local_file_id', 'local_file_id TEXT')
  db.exec(`CREATE INDEX IF NOT EXISTS media_order_file ON media(source_id) WHERE source_kind = 'order_file'`)
  db.exec(`CREATE INDEX IF NOT EXISTS media_local_file ON media(local_file_id) WHERE local_file_id IS NOT NULL`)
}

export function openMedia(db, drive) {
  const byId = db.prepare(`SELECT id, owner, type, length(contents) AS size, source_kind, source_id,
    byte_size, local_file_id FROM media WHERE id = ?`)
  const byOwner = db.prepare(`SELECT id, owner, type, length(contents) AS size, source_kind, source_id,
    byte_size, local_file_id FROM media WHERE owner = ? AND id = ?`)
  const fileInfo = db.prepare('SELECT type, length(contents) AS size FROM order_files WHERE id = ?')
  const fileBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM order_files WHERE id = ?')
  const blobBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM media WHERE id = ?')

  function locate(row) {
    if (!row) return null
    const kind = row.source_kind || mediaSources.blob
    if (kind === mediaSources.orderFile) {
      const file = fileInfo.get(row.source_id)
      if (!file || !file.size) return null
      const sourceId = row.source_id
      return {
        owner: row.owner,
        type: file.type || row.type,
        size: file.size,
        sourceKind: kind,
        read(start, length) {
          return fileBytes.get(start, length, sourceId).bytes
        },
      }
    }
    if (kind === mediaSources.drive) {
      const localFile = row.local_file_id ? fileInfo.get(row.local_file_id) : null
      const localOrder = localFile?.size ? localFile : null
      const size = row.byte_size || localOrder?.size || row.size
      if (!size) return null
      const sourceId = row.source_id
      return {
        owner: row.owner,
        type: row.type,
        size,
        sourceKind: kind,
        async read(start, length) {
          const startAt = start - 1
          if (drive && sourceId) {
            try {
              const bytes = await drive.readRange(sourceId, startAt, startAt + length - 1)
              if (bytes && bytes.length === length) return bytes
            } catch (error) {
              console.error('드라이브 영상을 읽지 못했습니다. 서버 사본을 확인합니다.')
            }
          }
          if (localOrder) return fileBytes.get(start, length, row.local_file_id).bytes
          if (row.size) return blobBytes.get(start, length, row.id).bytes
          const failure = new Error('영상을 불러오지 못했습니다.')
          failure.status = 503
          throw failure
        },
      }
    }
    if (!row.size) return null
    return {
      owner: row.owner,
      type: row.type,
      size: row.size,
      sourceKind: mediaSources.blob,
      read(start, length) {
        return blobBytes.get(start, length, row.id).bytes
      },
    }
  }

  return {
    describe(id) {
      return locate(byId.get(id))
    },
    describeOwned(owner, id) {
      return locate(byOwner.get(owner, id))
    },
  }
}
