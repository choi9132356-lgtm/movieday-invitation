// Public URLs stay /api/media/<id>. The row records where the bytes live:
// - blob: media.contents. Existing invitation copies, and later couple or admin uploads.
// - order_file: the order_files row in source_id. New deliveries link here instead of copying.
// - drive: reserved for a later step that stores large videos in Google Drive.
//   Nothing writes this yet. A drive row is not served as an empty blob.
export const mediaSources = {
  blob: 'blob',
  orderFile: 'order_file',
  drive: 'drive',
}

export function ensureMediaStorage(db) {
  const columns = db.prepare('PRAGMA table_info(media)').all()
  if (!columns.some(column => column.name === 'source_kind')) {
    db.exec(`ALTER TABLE media ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'blob'`)
  }
  if (!columns.some(column => column.name === 'source_id')) {
    db.exec('ALTER TABLE media ADD COLUMN source_id TEXT')
  }
  db.exec(`CREATE INDEX IF NOT EXISTS media_order_file ON media(source_id) WHERE source_kind = 'order_file'`)
}

export function openMedia(db) {
  const byId = db.prepare(`SELECT id, owner, type, length(contents) AS size, source_kind, source_id
    FROM media WHERE id = ?`)
  const byOwner = db.prepare(`SELECT id, owner, type, length(contents) AS size, source_kind, source_id
    FROM media WHERE owner = ? AND id = ?`)
  const fileInfo = db.prepare('SELECT type, length(contents) AS size FROM order_files WHERE id = ?')
  const fileBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM order_files WHERE id = ?')
  const blobBytes = db.prepare('SELECT substr(contents, ?, ?) AS bytes FROM media WHERE id = ?')

  function locate(row) {
    if (!row) return null
    const kind = row.source_kind || mediaSources.blob
    if (kind === mediaSources.orderFile) {
      const file = fileInfo.get(row.source_id)
      if (!file) return null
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
    if (kind === mediaSources.drive) return null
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
