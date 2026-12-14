<script setup>
import { onMounted, ref } from 'vue'

const props = defineProps({ token: String, design: String, price: String })
const emit = defineEmits(['refresh'])
const base = '/api/orders/' + (props.token ? 'access/' + props.token + '/' : '') + 'card/'
const busy = ref(false)
const message = ref('')
const done = ref(false)
const id = ref('')
let sdk

async function post(action, data) {
  const response = await fetch(base + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || '결제 정보를 확인할 수 없습니다.')
  return result
}

async function verify() {
  if (!props.token) {
    message.value = '심사용 결제창이 종료되었습니다. 주문은 생성되지 않습니다.'
    sessionStorage.removeItem('md-return-' + id.value)
    return
  }
  busy.value = true
  message.value = '승인 내역을 확인하고 있습니다.'
  try {
    const response = await post('verify', { paymentId: id.value })
    if (!response.verified) throw new Error('주문 상태를 다시 확인해 주세요.')
    done.value = true
    message.value = '카드 결제가 완료되었습니다.'
    sessionStorage.removeItem('md-return-' + id.value)
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
    if (props.token) emit('refresh')
  }
}

async function pay() {
  busy.value = true
  message.value = '결제창을 준비하고 있습니다.'
  try {
    sdk ||= await import('https://cdn.portone.io/v2/browser-sdk.esm.js')
    const checkout = await post('start', { design: props.design })
    id.value = checkout.paymentId
    sessionStorage.setItem('md-return-' + id.value, props.token || 'review')
    const result = await sdk.requestPayment({ ...checkout, redirectUrl: location.origin + '/order?cardReturn=1' })
    if (result?.code) {
      sessionStorage.removeItem('md-return-' + id.value)
      message.value = '결제가 취소되었거나 승인되지 않았습니다.'
      return
    }
    await verify()
  } catch (error) {
    message.value = error instanceof TypeError ? '결제창을 불러오지 못했습니다. 연결을 확인해 주세요.' : error.message
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  const params = new URLSearchParams(location.search)
  const returned = params.get('paymentId')
  if (!returned || sessionStorage.getItem('md-return-' + returned) !== (props.token || 'review')) return
  id.value = returned
  history.replaceState(null, '', location.pathname)
  if (params.has('code')) message.value = '결제가 취소되었거나 승인되지 않았습니다.'
  else verify()
})
</script>

<template>
  <div>
    <p v-if="!token" class="order-note">심사용 테스트 결제창입니다. 실제 주문은 계좌이체로 접수해 주세요.</p>
    <button v-if="!done" type="button" class="order-submit" :disabled="busy" @click="pay">
      {{ token ? price + ' 신용카드 결제하기' : '이지페이 신용카드 결제창 열기' }}
    </button>
    <p v-if="message" class="order-note" role="status">{{ message }}</p>
    <button v-if="!done && token" type="button" :disabled="busy" @click="verify">결제 결과 다시 확인</button>
  </div>
</template>
