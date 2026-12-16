const tokenUrl = 'https://oauth2.googleapis.com/token'
const folderName = '무비데이 청첩장 영상'
const photoFolderName = '고객 사진'
const folderType = 'application/vnd.google-apps.folder'
const chunkBytes = 8 * 1024 * 1024

export function driveSettings(env = process.env) {
  const clientId = String(env.ORDER_DRIVE_CLIENT_ID || '').trim()
  const clientSecret = String(env.ORDER_DRIVE_CLIENT_SECRET || '').trim()
  const refreshToken = String(env.ORDER_DRIVE_REFRESH_TOKEN || '').trim()
  if (!clientId || !clientSecret || !refreshToken) return null
  return {
    clientId,
    clientSecret,
    refreshToken,
    rootFolderId: String(env.ORDER_DRIVE_FOLDER_ID || '').trim(),
  }
}

function escapeQuery(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function driveError(status, detail) {
  const text = String(detail || '').slice(0, 300)
  console.error('Drive API ' + status + (text ? ': ' + text.replace(/ya29\.[A-Za-z0-9._-]+/g, '[token]') : ''))
  const error = new Error('구글 드라이브에 연결하지 못했습니다.')
  error.status = status || 502
  error.code = 'drive'
  return error
}

async function readError(response) {
  throw driveError(response.status, await response.text())
}

export function createDriveClient(config, fetchImpl = globalThis.fetch) {
  let cached = null
  let pending = null
  let folderId = config.rootFolderId || ''

  async function accessToken() {
    if (cached && cached.exp > Date.now() + 15_000) return cached.token
    if (!pending) {
      pending = requestToken().then(next => {
        cached = next
        return next.token
      }).finally(() => {
        pending = null
      })
    }
    return pending
  }

  async function requestToken() {
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: 'refresh_token',
    })
    const response = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    const json = await response.json().catch(() => ({}))
    if (!response.ok || !json.access_token) throw driveError(response.status, JSON.stringify(json))
    return { token: json.access_token, exp: Date.now() + Math.max(30, Number(json.expires_in || 3600) - 60) * 1000 }
  }

  async function api(url, options = {}) {
    const token = await accessToken()
    const response = await fetchImpl(url, {
      ...options,
      headers: { Authorization: 'Bearer ' + token, ...options.headers },
    })
    return response
  }

  async function listFiles(query) {
    const url = new URL('https://www.googleapis.com/drive/v3/files')
    url.searchParams.set('q', query)
    url.searchParams.set('fields', 'files(id,size,md5Checksum,mimeType)')
    url.searchParams.set('pageSize', '10')
    url.searchParams.set('supportsAllDrives', 'true')
    url.searchParams.set('includeItemsFromAllDrives', 'true')
    const response = await api(url)
    if (!response.ok) await readError(response)
    const body = await response.json()
    return body.files || []
  }

  async function createFolder(name, parentId) {
    const url = new URL('https://www.googleapis.com/drive/v3/files')
    url.searchParams.set('supportsAllDrives', 'true')
    const response = await api(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: folderType,
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    })
    if (!response.ok) await readError(response)
    return (await response.json()).id
  }

  async function ensureFolder() {
    if (folderId) return folderId
    const existing = await listFiles(`name = '${escapeQuery(folderName)}' and mimeType = '${folderType}' and trashed = false`)
    if (existing.length) {
      folderId = existing[0].id
      return folderId
    }
    folderId = await createFolder(folderName)
    return folderId
  }

  const childFolders = new Map()
  const childPending = new Map()

  function ensureChild(parentId, name) {
    const key = parentId + '\n' + name
    if (childFolders.has(key)) return childFolders.get(key)
    if (childPending.has(key)) return childPending.get(key)
    const pending = (async () => {
      const existing = await listFiles(`name = '${escapeQuery(name)}' and mimeType = '${folderType}' and '${escapeQuery(parentId)}' in parents and trashed = false`)
      const id = existing.length ? existing[0].id : await createFolder(name, parentId)
      childFolders.set(key, id)
      return id
    })().finally(() => childPending.delete(key))
    childPending.set(key, pending)
    return pending
  }

  function propertyQuery(key, value) {
    return `appProperties has { key='${escapeQuery(key)}' and value='${escapeQuery(value)}' } and trashed = false`
  }

  function matches(file, size, md5) {
    return file && Number(file.size) === size && file.md5Checksum === md5
  }

  async function findVerified({ invitationMediaId, orderFileId, size, md5, mismatchMessage }) {
    const found = []
    if (invitationMediaId) found.push(...await listFiles(propertyQuery('invitationMediaId', invitationMediaId)))
    if (!found.length && orderFileId) found.push(...await listFiles(propertyQuery('orderFileId', orderFileId)))
    const match = found.find(file => matches(file, size, md5))
    if (match) return match
    if (found.length) {
      const error = new Error(mismatchMessage)
      error.code = 'mismatch'
      throw error
    }
    return null
  }

  async function uploadPrivate({ parents, appProperties, name, mimeType, size, md5, read, mismatchMessage }) {
    const start = new URL('https://www.googleapis.com/upload/drive/v3/files')
    start.searchParams.set('uploadType', 'resumable')
    start.searchParams.set('supportsAllDrives', 'true')
    start.searchParams.set('fields', 'id,size,md5Checksum')
    const session = await api(start, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({ name, mimeType, parents, appProperties }),
    })
    if (!session.ok) await readError(session)
    const location = session.headers.get('location')
    if (!location) throw driveError(502, 'upload location missing')
    let uploaded = null
    for (let offset = 0; offset < size; offset += chunkBytes) {
      const length = Math.min(chunkBytes, size - offset)
      const bytes = Buffer.from(read(offset, length))
      const last = offset + length === size
      const response = await fetchImpl(location, {
        method: 'PUT',
        headers: {
          'Content-Length': String(bytes.length),
          'Content-Range': `bytes ${offset}-${offset + length - 1}/${size}`,
        },
        body: bytes,
      })
      if (last) {
        if (!response.ok) await readError(response)
        uploaded = await response.json()
      } else if (response.status !== 308) {
        await readError(response)
      } else {
        await response.arrayBuffer().catch(() => {})
      }
    }
    if (!matches(uploaded, size, md5)) {
      const error = new Error(mismatchMessage)
      error.code = 'mismatch'
      throw error
    }
    return { id: uploaded.id, size, md5, reused: false }
  }

  async function putVideo({ invitationMediaId, orderFileId, name, mimeType, size, md5, read }) {
    const mismatchMessage = '드라이브에 있는 영상이 서버 파일과 다릅니다.'
    const existing = await findVerified({ invitationMediaId, orderFileId, size, md5, mismatchMessage })
    if (existing) return { id: existing.id, size, md5, reused: true }
    const parent = await ensureFolder()
    const placed = await uploadPrivate({
      parents: [parent],
      appProperties: {
        ...(invitationMediaId ? { invitationMediaId } : {}),
        ...(orderFileId ? { orderFileId } : {}),
      },
      name: name || 'invitation.mp4',
      mimeType,
      size,
      md5,
      read,
      mismatchMessage: '드라이브에 올린 영상이 서버 파일과 다릅니다.',
    })
    return placed
  }

  async function putPhoto({ invitationMediaId, orderFileId, orderFolder, parentFolder, kind, role, name, mimeType, size, md5, read }) {
    const mismatchMessage = '드라이브에 있는 사진이 서버 파일과 다릅니다.'
    const existing = await findVerified({ invitationMediaId, orderFileId, size, md5, mismatchMessage })
    if (existing) return { id: existing.id, size, md5, reused: true }
    const root = await ensureFolder()
    const groupName = String(parentFolder || photoFolderName).replace(/[\\/]/g, '').trim().slice(0, 80) || photoFolderName
    const group = await ensureChild(root, groupName)
    const folder = String(orderFolder || '').replace(/[\\/]/g, '').trim().slice(0, 80) || 'order'
    const parent = await ensureChild(group, folder)
    return uploadPrivate({
      parents: [parent],
      appProperties: {
        kind: kind || 'customer-photo',
        ...(role ? { role: String(role).slice(0, 80) } : {}),
        ...(invitationMediaId ? { invitationMediaId } : {}),
        ...(orderFileId ? { orderFileId } : {}),
      },
      name: name || 'photo',
      mimeType,
      size,
      md5,
      read,
      mismatchMessage: '드라이브에 올린 사진이 서버 파일과 다릅니다.',
    })
  }

  async function stat(fileId) {
    const url = new URL('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId))
    url.searchParams.set('fields', 'id,size,md5Checksum,trashed')
    url.searchParams.set('supportsAllDrives', 'true')
    const response = await api(url)
    if (!response.ok) await readError(response)
    const body = await response.json()
    return {
      id: body.id,
      size: Number(body.size),
      md5: body.md5Checksum || '',
      trashed: Boolean(body.trashed),
    }
  }

  async function readRange(fileId, start, end) {
    const url = new URL('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId))
    url.searchParams.set('alt', 'media')
    url.searchParams.set('supportsAllDrives', 'true')
    const response = await api(url, { headers: { Range: `bytes=${start}-${end}` } })
    if (response.status !== 206 && response.status !== 200) await readError(response)
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length !== end - start + 1) throw driveError(502, 'short drive read')
    return bytes
  }

  async function remove(fileId) {
    const url = new URL('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId))
    url.searchParams.set('supportsAllDrives', 'true')
    const response = await api(url, { method: 'DELETE' })
    if (!response.ok && response.status !== 404) await readError(response)
  }

  return { putVideo, putPhoto, readRange, remove, stat }
}

export function ensureDriveQueue(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS drive_retire (file_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL)`)
}

export function queueDriveRetire(db, fileId, now = Date.now()) {
  if (!fileId) return
  db.prepare('INSERT OR IGNORE INTO drive_retire (file_id, created_at) VALUES (?, ?)').run(fileId, now)
}

export async function flushDriveRetire(db, drive) {
  if (!drive) return
  const rows = db.prepare('SELECT file_id FROM drive_retire').all()
  if (!rows.length) return
  const used = db.prepare(`SELECT 1 FROM media WHERE source_kind = 'drive' AND source_id = ? LIMIT 1`)
  const usedByOrder = db.prepare('SELECT 1 FROM order_files WHERE drive_file_id = ? LIMIT 1')
  const done = db.prepare('DELETE FROM drive_retire WHERE file_id = ?')
  for (const row of rows) {
    if (used.get(row.file_id) || usedByOrder.get(row.file_id)) {
      done.run(row.file_id)
      continue
    }
    try {
      await drive.remove(row.file_id)
      done.run(row.file_id)
    } catch (error) {
      console.error('드라이브 파일을 아직 지우지 못했습니다. 다음 요청에서 다시 시도합니다.')
    }
  }
}
