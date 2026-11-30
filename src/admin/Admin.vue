<script setup>
import { nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import Invitation from '../App.vue'
import { accountSides, emptyAccounts } from '../accounts.js'
import { invitationFromDraft } from '../invitations.js'
import { readDrafts, saveDraft } from './drafts.js'
import './admin.css'

function emptyDraft() {
  return { id: crypto.randomUUID(), groom: '', bride: '', date: '', time: '', venue: '',
    hall: '', address: '', greeting: '', accounts: emptyAccounts(), photos: [], video: null }
}

const draft = ref(emptyDraft())
const drafts = shallowRef([])
const preview = shallowRef(null)
const dialog = ref()
const form = ref()
const message = ref('')
const saving = ref(false)
const loading = ref(true)
const serverReady = ref(false)
const publicLink = ref('')
const managerLink = ref('')
const homeAccounts = ref(emptyAccounts())
const homeAccountStatus = ref('')
const loadingHomeAccounts = ref(false)
const homeAccountsReady = ref(false)

async function loadHomeAccounts() {
  if (loadingHomeAccounts.value) return
  loadingHomeAccounts.value = true
  try {
    const response = await fetch('/api/admin/home-accounts')
    if (!response.ok) throw new Error()
    homeAccounts.value = await response.json() ?? emptyAccounts()
    homeAccountsReady.value = true
    homeAccountStatus.value = ''
  } catch {
    homeAccountStatus.value = '계좌를 불러오지 못했습니다.'
  } finally {
    loadingHomeAccounts.value = false
  }
}

async function saveHomeAccounts() {
  loadingHomeAccounts.value = true
  try {
    const response = await fetch('/api/admin/home-accounts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(homeAccounts.value),
    })
    if (!response.ok) throw new Error()
    homeAccounts.value = await response.json()
    homeAccountStatus.value = '기본 청첩장의 계좌를 업데이트했습니다.'
  } catch {
    homeAccountStatus.value = '계좌를 저장하지 못했습니다.'
  } finally {
    loadingHomeAccounts.value = false
  }
}
const urls = []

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
    drafts.value = [...serverDrafts, ...localDrafts.filter(item => !serverDrafts.some(remote => remote.id === item.id))]
    if (drafts.value.length) openDraft(drafts.value[0])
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
  draft.value = { ...record, accounts, photos: [...record.photos] }
  managerLink.value = ''
  message.value = ''
  publicLink.value = record.published ? linkFor(record.id) : ''
}

function addMedia(event, type) {
  const files = Array.from(event.target.files)
  if (type === 'photos') draft.value.photos.push(...files)
  if (type === 'video') draft.value.video = files[0] ?? draft.value.video
  event.target.value = ''
}

function linkFor(id) {
  return new URL('/w/' + id, location.origin).href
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

async function copyLink(link, label) {
  try {
    await navigator.clipboard.writeText(link)
    message.value = label + '를 복사했습니다.'
  } catch {
    message.value = '링크를 길게 누르거나 선택해서 복사해 주세요.'
  }
}

async function save(publish = false) {
  if (publish && !form.value.reportValidity()) return
  saving.value = true
  try {
    let record = { ...draft.value, photos: [...draft.value.photos], updatedAt: Date.now() }
    if (serverReady.value) {
      const { photos, video, ...details } = record
      const payload = new FormData()
      const mediaPart = file => file instanceof File ? file : JSON.stringify(file)
      payload.set('details', JSON.stringify(details))
      payload.set('publish', String(publish))
      for (const photo of photos) payload.append('photos', mediaPart(photo))
      if (video) payload.set('video', mediaPart(video))
      const response = await fetch('/api/admin/drafts/' + record.id, { method: 'PUT', body: payload })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      record = result
    } else {
      if (!import.meta.env.DEV) throw new Error('서버에 연결한 뒤 다시 시도해 주세요.')
      await saveDraft(record)
    }
    drafts.value = [record, ...drafts.value.filter(item => item.id !== record.id)]
    openDraft(record)
    message.value = publish ? '청첩장을 공개했습니다.' : serverReady.value ? '서버에 초안을 저장했습니다.' : '이 브라우저에 초안을 저장했습니다.'
  } catch (error) {
    message.value = error instanceof TypeError ? '초안을 저장하지 못했습니다. 연결 상태를 확인해 주세요.' : error.message
  } finally {
    saving.value = false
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

async function showPreview() {
  if (!form.value.reportValidity()) return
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
    </header>
    <div class="admin-layout">
      <aside class="admin-side">
        <button type="button" class="admin-primary" :disabled="saving || loading" @click="openDraft()">새 청첩장</button>
        <h2>저장된 초안</h2>
        <p v-if="!drafts.length">저장한 초안이 없습니다.</p>
        <button v-for="item in drafts" :key="item.id" type="button" class="admin-draft"
          :aria-pressed="item.id === draft.id" :disabled="saving" @click="openDraft(item)">
          {{ [item.groom, item.bride].filter(Boolean).join(' · ') || '제목 없는 초안' }}
          <small v-if="item.date">{{ item.date }}</small>
        </button>
      </aside>
      <main class="admin-main">
        <h1>청첩장 편집</h1>
        <p class="admin-note">{{ serverReady ? '초안은 관리자만 볼 수 있습니다. 공개하기를 누르면 공유 링크가 발급됩니다.' : '로컬 미리보기에서는 초안이 이 브라우저에 저장됩니다.' }}</p>
        <form ref="form" @submit.prevent="save()">
          <fieldset :disabled="saving || loading">
            <legend>예식 정보</legend>
            <div class="admin-grid">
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
          <fieldset v-for="{ key, label } in accountSides" :key="key" :disabled="saving || loading">
            <legend>{{ label }} 계좌</legend>
            <div class="admin-grid">
              <label>은행<input v-model.trim="draft.accounts[key].bank" maxlength="40"></label>
              <label>예금주<input v-model.trim="draft.accounts[key].holder" maxlength="40"></label>
              <label class="admin-wide">계좌번호<input v-model.trim="draft.accounts[key].number" maxlength="60"></label>
            </div>
          </fieldset>
          <fieldset :disabled="saving || loading">
            <legend>사진과 영상</legend>
            <div class="admin-grid">
              <div>
                <label>웨딩 사진<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple @change="addMedia($event, 'photos')"></label>
                <p class="admin-note">첫 번째 사진이 표지에 사용됩니다.</p>
                <ol v-if="draft.photos.length" class="admin-files">
                  <li v-for="(file, index) in draft.photos" :key="index">
                    <span>{{ file.name }}</span>
                    <button type="button" :aria-label="file.name + ' 제거'" @click="draft.photos.splice(index, 1)">제거</button>
                  </li>
                </ol>
              </div>
              <div>
                <label>초대 영상 (MP4)<input type="file" accept="video/mp4,.mp4" @change="addMedia($event, 'video')"></label>
                <div v-if="draft.video" class="admin-files">
                  <span>{{ draft.video.name }}</span>
                  <button type="button" @click="draft.video = null">제거</button>
                </div>
              </div>
            </div>
          </fieldset>
          <div class="admin-actions">
            <button type="button" :disabled="saving || loading" @click="showPreview">미리보기</button>
            <button type="submit" formnovalidate :disabled="saving || loading">{{ saving ? '저장 중' : '초안 저장' }}</button>
            <button v-if="serverReady" type="button" class="admin-primary" :disabled="saving" @click="save(true)">{{ draft.published ? '공개 내용 업데이트' : '공개하기' }}</button>
          </div>

        </form>
        <details v-if="serverReady" @toggle="$event.target.open && !homeAccountsReady && loadHomeAccounts()">
          <summary>기본 청첩장 계좌 설정</summary>
          <form v-if="homeAccountsReady" @submit.prevent="saveHomeAccounts">
            <fieldset v-for="{ key, label } in accountSides" :key="key" :disabled="loadingHomeAccounts">
              <legend>{{ label }} 계좌</legend>
              <div class="admin-grid">
                <label>은행<input v-model.trim="homeAccounts[key].bank" maxlength="40"></label>
                <label>예금주<input v-model.trim="homeAccounts[key].holder" maxlength="40"></label>
                <label class="admin-wide">계좌번호<input v-model.trim="homeAccounts[key].number" maxlength="60"></label>
              </div>
            </fieldset>
            <button type="submit" class="admin-primary" :disabled="loadingHomeAccounts">기본 청첩장 계좌 저장</button>
            <p class="admin-note">저장하면 기본 청첩장에 공개됩니다. 계좌번호를 비워 두면 해당 계좌를 숨깁니다.</p>
          </form>
          <button v-else type="button" :disabled="loadingHomeAccounts" @click="loadHomeAccounts">계좌 설정 불러오기</button>
          <p v-if="homeAccountStatus" class="admin-note" role="status">{{ homeAccountStatus }}</p>
        </details>
        <section v-if="publicLink" class="admin-share" aria-labelledby="admin-share-title">
          <h2 id="admin-share-title">청첩장 링크</h2>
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
            <button v-if="!managerLink" type="button" @click="getManagerLink(draft.id)">신랑·신부용 댓글 관리 링크 보기</button>
            <template v-else>
              <label>신랑·신부용 댓글 관리 링크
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
