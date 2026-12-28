<script setup>
import { onMounted, ref } from 'vue'
import BusinessFooter from './BusinessFooter.vue'
import ContactBlock from './ContactBlock.vue'
import './order.css'

const ordererName = ref('')
const phone = ref('')
const error = ref('')
const sending = ref(false)
const matches = ref([])

onMounted(() => { document.title = '주문 찾기 | 무비데이' })

async function lookup() {
  error.value = ''
  matches.value = []
  sending.value = true
  try {
    const payload = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ordererName: ordererName.value.trim(), phone: phone.value.trim() }),
    }
    const [invitationResponse, photoResponse] = await Promise.all([
      fetch('/api/orders/lookup', payload),
      fetch('/api/photo-video/lookup', payload),
    ])
    const invitation = await invitationResponse.json().catch(() => null)
    const photo = await photoResponse.json().catch(() => null)
    const found = [
      ...(invitationResponse.ok ? invitation.matches || [] : []),
      ...(photoResponse.ok ? photo.matches || [] : []),
    ]
    if (!found.length) throw new Error(invitation?.error || photo?.error || '주문자 이름과 휴대폰 번호가 일치하는 주문을 찾지 못했습니다.')
    if (found.length > 1) {
      matches.value = found
      return
    }
    location.assign(found[0].statusPath)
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
        <a href="/">상품 선택</a>
      </header>
      <h1>신청 내역 찾기</h1>
      <p class="order-lead">신청할 때 남긴 주문자 이름과 휴대폰 번호가 맞으면 진행 화면으로 이동합니다. 맞지 않으면 같은 안내만 나옵니다.</p>
      <form class="order-grid" @submit.prevent="lookup">
        <label>주문자 이름<input v-model="ordererName" required maxlength="30" autocomplete="name"></label>
        <label>휴대폰 번호<input v-model="phone" required maxlength="30" autocomplete="tel" placeholder="010-0000-0000"></label>
        <p v-if="error" class="order-error" role="alert">{{ error }}</p>
        <button class="order-submit" type="submit" :disabled="sending">{{ sending ? '찾는 중…' : '내 주문 보기' }}</button>
      </form>
      <section v-if="matches.length" class="order-result" aria-label="찾은 주문">
        <h2>같은 이름과 번호로 찾은 주문</h2>
        <p class="order-note">가장 최근 신청이 위에 있습니다.</p>
        <p v-for="item in matches" :key="item.statusPath">
          <a :href="item.statusPath">{{ item.productLabel || '애니메이션 청첩장' }} · {{ item.groom }} · {{ item.bride }} · {{ item.weddingDate }}</a>
        </p>
      </section>
      <p class="order-note">신청 직후 받은 진행 주소가 있으면 그 주소가 더 빠릅니다. 메일 발송이 설정된 경우 주문번호와 진행 주소가 이메일로도 갑니다.</p>
      <ContactBlock />
      <BusinessFooter />
    </div>
  </div>
</template>
