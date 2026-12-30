import { invitationDesign } from '../src/invitation-designs.js'

export function cardPaymentEnabled(env = process.env) {
  const raw = String(env.CARD_PAYMENT_ENABLED || '').trim().toLowerCase()
  return raw === 'true' || raw === '1' || raw === 'yes'
}

export function paymentConfig(env = process.env) {
  const type = env.PORTONE_MODE?.trim().toUpperCase() || 'TEST'
  if (type === 'TEST' && env.PORTONE_KICC_REVIEW_ENABLED === 'true') {
    const storeId = env.PORTONE_KICC_REVIEW_STORE_ID?.trim()
    const channelKey = env.PORTONE_KICC_REVIEW_CHANNEL_KEY?.trim()
    return storeId && channelKey ? { type, storeId, channelKey } : null
  }
  if (type !== 'LIVE') return null
  const storeId = env.PORTONE_LIVE_STORE_ID?.trim()
  const channelKey = env.PORTONE_LIVE_CHANNEL_KEY?.trim()
  const apiSecret = env.PORTONE_LIVE_API_SECRET?.trim()
  return storeId && channelKey && apiSecret && channelKey !== env.PORTONE_KICC_REVIEW_CHANNEL_KEY?.trim()
    ? { type, storeId, channelKey, apiSecret } : null
}

export function checkout(config, paymentId, totalAmount, design) {
  return {
    paymentId, totalAmount, storeId: config.storeId, channelKey: config.channelKey,
    orderName: '모바일 청첩장 ' + invitationDesign(design).name,
    payMethod: 'CARD', currency: 'CURRENCY_KRW',
  }
}

export async function verifyCard(config, id, amount) {
  const response = await fetch('https://api.portone.io/payments/' + encodeURIComponent(id) +
    '?storeId=' + encodeURIComponent(config.storeId), {
    headers: { Authorization: 'PortOne ' + config.apiSecret },
    redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  if (response.status === 404) return false
  if (!response.ok) throw new Error('PortOne lookup failed')
  const p = await response.json()
  return p.status === 'PAID' && p.id === id && p.storeId === config.storeId &&
    p.channel?.type === config.type && p.channel.key === config.channelKey &&
    p.method?.type === 'PaymentMethodCard' && p.currency === 'KRW' &&
    p.amount?.total === amount && !p.amount.cancelled
}
