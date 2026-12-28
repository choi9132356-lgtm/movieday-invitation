<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import Invitation from '../App.vue'
import PhotoPosition from './PhotoPosition.vue'
import { bytesPerMiB, uploadLimitMiB } from '../upload-limit.js'
import { compileProfile, emptyProfileForm, invitationThemes, profileFormFromStored } from '../order-shared.js'
import { accountSides, emptyAccounts } from '../accounts.js'
import { invitationFromDraft } from '../invitations.js'
import { invitationUrl } from '../invitation-url.js'
import { deleteLocalDraft, readDrafts, saveDraft } from './drafts.js'
import './admin.css'

const singleMedia = ['video', 'videoPoster', 'cover', 'ending', 'mapPin', 'groomPortrait', 'bridePortrait',
  'groomProfileVideo', 'brideProfileVideo', 'groomProfileImage', 'brideProfileImage']

function emptyDraft() {
  return { id: crypto.randomUUID(), theme: 'storybook', groom: '', bride: '', date: '', time: '', venue: '',
    hall: '', address: '', greeting: '', subway: '', bus: '', parking: '', meal: '',
    accounts: emptyAccounts(),
    profiles: { groom: emptyProfileForm(), bride: emptyProfileForm() },
    photos: [], photoPositions: [],
    ...Object.fromEntries(singleMedia.map(key => [key, null])) }
}

const draft = ref(emptyDraft())
const attachmentBytes = computed(() => [...draft.value.photos, ...singleMedia.map(key => draft.value[key])]
  .reduce((total, file) => total + (file instanceof File ? file.size : 0), 0))
const attachmentSize = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 })
const drafts = shallowRef([])
const preview = shallowRef(null)
const dialog = ref()
const form = ref()
const message = ref('')
const saveStatus = ref('')
const saving = ref(false)
const deleting = ref(false)
const deleteStatus = ref('')
const allOpen = ref(false)
const profileSection = ref()

function syncSections() {
  allOpen.value = !form.value?.querySelector('.edit-section:not([open])')
}

function toggleSections() {
  const expand = !allOpen.value
  for (const section of form.value.querySelectorAll('.edit-section')) section.open = expand
  syncSections()
}

function validateEditor() {
  const invalid = form.value.querySelector('input:invalid, textarea:invalid, select:invalid')
  if (!invalid) return true
  const section = invalid.closest('.edit-section')
  if (section) section.open = true
  invalid.scrollIntoView({ block: 'center' })
  invalid.reportValidity()
  return false
}
const busy = computed(() => saving.value || deleting.value)
const savedDraft = computed(() => drafts.value.find(item => item.id === draft.value.id))
const localDraftIds = new Set()
const loading = ref(true)
const serverReady = ref(false)
const publicLink = ref('')
const managerLink = ref('')
const urls = []
const sheetBusy = ref(false)
const sheetMessage = ref('')

onMounted(async () => {
  document.title = '청첩장 관리 | 무비데이'
  try {
    const response = await fetch('/api/admin/drafts')
    if (!response.ok && !(import.meta.env.DEV && response.status === 503)) {
      throw new Error('서버 초안을 불러오지 못했습니다.')
    }
    const serverDrafts = response.ok ? await response.json() : []
    serverReady.value = response.ok
    const localDrafts = await readDrafts().catch(() => [])
    for (const item of localDrafts) localDraftIds.add(item.id)
    drafts.value = [...serverDrafts, ...localDrafts.filter(item => !serverDrafts.some(remote => remote.id === item.id))]
    const requested = new URLSearchParams(location.search).get('draft')
    const requestedDraft = requested && drafts.value.find(item => item.id === requested)
    if (requestedDraft) openDraft(requestedDraft)
    else if (drafts.value.length) openDraft(drafts.value[0])
  } catch {
    message.value = '초안을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.'
  } finally {
    loading.value = false
  }
})
onUnmounted(clearPreview)

function openDraft(record = emptyDraft()) {
  const accounts = emptyAccounts()
  for (const { key } of accountSides) Object.assign(accounts[key], record.accounts?.[key])
  draft.value = { ...emptyDraft(), ...record, theme: record.theme === 'theater' || record.theme === 'popup' ? record.theme : 'storybook', accounts,
    profiles: { groom: profileFormFromStored(record.profiles?.groom), bride: profileFormFromStored(record.profiles?.bride) },
    photos: [...(record.photos || [])],
    photoPositions: (record.photos || []).map((_, index) => record.photoPositions?.[index] ?? [50, 50]) }
  deleteStatus.value = ''
  managerLink.value = ''
  message.value = ''
  saveStatus.value = ''
  publicLink.value = record.published ? linkFor(record.id) : ''
}

function addMedia(event, type) {
  const files = Array.from(event.target.files)
  if (type === 'photos') {
    draft.value.photos.push(...files)
    draft.value.photoPositions.push(...files.map(() => [50, 50]))
  } else if (files[0]) draft.value[type] = files[0]
  event.target.value = ''
}

function movePhoto(index, offset) {
  const photos = draft.value.photos
  const destination = index + offset
  if (destination < 0 || destination >= photos.length) return

  const [photo] = photos.splice(index, 1)
  photos.splice(destination, 0, photo)
  const positions = draft.value.photoPositions
  const [position] = positions.splice(index, 1)
  positions.splice(destination, 0, position)
}

function removePhoto(index) {
  draft.value.photos.splice(index, 1)
  draft.value.photoPositions.splice(index, 1)
}

function linkFor(id) {
  return invitationUrl('/w/' + id, location.origin).href
}

async function getManagerLink(id) {
  const selectedId = draft.value.id
  try {
    const response = await fetch('/api/admin/comment-access/' + id)
    if (!response.ok) throw new Error()
    const { key } = await response.json()
    if (draft.value.id !== selectedId) return
    const url = new URL(linkFor(id))
    url.hash = 'manage=' + key
    managerLink.value = url.href
  } catch {
    if (draft.value.id === selectedId) message.value = '댓글 관리 링크를 불러오지 못했습니다.'
  }
}

function downloadKeepsake() {
  window.location.assign('/api/admin/drafts/' + draft.value.id + '/keepsake.zip')
}

async function copyLink(link, label) {
  try {
    await navigator.clipboard.writeText(link)
    message.value = label + '를 복사했습니다.'
  } catch {
    message.value = '링크를 길게 누르거나 선택해서 복사해 주세요.'
  }
}

async function save(publish = false) {
  if (busy.value || loading.value) return
  if (publish && !validateEditor()) return
  if (serverReady.value && attachmentBytes.value >= uploadLimitMiB * bytesPerMiB) {
    saveStatus.value = '새로 첨부한 파일이 너무 큽니다. 사진과 영상의 합계를 ' + uploadLimitMiB + ' MiB 미만으로 줄여 주세요.'
    return
  }
  saving.value = true
  saveStatus.value = publish ? '공개 내용 저장 중…' : '초안 저장 중…'
  try {
    let record = { ...draft.value,
      profiles: {
        groom: compileProfile(draft.value.profiles.groom, { required: false, who: '신랑' }),
        bride: compileProfile(draft.value.profiles.bride, { required: false, who: '신부' }),
      },
      photos: [...draft.value.photos],
      photoPositions: draft.value.photoPositions.map(position => [...position]), updatedAt: Date.now() }
    if (serverReady.value) {
      const details = { ...record }
      for (const key of ['photos', ...singleMedia]) delete details[key]
      const payload = new FormData()
      const mediaPart = file => file instanceof File ? file : JSON.stringify(file)
      payload.set('details', JSON.stringify(details))
      payload.set('publish', String(publish))
      for (const photo of record.photos) payload.append('photos', mediaPart(photo))
      for (const key of singleMedia) payload.set(key, record[key] ? mediaPart(record[key]) : '')
      const response = await fetch('/api/admin/drafts/' + record.id, { method: 'PUT', body: payload })
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        const fallback = response.status === 413
          ? '첨부 파일이 너무 큽니다. 사진이나 영상의 용량을 줄여 주세요.'
          : '저장 요청이 실패했습니다. 오류 번호 ' + response.status
        throw new Error(result?.error || fallback)
      }
      if (result?.id !== record.id) throw new Error('서버의 저장 결과를 확인할 수 없습니다.')
      record = result
    } else {
      if (!import.meta.env.DEV) throw new Error('서버에 연결한 뒤 다시 시도해 주세요.')
      await saveDraft(record)
      localDraftIds.add(record.id)
    }
    drafts.value = [record, ...drafts.value.filter(item => item.id !== record.id)]
    openDraft(record)
    saveStatus.value = publish ? '청첩장을 공개했습니다.' : serverReady.value ? '서버에 초안을 저장했습니다.' : '이 브라우저에 초안을 저장했습니다.'
  } catch (error) {
    if (/^(신랑|신부)/.test(error.message)) {
      profileSection.value.open = true
      profileSection.value.scrollIntoView({ block: 'start' })
    }
    saveStatus.value = error instanceof TypeError ? '저장하지 못했습니다. 연결 상태를 확인해 주세요.' : error.message
  } finally {
    saving.value = false
  }
}

async function deleteSelectedDraft() {
  const selected = savedDraft.value
  if (!selected || busy.value || loading.value) return
  const name = [selected.groom, selected.bride].filter(Boolean).join(' · ') || '제목 없는 초안'
  const details = selected.published
    ? '공개 링크가 닫히고 사진, 영상, 댓글도 삭제됩니다.'
    : '저장한 초안과 첨부 파일이 삭제됩니다.'
  if (!window.confirm(name + ' 청첩장을 삭제할까요?\n\n' + details + ' 삭제한 내용은 복구할 수 없습니다.')) return
  deleting.value = true
  deleteStatus.value = '청첩장 삭제 중…'
  try {
    if (serverReady.value) {
      const response = await fetch('/api/admin/drafts/' + selected.id, { method: 'DELETE' })
      const result = await response.json().catch(() => null)
      if (!response.ok || !result?.deleted) throw new Error(result?.error || '서버에서 청첩장을 삭제하지 못했습니다.')
    }
    if (localDraftIds.has(selected.id)) {
      await deleteLocalDraft(selected.id)
      localDraftIds.delete(selected.id)
    }
    drafts.value = drafts.value.filter(item => item.id !== selected.id)
    openDraft(drafts.value[0])
    deleteStatus.value = '청첩장을 삭제했습니다.'
  } catch (error) {
    deleteStatus.value = error instanceof TypeError ? '삭제 요청을 확인하지 못했습니다. 연결 상태를 확인해 주세요.' : error.message
  } finally {
    deleting.value = false
  }
}

function mediaUrl(file) {
  if (file.id) return '/api/admin/media/' + file.id
  const url = URL.createObjectURL(file)
  urls.push(url)
  return url
}

function clearPreview() {
  preview.value = null
  for (const url of urls.splice(0)) URL.revokeObjectURL(url)
}

async function backfillSheet() {
  if (sheetBusy.value) return
  if (!window.confirm('저장된 주문을 구글 시트에 넣습니다. 이미 있는 주문번호는 그 줄을 갱신합니다.')) return
  sheetBusy.value = true
  sheetMessage.value = '주문 시트에 넣는 중…'
  try {
    const response = await fetch('/api/admin/orders/sheet-backfill', { method: 'POST' })
    const body = await response.json().catch(() => null)
    if (!response.ok || !body?.ok) throw new Error(body?.error || '주문 시트를 갱신하지 못했습니다.')
    sheetMessage.value = '주문 시트에 반영했습니다. 새 줄 ' + body.appended + '건, 갱신 ' + body.updated + '건.'
  } catch (error) {
    sheetMessage.value = error instanceof TypeError ? '주문 시트에 연결하지 못했습니다.' : error.message
  } finally {
    sheetBusy.value = false
  }
}

async function showPreview() {
  if (!validateEditor()) return
  preview.value = invitationFromDraft(draft.value, mediaUrl)
  await nextTick()
  dialog.value.showModal()
}
</script>

<template>
  <div class="admin">
    <header class="admin-bar">
      <strong>무비데이</strong>
      <span>청첩장 관리</span>
      <button type="button" class="admin-sheet" :disabled="sheetBusy" @click="backfillSheet">기존 주문 시트에 넣기</button>
      <a href="/admin/orders">주문</a>
    </header>
    <div class="admin-layout">
      <aside class="admin-side">
        <button type="button" class="admin-primary" :disabled="busy || loading" @click="openDraft()">새 청첩장</button>
        <h2>저장된 초안</h2>
        <p v-if="!drafts.length">저장한 초안이 없습니다.</p>
        <button v-for="item in drafts" :key="item.id" type="button" class="admin-draft"
          :aria-pressed="item.id === draft.id" :disabled="busy" @click="openDraft(item)">
          {{ [item.groom, item.bride].filter(Boolean).join(' · ') || '제목 없는 초안' }}
          <small v-if="item.date">{{ item.date }}</small>
        </button>
      </aside>
      <main class="admin-main">
        <p v-if="sheetMessage" class="admin-note" role="status">{{ sheetMessage }}</p>
        <div class="edit-heading">
          <h1>청첩장 편집</h1>
          <button v-if="savedDraft" type="button" class="admin-danger" :disabled="busy || loading" @click="deleteSelectedDraft">청첩장 삭제</button>
        </div>
        <p v-if="savedDraft" class="edit-name">
          {{ [savedDraft.groom, savedDraft.bride].filter(Boolean).join(' · ') || '제목 없는 초안' }}
          <span v-if="savedDraft.date">{{ savedDraft.date }}</span>
        </p>
        <p v-if="deleteStatus" class="admin-note" role="status">{{ deleteStatus }}</p>
        <p class="admin-note">{{ serverReady ? '초안은 관리자만 볼 수 있습니다. 공개하기를 누르면 공유 링크가 발급됩니다.' : '로컬 미리보기에서는 초안이 이 브라우저에 저장됩니다.' }}</p>
        <form ref="form" novalidate @submit.prevent>
          <div class="edit-tools">
            <button type="button" @click="toggleSections">{{ allOpen ? '전체 접기' : '전체 펼치기' }}</button>
          </div>
          <details class="edit-section" open @toggle="syncSections">
            <summary>예식 정보</summary>
            <fieldset :disabled="busy || loading" aria-label="예식 정보">
              <div class="admin-grid">
                <label>테마
                  <select v-model="draft.theme">
                    <option v-for="theme in invitationThemes" :key="theme.id" :value="theme.id">{{ theme.name }}</option>
                  </select>
                </label>
                <label>신랑 이름<input v-model.trim="draft.groom" required maxlength="40"></label>
                <label>신부 이름<input v-model.trim="draft.bride" required maxlength="40"></label>
                <label>예식 날짜<input v-model="draft.date" type="date" min="1900-01-01" max="9999-12-31" required></label>
                <label>예식 시간 (한국 시간)<input v-model="draft.time" type="time" required></label>
                <label>예식장<input v-model.trim="draft.venue" required maxlength="100"></label>
                <label>홀·층<input v-model.trim="draft.hall" maxlength="100"></label>
                <label class="admin-wide">주소<input v-model.trim="draft.address" required maxlength="200"></label>
                <label class="admin-wide">초대 문구<textarea v-model.trim="draft.greeting" rows="4" maxlength="1000"></textarea></label>
              </div>
            </fieldset>
          </details>
          <details class="edit-section" @toggle="syncSections">
            <summary>교통 및 예식 안내</summary>
            <fieldset :disabled="busy || loading" aria-label="교통 및 예식 안내">
              <div class="admin-grid">
                <label>지하철<textarea v-model.trim="draft.subway" rows="2" maxlength="300"></textarea></label>
                <label>버스<textarea v-model.trim="draft.bus" rows="2" maxlength="300"></textarea></label>
                <label>주차 안내<textarea v-model.trim="draft.parking" rows="3" maxlength="500"></textarea></label>
                <label>식사 안내<textarea v-model.trim="draft.meal" rows="3" maxlength="500"></textarea></label>
              </div>
            </fieldset>
          </details>
          <details v-for="{ key, label } in accountSides" :key="key" class="edit-section" @toggle="syncSections">
            <summary>{{ label }} 계좌</summary>
            <fieldset :disabled="busy || loading" :aria-label="label + ' 계좌'">
              <div class="admin-grid">
                <label>은행<input v-model.trim="draft.accounts[key].bank" maxlength="40"></label>
                <label>예금주<input v-model.trim="draft.accounts[key].holder" maxlength="40"></label>
                <label class="admin-wide">계좌번호<input v-model.trim="draft.accounts[key].number" maxlength="60"></label>
              </div>
            </fieldset>
          </details>
          <details class="edit-section" @toggle="syncSections">
            <summary>웨딩 사진 · {{ draft.photos.length }}장</summary>
            <fieldset :disabled="busy || loading" aria-label="웨딩 사진">
              <p v-if="serverReady && attachmentBytes > 0" class="admin-note">
                새로 첨부한 파일 {{ attachmentSize.format(attachmentBytes / bytesPerMiB) }} MiB · 저장 요청 한도 {{ uploadLimitMiB }} MiB
              </p>
              <div class="admin-grid">
                <div class="admin-wide">
                  <label>웨딩 사진<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple @change="addMedia($event, 'photos')"></label>
                  <p class="admin-note">위로·아래로 버튼으로 순서를 바꿀 수 있습니다. 표지를 따로 올리지 않으면 첫 번째 사진이 표지에 사용됩니다.</p>
                  <ol v-if="draft.photos.length" class="admin-files admin-photo-list">
                    <li v-for="(file, index) in draft.photos" :key="index">
                      <span>{{ file.name }}</span>
                      <div class="admin-photo-actions">
                        <button type="button" :disabled="index === 0" :aria-label="file.name + ' 위로 이동'" @click="movePhoto(index, -1)">위로</button>
                        <button type="button" :disabled="index === draft.photos.length - 1" :aria-label="file.name + ' 아래로 이동'" @click="movePhoto(index, 1)">아래로</button>
                        <button type="button" :aria-label="file.name + ' 제거'" @click="removePhoto(index)">제거</button>
                      </div>
                      <PhotoPosition :file="file" v-model="draft.photoPositions[index]" />
                    </li>
                  </ol>
                </div>
              </div>
            </fieldset>
          </details>
          <details class="edit-section" @toggle="syncSections">
            <summary>표지와 초대 영상</summary>
            <fieldset :disabled="busy || loading" aria-label="표지와 초대 영상">
              <div class="admin-grid">
                <div class="admin-wide">
                  <label>표지 이미지<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" @change="addMedia($event, 'cover')"></label>
                  <p class="admin-note">비워 두면 첫 번째 웨딩 사진이 표지가 됩니다.</p>
                  <div v-if="draft.cover" class="admin-files">
                    <span>{{ draft.cover.name }}</span>
                    <button type="button" @click="draft.cover = null">표지 제거</button>
                  </div>
                  <label>초대 영상 (MP4)<input type="file" accept="video/mp4,.mp4" @change="addMedia($event, 'video')"></label>
                  <div v-if="draft.video" class="admin-files">
                    <span>{{ draft.video.name }}</span>
                    <button type="button" @click="draft.video = null">제거</button>
                  </div>
                  <label>영상 썸네일<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" @change="addMedia($event, 'videoPoster')"></label>
                  <p class="admin-note">가로 16:9를 권장합니다. 비워 두면 첫 번째 웨딩 사진이 표시됩니다.</p>
                  <div v-if="draft.videoPoster" class="admin-files">
                    <span>{{ draft.videoPoster.name }}</span>
                    <button type="button" @click="draft.videoPoster = null">썸네일 제거</button>
                  </div>
                </div>
              </div>
            </fieldset>
          </details>
          <details class="edit-section" @toggle="syncSections">
            <summary>청첩장별 이미지</summary>
            <fieldset :disabled="busy || loading" aria-label="청첩장별 이미지">
              <p class="admin-note">비워 두면 샘플 이미지가 그대로 표시됩니다. 엔딩 컷, 지도 핀, 신랑·신부 원형 초상을 이 청첩장에만 넣을 수 있습니다.</p>
              <div class="admin-grid">
                <div v-for="item in [
                  ['ending', '엔딩 컷'],
                  ['mapPin', '지도 핀'],
                  ['groomPortrait', '신랑 원형 초상'],
                  ['bridePortrait', '신부 원형 초상'],
                ]" :key="item[0]">
                  <label>{{ item[1] }}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" @change="addMedia($event, item[0])"></label>
                  <div v-if="draft[item[0]]" class="admin-files">
                    <span>{{ draft[item[0]].name }}</span>
                    <button type="button" @click="draft[item[0]] = null">제거</button>
                  </div>
                </div>
              </div>
            </fieldset>
          </details>
          <details class="edit-section" ref="profileSection" @toggle="syncSections">
            <summary>신랑·신부 소개</summary>
            <fieldset :disabled="busy || loading" aria-label="신랑·신부 소개">
              <p class="admin-note">프로필 카드에 들어가는 문구입니다. 비워 두면 소개 글은 표시하지 않습니다. 이름 10자, 직업 15자, 취미 1~3개(각 12자), 성격·특징은 줄바꿈으로 최대 3문장(문장당 40자)입니다.</p>
              <div class="admin-grid">
                <div v-for="side in [{ key: 'groom', label: '신랑' }, { key: 'bride', label: '신부' }]" :key="side.key" class="order-account">
                  <h3>{{ side.label }}</h3>
                  <label>카드 이름<input v-model.trim="draft.profiles[side.key].name" maxlength="10"></label>
                  <label>직업<input v-model.trim="draft.profiles[side.key].job" maxlength="15"></label>
                  <label v-for="index in 3" :key="index">취미 {{ index }}<input v-model.trim="draft.profiles[side.key].hobbies[index - 1]" maxlength="12"></label>
                  <label>성격·특징<textarea v-model="draft.profiles[side.key].traits" rows="3" maxlength="150" placeholder="한 줄에 한 문장"></textarea></label>
                </div>
                <div>
                  <label>신랑 소개 영상<input type="file" accept="video/mp4,.mp4" @change="addMedia($event, 'groomProfileVideo')"></label>
                  <div v-if="draft.groomProfileVideo" class="admin-files">
                    <span>{{ draft.groomProfileVideo.name }}</span>
                    <button type="button" @click="draft.groomProfileVideo = null">제거</button>
                  </div>
                  <label>신랑 프로필 카드<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" @change="addMedia($event, 'groomProfileImage')"></label>
                  <div v-if="draft.groomProfileImage" class="admin-files">
                    <span>{{ draft.groomProfileImage.name }}</span>
                    <button type="button" @click="draft.groomProfileImage = null">제거</button>
                  </div>
                </div>
                <div>
                  <label>신부 소개 영상<input type="file" accept="video/mp4,.mp4" @change="addMedia($event, 'brideProfileVideo')"></label>
                  <div v-if="draft.brideProfileVideo" class="admin-files">
                    <span>{{ draft.brideProfileVideo.name }}</span>
                    <button type="button" @click="draft.brideProfileVideo = null">제거</button>
                  </div>
                  <label>신부 프로필 카드<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" @change="addMedia($event, 'brideProfileImage')"></label>
                  <div v-if="draft.brideProfileImage" class="admin-files">
                    <span>{{ draft.brideProfileImage.name }}</span>
                    <button type="button" @click="draft.brideProfileImage = null">제거</button>
                  </div>
                </div>
              </div>
            </fieldset>
          </details>
          <div class="admin-actions">
            <button type="button" :disabled="busy || loading" @click="showPreview">미리보기</button>
            <button type="button" :disabled="busy || loading" @click="save()">{{ saving ? '저장 중' : '초안 저장' }}</button>
            <button v-if="serverReady" type="button" class="admin-primary" :disabled="busy" @click="save(true)">{{ draft.published ? '공개 내용 업데이트' : '공개하기' }}</button>
          </div>
          <p class="admin-note" role="status" v-text="saveStatus"></p>
        </form>
        <section v-if="publicLink" class="admin-share" aria-labelledby="admin-share-title">
          <h2 id="admin-share-title">청첩장 링크</h2>
          <div class="admin-share-row">
            <button type="button" @click="downloadKeepsake">소장용 ZIP 다운로드</button>
            <p class="admin-note">공개된 청첩장 기준으로 예식 정보, 사진, 영상과 썸네일을 내려받습니다. 계좌와 댓글은 포함되지 않습니다.</p>
          </div>
          <div class="admin-share-row">
            <label>하객에게 보낼 링크
              <input :value="publicLink" readonly @focus="$event.target.select()">
            </label>
            <div class="admin-actions">
              <a :href="publicLink" target="_blank" rel="noopener noreferrer">하객용 청첩장 열기</a>
              <button type="button" @click="copyLink(publicLink, '하객용 링크')">하객용 링크 복사</button>
            </div>
          </div>
          <div class="admin-share-row">
            <button v-if="!managerLink" type="button" @click="getManagerLink(draft.id)">청첩장 수정·방명록 관리 링크 보기</button>
            <template v-else>
              <label>청첩장 수정·방명록 관리 링크
                <input :value="managerLink" readonly @focus="$event.target.select()">
              </label>
              <div class="admin-actions">
                <a :href="managerLink" target="_blank" rel="noopener noreferrer">댓글 관리 열기</a>
                <button type="button" @click="copyLink(managerLink, '댓글 관리 링크')">관리 링크 복사</button>
              </div>
            </template>
            <p class="admin-note">댓글을 삭제할 수 있는 링크이므로 신랑·신부에게만 전달하세요.</p>
          </div>
        </section>
        <p v-if="message" class="admin-note" role="status">{{ message }}</p>
      </main>
    </div>
  </div>
  <dialog ref="dialog" class="admin-preview" aria-label="청첩장 미리보기" @close="clearPreview">
    <div class="admin-preview-bar">
      <strong>청첩장 미리보기</strong>
      <button type="button" @click="dialog.close()">닫기</button>
    </div>
    <Invitation v-if="preview" :details="preview" preview />
  </dialog>
</template>

<style scoped>
.edit-heading, .edit-tools {
  display: flex; align-items: center; justify-content: space-between; gap: .6rem; flex-wrap: wrap;
}
.edit-heading h1, .edit-heading .admin-danger { margin: 0; }
.edit-heading .admin-danger:hover { background: #fff3f2; }
.edit-name { margin: .6rem 0; font-weight: 650; overflow-wrap: anywhere; }
.edit-name span { color: #4d5d53; font-size: .9rem; margin-left: .45rem; }
.edit-tools { justify-content: flex-end; }
.edit-tools button { background: transparent; border: 0; font-size: .9rem; color: #24553c; font-weight: 650; }
.edit-section { border: 1px solid #d9dfd7; border-radius: .8rem; margin-bottom: .65rem; }
.edit-section > summary {
  display: flex; align-items: center; justify-content: space-between; list-style: none;
  cursor: pointer; padding: .95rem 1rem; border-radius: .8rem; font-weight: 700;
}
.edit-section > summary::-webkit-details-marker { display: none; }
.edit-section[open] > summary { background: #eef4ee; color: #183629; border-radius: .8rem .8rem 0 0; }
.edit-section > summary::after {
  content: ''; width: .5rem; height: .5rem; margin: -.25rem .25rem 0 0;
  border: solid #315841; border-width: 0 2px 2px 0; transform: rotate(45deg);
}
.edit-section[open] > summary::after { transform: rotate(225deg); margin-top: .25rem; }
.edit-section > fieldset { margin: 0; border: 0; padding: 1rem; }
form > .admin-actions { margin-top: 1.15rem; }
@media (max-width: 680px) {
  .admin-side { max-height: 32vh; overflow-y: auto; }
  .edit-heading h1 { font-size: 1.35rem; }
  .edit-heading .admin-danger { font-size: .86rem; }
}
</style>
