<script setup>
import { onMounted, ref } from 'vue'

const { invitationId } = defineProps({ invitationId: { type: String, required: true } })
const url = '/api/guestbook/' + invitationId
const key = new URLSearchParams(location.hash.slice(1)).get('manage')
const headers = key ? { 'X-Guestbook-Key': key } : {}
const author = ref('')
const message = ref('')
const comments = ref([])
const canDelete = ref(false)
const loading = ref(true)
const busy = ref(false)
const status = ref('')

async function request(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...headers, ...options.headers } })
  const data = await response.json()
  if (!response.ok) throw new Error(data?.error || '처리하지 못했어요. 다시 시도해 주세요.')
  return data
}

onMounted(async () => {
  try {
    const result = await request(url)
    comments.value = result.comments
    canDelete.value = result.canDelete
    if (key && !result.canDelete) status.value = '댓글 관리 링크를 확인해 주세요.'
  } catch {
    status.value = '축하 메시지를 불러오지 못했어요.'
  } finally {
    loading.value = false
  }
})

async function post() {
  if (busy.value || !author.value.trim() || !message.value.trim()) return
  busy.value = true
  try {
    const item = await request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ author: author.value, message: message.value }),
    })
    comments.value.unshift(item)
    message.value = ''
    status.value = '축하 메시지를 남겼어요.'
  } catch (error) {
    status.value = error.message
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
</script>

<template>
  <section class="section" aria-labelledby="guestbook-title">
    <h2 id="guestbook-title">축하 메시지</h2>
    <form class="guestbook-form" @submit.prevent="post">
      <label>이름<input v-model="author" autocomplete="name" maxlength="30" required></label>
      <label>축하 메시지<textarea v-model="message" maxlength="300" rows="3" required></textarea></label>
      <button class="button gold" type="submit" :disabled="busy || loading">메시지 남기기</button>
    </form>
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="loading">메시지를 불러오는 중이에요.</p>
    <ul v-else-if="comments.length" class="guestbook-list">
      <li v-for="comment in comments" :key="comment.id">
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
