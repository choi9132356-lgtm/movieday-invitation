<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import './order.css'

const token = location.pathname.replace(/\/+$/, '').split('/').pop()
const order = ref(null)
const error = ref('')
const note = ref('')
const busy = ref(false)
const picked = ref('')
let timer

const waiting = computed(() => order.value && ['payment_confirmed', 'generating_drafts', 'producing', 'revision_requested', 'awaiting_selection'].includes(order.value.status))

onMounted(() => {
  document.title = '청첩장 진행 | 무비데이'
  refresh()
  timer = setInterval(() => { if (waiting.value) refresh() }, 4000)
})
onUnmounted(() => clearInterval(timer))

async function refresh() {
  try {
    const response = await fetch('/api/orders/access/' + token)
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '주문을 찾을 수 없습니다.')
    order.value = body
    error.value = ''
  } catch (cause) {
    error.value = cause.message
  }
}

async function choose(draftId) {
  if (!window.confirm('이 시안으로 청첩장을 만들까요? 고른 뒤에는 다른 시안으로 바꿀 수 없습니다.')) return
  busy.value = true
  picked.value = draftId
  try {
    const response = await fetch('/api/orders/access/' + token + '/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftId }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '시안을 고르지 못했습니다.')
    order.value = body
  } catch (cause) {
    error.value = cause.message
  } finally {
    busy.value = false
    picked.value = ''
  }
}

async function revise() {
  const text = note.value.trim()
  if (!text) {
    error.value = '수정할 내용을 적어 주세요.'
    return
  }
  if (!window.confirm('무료 수정 1회를 사용합니다. 요청을 보낼까요?')) return
  busy.value = true
  try {
    const response = await fetch('/api/orders/access/' + token + '/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: text }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '수정 요청을 보내지 못했습니다.')
    order.value = body
    note.value = ''
  } catch (cause) {
    error.value = cause.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="order-page">
    <div class="order-wrap">
      <header>
        <a href="/">무비데이</a>
        <span>진행 상황</span>
      </header>
      <p v-if="error" class="order-error" role="alert">{{ error }}</p>
      <template v-if="order">
        <h1>{{ order.statusLabel }}</h1>
        <p class="order-lead">{{ order.hint }}</p>
        <section class="order-result">
          <p>주문번호 <strong>{{ order.number }}</strong></p>
          <p>{{ order.groom }} · {{ order.bride }}<br>{{ order.weddingDate }}</p>
          <template v-if="order.status === 'awaiting_payment'">
            <p>금액 {{ order.priceLabel }}</p>
            <template v-if="order.bank?.configured">
              <p>은행 {{ order.bank.name }}<br>계좌 {{ order.bank.account }}<br>예금주 {{ order.bank.holder }}</p>
              <p>입금 메모에 <strong>{{ order.memo }}</strong>를 적어 주세요.</p>
            </template>
            <p v-else>입금 계좌 안내를 준비하고 있습니다.</p>
          </template>
          <p v-if="order.failureNote" class="order-error">{{ order.failureNote }}</p>
        </section>

        <section v-if="order.drafts.length" class="order-drafts" aria-label="캐릭터 시안">
          <h2>시안을 골라 주세요</h2>
          <article v-for="(draft, index) in order.drafts" :key="draft.id">
            <img :src="'/api/orders/access/' + token + '/files/' + draft.id" :alt="'시안 ' + (index + 1)">
            <button type="button" class="order-submit" :disabled="busy" @click="choose(draft.id)">
              {{ picked === draft.id ? '고르는 중…' : '시안 ' + (index + 1) + '로 만들기' }}
            </button>
          </article>
        </section>

        <section v-if="order.invitationUrl" class="order-result">
          <h2>청첩장 링크</h2>
          <p><a :href="order.invitationUrl">{{ order.invitationUrl }}</a></p>
        </section>

        <section v-if="order.canRevise" class="order-result">
          <h2>무료 수정 1회</h2>
          <label>수정할 내용
            <textarea v-model="note" rows="3" maxlength="300" placeholder="예: 신랑 머리가 더 짧았으면 합니다"></textarea>
          </label>
          <button type="button" class="order-submit" :disabled="busy" @click="revise">수정 요청</button>
        </section>
      </template>
    </div>
  </div>
</template>
