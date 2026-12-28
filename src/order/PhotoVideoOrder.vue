<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import BusinessFooter from './BusinessFooter.vue'
import ContactBlock from './ContactBlock.vue'
import {
  autoAssignSlots, autoBackgrounds, defaultCrop, defaultPolaroidCaptions, nearDuplicateWarnings,
  photoVideoMaxPhotos, photoVideoMinPhotos, photoVideoScenes, photoVideoSlots, photoVideoSongs,
  reuseConflicts,
} from '../photo-video.js'
import './order.css'
import './photo-video.css'

const step = ref(1)
const info = ref(null)
const error = ref('')
const sending = ref(false)
const photos = ref([])
const assignments = reactive({})
const crops = reactive({})
const backgrounds = ref([])
const activeSlot = ref(1)
const swapFrom = ref(0)
const captions = reactive(defaultPolaroidCaptions.map(item => ({ ...item })))
const song = ref('dreamer')
const previewSong = ref('')
const form = reactive({ groom: '', bride: '', date: '', ordererName: '', phone: '', email: '' })
const urls = []
let audio

const closed = computed(() => info.value && info.value.remainingToday <= 0)
const active = computed(() => photoVideoSlots.find(slot => slot.number === activeSlot.value) || photoVideoSlots[0])
const activePhoto = computed(() => photos.value.find(photo => photo.id === assignments[active.value.number]) || null)
const conflicts = computed(() => reuseConflicts(assignments))
const duplicates = computed(() => nearDuplicateWarnings(photos.value))
const filled = computed(() => photoVideoSlots.every(slot => assignments[slot.number]))
const reviewStrip = computed(() => {
  const items = []
  for (const slot of photoVideoSlots) {
    items.push({ key: 's' + slot.number, label: String(slot.number), photo: photoById(assignments[slot.number]), crop: crops[slot.number] })
    if (slot.number === 6 || slot.number === 8 || slot.number === 10 || slot.number === 12) {
      const shot = slot.shot
      items.push({ key: 'b' + shot, label: '배경', photo: photoById(backgrounds.value[shot - 1]), crop: { focusX: 0.5, focusY: 0.4 }, background: true })
    }
  }
  return items
})

onMounted(async () => {
  document.title = '포토 식전영상 테스트 | 무비데이'
  try {
    const response = await fetch('/api/photo-video/info')
    if (response.ok) info.value = await response.json()
  } catch {
    info.value = null
  }
})
onUnmounted(() => {
  for (const url of urls) URL.revokeObjectURL(url)
  audio?.pause()
})

function photoById(id) {
  return photos.value.find(photo => photo.id === id) || null
}

function slotsOf(sceneId) {
  return photoVideoSlots.filter(slot => slot.scene === sceneId)
}

async function onPhotos(event) {
  error.value = ''
  const files = Array.from(event.target.files || [])
  const next = []
  for (const file of files.slice(0, photoVideoMaxPhotos)) {
    try {
      next.push(await readPhoto(file, next.length))
    } catch (cause) {
      error.value = cause.message
    }
  }
  for (const photo of photos.value) URL.revokeObjectURL(photo.url)
  photos.value = next
  for (const key of Object.keys(assignments)) delete assignments[key]
  for (const key of Object.keys(crops)) delete crops[key]
  backgrounds.value = []
}

async function readPhoto(file, index) {
  const heic = /heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(file.name)
  const allowed = /^(image\/jpeg|image\/png|image\/webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name) || heic
  if (!allowed) throw new Error('JPEG, PNG, WebP 사진을 올려 주세요. HEIC는 휴대폰에서 바로 열릴 때만 사용할 수 있습니다.')
  if (file.size > 20 * 1024 * 1024) throw new Error('사진이 너무 큽니다. 한 장에 20MB 이하로 올려 주세요.')
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error(heic ? '이 브라우저는 HEIC를 열지 못했습니다. JPEG로 바꿔 올려 주세요.' : '사진을 열 수 없어요.')
  }
  const face = await detectFace(bitmap)
  const hash = photoHash(bitmap)
  const prepared = await compress(bitmap, file)
  bitmap.close?.()
  const url = URL.createObjectURL(prepared.file)
  urls.push(url)
  return {
    id: 'p' + index + '-' + Math.random().toString(16).slice(2, 8),
    file: prepared.file,
    url,
    name: file.name,
    width: prepared.width,
    height: prepared.height,
    faceX: face.x,
    faceY: face.y,
    faceSize: face.size,
    hash,
  }
}

async function detectFace(bitmap) {
  if (window.FaceDetector) {
    try {
      const faces = await new window.FaceDetector({ fastMode: true, maxDetectedFaces: 4 }).detect(bitmap)
      if (faces.length) {
        const box = faces.sort((a, b) => b.boundingBox.width * b.boundingBox.height - a.boundingBox.width * a.boundingBox.height)[0].boundingBox
        return {
          x: (box.x + box.width / 2) / bitmap.width,
          y: (box.y + box.height / 2) / bitmap.height,
          size: (box.width * box.height) / (bitmap.width * bitmap.height),
        }
      }
    } catch {
      // Fall through to the upper-center estimate used for wedding portraits.
    }
  }
  return { x: 0.5, y: 0.36, size: 0 }
}

function photoHash(bitmap) {
  const canvas = document.createElement('canvas')
  canvas.width = 8
  canvas.height = 8
  const context = canvas.getContext('2d')
  context.drawImage(bitmap, 0, 0, 8, 8)
  const data = context.getImageData(0, 0, 8, 8).data
  const values = []
  for (let i = 0; i < data.length; i += 4) values.push((data[i] + data[i + 1] + data[i + 2]) / 3)
  const average = values.reduce((sum, value) => sum + value, 0) / values.length
  return values.map(value => value >= average ? '1' : '0').join('')
}

async function compress(bitmap, file) {
  const maxEdge = 1920
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  if (scale === 1 && file.size <= 1.2 * 1024 * 1024 && /image\/(jpeg|png|webp)/.test(file.type)) {
    return { file, width: bitmap.width, height: bitmap.height }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height)
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.84))
  return { file: new File([blob || file], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }), width, height }
}

function placeAutomatically() {
  const placed = autoAssignSlots(photos.value)
  for (const slot of photoVideoSlots) {
    assignments[slot.number] = placed.assignments[slot.number]
    crops[slot.number] = placed.crops[slot.number] || defaultCrop(photoById(placed.assignments[slot.number]))
  }
  backgrounds.value = placed.backgrounds
  activeSlot.value = 1
}

function chooseSlot(number) {
  if (swapFrom.value && swapFrom.value !== number) {
    const left = assignments[swapFrom.value]
    assignments[swapFrom.value] = assignments[number]
    assignments[number] = left
    const leftCrop = crops[swapFrom.value]
    crops[swapFrom.value] = crops[number]
    crops[number] = leftCrop
    swapFrom.value = 0
  }
  activeSlot.value = number
  requestAnimationFrame(() => document.getElementById('crop-panel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
}

function assignPhoto(photoId) {
  assignments[activeSlot.value] = photoId
  crops[activeSlot.value] = defaultCrop(photoById(photoId))
  backgrounds.value = autoBackgrounds(photos.value, assignments)
}

function startSwap() {
  swapFrom.value = activeSlot.value
}

function onCropPointer(event) {
  const photo = activePhoto.value
  if (!photo) return
  const box = event.currentTarget.getBoundingClientRect()
  let lastX = event.clientX
  let lastY = event.clientY
  const move = pointer => {
    const current = crops[activeSlot.value] || defaultCrop(photo)
    crops[activeSlot.value] = {
      focusX: clamp(current.focusX - (pointer.clientX - lastX) / box.width),
      focusY: clamp(current.focusY - (pointer.clientY - lastY) / box.height),
    }
    lastX = pointer.clientX
    lastY = pointer.clientY
  }
  const stop = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
}

function clamp(value) {
  return Math.min(1, Math.max(0, value))
}

function cropStyle(photo, crop) {
  if (!photo) return {}
  const focus = crop || defaultCrop(photo)
  return { objectPosition: (focus.focusX * 100) + '% ' + (focus.focusY * 100) + '%' }
}

function playSong(item) {
  if (previewSong.value === item.id) {
    audio?.pause()
    previewSong.value = ''
    return
  }
  audio?.pause()
  audio = new Audio(item.preview)
  audio.play().catch(() => {})
  previewSong.value = item.id
  song.value = item.id
}

function nextFromInfo() {
  error.value = ''
  if (!form.groom || !form.bride || !form.date || !form.ordererName || !form.phone || !form.email) {
    error.value = '신랑·신부 이름, 예식일, 주문자 이름, 휴대폰, 이메일을 모두 입력해 주세요.'
    return
  }
  step.value = 2
}

function nextFromPhotos() {
  error.value = ''
  if (photos.value.length < photoVideoMinPhotos) {
    error.value = '사진을 15장 이상 올려 주세요. 30–40장을 권장합니다.'
    return
  }
  if (!filled.value) placeAutomatically()
  step.value = 3
}

function nextFromSlots() {
  error.value = ''
  if (!filled.value) {
    error.value = '29개 칸을 모두 채워 주세요. 자동 배치를 먼저 눌러도 됩니다.'
    return
  }
  if (conflicts.value.length) {
    error.value = '같은 사진은 같은 장면이나 바로 다음 장면에 다시 넣을 수 없습니다.'
    return
  }
  step.value = 4
}

async function submit() {
  if (sending.value || closed.value) return
  sending.value = true
  error.value = ''
  try {
    const payload = new FormData()
    payload.set('details', JSON.stringify({
      ...form,
      song: song.value,
      captions,
      assignments,
      crops,
      backgrounds: backgrounds.value,
      photos: photos.value.map(photo => ({ id: photo.id, width: photo.width, height: photo.height })),
    }))
    for (const photo of photos.value) payload.append('photos', photo.file, photo.file.name)
    const response = await fetch('/api/photo-video/orders', { method: 'POST', body: payload })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '신청을 저장하지 못했습니다.')
    location.assign(body.statusPath)
  } catch (cause) {
    error.value = cause instanceof TypeError ? '신청을 저장하지 못했습니다. 연결을 확인해 주세요.' : cause.message
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div class="order-page photo-page">
    <div class="order-wrap photo-wrap">
      <header>
        <a href="/">무비데이</a>
        <nav class="order-nav">
          <a href="/order/lookup">주문 찾기</a>
        </nav>
      </header>
      <p class="product-tag test">테스트</p>
      <h1>포토 식전영상</h1>
      <p class="order-lead">약 2분 40초, 1080p. 테스트 기간에는 무료이며 결제 단계가 없습니다. 요청 후 약 20–40분이 걸립니다.</p>
      <ol class="photo-steps" aria-label="신청 단계">
        <li :class="{ current: step === 1, done: step > 1 }">기본 정보</li>
        <li :class="{ current: step === 2, done: step > 2 }">사진</li>
        <li :class="{ current: step === 3, done: step > 3 }">장면 배치</li>
        <li :class="{ current: step === 4, done: step > 4 }">문구·음악</li>
        <li :class="{ current: step === 5 }">확인</li>
      </ol>
      <p v-if="closed" class="order-error">오늘은 테스트 신청이 마감되었습니다. 내일 다시 신청해 주세요.</p>
      <p v-if="error" class="order-error" role="alert">{{ error }}</p>

      <section v-if="step === 1" class="photo-panel">
        <h2>기본 정보</h2>
        <div class="order-grid">
          <label>신랑 이름<input v-model.trim="form.groom" maxlength="40" autocomplete="off"></label>
          <label>신부 이름<input v-model.trim="form.bride" maxlength="40" autocomplete="off"></label>
          <label>예식일<input v-model="form.date" type="date"></label>
          <label>주문자 이름<input v-model.trim="form.ordererName" maxlength="40" autocomplete="name"></label>
          <label>휴대폰 번호<input v-model.trim="form.phone" maxlength="30" autocomplete="tel" placeholder="010-0000-0000"></label>
          <label>이메일<input v-model.trim="form.email" maxlength="120" autocomplete="email"></label>
        </div>
        <p class="order-note">나중에 주문자 이름과 휴대폰 번호로 진행 화면을 다시 찾을 수 있습니다.</p>
        <button class="order-submit" type="button" @click="nextFromInfo">사진 올리기로</button>
      </section>

      <section v-else-if="step === 2" class="photo-panel">
        <h2>사진 올리기</h2>
        <p class="order-note">최소 15장, 권장 30–40장입니다. 세로와 가로 사진을 함께 올려 주세요. JPEG, PNG, WebP를 받으며 HEIC는 기기에서 열릴 때만 변환합니다.</p>
        <label class="photo-upload">사진 선택
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" multiple @change="onPhotos">
        </label>
        <p>{{ photos.length }}장 선택됨</p>
        <div class="photo-thumbs">
          <img v-for="photo in photos" :key="photo.id" :src="photo.url" :alt="photo.name">
        </div>
        <div class="photo-nav">
          <button type="button" @click="step = 1">이전</button>
          <button class="order-submit" type="button" @click="nextFromPhotos">장면 배치로</button>
        </div>
      </section>

      <section v-else-if="step === 3" class="photo-panel">
        <h2>장면별 사진 배치</h2>
        <p class="order-note">자동 배치가 사진 비율과 얼굴 위치를 보고 칸을 채웁니다. 칸을 누른 뒤 사진을 고르거나, 두 칸을 바꿀 수 있습니다. 미리보기에서 사진을 끌어 위치를 맞추세요.</p>
        <button class="order-submit" type="button" @click="placeAutomatically">자동 배치</button>
        <p v-if="duplicates.length" class="order-note">비슷해 보이는 사진이 {{ duplicates.length }}쌍 있습니다. 같은 장면이 반복되지 않게 확인해 주세요.</p>
        <p v-if="conflicts.length" class="order-error">가까운 장면에 같은 사진이 있습니다. 칸을 바꿔 주세요.</p>

        <article v-for="scene in photoVideoScenes" :key="scene.id" class="scene-card">
          <header>
            <h3>{{ scene.title }}</h3>
            <span>{{ scene.time }}</span>
          </header>
          <p class="order-note">{{ scene.note }}</p>
          <div class="scene-frames">
            <figure v-for="frame in [...new Set(slotsOf(scene.id).map(slot => slot.frame))]" :key="frame" class="scene-frame">
              <img :src="frame" :alt="scene.title + ' 장면'">
              <button
                v-for="slot in slotsOf(scene.id).filter(item => item.frame === frame)"
                :key="slot.number"
                type="button"
                class="slot-marker"
                :class="{ hero: slot.hero, active: activeSlot === slot.number, swap: swapFrom === slot.number }"
                :style="{ left: slot.marker[0] + '%', top: slot.marker[1] + '%' }"
                @click="chooseSlot(slot.number)"
              >{{ slot.number }}</button>
            </figure>
          </div>
          <div class="slot-list">
            <button
              v-for="slot in slotsOf(scene.id)"
              :key="slot.number"
              type="button"
              class="slot-chip"
              :class="{ hero: slot.hero, active: activeSlot === slot.number }"
              @click="chooseSlot(slot.number)"
            >
              <span>{{ slot.number }}</span>
              <img v-if="photoById(assignments[slot.number])" :src="photoById(assignments[slot.number]).url" alt="">
              <small>{{ slot.hero ? '대표 사진 · 이름과 날짜' : slot.hint }}</small>
            </button>
          </div>
        </article>

        <section class="crop-panel" id="crop-panel" v-if="activePhoto">
          <h3>{{ active.number }}번 · {{ active.label }}</h3>
          <p class="order-note">{{ active.hint }}{{ active.hero ? ' · 이름과 예식일 배지가 올라갑니다.' : '' }}</p>
          <div class="crop-preview" :style="{ aspectRatio: String(active.aspect) }" @pointerdown.prevent="onCropPointer">
            <img :src="activePhoto.url" :alt="active.label" :style="cropStyle(activePhoto, crops[active.number])">
            <span v-if="active.hero" class="hero-badge">{{ form.groom }} ♥ {{ form.bride }}<br>{{ form.date }}</span>
          </div>
          <div class="photo-nav">
            <button type="button" @click="startSwap">{{ swapFrom ? swapFrom + '번과 바꿀 칸을 누르세요' : '다른 칸과 바꾸기' }}</button>
          </div>
          <div class="photo-thumbs pick">
            <button v-for="photo in photos" :key="photo.id" type="button" :aria-pressed="assignments[active.number] === photo.id" @click="assignPhoto(photo.id)">
              <img :src="photo.url" :alt="photo.name">
            </button>
          </div>
        </section>

        <div class="photo-nav">
          <button type="button" @click="step = 2">이전</button>
          <button class="order-submit" type="button" @click="nextFromSlots">문구와 음악으로</button>
        </div>
      </section>

      <section v-else-if="step === 4" class="photo-panel">
        <h2>문구와 음악</h2>
        <div v-for="(caption, index) in captions" :key="index" class="caption-row">
          <label>폴라로이드 {{ index + 1 }} 한글<input v-model.trim="caption.kr" maxlength="40"></label>
          <label>영문<input v-model.trim="caption.en" maxlength="60"></label>
        </div>
        <h3>음악</h3>
        <div class="song-list">
          <label v-for="item in photoVideoSongs" :key="item.id" class="song-card">
            <input v-model="song" type="radio" name="song" :value="item.id">
            <span>
              <strong>{{ item.title }}</strong>
              <small>{{ item.credit }}</small>
            </span>
            <button type="button" @click.prevent="playSong(item)">{{ previewSong === item.id ? '정지' : '미리듣기' }}</button>
          </label>
        </div>
        <p class="order-note">세 곡 모두 Kevin MacLeod의 CC BY 4.0 음원입니다. 영상에 아래 크레딧이 필요합니다.</p>
        <div class="photo-nav">
          <button type="button" @click="step = 3">이전</button>
          <button class="order-submit" type="button" @click="step = 5">최종 확인으로</button>
        </div>
      </section>

      <section v-else class="photo-panel">
        <h2>최종 확인</h2>
        <p>{{ form.groom }} · {{ form.bride }} · {{ form.date }}</p>
        <p class="order-note">영상 순서대로 사진 33장입니다. 배경 4장은 자동으로 채워집니다.</p>
        <div class="review-strip">
          <figure v-for="item in reviewStrip" :key="item.key">
            <img v-if="item.photo" :src="item.photo.url" :alt="item.label" :style="cropStyle(item.photo, item.crop)">
            <figcaption>{{ item.label }}</figcaption>
          </figure>
        </div>
        <p class="order-note">음악 {{ photoVideoSongs.find(item => item.id === song)?.title }}. {{ photoVideoSongs.find(item => item.id === song)?.credit }}</p>
        <div class="photo-nav">
          <button type="button" @click="step = 4">이전</button>
          <button class="order-submit" type="button" :disabled="sending || closed" @click="submit">{{ sending ? '요청 중…' : '제작 요청' }}</button>
        </div>
      </section>

      <ContactBlock />
      <BusinessFooter />
    </div>
  </div>
</template>
