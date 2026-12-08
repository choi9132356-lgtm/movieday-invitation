<script setup>
import { onMounted, ref } from 'vue'
import { accountSides, emptyAccounts } from './accounts.js'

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
const venue = ref({ venue: '', hall: '', address: '', subway: '', bus: '', parking: '', meal: '' })
const accounts = ref(emptyAccounts())
const photos = ref([])
const tabs = [
  { id: 'photos', label: '사진' },
  { id: 'greeting', label: '인사말' },
  { id: 'accounts', label: '계좌' },
  { id: 'venue', label: '오시는 길' },
]

function headers(json) {
  return {
    'x-guestbook-key': props.manageKey,
    ...(json ? { 'content-type': 'application/json' } : {}),
  }
}

onMounted(load)

async function load() {
  error.value = ''
  try {
    const response = await fetch('/api/invitations/' + props.invitationId + '/edit', { headers: headers(false) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '수정 화면을 열 수 없습니다.')
    greeting.value = body.greeting || ''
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

async function save() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    let response
    if (tab.value === 'photos') {
      const body = new FormData()
      body.set('order', JSON.stringify(photos.value.filter(photo => photo.id).map(photo => photo.id)))
      for (const photo of photos.value) if (photo.file) body.append('photos', photo.file, photo.name)
      response = await fetch('/api/invitations/' + props.invitationId + '/edit/photos', {
        method: 'POST', headers: headers(false), body,
      })
    } else if (tab.value === 'greeting') {
      response = await fetch('/api/invitations/' + props.invitationId + '/edit/greeting', {
        method: 'PUT', headers: headers(true), body: JSON.stringify({ greeting: greeting.value }),
      })
    } else if (tab.value === 'accounts') {
      response = await fetch('/api/invitations/' + props.invitationId + '/edit/accounts', {
        method: 'PUT', headers: headers(true), body: JSON.stringify({ accounts: accounts.value }),
      })
    } else {
      response = await fetch('/api/invitations/' + props.invitationId + '/edit/venue', {
        method: 'PUT', headers: headers(true), body: JSON.stringify(venue.value),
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
        <p class="couple-edit-note">표지, 캐릭터, 영상은 무비데이가 만든 것이라 여기서 바꿀 수 없어요. 이름과 예식 일시, 주소의 웹 주소도 그대로입니다.</p>
        <div class="couple-edit-tabs" role="tablist">
          <button v-for="item in tabs" :key="item.id" type="button" role="tab" :aria-selected="tab === item.id" :class="{ on: tab === item.id }" @click="tab = item.id; confirming = false">{{ item.label }}</button>
        </div>
        <p v-if="error" class="couple-edit-error" role="alert">{{ error }}</p>
        <p v-else-if="!loaded">불러오는 중이에요.</p>
        <div v-else>
          <section v-if="tab === 'photos'">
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
            <label>예식장<input v-model.trim="venue.venue" maxlength="100" required></label>
            <label>홀 · 층<input v-model.trim="venue.hall" maxlength="100"></label>
            <label>주소<input v-model.trim="venue.address" maxlength="200" required></label>
            <label>지하철<textarea v-model="venue.subway" rows="2" maxlength="300"></textarea></label>
            <label>버스<textarea v-model="venue.bus" rows="2" maxlength="300"></textarea></label>
            <label>주차<textarea v-model="venue.parking" rows="2" maxlength="500"></textarea></label>
            <label>식사<textarea v-model="venue.meal" rows="2" maxlength="500"></textarea></label>
          </section>
          <div class="couple-edit-actions">
            <p v-if="confirming">이 내용을 청첩장에 반영할까요?</p>
            <button v-if="!confirming" type="button" class="couple-edit-save" :disabled="busy" @click="askSave">저장</button>
            <template v-else>
              <button type="button" class="couple-edit-save" :disabled="busy" @click="save">{{ busy ? '저장 중…' : '반영하기' }}</button>
              <button type="button" :disabled="busy" @click="confirming = false">취소</button>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
