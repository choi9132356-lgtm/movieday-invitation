import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { createDriveClient, driveSettings } from './drive.js'

function jsonResponse(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[name.toLowerCase()] || null },
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => Buffer.from(body?.bytes || []),
  }
}

test('drive settings stay empty unless the three oauth values are present', () => {
  assert.equal(driveSettings({}), null)
  assert.equal(driveSettings({ ORDER_DRIVE_CLIENT_ID: 'id', ORDER_DRIVE_CLIENT_SECRET: 'secret' }), null)
  const settings = driveSettings({
    ORDER_DRIVE_CLIENT_ID: 'id',
    ORDER_DRIVE_CLIENT_SECRET: 'secret',
    ORDER_DRIVE_REFRESH_TOKEN: 'refresh',
    ORDER_DRIVE_FOLDER_ID: 'folder-9',
  })
  assert.equal(settings.rootFolderId, 'folder-9')
  assert.equal(settings.clientSecret, 'secret')
})

test('a video upload stays private, is checked, and can be read in a range', async () => {
  const body = Buffer.from('0123456789abcdef')
  const md5 = createHash('md5').update(body).digest('hex')
  const calls = []
  let stored = null
  const fetchImpl = async (url, options = {}) => {
    const href = String(url)
    const method = options.method || 'GET'
    calls.push({ href, method, headers: options.headers || {}, body: options.body })
    if (href.startsWith('https://oauth2.googleapis.com/token')) {
      return jsonResponse({ access_token: 'access-token', expires_in: 3600 })
    }
    if (method === 'GET' && href.startsWith('https://www.googleapis.com/drive/v3/files?')) {
      const query = new URL(href).searchParams.get('q') || ''
      if (query.includes('orderFileId') && stored) return jsonResponse({ files: [stored] })
      return jsonResponse({ files: [] })
    }
    if (method === 'POST' && href.startsWith('https://www.googleapis.com/drive/v3/files')) {
      return jsonResponse({ id: 'folder-1' })
    }
    if (method === 'POST' && href.includes('/upload/drive/')) {
      const meta = JSON.parse(options.body)
      assert.equal(meta.parents[0], 'folder-1')
      assert.equal(meta.appProperties.orderFileId, 'order-file-1')
      assert.equal(Object.hasOwn(meta, 'permissions'), false)
      return jsonResponse({}, 200, { location: 'https://upload.example/session' })
    }
    if (href === 'https://upload.example/session') {
      assert.equal(options.headers['Content-Range'], `bytes 0-${body.length - 1}/${body.length}`)
      stored = { id: 'file-1', size: String(body.length), md5Checksum: md5 }
      return jsonResponse(stored)
    }
    if (method === 'GET' && href.includes('/files/file-1') && href.includes('alt=media')) {
      assert.equal(options.headers.Range, 'bytes=4-7')
      return jsonResponse({ bytes: body.subarray(4, 8) }, 206)
    }
    if (method === 'DELETE' && href.includes('/files/file-1')) return jsonResponse({}, 204)
    throw new Error('unexpected ' + method + ' ' + href)
  }
  const drive = createDriveClient({
    clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh', rootFolderId: 'folder-1',
  }, fetchImpl)
  const placed = await drive.putVideo({
    invitationMediaId: 'media-1',
    orderFileId: 'order-file-1',
    name: 'film.mp4',
    mimeType: 'video/mp4',
    size: body.length,
    md5,
    read: (offset, length) => body.subarray(offset, offset + length),
  })
  assert.equal(placed.reused, false)
  const again = await drive.putVideo({
    invitationMediaId: 'media-2',
    orderFileId: 'order-file-1',
    name: 'film.mp4',
    mimeType: 'video/mp4',
    size: body.length,
    md5,
    read: () => { throw new Error('should reuse') },
  })
  assert.equal(again.reused, true)
  assert.equal(again.id, 'file-1')
  assert.equal((await drive.readRange('file-1', 4, 7)).toString(), '4567')
  await drive.remove('file-1')
  assert.equal(calls.some(call => call.href.includes('/permissions')), false)
  assert.equal(calls.filter(call => call.href === 'https://upload.example/session').length, 1)
})

test('a drive file with a different checksum is not accepted', async () => {
  const fetchImpl = async (url, options = {}) => {
    const href = String(url)
    if (href.startsWith('https://oauth2.googleapis.com/token')) return jsonResponse({ access_token: 'access-token', expires_in: 3600 })
    if ((options.method || 'GET') === 'GET' && href.includes('orderFileId')) {
      return jsonResponse({ files: [{ id: 'file-1', size: '4', md5Checksum: 'not-the-file' }] })
    }
    if ((options.method || 'GET') === 'GET') return jsonResponse({ files: [] })
    throw new Error('should not upload ' + href)
  }
  const drive = createDriveClient({ clientId: 'client', clientSecret: 'secret', refreshToken: 'refresh' }, fetchImpl)
  await assert.rejects(() => drive.putVideo({
    invitationMediaId: 'media-1',
    orderFileId: 'order-file-1',
    name: 'film.mp4',
    mimeType: 'video/mp4',
    size: 4,
    md5: '0123456789abcdef0123456789abcdef',
    read: () => Buffer.from('nope'),
  }), error => error.code === 'mismatch')
})
