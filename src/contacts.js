// Customer inquiry channels. Change them here.
// Optional env overrides: ORDER_INQUIRY_EMAIL, ORDER_INSTAGRAM_HANDLE, ORDER_KAKAO_OPENCHAT_URL.
const contactDefaults = {
  email: 'moviedaystudio@gmail.com',
  instagramHandle: 'moviedaystudio',
  kakaoUrl: 'https://open.kakao.com/o/sIMtr0Ci',
}

function fromEnv(env, name) {
  const value = env && typeof env[name] === 'string' ? env[name].trim() : ''
  return value
}

export function studioContacts(env = typeof process === 'undefined' ? {} : process.env) {
  const email = fromEnv(env, 'ORDER_INQUIRY_EMAIL') || contactDefaults.email
  const handle = (fromEnv(env, 'ORDER_INSTAGRAM_HANDLE') || contactDefaults.instagramHandle).replace(/^@/, '')
  const kakao = fromEnv(env, 'ORDER_KAKAO_OPENCHAT_URL') || contactDefaults.kakaoUrl
  return {
    email,
    emailHref: 'mailto:' + email,
    instagramHandle: '@' + handle,
    instagramUrl: 'https://ig.me/m/' + handle,
    kakaoUrl: /^https:\/\//i.test(kakao) ? kakao : '',
    kakaoLabel: '카카오톡 오픈채팅',
  }
}

export function contactChannelsText(contacts = studioContacts()) {
  const parts = [
    '이메일 ' + contacts.email,
    '인스타그램 ' + contacts.instagramUrl,
  ]
  if (contacts.kakaoUrl) parts.push('카카오톡 오픈채팅 ' + contacts.kakaoUrl)
  return parts.join(', ')
}
