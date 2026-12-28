export function resolvePublicPath(pathname) {
  const path = String(pathname || '/')
  const normalized = path.length > 1 ? path.replace(/\/$/, '') : path
  const admin = /^\/admin(?:\/orders)?$/.test(normalized)
  const app = ['/', '/sample', '/order', '/order/lookup', '/order/photo', '/terms', '/privacy', '/refund'].includes(normalized)
    || admin
    || /^\/order\/s\/[a-f0-9]{32}$/.test(normalized)
    || /^\/order\/photo\/s\/[a-f0-9]{32}$/.test(normalized)
  if (app) return { type: 'app' }
  if (/^\/w\/[a-f0-9-]{36}$/.test(normalized)) return { type: 'invitation' }
  return { type: 'file' }
}
