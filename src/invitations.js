import { accountList } from './accounts.js'

export function invitationFromDraft(draft, mediaUrl) {
  const { groom, bride, date, time, venue, hall, address, greeting, photos, video, videoPoster } = draft
  return {
    couple: { groom, bride }, date, time,
    venue: { name: venue, hall, address, subway: draft.subway, bus: draft.bus, parking: draft.parking, meal: draft.meal },
    greeting: greeting.split('\n').filter(line => line.trim()),
    photos: photos.map((file, index) => ({
      src: mediaUrl(file), alt: `웨딩 사진 ${index + 1}`, position: draft.photoPositions?.[index],
    })),
    video: { src: video ? mediaUrl(video) : '', poster: videoPoster ? mediaUrl(videoPoster) : '' },
    accounts: accountList(draft.accounts),
    isSample: false,
  }
}
