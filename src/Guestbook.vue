<script setup>
import { computed, onMounted, ref } from 'vue'

const { invitationId, sample } = defineProps({ invitationId: String, sample: Boolean })
const url = '/api/guestbook/' + invitationId
const key = new URLSearchParams(location.hash.slice(1)).get('manage')
const headers = key ? { 'X-Guestbook-Key': key } : {}
const author = ref('')
const message = ref('')
const comments = ref([])
const canDelete = ref(false)
const loading = ref(!sample)
const busy = ref(false)
const status = ref('')
const loadFailed = ref(false)
const formError = ref('')
const dialog = ref()
const messageLimit = 300
const canPost = computed(() => !busy.value && author.value.trim() && message.value.trim())

async function request(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...headers, ...options.headers } })
  const data = await response.json()
  if (!response.ok) throw new Error(data?.error || '처리하지 못했어요. 다시 시도해 주세요.')
  return data
}

onMounted(async () => {
  if (sample) return
  try {
    const result = await request(url)
    comments.value = result.comments
    canDelete.value = result.canDelete
    if (key && !result.canDelete) status.value = '댓글 관리 링크를 확인해 주세요.'
  } catch {
    loadFailed.value = true
  } finally {
    loading.value = false
  }
})

async function post() {
  if (!canPost.value) return
  formError.value = ''
  const entry = { author: author.value.trim(), message: message.value.trim() }
  busy.value = true
  try {
    const item = sample ? { ...entry, id: Date.now(), created: Date.now() } : await request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    })
    comments.value.unshift(item)
    message.value = ''
    status.value = sample ? '미리보기에만 메시지를 추가했어요.' : '축하 메시지를 남겼어요.'
    dialog.value.close()
  } catch (error) {
    formError.value = error.message
  } finally {
    busy.value = false
  }
}

async function remove(comment) {
  if (busy.value || !window.confirm('이 축하 메시지를 삭제할까요?')) return
  busy.value = true
  try {
    await request(url + '/' + comment.id, { method: 'DELETE' })
    comments.value = comments.value.filter(item => item.id !== comment.id)
    status.value = '축하 메시지를 삭제했어요.'
  } catch (error) {
    status.value = error.message
  } finally {
    busy.value = false
  }
}

const date = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeZone: 'Asia/Seoul' })
function openForm() {
  formError.value = ''
  dialog.value.showModal()
}
</script>

<template>
  <section id="guestbook" class="section guestbook" aria-labelledby="guestbook-title">
    <h2 id="guestbook-title">방명록</h2>
    <p v-if="!comments.length" class="guestbook-heart">
      <span v-if="loading">축하 메시지를 불러오는 중이에요.</span>
      <span v-else-if="loadFailed">축하 메시지를 불러오지 못했어요.<br>잠시 후 다시 확인해 주세요.</span>
      <span v-else>아직 남겨진 축하가 없어요.<br>첫 번째 마음을 전해 주세요.</span>
    </p>
    <button class="button primary guestbook-open" type="button" aria-haspopup="dialog" @click="openForm"><span aria-hidden="true">✎</span> 방명록 남기기</button>
    <dialog ref="dialog" class="guestbook-dialog" aria-labelledby="guestbook-dialog-title" @cancel.prevent="!busy && dialog.close()">
      <header>
        <h3 id="guestbook-dialog-title">방명록 작성</h3>
        <button type="button" aria-label="작성 창 닫기" :disabled="busy" @click="dialog.close()">×</button>
      </header>
      <form class="guestbook-form" @submit.prevent="post">
        <label>이름 <input v-model="author" autocomplete="name" placeholder="홍길동" maxlength="30" required autofocus></label>
        <label>축하 메시지 <textarea v-model="message" :maxlength="messageLimit" rows="4" placeholder="신랑·신부에게 전할 축하 메시지를 적어 주세요." required></textarea></label>
        <p class="guestbook-count">{{ message.length }}/{{ messageLimit }}</p>
        <p class="guestbook-hint">{{ sample ? '미리보기에서 작성한 글은 공개 청첩장에 저장되지 않아요.' : '남긴 글은 신랑·신부가 지울 수 있어요.' }}</p>
        <p v-if="formError" role="alert">{{ formError }}</p>
        <div class="guestbook-dialog-actions">
          <button class="button" type="button" :disabled="busy" @click="dialog.close()">취소</button>
          <button class="button gold" type="submit" :disabled="!canPost">{{ busy ? '작성 중…' : '작성하기' }}</button>
        </div>
      </form>
    </dialog>
    <p v-if="status" role="status">{{ status }}</p>
    <ul v-if="comments.length" class="guestbook-list">
      <li v-for="comment in comments" :key="comment.id">
        <span class="guestbook-avatar" aria-hidden="true">{{ comment.author.trim().slice(0, 1) }}</span>
        <div class="guestbook-meta">
          <strong>{{ comment.author }}</strong>
          <time :datetime="new Date(comment.created).toISOString()">{{ date.format(comment.created) }}</time>
          <button v-if="canDelete" class="button" type="button" :disabled="busy" @click="remove(comment)">삭제</button>
        </div>
        <p>{{ comment.message }}</p>
      </li>
    </ul>
  </section>
</template>
