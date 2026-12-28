export function resolvePublicPath(pathname) {
  const path = String(pathname || '/')
  const normalized = path.length > 1 ? path.replace(/\/$/, '') : path
  if (normalized === '/') return { type: 'redirect', location: '/order' }
  const admin = /^\/admin(?:\/orders)?$/.test(normalized)
  const app = ['/sample', '/sample/theater', '/sample/popup', '/order', '/order/lookup', '/terms', '/privacy', '/refund'].includes(normalized)
    || admin
    || /^\/order\/s\/[a-f0-9]{32}$/.test(normalized)
  if (app) return { type: 'app' }
  if (/^\/w\/[a-f0-9-]{36}$/.test(normalized)) return { type: 'invitation' }
  return { type: 'file' }
}
