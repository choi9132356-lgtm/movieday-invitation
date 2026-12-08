<script setup>
import { onMounted, ref } from 'vue'
import './order.css'

const number = ref('')
const contact = ref('')
const error = ref('')
const sending = ref(false)

onMounted(() => { document.title = '주문 찾기 | 무비데이' })

async function lookup() {
  error.value = ''
  sending.value = true
  try {
    const response = await fetch('/api/orders/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: number.value.trim(), contact: contact.value.trim() }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok || !body?.statusPath) throw new Error(body?.error || '주문번호와 연락처가 일치하는 주문을 찾지 못했습니다.')
    location.assign(body.statusPath)
  } catch (cause) {
    error.value = cause.message
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div class="order-page">
    <div class="order-wrap">
      <header>
        <a href="/">무비데이</a>
        <a href="/order">청첩장 신청</a>
      </header>
      <h1>신청 내역 찾기</h1>
      <p class="order-lead">주문번호와 신청할 때 남긴 전화번호 또는 이메일을 입력하면 진행 화면으로 이동합니다.</p>
      <form class="order-grid" @submit.prevent="lookup">
        <p v-if="error" class="order-error" role="alert">{{ error }}</p>
        <label>주문번호<input v-model="number" required maxlength="20" autocomplete="off" placeholder="MD251208-AB3K"></label>
        <label>전화번호 또는 이메일<input v-model="contact" required maxlength="120" autocomplete="tel"></label>
        <button class="order-submit" type="submit" :disabled="sending">{{ sending ? '찾는 중…' : '내 주문 보기' }}</button>
      </form>
    </div>
  </div>
</template>
