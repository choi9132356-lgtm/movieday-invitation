import { publicOrigin } from '../src/invitation-url.js'

const title = '무비데이 애니메이션 청첩장'
const description = '얼굴 사진으로 만드는 캐릭터 모바일 청첩장'
const pageUrl = publicOrigin + '/order'
const imageUrl = publicOrigin + '/og/order-v2.jpg'

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return String(value).replace(/[&<>"']/g, character => entities[character])
}

export function orderPreviewHtml(template) {
  const tags = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', '무비데이'],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['property', 'og:url', pageUrl],
    ['property', 'og:image', imageUrl],
    ['property', 'og:image:width', '1122'],
    ['property', 'og:image:height', '1402'],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', title],
    ['name', 'twitter:description', description],
    ['name', 'twitter:image', imageUrl],
  ].map(([attribute, name, value]) =>
    '<meta ' + attribute + '="' + name + '" content="' + escapeHtml(value) + '">').join('\n    ')
  return template
    .replace(/<title>[^<]*<\/title>/, () => '<title>' + escapeHtml(title) + '</title>')
    .replace('<meta name="description" content="소중한 분들을 결혼식에 초대합니다.">', () =>
      '<meta name="description" content="' + escapeHtml(description) + '">')
    .replace('</head>', () => '  ' + tags + '\n  </head>')
}
