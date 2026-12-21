<script setup>
import { computed, onMounted, ref } from 'vue'
import { accountSides, emptyAccounts } from './accounts.js'
import { animationEditLockedNotice, profileFormFromStored } from './order-shared.js'

const props = defineProps({
  invitationId: { type: String, required: true },
  manageKey: { type: String, required: true },
})
const emit = defineEmits(['saved'])

const open = ref(false)
const tab = ref('photos')
const loaded = ref(false)
const error = ref('')
const busy = ref(false)
const confirming = ref(false)
const greeting = ref('')
const locked = ref(false)
const identity = ref({
  groom: '', bride: '', date: '', time: '',
  profiles: { groom: profileFormFromStored(), bride: profileFormFromStored() },
})
const venue = ref({ venue: '', hall: '', address: '', subway: '', bus: '', parking: '', meal: '' })
const accounts = ref(emptyAccounts())
const photos = ref([])
const basePhotos = ref({ groom: [], bride: [] })
const tabs = [
  { id: 'photos', label: '사진' },
  { id: 'info', label: '기본 정보' },
  { id: 'greeting', label: '인사말' },
  { id: 'accounts', label: '계좌' },
  { id: 'venue', label: '오시는 길' },
]
const people = [
  { key: 'groom', label: '신랑' },
  { key: 'bride', label: '신부' },
]
const lockNotice = computed(() => animationEditLockedNotice)

function headers(json) {
  return {
    'x-guestbook-key': props.manageKey,
    ...(json ? { 'content-type': 'application/json' } : {}),
  }
}

onMounted(load)

async function previewSrc(url) {
  if (!url) return ''
  if (url.startsWith('/api/media/')) return url
  const response = await fetch(url, { headers: headers(false) })
  if (!response.ok) return ''
  return URL.createObjectURL(await response.blob())
}

async function load() {
  error.value = ''
  try {
    const response = await fetch('/api/invitations/' + props.invitationId + '/edit', { headers: headers(false) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '수정 화면을 열 수 없습니다.')
    greeting.value = body.greeting || ''
    locked.value = Boolean(body.animationLocked)
    identity.value = {
      groom: body.groom || '',
      bride: body.bride || '',
      date: body.date || '',
      time: body.time || '',
      profiles: {
        groom: profileFormFromStored(body.profiles?.groom),
        bride: profileFormFromStored(body.profiles?.bride),
      },
    }
    venue.value = {
      venue: body.venue || '', hall: body.hall || '', address: body.address || '',
      subway: body.subway || '', bus: body.bus || '', parking: body.parking || '', meal: body.meal || '',
    }
    accounts.value = { ...emptyAccounts(), ...(body.accounts || {}) }
    photos.value = (body.photos || []).map(photo => ({
      id: photo.id,
      name: photo.name,
      src: '/api/media/' + photo.id,
    }))
    const nextFaces = { groom: [], bride: [] }
    for (const side of ['groom', 'bride']) {
      const files = body.basePhotos?.[side] || []
      if (files.length) {
        for (const file of files) {
          nextFaces[side].push({ name: file.name, src: await previewSrc(file.src) })
        }
      } else if (body.portraits?.[side]) {
        nextFaces[side].push({ name: side === 'groom' ? '신랑 기본사진' : '신부 기본사진', src: body.portraits[side] })
      }
    }
    basePhotos.value = nextFaces
    loaded.value = true
  } catch (cause) {
    error.value = cause.message
  }
}

function move(index, direction) {
  const next = index + direction
  if (next < 0 || next >= photos.value.length) return
  const list = photos.value.slice()
  const [item] = list.splice(index, 1)
  list.splice(next, 0, item)
  photos.value = list
}

function removePhoto(index) {
  const item = photos.value[index]
  if (item?.src?.startsWith('blob:')) URL.revokeObjectURL(item.src)
  photos.value = photos.value.filter((_, itemIndex) => itemIndex !== index)
}

async function prepareImage(file) {
  const allowed = /^(image\/jpeg|image\/png|image\/webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)
  if (!allowed) throw new Error('JPEG, PNG, WebP 사진만 올릴 수 있어요.')
  if (file.size > 20 * 1024 * 1024) throw new Error('사진이 너무 큽니다. 한 장에 20MB 이하로 올려 주세요.')
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('사진을 열 수 없어요. JPEG, PNG, WebP로 다시 올려 주세요.')
  }
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!blob) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } finally {
    bitmap.close?.()
  }
}

async function addPhotos(event) {
  error.value = ''
  const files = Array.from(event.target.files || [])
  event.target.value = ''
  if (photos.value.length + files.length > 20) {
    error.value = '사진은 최대 20장까지입니다.'
    return
  }
  try {
    for (const file of files) {
      const image = await prepareImage(file)
      photos.value.push({ id: '', name: image.name, src: URL.createObjectURL(image), file: image })
    }
  } catch (cause) {
    error.value = cause.message
  }
}

function askSave() {
  error.value = ''
  confirming.value = true
}

function lockedPayload() {
  return {
    groom: identity.value.groom,
    bride: identity.value.bride,
    date: identity.value.date,
    time: identity.value.time,
    venue: venue.value.venue,
    hall: venue.value.hall,
    profiles: identity.value.profiles,
  }
}

async function save() {
  if (busy.value) return
  if (tab.value === 'info') {
    confirming.value = false
    return
  }
  busy.value = true
  error.value = ''
  try {
    let response
    if (tab.value === 'photos') {
      const body = new FormData()
      body.set('order', JSON.stringify(photos.value.filter(photo => photo.id).map(photo => photo.id)))
      for (const photo of photos.value) if (photo.file) body.append('photos', photo.file, photo.name)
      if (locked.value) body.set('details', JSON.stringify(lockedPayload()))
      response = await fetch('/api/invitations/' + props.invitationId + '/edit/photos', {
        method: 'POST', headers: headers(false), body,
      })
    } else if (tab.value === 'greeting') {
      response = await fetch('/api/invitations/' + props.invitationId + '/edit/greeting', {
        method: 'PUT', headers: headers(true),
        body: JSON.stringify({ greeting: greeting.value, ...(locked.value ? lockedPayload() : {}) }),
      })
    } else if (tab.value === 'accounts') {
      response = await fetch('/api/invitations/' + props.invitationId + '/edit/accounts', {
        method: 'PUT', headers: headers(true),
        body: JSON.stringify({ accounts: accounts.value, ...(locked.value ? lockedPayload() : {}) }),
      })
    } else {
      response = await fetch('/api/invitations/' + props.invitationId + '/edit/venue', {
        method: 'PUT', headers: headers(true),
        body: JSON.stringify({ ...venue.value, ...(locked.value ? lockedPayload() : {}) }),
      })
    }
    const result = await response.json().catch(() => null)
    if (!response.ok) throw new Error(result?.error || '저장하지 못했습니다.')
    confirming.value = false
    await load()
    emit('saved', '청첩장에 반영했습니다.')
  } catch (cause) {
    error.value = cause.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="couple-edit">
    <button class="couple-edit-open" type="button" @click="open = true">청첩장 수정</button>
    <div v-if="open" class="couple-edit-sheet" role="dialog" aria-labelledby="couple-edit-title">
      <div class="couple-edit-panel">
        <header>
          <h2 id="couple-edit-title">청첩장 수정</h2>
          <button type="button" @click="open = false; confirming = false">닫기</button>
        </header>
        <p v-if="locked" class="couple-edit-lock" role="status">{{ lockNotice }}</p>
        <p v-else class="couple-edit-note">애니메이션이 만들어지기 전에는 예식장 이름을 고칠 수 있습니다. 갤러리 사진, 인사말, 계좌, 주소와 오시는 길 안내는 그대로 수정할 수 있습니다.</p>
        <div class="couple-edit-tabs" role="tablist">
          <button v-for="item in tabs" :key="item.id" type="button" role="tab" :aria-selected="tab === item.id" :class="{ on: tab === item.id }" @click="tab = item.id; confirming = false">{{ item.label }}</button>
        </div>
        <p v-if="error" class="couple-edit-error" role="alert">{{ error }}</p>
        <p v-else-if="!loaded">불러오는 중이에요.</p>
        <div v-else>
          <section v-if="tab === 'photos'">
            <div class="couple-edit-locked-photos">
              <p class="couple-edit-caption">신랑·신부 기본사진 <span v-if="locked" class="couple-edit-badge">잠금</span></p>
              <p class="couple-edit-note">기본사진은 애니메이션 제작에 쓰이며, 갤러리 사진과 다릅니다.</p>
              <div class="couple-edit-faces">
                <figure v-for="person in people" :key="person.key">
                  <figcaption>{{ person.label }}</figcaption>
                  <img v-for="photo in basePhotos[person.key]" :key="photo.src" :src="photo.src" :alt="person.label + ' 기본사진'">
                  <p v-if="!basePhotos[person.key].length" class="couple-edit-note">등록된 기본사진이 없습니다.</p>
                </figure>
              </div>
            </div>
            <p class="couple-edit-caption">갤러리 사진</p>
            <p v-if="!photos.length">아직 사진이 없어요. 아래에서 추가할 수 있어요.</p>
            <ol class="couple-edit-photos">
              <li v-for="(photo, index) in photos" :key="photo.src">
                <img :src="photo.src" alt="">
                <span>{{ index + 1 }}</span>
                <button type="button" :disabled="index === 0" @click="move(index, -1)">위로</button>
                <button type="button" :disabled="index === photos.length - 1" @click="move(index, 1)">아래로</button>
                <button type="button" @click="removePhoto(index)">삭제</button>
              </li>
            </ol>
            <label class="couple-edit-file">사진 추가 (최대 20장, JPEG·PNG·WebP)
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple @change="addPhotos">
            </label>
          </section>
          <section v-else-if="tab === 'info'" class="couple-edit-info">
            <p class="couple-edit-caption">신랑·신부 이름, 예식일, 예식장소, 특징 <span v-if="locked" class="couple-edit-badge">잠금</span></p>
            <label>신랑 이름<input :value="identity.groom" readonly maxlength="40"></label>
            <label>신부 이름<input :value="identity.bride" readonly maxlength="40"></label>
            <label>예식 날짜<input :value="identity.date" type="date" readonly></label>
            <label>예식 시간<input :value="identity.time" type="time" readonly></label>
            <label>예식장<input :value="venue.venue" readonly maxlength="100"></label>
            <label>홀 · 층<input :value="venue.hall" readonly maxlength="100"></label>
            <fieldset v-for="person in people" :key="person.key">
              <legend>{{ person.label }} 특징</legend>
              <label>직업<input :value="identity.profiles[person.key].job" readonly maxlength="15"></label>
              <label v-for="index in 3" :key="index">취미 {{ index }}
                <input :value="identity.profiles[person.key].hobbies[index - 1]" readonly maxlength="12">
              </label>
              <label>성격·특징
                <textarea :value="identity.profiles[person.key].traits" rows="3" readonly></textarea>
              </label>
            </fieldset>
          </section>
          <section v-else-if="tab === 'greeting'">
            <label>인사말
              <textarea v-model="greeting" rows="8" maxlength="1000"></textarea>
            </label>
          </section>
          <section v-else-if="tab === 'accounts'" class="couple-edit-accounts">
            <fieldset v-for="side in accountSides" :key="side.key">
              <legend>{{ side.label }}</legend>
              <label>은행<input v-model.trim="accounts[side.key].bank" maxlength="40"></label>
              <label>예금주<input v-model.trim="accounts[side.key].holder" maxlength="40"></label>
              <label>계좌번호<input v-model.trim="accounts[side.key].number" maxlength="60" inputmode="numeric"></label>
            </fieldset>
            <p>계좌번호를 비우면 그 항목은 청첩장에서 빠집니다.</p>
          </section>
          <section v-else class="couple-edit-venue">
            <label>
              <span>예식장 <span v-if="locked" class="couple-edit-badge">잠금</span></span>
              <input v-model.trim="venue.venue" maxlength="100" required :readonly="locked">
            </label>
            <label>
              <span>홀 · 층 <span v-if="locked" class="couple-edit-badge">잠금</span></span>
              <input v-model.trim="venue.hall" maxlength="100" :readonly="locked">
            </label>
            <label>주소<input v-model.trim="venue.address" maxlength="200" required></label>
            <label>지하철<textarea v-model="venue.subway" rows="2" maxlength="300"></textarea></label>
            <label>버스<textarea v-model="venue.bus" rows="2" maxlength="300"></textarea></label>
            <label>주차<textarea v-model="venue.parking" rows="2" maxlength="500"></textarea></label>
            <label>식사<textarea v-model="venue.meal" rows="2" maxlength="500"></textarea></label>
          </section>
          <div class="couple-edit-actions">
            <p v-if="tab === 'info'">기본 정보는 애니메이션 제작에 반영되어 여기서 저장하지 않습니다.</p>
            <template v-else>
              <p v-if="confirming">이 내용을 청첩장에 반영할까요?</p>
              <button v-if="!confirming" type="button" class="couple-edit-save" :disabled="busy" @click="askSave">저장</button>
              <template v-else>
                <button type="button" class="couple-edit-save" :disabled="busy" @click="save">{{ busy ? '저장 중…' : '반영하기' }}</button>
                <button type="button" :disabled="busy" @click="confirming = false">취소</button>
              </template>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
