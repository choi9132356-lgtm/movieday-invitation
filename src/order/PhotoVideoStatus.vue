<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import BusinessFooter from './BusinessFooter.vue'
import ContactBlock from './ContactBlock.vue'
import { photoVideoStatusLabel } from '../photo-video.js'
import './order.css'
import './photo-video.css'

const token = location.pathname.replace(/\/+$/, '').split('/').pop()
const order = ref(null)
const error = ref('')
let timer

const steps = ['대기', '제작 중', '완성']
const stepIndex = computed(() => {
  if (order.value?.status === 'rendering') return 1
  if (order.value?.status === 'completed') return 2
  return 0
})

onMounted(() => {
  document.title = '식전영상 진행 | 무비데이'
  refresh()
  timer = setInterval(refresh, 4000)
})
onUnmounted(() => clearInterval(timer))

async function refresh() {
  try {
    const response = await fetch('/api/photo-video/access/' + token)
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '주문을 찾을 수 없습니다.')
    order.value = body
    error.value = ''
  } catch (cause) {
    error.value = cause.message
  }
}
</script>

<template>
  <div class="order-page photo-page">
    <div class="order-wrap">
      <header>
        <a href="/">무비데이</a>
        <nav class="order-nav">
          <a href="/order/lookup">주문 찾기</a>
        </nav>
      </header>
      <p class="product-tag test">테스트</p>
      <h1>포토 식전영상 진행</h1>
      <p v-if="error" class="order-error" role="alert">{{ error }}</p>
      <template v-if="order">
        <ol class="photo-steps" aria-label="제작 상태">
          <li v-for="(label, index) in steps" :key="label" :class="{ current: index === stepIndex, done: index < stepIndex }">{{ label }}</li>
        </ol>
        <section class="order-result">
          <h2>{{ order.number }}</h2>
          <p>{{ order.groom }} · {{ order.bride }} · {{ order.weddingDate }}</p>
          <p><strong>{{ photoVideoStatusLabel[order.status] || order.statusLabel }}</strong></p>
          <p v-if="order.status === 'queued'" class="order-note">신청이 접수되었습니다. 제작이 시작되면 이 화면이 제작 중으로 바뀝니다. 보통 20–40분 걸립니다.</p>
          <p v-else-if="order.status === 'rendering'" class="order-note">영상을 만들고 있습니다. 이 화면을 열어 두거나, 나중에 주문자 이름과 휴대폰 번호로 다시 찾을 수 있습니다.</p>
          <p v-else-if="order.status === 'failed'" class="order-error">{{ order.failureNote || '제작 중 문제가 생겼습니다.' }}</p>
          <template v-else-if="order.video">
            <video class="photo-video-player" :src="order.video.url" controls playsinline></video>
            <p><a class="order-status-link" :href="order.video.url + '?download=1'">영상 다운로드</a></p>
            <p class="order-note">테스트 렌더가 연결되기 전에는 짧은 확인용 영상이 올라갈 수 있습니다.</p>
          </template>
        </section>
      </template>
      <ContactBlock />
      <BusinessFooter />
    </div>
  </div>
</template>
