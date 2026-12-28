export const photoVideoProduct = 'photo-ceremony'
export const photoVideoMinPhotos = 15
export const photoVideoRecommended = '30–40'
export const photoVideoMaxPhotos = 40
export const photoVideoCustomerSlots = 29
export const photoVideoRenderSlots = 33

export const photoVideoSongs = [
  {
    id: 'dreamer',
    title: 'Dreamer',
    file: 'Dreamer.mp3',
    preview: '/photo-video/music/dreamer.mp3',
    credit: 'Dreamer — Kevin MacLeod (incompetech.com), CC BY 4.0',
  },
  {
    id: 'romance',
    title: 'There is Romance',
    file: 'There_is_Romance.mp3',
    preview: '/photo-video/music/there-is-romance.mp3',
    credit: 'There is Romance — Kevin MacLeod (incompetech.com), CC BY 4.0',
  },
  {
    id: 'last-kiss',
    title: 'Last Kiss Goodnight',
    file: 'Last_Kiss_Goodnight.mp3',
    preview: '/photo-video/music/last-kiss-goodnight.mp3',
    credit: 'Last Kiss Goodnight — Kevin MacLeod (incompetech.com), CC BY 4.0',
  },
]

export const defaultPolaroidCaptions = [
  { kr: '함께 웃었던 봄날', en: 'SPRING DAYS TOGETHER' },
  { kr: '따뜻한 시선', en: 'WARMTH IN YOUR EYES' },
  { kr: '소소한 행복', en: 'EVERYDAY HAPPINESS' },
  { kr: '서로의 손에 약속을 담아', en: 'OUR PROMISE' },
]

export const photoVideoScenes = [
  {
    id: 'portraits-1',
    title: '인물 사진 I',
    time: '0:10–0:33',
    frame: '/photo-video/frames/t015.jpg',
    note: '첫 장면의 1번 사진은 이름과 예식일 배지가 올라가는 대표 사진입니다.',
  },
  {
    id: 'polaroids',
    title: '폴라로이드',
    time: '0:32–0:55',
    frame: '/photo-video/frames/t036.jpg',
    note: '큰 사진과 작은 사진을 직접 고릅니다. 흐린 배경 사진 4장은 쓰지 않은 사진으로 자동 채웁니다.',
  },
  {
    id: 'rooms-1',
    title: '화이트 프레임 룸 I',
    time: '0:54–1:16',
    frame: '/photo-video/frames/t068.jpg',
    note: '가로 사진 전용 칸이 하나 있습니다.',
  },
  {
    id: 'portraits-2',
    title: '인물 사진 II',
    time: '1:26–1:49',
    frame: '/photo-video/frames/t092.jpg',
    note: '한 칸은 화면을 가득 채우는 클로즈업입니다.',
  },
  {
    id: 'rooms-2',
    title: '화이트 프레임 룸 II',
    time: '1:48–2:10',
    frame: '/photo-video/frames/t115.jpg',
    note: '세 칸 액자, 테이블 두 칸, 세로 대표 액자, 두 장 나란히 장면입니다.',
  },
]

const portrait = { aspect: 4 / 5, fit: 'portrait' }
const polaroid = { aspect: 1, fit: 'square' }
const landscape = { aspect: 16 / 9, fit: 'landscape' }

export const photoVideoSlots = [
  slot(1, 'portraits-1', '대표 사진', '세로 인물 추천', portrait, { hero: true, marker: [42, 38], frame: '/photo-video/frames/t015.jpg' }),
  slot(2, 'portraits-1', '인물 2', '세로 인물 추천', portrait, { marker: [46, 36], frame: '/photo-video/frames/t028.jpg' }),
  slot(3, 'portraits-1', '인물 3', '세로 인물 추천', portrait, { marker: [64, 52], frame: '/photo-video/frames/t028.jpg' }),
  slot(4, 'portraits-1', '인물 4', '세로 인물 추천', portrait, { marker: [68, 58], frame: '/photo-video/frames/t015.jpg' }),

  slot(5, 'polaroids', '폴라로이드 1 · 큰 사진', '얼굴 크게 나온 사진', polaroid, { marker: [48, 40], frame: '/photo-video/frames/t036.jpg', shot: 1 }),
  slot(6, 'polaroids', '폴라로이드 1 · 작은 사진', '세로 인물 추천', polaroid, { marker: [74, 46], frame: '/photo-video/frames/t036.jpg', shot: 1 }),
  slot(7, 'polaroids', '폴라로이드 2 · 큰 사진', '얼굴 크게 나온 사진', polaroid, { marker: [56, 42], frame: '/photo-video/frames/t042.jpg', shot: 2 }),
  slot(8, 'polaroids', '폴라로이드 2 · 작은 사진', '세로 인물 추천', polaroid, { marker: [78, 48], frame: '/photo-video/frames/t042.jpg', shot: 2 }),
  slot(9, 'polaroids', '폴라로이드 3 · 큰 사진', '얼굴 크게 나온 사진', polaroid, { marker: [58, 44], frame: '/photo-video/frames/t048.jpg', shot: 3 }),
  slot(10, 'polaroids', '폴라로이드 3 · 작은 사진', '세로 인물 추천', polaroid, { marker: [28, 50], frame: '/photo-video/frames/t048.jpg', shot: 3 }),
  slot(11, 'polaroids', '폴라로이드 4 · 큰 사진', '얼굴 크게 나온 사진', polaroid, { marker: [52, 42], frame: '/photo-video/frames/t042.jpg', shot: 4 }),
  slot(12, 'polaroids', '폴라로이드 4 · 작은 사진', '세로 인물 추천', polaroid, { marker: [76, 48], frame: '/photo-video/frames/t036.jpg', shot: 4 }),

  slot(13, 'rooms-1', '의자 액자', '세로 인물 추천', { aspect: 0.76, fit: 'portrait' }, { marker: [62, 42], frame: '/photo-video/frames/t058.jpg' }),
  slot(14, 'rooms-1', '콘솔 가로 액자', '가로 사진 전용', { aspect: 1.31, fit: 'landscape' }, { marker: [50, 42], frame: '/photo-video/frames/t063.jpg' }),
  slot(15, 'rooms-1', '벽돌 액자 · 왼쪽', '세로 인물 추천', { aspect: 0.71, fit: 'portrait' }, { marker: [38, 40], frame: '/photo-video/frames/t068.jpg' }),
  slot(16, 'rooms-1', '벽돌 액자 · 오른쪽', '세로 인물 추천', { aspect: 0.71, fit: 'portrait' }, { marker: [68, 40], frame: '/photo-video/frames/t068.jpg' }),
  slot(17, 'rooms-1', '튤 액자', '세로 인물 추천', { aspect: 0.78, fit: 'portrait' }, { marker: [52, 42], frame: '/photo-video/frames/t073.jpg' }),

  slot(18, 'portraits-2', '인물 5', '세로 인물 추천', portrait, { marker: [52, 48], frame: '/photo-video/frames/t092.jpg' }),
  slot(19, 'portraits-2', '인물 6', '세로 인물 추천', portrait, { marker: [55, 48], frame: '/photo-video/frames/t092.jpg' }),
  slot(20, 'portraits-2', '클로즈업', '얼굴 크게 나온 사진', landscape, { marker: [58, 42], frame: '/photo-video/frames/t108.jpg', closeup: true }),
  slot(21, 'portraits-2', '인물 7', '얼굴 크게 나온 사진', portrait, { marker: [62, 40], frame: '/photo-video/frames/t108.jpg' }),

  slot(22, 'rooms-2', '갤러리 · 왼쪽', '세로 인물 추천', { aspect: 0.65, fit: 'portrait' }, { marker: [28, 38], frame: '/photo-video/frames/t115.jpg' }),
  slot(23, 'rooms-2', '갤러리 · 가운데', '세로 인물 추천', { aspect: 0.65, fit: 'portrait' }, { marker: [50, 38], frame: '/photo-video/frames/t115.jpg' }),
  slot(24, 'rooms-2', '갤러리 · 오른쪽', '세로 인물 추천', { aspect: 0.66, fit: 'portrait' }, { marker: [72, 38], frame: '/photo-video/frames/t115.jpg' }),
  slot(25, 'rooms-2', '테이블 · 왼쪽', '세로 인물 추천', { aspect: 0.72, fit: 'portrait' }, { marker: [38, 40], frame: '/photo-video/scenes/room_table_dual.jpg' }),
  slot(26, 'rooms-2', '테이블 · 오른쪽', '세로 인물 추천', { aspect: 0.72, fit: 'portrait' }, { marker: [66, 40], frame: '/photo-video/scenes/room_table_dual.jpg' }),
  slot(27, 'rooms-2', '세로 대표 액자', '세로 인물 추천', { aspect: 0.74, fit: 'portrait' }, { marker: [50, 42], frame: '/photo-video/frames/t122.jpg' }),
  slot(28, 'rooms-2', '나란히 · 왼쪽', '세로 인물 추천', { aspect: 0.75, fit: 'portrait' }, { marker: [32, 48], frame: '/photo-video/frames/t122.jpg' }),
  slot(29, 'rooms-2', '나란히 · 오른쪽', '세로 인물 추천', { aspect: 0.75, fit: 'portrait' }, { marker: [68, 48], frame: '/photo-video/frames/t122.jpg' }),
]

function slot(number, scene, label, hint, shape, extra) {
  return { number, scene, label, hint, aspect: shape.aspect, fit: shape.fit, ...extra }
}

export function sceneIndex(sceneId) {
  return photoVideoScenes.findIndex(scene => scene.id === sceneId)
}

export function songById(id) {
  return photoVideoSongs.find(song => song.id === id) || photoVideoSongs[0]
}

export function formatWeddingDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''))
  return match ? match[1] + '.' + match[2] + '.' + match[3] : ''
}

export function reuseConflicts(assignments) {
  const byPhoto = new Map()
  for (const slot of photoVideoSlots) {
    const photoId = assignments[slot.number]
    if (!photoId) continue
    const list = byPhoto.get(photoId) || []
    list.push(slot)
    byPhoto.set(photoId, list)
  }
  const conflicts = []
  for (const [photoId, slots] of byPhoto) {
    for (let i = 0; i < slots.length; i += 1) {
      for (let j = i + 1; j < slots.length; j += 1) {
        const gap = Math.abs(sceneIndex(slots[i].scene) - sceneIndex(slots[j].scene))
        if (gap < 2) conflicts.push({ photoId, a: slots[i].number, b: slots[j].number })
      }
    }
  }
  return conflicts
}

export function nearDuplicateWarnings(photos) {
  const warnings = []
  for (let i = 0; i < photos.length; i += 1) {
    for (let j = i + 1; j < photos.length; j += 1) {
      const left = photos[i]
      const right = photos[j]
      if (!left?.hash || !right?.hash) continue
      if (hamming(left.hash, right.hash) <= 6) warnings.push({ a: left.id, b: right.id })
    }
  }
  return warnings
}

function hamming(a, b) {
  let diff = 0
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i += 1) if (a[i] !== b[i]) diff += 1
  return diff + Math.abs(a.length - b.length)
}

export function autoAssignSlots(photos) {
  const unused = photos.map(photo => photo.id)
  const assignments = {}
  const crops = {}
  const ranked = slot => photos
    .filter(photo => unused.includes(photo.id))
    .map(photo => ({ photo, score: slotScore(slot, photo) }))
    .sort((a, b) => b.score - a.score)

  for (const slot of photoVideoSlots) {
    const choice = ranked(slot)[0]?.photo
    if (!choice) continue
    assignments[slot.number] = choice.id
    crops[slot.number] = defaultCrop(choice)
    const index = unused.indexOf(choice.id)
    if (index >= 0) unused.splice(index, 1)
  }

  for (const slot of photoVideoSlots) {
    if (assignments[slot.number]) continue
    const reuse = photos
      .filter(photo => canReuse(photo.id, slot, assignments))
      .sort((left, right) => slotScore(slot, right) - slotScore(slot, left))[0]
    if (!reuse) continue
    assignments[slot.number] = reuse.id
    crops[slot.number] = defaultCrop(reuse)
  }
  return { assignments, crops, backgrounds: autoBackgrounds(photos, assignments) }
}

function canReuse(photoId, slot, assignments) {
  return photoVideoSlots.every(other => {
    if (assignments[other.number] !== photoId) return true
    return Math.abs(sceneIndex(other.scene) - sceneIndex(slot.scene)) >= 2
  })
}

function slotScore(slot, photo) {
  const aspect = photo.width && photo.height ? photo.width / photo.height : 1
  let score = 0
  if (slot.fit === 'landscape') score += aspect >= 1.15 ? 8 : aspect >= 1 ? 2 : -6
  else if (slot.fit === 'portrait') score += aspect <= 0.9 ? 8 : aspect <= 1.05 ? 3 : -5
  else score += Math.abs(aspect - 1) < 0.25 ? 4 : 1
  if (slot.hero || slot.closeup || slot.hint.includes('얼굴')) score += (photo.faceSize || 0) * 10
  if (photo.faceX != null) score += 2
  if (slot.hero && aspect < 1) score += 3
  return score
}

export function defaultCrop(photo) {
  return {
    focusX: clamp(photo?.faceX ?? 0.5),
    focusY: clamp(photo?.faceY ?? 0.38),
  }
}

export function autoBackgrounds(photos, assignments) {
  const used = new Set(Object.values(assignments))
  const unused = photos.filter(photo => !used.has(photo.id))
  const pool = unused.length ? unused : photos
  return [0, 1, 2, 3].map(index => pool[index % pool.length]?.id).filter(Boolean)
}

function clamp(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0.5
  return Math.min(1, Math.max(0, number))
}

export function buildRenderConfig(order) {
  const song = songById(order.song)
  const date = formatWeddingDate(order.date)
  const badge = order.groom + ' ♥ ' + order.bride + '\n' + date
  const photoFile = id => order.photoFiles[id]
  const cropOf = number => order.crops[number] || { focusX: 0.5, focusY: 0.38 }
  const slotPhoto = number => photoFile(order.assignments[number])

  const photos1 = [1, 2, 3, 4].map((number, index) => ({
    file: slotPhoto(number),
    mode: 'portrait_feathered',
    badge: index === 0 ? badge : ['Our Story', 'Timeless', 'Pure Love'][index - 1],
    crop: cropOf(number),
    slot: number,
  }))
  const polaroids = [0, 1, 2, 3].map(index => {
    const main = 5 + index * 2
    const small = main + 1
    return {
      file: slotPhoto(main),
      secondary: slotPhoto(small),
      background: photoFile(order.backgrounds[index]),
      caption_kr: order.captions[index].kr,
      caption_en: order.captions[index].en,
      crop: cropOf(main),
      secondaryCrop: cropOf(small),
      slots: [main, small],
    }
  })
  const photos2Modes = [
    { number: 18, mode: 'portrait_feathered', badge },
    { number: 19, mode: 'portrait_feathered', badge: 'Radiant' },
    { number: 20, mode: 'fullbleed_crop', badge: '' },
    { number: 21, mode: 'portrait_feathered', badge: 'My Love' },
  ]

  return {
    contract: 'movieday.photo-ceremony.v1',
    product: photoVideoProduct,
    orderId: order.id,
    number: order.number,
    groom: order.groom,
    bride: order.bride,
    groom_en: order.groom,
    bride_en: order.bride,
    date,
    song: song.id,
    music_file: song.file,
    music_license: song.credit,
    captions: order.captions,
    photos: order.photos,
    slots: photoVideoSlots.map(slot => ({
      slot: slot.number,
      scene: slot.scene,
      photoId: order.assignments[slot.number],
      file: slotPhoto(slot.number),
      crop: cropOf(slot.number),
      aspect: slot.aspect,
    })),
    polaroidBackgrounds: order.backgrounds.map((photoId, index) => ({
      shot: index + 1,
      photoId,
      file: photoFile(photoId),
    })),
    engine: {
      groom: order.groom,
      bride: order.bride,
      groom_en: order.groom,
      bride_en: order.bride,
      date,
      input_dir: 'INPUT_DIR',
      music_path: 'MUSIC_PATH',
      music_license: song.credit,
      pacing: { bpm_hint: 99.4, xfade_sec: 0.6, audio_fade_in: 1.5, audio_fade_out: 3.5 },
      chapters: {
        photos_1: photos1,
        polaroids,
        interior_1: [
          room('room_chair_single.jpg', [13], order, cropOf),
          room('room_console_landscape.jpg', [14], order, cropOf),
          room('room_brick_dual.jpg', [15, 16], order, cropOf),
          room('room_tulle_tilted.jpg', [17], order, cropOf),
        ],
        photos_2: photos2Modes.map(item => ({
          file: slotPhoto(item.number),
          mode: item.mode,
          badge: item.badge,
          crop: cropOf(item.number),
          slot: item.number,
        })),
        interior_2: [
          room('room_gallery_triple.jpg', [22, 23, 24], order, cropOf),
          room('room_table_dual.jpg', [25, 26], order, cropOf),
          room('room_hero_upright.jpg', [27], order, cropOf),
          { kind: 'diptych', photos: [slotPhoto(28), slotPhoto(29)], crops: [cropOf(28), cropOf(29)], zoom: [1, 1.09], pan: [-0.02, 0.02] },
        ],
      },
    },
  }
}

function room(name, numbers, order, cropOf) {
  return {
    kind: 'room',
    room: name,
    photos: numbers.map(number => order.photoFiles[order.assignments[number]]),
    crops: numbers.map(number => cropOf(number)),
    zoom: [1.02, 1.12],
    pan: [-0.02, 0.02],
  }
}

export const photoVideoStatusLabel = {
  queued: '대기',
  rendering: '제작 중',
  completed: '완성',
  failed: '오류',
}
