import { accountList } from './accounts.js'

function mediaSrc(file, mediaUrl) {
  if (!file) return ''
  if (typeof file === 'string') return file
  return mediaUrl(file)
}

export function invitationFromDraft(draft, mediaUrl) {
  const { groom, bride, date, time, venue, hall, address, greeting, photos, video, videoPoster } = draft
  const intro = side => {
    const profile = draft.profiles?.[side] || {}
    return {
      name: profile.name || '',
      job: profile.job || '',
      hobbies: Array.isArray(profile.hobbies) ? profile.hobbies : [],
      traits: Array.isArray(profile.traits) ? profile.traits : [],
    }
  }
  return {
    couple: { groom, bride }, date, time, design: draft.design, theme: draft.theme === 'theater' || draft.theme === 'popup' ? draft.theme : 'storybook',
    opening: draft.opening === 'tap' ? 'tap' : '',
    venue: { name: venue, hall, address, subway: draft.subway, bus: draft.bus, parking: draft.parking, meal: draft.meal },
    greeting: greeting.split('\n').filter(line => line.trim()),
    photos: photos.map((file, index) => ({
      src: mediaUrl(file), alt: `웨딩 사진 ${index + 1}`, position: draft.photoPositions?.[index],
    })),
    video: { src: video ? mediaUrl(video) : '', poster: videoPoster ? mediaUrl(videoPoster) : '' },
    cover: mediaSrc(draft.cover, mediaUrl),
    ending: mediaSrc(draft.ending, mediaUrl),
    mapPin: mediaSrc(draft.mapPin, mediaUrl),
    groomPortrait: mediaSrc(draft.groomPortrait, mediaUrl),
    bridePortrait: mediaSrc(draft.bridePortrait, mediaUrl),
    groomProfileVideo: mediaSrc(draft.groomProfileVideo, mediaUrl),
    brideProfileVideo: mediaSrc(draft.brideProfileVideo, mediaUrl),
    groomProfileImage: mediaSrc(draft.groomProfileImage, mediaUrl),
    brideProfileImage: mediaSrc(draft.brideProfileImage, mediaUrl),
    groomIntro: intro('groom'),
    brideIntro: intro('bride'),
    accounts: accountList(draft.accounts),
    isSample: false,
  }
}
