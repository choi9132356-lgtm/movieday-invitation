import { publicOrigin } from '../src/invitation-url.js'

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return String(value).replace(/[&<>"']/g, character => entities[character])
}

export function invitationHtml(template, id, invitation) {
  if (!invitation) return template
  const title = [invitation.groom, invitation.bride].filter(Boolean).join(' · ') + '의 결혼식'
  const schedule = [invitation.date?.replaceAll('-', '.'), invitation.time].filter(Boolean).join(' ')
  const venue = [invitation.venue, invitation.hall].filter(Boolean).join(' ')
  const description = [schedule, venue].filter(Boolean).join(' · ') || '소중한 분들을 결혼식에 초대합니다.'
  const imageId = invitation.cover?.id || invitation.photos?.[0]?.id || invitation.videoPoster?.id
  const metadata = {
    'og:type': 'website',
    'og:site_name': '무비데이',
    'og:title': title,
    'og:description': description,
    'og:url': publicOrigin + '/w/' + id,
    ...(imageId && { 'og:image': publicOrigin + '/api/media/' + encodeURIComponent(imageId) }),
  }
  const tags = Object.entries(metadata).map(([name, value]) =>
    '<meta property="' + name + '" content="' + escapeHtml(value) + '">').join('\n    ')
  return template
    .replace(/<title>[^<]*<\/title>/, () => '<title>' + escapeHtml(title) + ' | 무비데이</title>')
    .replace('<meta name="description" content="소중한 분들을 결혼식에 초대합니다.">', () =>
      '<meta name="description" content="' + escapeHtml(description) + '">')
    .replace('</head>', () => '  ' + tags + '\n  </head>')
}
