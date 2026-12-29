export const consentVersion = '2026-12-16.drive-2'

export const invitationThemes = [
  { id: 'popup', name: '동화책 청첩장', summary: '서재 테이블 위 팝업북이 펼쳐지고 나무와 성이 솟아오른 뒤, 신랑신부 캐릭터가 책에서 올라와 초대합니다. 시안 선택 없이 사진만 올리면 바로 제작돼요.', image: '/popup/hero-popup.jpg' },
  { id: 'theater', name: '극장 청첩장', summary: '필름 카운트다운 후 붉은 커튼을 열고 두 분이 무대에 등장해 하객을 초대하는 영화관 컨셉. 시안 선택 없이 사진만 올리면 바로 제작돼요.', image: '/theater/hero-theater.jpg' },
  { id: 'storybook', name: '저택 청첩장', summary: '저택 앞에서 두 분이 하객을 초대합니다. 시안 선택 없이 사진만 올리면 바로 제작돼요.', image: '/storybook/hero-mansion.jpg' },
]

export const defaultOrderTheme = 'popup'

export function requestedOrderTheme(search = '', current) {
  if (current === 'storybook' || current === 'theater' || current === 'popup') return current
  const requested = new URLSearchParams(String(search).replace(/^\?/, '')).get('theme')
  if (requested === 'storybook' || requested === 'theater' || requested === 'popup') return requested
  return defaultOrderTheme
}

export function invitationTheme(id) {
  return id === 'theater' || id === 'popup' ? id : 'storybook'
}

export function directProductionTheme(id) {
  return id === 'theater' || id === 'popup'
}

export function themeLabel(id) {
  return invitationThemes.find(theme => theme.id === invitationTheme(id))?.name || '저택 청첩장'
}

export function sampleHref(id) {
  const theme = invitationTheme(id)
  return theme === 'storybook' ? '/sample' : '/sample?theme=' + theme
}

export const productionTimeNotice = '청첩장은 결제 확인 후 24시간 이내에 완성됩니다.'

export const defaultGreeting = [
  '서로의 가장 다정한 사람이 되어',
  '앞으로의 모든 계절을 함께하려 합니다.',
  '저희가 새로운 첫걸음을 내딛는 날,',
  '귀한 걸음으로 함께해 주시면 감사하겠습니다.',
].join('\n')

export const orderStatuses = [
  { id: 'awaiting_payment', label: '결제대기' },
  { id: 'payment_confirmed', label: '결제확인' },
  { id: 'generating_drafts', label: '시안생성중' },
  { id: 'awaiting_selection', label: '시안선택대기' },
  { id: 'producing', label: '제작중' },
  { id: 'completed', label: '완료' },
  { id: 'failed', label: '오류' },
  { id: 'revision_requested', label: '수정요청' },
  { id: 'cancelled', label: '취소' },
]

export const statusHint = {
  awaiting_payment: '결제가 확인되면 올려 주신 사진으로 청첩장과 영상을 만들기 시작합니다.',
  payment_confirmed: '결제가 확인되었습니다. 청첩장과 영상을 만들고 있습니다.',
  generating_drafts: '청첩장과 영상을 만들고 있습니다.',
  awaiting_selection: '시안 2장 중 마음에 드는 하나를 골라 주세요.',
  producing: '올려 주신 사진으로 청첩장과 영상을 만들고 있습니다.',
  completed: '청첩장이 준비되었습니다.',
  failed: '제작 중 문제가 생겼습니다. 아래 안내를 확인해 주세요.',
  revision_requested: '제작 결과를 다시 확인하고 있습니다.',
  cancelled: '이 주문은 취소되었습니다.',
}

export const deliverableStatuses = new Set(['completed'])

export function statusLabel(id) {
  return orderStatuses.find(status => status.id === id)?.label || id
}

export const textLimits = {
  date: 10, time: 5, venue: 100, hall: 100, address: 200, greeting: 1000,
  subway: 300, bus: 300, parking: 500, meal: 500,
  ordererName: 30, email: 120, phone: 30,
}

export const optionalText = ['hall', 'greeting', 'subway', 'bus', 'parking', 'meal']

export const profileLimits = { name: 10, job: 15, hobby: 12, hobbies: 3, trait: 40, traits: 3 }

export function emptyProfileForm() {
  return { name: '', job: '', hobbies: ['', '', ''], traits: '' }
}

export function profileFormFromStored(profile) {
  const hobbies = Array.isArray(profile?.hobbies) ? profile.hobbies.map(item => String(item)) : []
  while (hobbies.length < profileLimits.hobbies) hobbies.push('')
  return {
    name: profile?.name || '',
    job: profile?.job || '',
    hobbies: hobbies.slice(0, profileLimits.hobbies),
    traits: Array.isArray(profile?.traits) ? profile.traits.join('\n') : '',
  }
}

export function traitSentences(value) {
  const pieces = Array.isArray(value) ? value : String(value || '').split(/\n+/)
  const sentences = []
  for (const piece of pieces) {
    const line = String(piece || '').trim()
    if (!line) continue
    const parts = Array.isArray(value) ? [line] : line.split(/(?<=[.!?。…])\s*/)
    for (const part of parts) {
      const sentence = part.trim()
      if (/[0-9A-Za-z가-힣]/.test(sentence)) sentences.push(sentence)
    }
  }
  return sentences
}

export function compileProfile(input, { required = false, who = '' } = {}) {
  const label = who ? who + ' ' : ''
  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  const job = typeof input?.job === 'string' ? input.job.trim() : ''
  if (!Array.isArray(input?.hobbies) && input?.hobbies !== undefined) {
    throw new Error(label + '취미 형식을 확인해 주세요.')
  }
  const hobbySource = Array.isArray(input?.hobbies) ? input.hobbies : []
  if (hobbySource.length > profileLimits.hobbies) {
    throw new Error(label + '취미는 ' + profileLimits.hobbies + '개까지 입력할 수 있어요.')
  }
  const hobbies = []
  for (const item of hobbySource) {
    if (typeof item !== 'string') throw new Error(label + '취미 형식을 확인해 주세요.')
    const hobby = item.trim()
    if (!hobby) continue
    if (hobby.length > profileLimits.hobby) {
      throw new Error(label + '취미는 하나씩 ' + profileLimits.hobby + '자까지 입력할 수 있어요.')
    }
    hobbies.push(hobby)
  }
  const traits = traitSentences(input?.traits)
  const empty = !name && !job && !hobbies.length && !traits.length
  if (!required && empty) return { name: '', job: '', hobbies: [], traits: [] }
  if (!name) throw new Error(label + '이름을 입력해 주세요.')
  if (name.length > profileLimits.name) throw new Error(label + '이름은 ' + profileLimits.name + '자까지 입력할 수 있어요.')
  if (!job) throw new Error(label + '직업을 입력해 주세요.')
  if (job.length > profileLimits.job) throw new Error(label + '직업은 ' + profileLimits.job + '자까지 입력할 수 있어요.')
  if (!hobbies.length) throw new Error(label + '취미를 1개 이상 입력해 주세요.')
  if (traits.length < 1 || traits.length > profileLimits.traits || traits.some(sentence => sentence.length > profileLimits.trait)) {
    throw new Error(label + '성격·특징은 최대 ' + profileLimits.traits + '문장, 한 문장에 ' + profileLimits.trait + '자까지 입력해 주세요.')
  }
  return { name, job, hobbies, traits }
}

export const facePhotoLimit = 4
export const galleryPhotoLimit = 20
export const customerImageBytes = 8 * 1024 * 1024
export const orderBodyBytes = 48 * 1024 * 1024
export const generatedImageBytes = 12 * 1024 * 1024
export const generatedVideoBytes = 64 * 1024 * 1024
export const fileRetentionDays = 30
export const pageRetentionMonths = 6
export const freeRevisions = 0
export const fileRetentionMs = fileRetentionDays * 24 * 60 * 60 * 1000

export const customerRoles = ['groom-face', 'bride-face', 'gallery']

export const generatedImageRoles = [
  'cover', 'main', 'mansion', 'groom-card', 'bride-card', 'ending', 'map-pin',
  'groom-portrait', 'bride-portrait', 'video-poster',
]

export const generatedVideoRoles = ['groom-video', 'bride-video', 'invitation-video', 'assembled-video']

export const roleLabels = {
  'groom-face': '신랑 얼굴 사진',
  'bride-face': '신부 얼굴 사진',
  gallery: '갤러리 사진',
  cover: '표지 이미지',
  'character-draft': '캐릭터 시안',
  main: '메인 이미지',
  mansion: '저택 이미지',
  'groom-card': '신랑 프로필 카드',
  'bride-card': '신부 프로필 카드',
  ending: '엔딩 컷',
  'map-pin': '지도 핀',
  'groom-portrait': '신랑 원형 초상',
  'bride-portrait': '신부 원형 초상',
  'video-poster': '영상 썸네일',
  'groom-video': '신랑 소개 영상',
  'bride-video': '신부 소개 영상',
  'invitation-video': '15초 초대 영상',
  'assembled-video': '합본 영상',
}

export function seoulDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
}

export function seoulMidnight(now = new Date()) {
  const [year, month, day] = seoulDate(now).split('-').map(Number)
  return Date.UTC(year, month - 1, day) - 9 * 60 * 60 * 1000
}

export function addMonths(date, months) {
  const [year, month, day] = date.split('-').map(Number)
  const shifted = new Date(Date.UTC(year, month - 1 + months, day))
  const pad = value => String(value).padStart(2, '0')
  return shifted.getUTCFullYear() + '-' + pad(shifted.getUTCMonth() + 1) + '-' + pad(shifted.getUTCDate())
}

export function formatKrw(amount) {
  return new Intl.NumberFormat('ko-KR').format(amount) + '원'
}

export const animationEditLockedNotice = '한 번 만들어진 애니메이션은 수정이 불가능합니다. 신랑·신부 기본사진, 이름, 예식장소, 예식일, 신랑·신부 특징은 애니메이션 제작에 바로 반영되므로 제작 완료 후에는 수정할 수 없습니다.'

export const invitationAnimationFields = [
  'video', 'videoPoster', 'cover', 'ending', 'mapPin',
  'groomPortrait', 'bridePortrait',
  'groomProfileVideo', 'brideProfileVideo',
  'groomProfileImage', 'brideProfileImage',
]

export const invitationAnimationCreatedFields = [
  'video', 'cover', 'groomProfileVideo', 'brideProfileVideo',
  'groomProfileImage', 'brideProfileImage',
]

export const customerAnimationAssetKeys = [
  ...invitationAnimationFields,
  'groomFaces', 'brideFaces', 'groomFace', 'brideFace',
  'animation', 'regenerate', 'characterDraft', 'character-draft',
]

export const customerLockedFieldKeys = [
  'groom', 'bride', 'date', 'time', 'venue', 'hall', 'profiles',
  ...customerAnimationAssetKeys,
]

export function invitationAnimationCreated(data) {
  if (!data || typeof data !== 'object') return false
  return invitationAnimationCreatedFields.some(field => {
    const value = data[field]
    if (!value) return false
    if (typeof value === 'string') return Boolean(value)
    return Boolean(value.id || value.src)
  })
}

export function animationMediaSnapshot(data) {
  return Object.fromEntries(invitationAnimationFields.map(field => {
    const value = data?.[field]
    if (!value) return [field, null]
    if (typeof value === 'string') return [field, value]
    return [field, value.id || value.src || null]
  }))
}
