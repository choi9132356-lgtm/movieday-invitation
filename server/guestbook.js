import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { accountFields, emptyAccounts } from '../src/accounts.js'

export function validatedAccounts(input) {
  const accounts = emptyAccounts()
  for (const [side, account] of Object.entries(accounts)) {
    for (const [field, limit] of Object.entries(accountFields)) {
      const value = input?.[side]?.[field] ?? ''
      if (typeof value !== 'string' || value.length > limit) throw new TypeError()
      account[field] = value.trim()
    }
  }
  return accounts
}

async function readJson(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 4096) {
      req.resume()
      throw new RangeError()
    }
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export function guestbookRoutes(db, record, idPattern, json) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS guestbook (id TEXT PRIMARY KEY, invitation TEXT NOT NULL, author TEXT NOT NULL, message TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS guestbook_invitation ON guestbook(invitation, created);
    CREATE TABLE IF NOT EXISTS guestbook_access (invitation TEXT PRIMARY KEY, key TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS home_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
  const scope = '(home|' + idPattern + ')'
  const guestbookPath = new RegExp('^/api/guestbook/' + scope + '(?:/(' + idPattern + '))?$')
  const accessPath = new RegExp('^/api/admin/comment-access/' + scope + '$')
  const keyFor = db.prepare('SELECT key FROM guestbook_access WHERE invitation = ?')
  const addKey = db.prepare('INSERT OR IGNORE INTO guestbook_access VALUES (?, ?)')
  const entries = db.prepare('SELECT id, author, message, created FROM guestbook WHERE invitation = ? ORDER BY created DESC, id DESC LIMIT 100')
  const add = db.prepare('INSERT INTO guestbook VALUES (?, ?, ?, ?, ?)')
  const remove = db.prepare('DELETE FROM guestbook WHERE invitation = ? AND id = ?')
  const count = db.prepare('SELECT count(*) AS total FROM guestbook WHERE invitation = ?')
  const readAccounts = db.prepare("SELECT value FROM home_settings WHERE name = 'accounts'")
  const writeAccounts = db.prepare("INSERT OR REPLACE INTO home_settings VALUES ('accounts', ?)")

  async function handle(req, res, path, access, guestbook) {
    const method = req.method
    if (method !== 'GET') {
      const origin = req.headers.origin
      const host = origin && URL.parse(origin)?.host
      if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && (!host || host !== req.headers.host))) {
        return json(res, 403, { error: '같은 사이트에서만 변경할 수 있습니다.' })
      }
    }
    if (path.endsWith('/home-accounts')) {
      if (method === 'GET') return json(res, 200, JSON.parse(readAccounts.get()?.value ?? 'null'))
      if (method === 'PUT' && path.startsWith('/api/admin/')) {
        const accounts = validatedAccounts(await readJson(req))
        writeAccounts.run(JSON.stringify(accounts))
        return json(res, 200, accounts)
      }
      return json(res, 405, null)
    }
    const [, invitation, comment] = access || guestbook
    if (invitation !== 'home' && !record.get(invitation)?.published) return json(res, 404, null)
    if (access && method === 'GET') {
      addKey.run(invitation, randomBytes(32).toString('hex'))
      return json(res, 200, keyFor.get(invitation))
    }
    if (access) return json(res, 405, null)

    const token = req.headers['x-guestbook-key']
    const stored = typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) && keyFor.get(invitation)?.key
    const canDelete = Boolean(stored && timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(stored, 'hex')))
    if (!comment && method === 'GET') return json(res, 200, { comments: entries.all(invitation), canDelete })
    if (!comment && method === 'POST') {
      const input = await readJson(req)
      if (invitation !== 'home' && !record.get(invitation)?.published) return json(res, 404, null)
      const author = typeof input?.author === 'string' ? input.author.trim() : ''
      const message = typeof input?.message === 'string' ? input.message.trim() : ''
      if (!author || author.length > 30 || !message || message.length > 300) {
        return json(res, 400, { error: '이름은 30자, 축하 메시지는 300자까지 입력할 수 있어요.' })
      }
      if (count.get(invitation).total >= 100) return json(res, 409, { error: '축하 메시지가 100개까지 등록됐어요.' })
      const item = { id: randomUUID(), author, message, created: Date.now() }
      add.run(item.id, invitation, author, message, item.created)
      return json(res, 201, item)
    }
    if (comment && method === 'DELETE') {
      if (!canDelete) return json(res, 403, { error: '댓글 관리 링크에서만 삭제할 수 있어요.' })
      return json(res, remove.run(invitation, comment).changes ? 200 : 404, null)
    }
    return json(res, 405, null)
  }

  return (req, res, path) => {
    const access = accessPath.exec(path)
    const guestbook = guestbookPath.exec(path)
    if (!access && !guestbook && !['/api/home-accounts', '/api/admin/home-accounts'].includes(path)) return
    return handle(req, res, path, access, guestbook).catch(error => {
      if (error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError) {
        return json(res, 400, { error: '입력 내용을 확인해 주세요.' })
      }
      throw error
    })
  }
}
