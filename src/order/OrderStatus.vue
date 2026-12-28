<script setup>
import CardPayment from './CardPayment.vue'
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import BusinessFooter from './BusinessFooter.vue'
import ContactBlock from './ContactBlock.vue'
import { animationEditLockedNotice, directProductionTheme, productionTimeNotice, themeLabel } from '../order-shared.js'
import './order.css'

const token = location.pathname.replace(/\/+$/, '').split('/').pop()
const order = ref(null)
const error = ref('')
const busy = ref(false)
const picked = ref('')
const pendingId = ref('')
const confirmBox = ref(null)
const copied = ref('')
let timer

const directTheme = computed(() => directProductionTheme(order.value?.theme))
const steps = computed(() => directTheme.value
  ? [
    { id: 'apply', label: '신청' },
    { id: 'pay', label: '결제' },
    { id: 'make', label: '제작' },
    { id: 'done', label: '완성' },
  ]
  : [
    { id: 'apply', label: '신청' },
    { id: 'pay', label: '결제' },
    { id: 'draft', label: '시안' },
    { id: 'make', label: '제작' },
    { id: 'done', label: '완성' },
  ])

const stepIndex = computed(() => {
  const status = order.value?.status
  if (status === 'awaiting_payment') return 1
  if (directTheme.value) {
    if (status === 'producing' || status === 'revision_requested' || status === 'payment_confirmed') return 2
    if (status === 'completed') return 3
    return status === 'awaiting_payment' ? 1 : -1
  }
  if (status === 'payment_confirmed' || status === 'generating_drafts' || status === 'awaiting_selection') return 2
  if (status === 'producing' || status === 'revision_requested') return 3
  if (status === 'completed') return 4
  return -1
})

const progress = computed(() => {
  const current = order.value
  if (!current) return null
  const confirmed = current.card ? '결제' : '입금'
  switch (current.status) {
    case 'awaiting_payment':
      return current.card
        ? { title: '카드 결제 대기', message: '아직 결제가 확인되지 않았어요. 아래에서 카드 결제를 완료해 주세요.' }
        : { title: '입금 대기', message: current.bank?.configured
          ? '아직 입금이 확인되지 않았어요. 입금 메모에 주문번호를 적어 주세요.'
          : '입금 계좌 안내를 기다려 주세요.' }
    case 'payment_confirmed':
    case 'generating_drafts':
      return { title: confirmed + ' 확인 · 시안 준비 중',
        message: confirmed + '이 확인됐어요. 시안 2장이 준비되면 이 화면에서 하나를 골라 주세요.' }
    case 'awaiting_selection':
      return { title: '시안 선택 가능', message: '시안 2장이 준비됐어요. 아래에서 마음에 드는 시안 1장을 골라 주세요.' }
    case 'producing':
      return directProductionTheme(current.theme)
        ? { title: '제작 중', message: '올려 주신 사진으로 ' + themeLabel(current.theme) + '과 영상을 만들고 있어요. 완성된 링크는 이 화면에서 확인할 수 있어요.' }
        : { title: '시안 선택 완료 · 제작 중', message: '선택하신 시안으로 청첩장과 영상을 만들고 있어요. 완성된 링크는 이 화면에서 확인할 수 있어요.' }
    default:
      return { title: current.statusLabel, message: current.hint }
  }
})

const waiting = computed(() => order.value && ['awaiting_payment', 'payment_confirmed', 'generating_drafts', 'producing', 'revision_requested', 'awaiting_selection'].includes(order.value.status))
const pendingDraft = computed(() => order.value?.drafts?.find(draft => draft.id === pendingId.value) || null)

onMounted(() => {
  document.title = '청첩장 진행 | 무비데이'
  refresh()
  timer = setInterval(() => { if (waiting.value && !busy.value) refresh() }, 4000)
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

async function askChoose(draftId) {
  pendingId.value = draftId
  error.value = ''
  await nextTick()
  confirmBox.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

async function copyLink(value, which) {
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    copied.value = which
  } catch {
    copied.value = ''
  }
}

async function choose() {
  if (!pendingId.value || busy.value) return
  busy.value = true
  picked.value = pendingId.value
  try {
    const response = await fetch('/api/orders/access/' + token + '/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftId: pendingId.value }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '시안을 고르지 못했습니다.')
    order.value = body
    pendingId.value = ''
  } catch (cause) {
    error.value = cause.message
  } finally {
    busy.value = false
    picked.value = ''
  }
}
</script>

<template>
  <div class="order-page">
    <div class="order-wrap">
      <header>
        <a href="/order">무비데이</a>
        <nav class="order-nav">
          <a href="/sample">저택 샘플</a>
          <a href="/sample?theme=theater">극장 샘플</a>
          <a href="/sample?theme=popup">동화책 샘플</a>
          <a href="/order/lookup">주문 찾기</a>
        </nav>
      </header>
      <p v-if="error" class="order-error" role="alert">{{ error }}</p>
      <template v-if="order">
        <div class="order-progress" aria-live="polite">
          <h1>{{ progress.title }}</h1>
          <p>{{ progress.message }}</p>
          <p v-if="!directTheme && order.draftEmailEnabled && ['payment_confirmed', 'generating_drafts'].includes(order.status)">시안이 준비되면 이메일로도 알려드려요.</p>
          <p v-if="order.status === 'awaiting_payment'">{{ directTheme ? '결제 확인 후 바로 제작이 시작됩니다.' : '결제 확인 후 시안 2장이 준비되면 이 화면에서 하나를 골라 주세요.' }}</p>
        </div>
        <p v-if="stepIndex >= 0" class="order-note">{{ directTheme ? '청첩장은 결제 확인 후 24시간 이내에 완성됩니다.' : productionTimeNotice }}</p>
        <ol v-if="stepIndex >= 0" class="order-steps" aria-label="진행 단계">
          <li v-for="(step, index) in steps" :key="step.id" :class="{ done: index < stepIndex, current: index === stepIndex }">{{ step.label }}</li>
        </ol>
        <p v-else class="order-note">이 주문은 진행이 멈춰 있습니다. 아래 안내를 확인해 주세요.</p>
        <section class="order-result">
          <p>주문번호 <strong>{{ order.number }}</strong></p>
          <p>{{ order.groom }} · {{ order.bride }}<br>{{ order.weddingDate }}</p>
          <template v-if="order.status === 'awaiting_payment'">
            <p>금액 {{ order.priceLabel }}</p>
            <CardPayment v-if="order.card" :token="token" :price="order.priceLabel" @refresh="refresh" />
            <template v-else-if="order.bank?.configured">
              <p>은행 {{ order.bank.name }}<br>계좌 {{ order.bank.account }}<br>예금주 {{ order.bank.holder }}</p>
              <p>입금 메모에 <strong>{{ order.memo }}</strong>를 적어 주세요. {{ directTheme ? '입금이 확인되면 바로 제작을 시작합니다.' : '입금이 확인되면 시안을 만들기 시작합니다.' }}</p>
            </template>
            <p v-else>입금 계좌 안내를 준비하고 있습니다. 주문번호는 그대로 두시고 안내를 기다려 주세요.</p>
          </template>
          <p v-else-if="order.status === 'cancelled'">주문이 취소되었습니다. 결제하셨다면 아래 문의로 주문번호를 보내 주세요.</p>
          <p v-if="order.failureNote" class="order-error">{{ order.failureNote }}</p>
        </section>

        <section v-if="order.drafts.length && order.status === 'awaiting_selection'" class="order-drafts" aria-label="캐릭터 시안">
          <h2>시안 2장 중 하나</h2>
          <p class="order-note">고른 뒤에는 다른 시안으로 바꿀 수 없습니다. 이 시안으로 청첩장과 영상이 만들어집니다.</p>
          <article v-for="(draft, index) in order.drafts" :key="draft.id" :class="{ picked: pendingId === draft.id }">
            <img :src="'/api/orders/access/' + token + '/files/' + draft.id" :alt="'시안 ' + (index + 1)">
            <button type="button" class="order-quiet" :disabled="busy" @click="askChoose(draft.id)">
              {{ pendingId === draft.id ? '이 시안을 골랐습니다' : '시안 ' + (index + 1) + ' 고르기' }}
            </button>
          </article>
          <div v-if="pendingDraft" ref="confirmBox" class="order-result">
            <h2>이 시안으로 만들까요?</h2>
            <p>고른 뒤에는 바꿀 수 없습니다.</p>
            <button type="button" class="order-submit" :disabled="busy" @click="choose">
              {{ picked ? '고르는 중…' : '이 시안으로 만들기' }}
            </button>
            <button type="button" class="order-quiet" :disabled="busy" @click="pendingId = ''">다른 시안 보기</button>
          </div>
        </section>

        <section v-if="order.invitationUrl" class="order-result">
          <h2>하객에게 보낼 링크</h2>
          <p class="order-note">하객에게 보내는 청첩장 주소입니다.</p>
          <p class="order-link-row">
            <input :value="order.invitationUrl" readonly aria-label="하객에게 보낼 링크" @focus="$event.target.select()">
            <button type="button" @click="copyLink(order.invitationUrl, 'guest')">{{ copied === 'guest' ? '복사했습니다' : '복사' }}</button>
          </p>
          <h2>청첩장 수정·방명록 관리 링크</h2>
          <p class="order-note">갤러리 사진, 인사말, 계좌, 주소, 오시는 길과 방명록을 관리합니다. 남에게 공유하지 마세요.</p>
          <p class="order-lock-notice" role="note">{{ animationEditLockedNotice }}</p>
          <p class="order-link-row">
            <input :value="order.manageUrl" readonly aria-label="신랑신부 관리용 링크" @focus="$event.target.select()">
            <button type="button" @click="copyLink(order.manageUrl, 'manage')">{{ copied === 'manage' ? '복사했습니다' : '복사' }}</button>
          </p>
          <p class="order-note">이름, 날짜, 장소가 입력과 다르거나 영상·이미지가 깨진 경우에만 아래 문의로 알려 주세요. 입력 실수는 다시 만들지 않습니다.</p>
        </section>

        <p class="order-note">이 주소는 이 주문 전용입니다. 북마크해 두세요. 주문자 이름과 휴대폰 번호로도 <a href="/order/lookup">다시 찾을 수</a> 있습니다.</p>
        <ContactBlock policy />
        <BusinessFooter />
      </template>
    </div>
  </div>
</template>
