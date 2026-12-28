<script setup>
import CardPayment from './CardPayment.vue'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue'
import { accountSides, emptyAccounts } from '../accounts.js'
import { animationEditLockedNotice, compileProfile, consentVersion, defaultGreeting, directProductionTheme, emptyProfileForm, invitationThemes, productionTimeNotice, profileLimits, sampleHref, themeLabel } from '../order-shared.js'
import { weddingTime } from '../wedding-date.js'
import BusinessFooter from './BusinessFooter.vue'
import ContactBlock from './ContactBlock.vue'
import { invitationDesign, invitationDesigns } from '../invitation-designs.js'
import './order.css'

const people = [
  { key: 'groom', label: '신랑' },
  { key: 'bride', label: '신부' },
]
const form = reactive({
  theme: 'storybook', design: '', paymentMethod: 'bank',
  profiles: { groom: emptyProfileForm(), bride: emptyProfileForm() },
  date: '', time: '', venue: '', hall: '', address: '',
  subway: '', bus: '', parking: '', meal: '',
  greeting: '', ordererName: '', email: '', phone: '',
  accounts: emptyAccounts(),
  terms: false, privacy: false, refund: false,
})
const orderForm = ref(null)
const allOpen = ref(false)

function updateSections() {
  allOpen.value = !orderForm.value?.querySelector('.order-section:not([open])')
}

function toggleSections() {
  const expand = !allOpen.value
  for (const section of orderForm.value.querySelectorAll('.order-section')) section.open = expand
  updateSections()
}

function revealField(target) {
  const section = target.closest('.order-section')
  if (section) section.open = true
  target.scrollIntoView({ block: 'center' })
  target.focus({ preventScroll: true })
}

const info = ref(null)
const groomFaces = ref([])
const brideFaces = ref([])
const gallery = ref([])
const error = ref('')
const submitError = ref(null)
const sending = ref(false)
const result = ref(null)
const reviewDialog = ref(null)
const confirmedExact = ref(false)
const reviewWhen = computed(() => form.date && form.time ? weddingTime(form.date, form.time) : '')
const urls = []

const closed = computed(() => info.value && info.value.remainingToday <= 0)
const priceLabel = computed(() => info.value?.themePrices?.[form.theme]?.priceLabel || info.value?.priceLabel || '10,000원')
const directTheme = computed(() => directProductionTheme(form.theme))
function themePrice(theme) {
  return info.value?.themePrices?.[theme]?.priceLabel || info.value?.priceLabel || '10,000원'
}

onMounted(async () => {
  document.title = '청첩장 신청 | 무비데이'
  try {
    const response = await fetch('/api/order-info')
    if (response.ok) info.value = await response.json()
  } catch {
    info.value = null
  }
})
onUnmounted(() => { for (const url of urls) URL.revokeObjectURL(url) })

function remember(list, files, limit) {
  for (const item of list.value) URL.revokeObjectURL(item.url)
  list.value = Array.from(files).slice(0, limit).map(file => {
    const url = URL.createObjectURL(file)
    urls.push(url)
    return { file, url, name: file.name }
  })
}
function onGroomFaces(event) { remember(groomFaces, event.target.files, 4) }
function onBrideFaces(event) { remember(brideFaces, event.target.files, 4) }
function onGallery(event) { remember(gallery, event.target.files, 20) }

function chars(value) {
  return [...String(value || '')].length
}

function traitMeter(text) {
  const lines = String(text || '').split('\n')
  const filled = lines.map(line => line.trim()).filter(Boolean)
  const longest = filled.reduce((max, line) => Math.max(max, [...line].length), 0)
  return { count: filled.length, longest }
}

function profileField(message) {
  const who = message.startsWith('신부') ? 'bride' : message.startsWith('신랑') ? 'groom' : ''
  if (!who) return ''
  if (message.includes('성격')) return who + '-traits'
  if (message.includes('취미')) return who + '-hobby'
  if (message.includes('직업')) return who + '-job'
  if (message.includes('이름')) return who + '-name'
  return ''
}

const copied = ref(false)
const statusHref = computed(() => result.value?.statusPath ? new URL(result.value.statusPath, location.origin).href : '')

async function copyStatus() {
  if (!statusHref.value) return
  try {
    await navigator.clipboard.writeText(statusHref.value)
    copied.value = true
  } catch {
    copied.value = false
  }
}

async function showError(message, field) {
  error.value = message
  document.querySelectorAll('.order-invalid').forEach(node => node.classList.remove('order-invalid'))
  await nextTick()
  const target = field && document.querySelector('[data-field="' + field + '"]')
  if (!target) return submitError.value?.scrollIntoView({ block: 'center' })
  target.classList.add('order-invalid')
  revealField(target)
}

async function prepareImage(file, maxEdge) {
  const allowed = /^(image\/jpeg|image\/png|image\/webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)
  if (!allowed) throw new Error('JPEG, PNG, WebP 사진만 올릴 수 있어요.')
  if (file.size > 20 * 1024 * 1024) throw new Error('사진이 너무 큽니다. 한 장에 20MB 이하로 올려 주세요.')
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('사진을 열 수 없어요. JPEG, PNG, WebP로 다시 올려 주세요.')
  }
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!blob) return file
    if (blob.size >= file.size && file.size <= 8 * 1024 * 1024) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  } finally {
    bitmap.close?.()
  }
}

async function submit() {
  error.value = ''
  if (closed.value) {
    await showError('오늘은 신청이 마감되었습니다. 내일 다시 신청해 주세요.')
    return
  }
  // Reveal the first invalid control before the browser tries to focus it.
  const invalid = orderForm.value.querySelector('input:invalid, textarea:invalid, select:invalid')
  if (invalid) {
    revealField(invalid)
    invalid.reportValidity()
    return
  }
  const missingField = [
    ['date', form.date], ['time', form.time], ['venue', form.venue],
    ['address', form.address], ['orderer-name', form.ordererName], ['phone', form.phone], ['email', form.email],
  ].find(([, value]) => !value)?.[0]
  if (missingField) {
    await showError('예식 일시, 예식장, 주소, 주문자 이름, 휴대폰 번호, 이메일을 입력해 주세요.', missingField)
    return
  }
  let profiles
  try {
    profiles = {
      groom: compileProfile(form.profiles.groom, { required: true, who: '신랑' }),
      bride: compileProfile(form.profiles.bride, { required: true, who: '신부' }),
    }
  } catch (cause) {
    await showError(cause.message, profileField(cause.message))
    return
  }
  if (!groomFaces.value.length || !brideFaces.value.length) {
    await showError('신랑과 신부 얼굴 사진을 각각 1장 이상 올려 주세요.', groomFaces.value.length ? 'bride-photo' : 'groom-photo')
    return
  }
  if (!form.terms || !form.privacy || !form.refund) {
    await showError('약관, 개인정보, 환불 정책에 모두 동의해 주세요.', !form.terms ? 'terms' : !form.privacy ? 'privacy' : 'refund')
    return
  }
  confirmedExact.value = false
  reviewDialog.value?.showModal()
}

async function closeReview() {
  confirmedExact.value = false
  reviewDialog.value?.close()
}

async function sendOrder() {
  if (!confirmedExact.value || sending.value) return
  let profiles
  try {
    profiles = {
      groom: compileProfile(form.profiles.groom, { required: true, who: '신랑' }),
      bride: compileProfile(form.profiles.bride, { required: true, who: '신부' }),
    }
  } catch (cause) {
    await showError(cause.message, profileField(cause.message))
    return
  }
  sending.value = true
  try {
    const payload = new FormData()
    const { terms, privacy, refund, accounts, theme, design, date, time, venue, hall, address, subway, bus, parking, meal, greeting, ordererName, email, phone } = form
    payload.set('details', JSON.stringify({
      paymentMethod: form.paymentMethod, theme, design, profiles, date, time, venue, hall, address, subway, bus, parking, meal, greeting, ordererName, email, phone, accounts,
      consents: { terms, privacy, refund, version: consentVersion },
    }))
    const groups = [
      [groomFaces.value, 'groomFaces', 2048],
      [brideFaces.value, 'brideFaces', 2048],
      [gallery.value, 'gallery', 1600],
    ]
    for (const [items, field, edge] of groups) {
      for (const item of items) {
        const image = await prepareImage(item.file, edge)
        if (image.size > 8 * 1024 * 1024) throw new Error('사진을 줄여도 8MB를 넘습니다. 더 작은 사진을 올려 주세요.')
        payload.append(field, image, image.name)
      }
    }
    const response = await fetch('/api/orders', { method: 'POST', body: payload })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '신청을 저장하지 못했습니다.')
    if (form.paymentMethod === 'card') {
      reviewDialog.value?.close()
      location.replace(body.statusPath)
      return
    }
    result.value = body
    reviewDialog.value?.close()
    window.scrollTo(0, 0)
  } catch (cause) {
    await showError(cause instanceof TypeError ? '신청을 저장하지 못했습니다. 연결을 확인해 주세요.' : cause.message, cause.message?.includes('사진') ? 'groom-photo' : '')
  } finally {
    sending.value = false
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
      <template v-if="result">
        <div class="order-progress">
          <h1>신청 완료 · 입금 대기</h1>
          <p v-if="result.bank?.configured">아래 계좌로 {{ result.priceLabel }}을 입금해 주세요. 입금 메모에는 주문번호를 적어 주세요. <template v-if="directTheme">무비데이가 입금을 확인하면 바로 제작을 시작합니다.</template><template v-else>무비데이가 입금을 확인하면 시안 2장을 준비합니다. 시안이 준비되면 ‘내 주문 진행 확인’에서 마음에 드는 시안 1장을 골라 주세요.</template></p>
          <p v-else>입금 계좌 안내를 기다려 주세요. {{ directTheme ? '무비데이가 입금을 확인하면 바로 제작을 시작합니다.' : '무비데이가 입금을 확인하면 시안 2장을 준비합니다.' }}</p>
          <p v-if="result.draftEmailEnabled && !directTheme">시안이 준비되면 이메일로도 알려드려요.</p>
        </div>
        <p class="order-note">{{ directTheme ? '청첩장은 결제 확인 후 24시간 이내에 완성됩니다.' : productionTimeNotice }}</p>
        <section class="order-result" aria-labelledby="order-number-title">
          <h2 id="order-number-title">주문번호</h2>
          <p><strong>{{ result.number }}</strong></p>
          <p>금액 {{ result.priceLabel }}</p>
          <template v-if="result.bank?.configured">
            <p>은행 {{ result.bank.name }}<br>계좌 {{ result.bank.account }}<br>예금주 {{ result.bank.holder }}</p>
          </template>
          <p v-else>입금 계좌가 아직 설정되지 않았습니다. 주문번호는 발급되었으니 안내를 기다려 주세요.</p>
          <p v-if="result.greetingIsDefault" class="order-note">초대 문구를 비워 두셔서 기본 문구로 접수했습니다.</p>
          <p v-if="result.statusPath"><a :href="result.statusPath" class="order-status-link">내 주문 진행 확인</a></p>
          <p class="order-link-row">
            <input :value="statusHref" readonly aria-label="진행 주소" @focus="$event.target.select()">
            <button type="button" @click="copyStatus">{{ copied ? '복사했습니다' : '주소 복사' }}</button>
          </p>
          <p class="order-note">이 주소를 북마크해 두세요. 나중에 주문자 이름과 휴대폰 번호로도 <a href="/order/lookup">다시 찾을 수</a> 있습니다. 메일 발송이 설정된 경우 주문번호, 입금 계좌, 이 주소가 이메일로도 갑니다.</p>
        </section>
      </template>
      <form v-else ref="orderForm" novalidate @submit.prevent="submit">
        <h1>애니메이션 청첩장 신청</h1>
        <p class="order-lead">얼굴 사진으로 캐릭터를 만들고, 모바일 청첩장 링크를 제작합니다. 저택·극장·동화책 세 가지 테마 중 고르고, 색상은 세 가지 중에서 고를 수 있습니다. 회원가입 없이 주문할 수 있습니다.</p>
        <ol class="order-steps" aria-label="진행 순서">
          <li class="current">내용 입력</li>
          <li>내용 확인</li>
          <li>결제</li>
          <li v-if="!directTheme">시안 선택</li>
          <li>완성</li>
        </ol>
        <p class="order-price"><template v-if="directTheme">결제가 확인되면 올려 주신 사진으로 {{ themeLabel(form.theme) }}과 초대 영상이 바로 만들어집니다.</template><template v-else>결제가 확인되면 시안 2장 중 하나를 고르고, 그 시안으로 청첩장과 초대 영상이 만들어집니다.</template> 이름, 예식 일시, 예식장은 영상·자막·내레이션에 입력한 그대로 들어갑니다. 신청 후 입력 실수는 고칠 수 없고, 저희 실수로 잘못 나온 경우에만 다시 만듭니다. {{ directTheme ? '청첩장은 결제 확인 후 24시간 이내에 완성됩니다.' : productionTimeNotice }}</p>
        <p class="order-lock-notice" role="note">{{ animationEditLockedNotice }} 갤러리 사진, 인사말, 계좌, 주소와 오시는 길 안내는 완성 뒤에도 수정할 수 있습니다.</p>
        <p v-if="closed" class="order-error" role="status">오늘은 신청이 마감되었습니다. 내일 다시 신청해 주세요.</p>
        <p v-if="error" class="order-error" role="alert">{{ error }}</p>

        <div class="section-tools">
          <button type="button" @click="toggleSections">{{ allOpen ? '전체 접기' : '전체 펼치기' }}</button>
        </div>
        <fieldset :disabled="sending || closed" aria-labelledby="theme-section">
          <details class="order-section" open @toggle="updateSections">
            <summary id="theme-section" class="order-section-title">테마 선택</summary>
            <div class="order-themes">
              <label v-for="theme in invitationThemes" :key="theme.id" class="order-theme">
                <input v-model="form.theme" type="radio" name="theme" :value="theme.id" required>
                <img v-if="theme.image" class="order-theme-image" :src="theme.image" :alt="theme.name + ' 대표 이미지'" width="960" height="540">
                <strong>{{ theme.name }}</strong>
                <span class="order-theme-price">{{ themePrice(theme.id) }}</span>
                <span>{{ theme.summary }}</span>
                <a :href="sampleHref(theme.id)" target="_blank" rel="noopener">샘플 보기</a>
              </label>
            </div>
          </details>
        </fieldset>

        <fieldset :disabled="sending || closed" aria-labelledby="design-section">
          <details class="order-section" open @toggle="updateSections">
            <summary id="design-section" class="order-section-title">청첩장 색상 선택</summary>
            <div class="order-designs">
              <div v-for="design in invitationDesigns" :key="design.id" class="order-design" :style="{ '--design-color': design.color }">
                <label>
                  <input v-model="form.design" type="radio" name="design" :value="design.id" required>
                  <span class="order-design-swatch" aria-hidden="true"></span>
                  <strong>{{ design.name }}</strong>
                </label>
                <a :href="'/sample?design=' + design.id" target="_blank" rel="noopener" :aria-label="design.name + ' 미리보기 (새 창)'">미리보기</a>
              </div>
            </div>
          </details>
        </fieldset>

        <section v-if="info?.cardMode === 'TEST'" class="order-result">
          <strong>신용카드 결제 · {{ invitationDesign(form.design).name }}</strong>
          <CardPayment :design="invitationDesign(form.design).id" :price="priceLabel" />
        </section>
        <p v-if="info?.cardMode === 'LIVE'" class="order-note">신용카드 또는 계좌이체로 결제할 수 있습니다.</p>
        <p v-else-if="info && !info.cardMode" class="order-note">현재 계좌이체로 주문할 수 있습니다.</p>

        <fieldset v-for="person in people" :key="person.key" :disabled="sending || closed" :aria-labelledby="person.key + '-section'">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title" :id="person.key + '-section'">{{ person.label }} 프로필 카드</summary>
            <p class="order-note">카드에 그대로 들어갑니다. 이름 10자, 직업 15자, 취미 1~3개(각 12자), 성격·특징은 줄바꿈으로 최대 3문장이고 한 문장은 40자까지입니다.</p>
            <div class="order-grid">
              <label>{{ person.label }} 이름 <span class="order-counter">{{ chars(form.profiles[person.key].name) }}/{{ profileLimits.name }}</span><input v-model.trim="form.profiles[person.key].name" required maxlength="10" :data-field="person.key + '-name'" :autocomplete="person.key === 'groom' ? 'name' : 'off'"></label>
              <label>직업 <span class="order-counter">{{ chars(form.profiles[person.key].job) }}/{{ profileLimits.job }}</span><input v-model.trim="form.profiles[person.key].job" required maxlength="15" :data-field="person.key + '-job'"></label>
              <label v-for="index in 3" :key="index">
                <span class="order-field-name">취미 {{ index }}<template v-if="index > 1"> (선택)</template><span class="order-counter">{{ chars(form.profiles[person.key].hobbies[index - 1]) }}/{{ profileLimits.hobby }}</span></span>
                <input v-model.trim="form.profiles[person.key].hobbies[index - 1]" :required="index === 1" maxlength="12" :data-field="index === 1 ? person.key + '-hobby' : undefined">
              </label>
              <label>성격·특징
                <textarea v-model="form.profiles[person.key].traits" required rows="3" maxlength="150" placeholder="최대 3줄, 한 줄에 40자까지" :data-field="person.key + '-traits'"></textarea>
                <span class="order-counter" :class="{ over: traitMeter(form.profiles[person.key].traits).count > 3 || traitMeter(form.profiles[person.key].traits).longest > 40 }">
                  최대 3줄, 한 줄에 40자까지 · {{ traitMeter(form.profiles[person.key].traits).count }}/3줄 · 가장 긴 줄 {{ traitMeter(form.profiles[person.key].traits).longest }}/40자
                </span>
              </label>
            </div>
          </details>
        </fieldset>

        <fieldset :disabled="sending || closed" aria-labelledby="wedding-section">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title" id="wedding-section">예식 정보</summary>
            <div class="order-grid">
              <label>예식 날짜<input v-model="form.date" data-field="date" type="date" required min="1900-01-01" max="9999-12-31"></label>
              <label>예식 시간 (한국 시간)<input v-model="form.time" data-field="time" type="time" required></label>
              <label>예식장<input v-model.trim="form.venue" data-field="venue" required maxlength="100" placeholder="예: 무비데이 웨딩홀"></label>
              <label>홀 · 층 (선택)<input v-model.trim="form.hall" maxlength="100" placeholder="예: 1층 그랜드홀"></label>
              <p class="order-note">예식장 이름과 홀·층은 영상 자막과 내레이션에 입력한 그대로 들어갑니다. 비어 있으면 그 칸은 빠집니다.</p>
              <label>주소<input v-model.trim="form.address" data-field="address" required maxlength="200" autocomplete="street-address"></label>
            </div>
          </details>
        </fieldset>

        <fieldset :disabled="sending || closed" aria-labelledby="directions-section">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title" id="directions-section">오시는 길 · 안내 (선택)</summary>
            <div class="order-grid">
              <label>지하철 (선택)<textarea v-model.trim="form.subway" rows="2" maxlength="300"></textarea></label>
              <label>버스 (선택)<textarea v-model.trim="form.bus" rows="2" maxlength="300"></textarea></label>
              <label>주차 (선택)<textarea v-model.trim="form.parking" rows="2" maxlength="500"></textarea></label>
              <label>식사 (선택)<textarea v-model.trim="form.meal" rows="2" maxlength="500"></textarea></label>
            </div>
          </details>
        </fieldset>

        <fieldset :disabled="sending || closed" aria-labelledby="greeting-section">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title" id="greeting-section">초대 문구 (선택)</summary>
            <label>비워 두면 아래 기본 문구를 사용합니다
              <textarea v-model.trim="form.greeting" rows="5" maxlength="1000" :placeholder="defaultGreeting"></textarea>
            </label>
          </details>
        </fieldset>

        <fieldset :disabled="sending || closed" aria-labelledby="accounts-section">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title" id="accounts-section">마음 전하실 계좌 (선택, 최대 4곳)</summary>
            <div class="order-grid">
              <fieldset v-for="{ key, label } in accountSides" :key="key" class="order-account">
                <h3 class="order-section-title">{{ label }}</h3>
                <div class="order-grid">
                  <label>은행 (선택)<input v-model.trim="form.accounts[key].bank" maxlength="40"></label>
                  <label>예금주 (선택)<input v-model.trim="form.accounts[key].holder" maxlength="40"></label>
                  <label>계좌번호 (선택)<input v-model.trim="form.accounts[key].number" maxlength="60" inputmode="numeric" autocomplete="off"></label>
                </div>
              </fieldset>
            </div>
          </details>
        </fieldset>

        <fieldset :disabled="sending || closed" aria-labelledby="photos-section">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title" id="photos-section">사진</summary>
            <div class="order-grid">
              <p class="order-note">신랑·신부가 함께 나온 사진을 올려도 돼요.</p>
              <label>신랑 얼굴 사진 (1장)
                <input data-field="groom-photo" type="file" accept="image/jpeg,image/png,image/webp" multiple required @change="onGroomFaces">
              </label>
              <div v-if="groomFaces.length" class="order-files">
                <img v-for="item in groomFaces" :key="item.url" :src="item.url" :alt="item.name">
              </div>
              <label>신부 얼굴 사진 (1장)
                <input data-field="bride-photo" type="file" accept="image/jpeg,image/png,image/webp" multiple required @change="onBrideFaces">
              </label>
              <div v-if="brideFaces.length" class="order-files">
                <img v-for="item in brideFaces" :key="item.url" :src="item.url" :alt="item.name">
              </div>
              <label>갤러리 사진 (선택, 최대 20장)
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple @change="onGallery">
              </label>
              <p class="order-note">정면에서 얼굴이 가리지 않은 사진을 올려 주세요. 한 장에 20MB 이하, JPEG·PNG·WebP. 얼굴 사진은 캐릭터를 만들 때만 쓰고 청첩장에 그대로 올리지 않습니다. 갤러리 사진은 청첩장에 실물 사진으로 들어갑니다.</p>
              <div v-if="gallery.length" class="order-files">
                <img v-for="item in gallery" :key="item.url" :src="item.url" :alt="item.name">
              </div>
            </div>
          </details>
        </fieldset>

        <fieldset :disabled="sending || closed" aria-labelledby="orderer-section">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title" id="orderer-section">주문자</summary>
            <div class="order-grid">
              <label>주문자 이름<input v-model.trim="form.ordererName" data-field="orderer-name" required maxlength="30" autocomplete="name"></label>
              <label>휴대폰 번호<input v-model.trim="form.phone" data-field="phone" type="tel" required maxlength="30" autocomplete="tel" placeholder="010-0000-0000"></label>
              <label>이메일<input v-model.trim="form.email" data-field="email" type="email" required maxlength="120" autocomplete="email"></label>
            </div>
            <p class="order-note">주문자 이름과 휴대폰 번호로 신청 내역을 다시 찾습니다. 완성 안내는 이메일로 갑니다.</p>
          </details>
        </fieldset>

        <fieldset v-if="info?.cardMode === 'LIVE'" :disabled="sending || closed" aria-label="결제 수단">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title">결제 수단 · {{ priceLabel }}</summary>
            <label class="order-check"><input v-model="form.paymentMethod" type="radio" value="card">신용카드 (이지페이)</label>
            <label class="order-check"><input v-model="form.paymentMethod" type="radio" value="bank">계좌이체</label>
          </details>
        </fieldset>
        <fieldset :disabled="sending || closed" aria-labelledby="consent-section">
          <details class="order-section" @toggle="updateSections">
            <summary class="order-section-title" id="consent-section">약관 동의</summary>
            <div class="order-grid">
              <label class="order-check"><input v-model="form.terms" data-field="terms" type="checkbox" required> <span><a href="/terms" target="_blank" rel="noopener">이용약관</a>을 읽었고 동의합니다.</span></label>
              <label class="order-check"><input v-model="form.privacy" data-field="privacy" type="checkbox" required> <span><a href="/privacy" target="_blank" rel="noopener">개인정보 처리방침</a>에 동의합니다. 얼굴 사진은 캐릭터 제작에 사용하며, 청첩장에 쓰이지 않는 파일은 완성 또는 취소 후 30일, 청첩장 페이지와 초대 영상은 예식일로부터 6개월 뒤 삭제될 수 있습니다. 초대 영상과 고객이 올린 사진은 비공개 구글 드라이브에 보관될 수 있습니다.</span></label>
              <label class="order-check"><input v-model="form.refund" data-field="refund" type="checkbox" required> <span><a href="/refund" target="_blank" rel="noopener">환불 정책</a>을 읽었고, 맞춤 제작이 시작된 뒤에는 청약철회가 제한되는 것에 동의합니다. 입력 실수는 다시 만들지 않습니다.</span></label>
            </div>
          </details>
        </fieldset>
        <p v-if="error" ref="submitError" class="order-error order-error-submit" role="alert">{{ error }}</p>
        <button class="order-submit" type="submit" :disabled="sending || closed">내용 확인하고 신청</button>
      </form>
      <ContactBlock :contacts="info?.contacts || null" policy />
      <BusinessFooter />
      <dialog ref="reviewDialog" class="order-review" @cancel.prevent="closeReview">
        <h2>영상에 들어갈 내용</h2>
        <p>아래 이름, 예식 일시, 예식장은 초대 영상의 자막과 내레이션에 입력하신 그대로 들어갑니다. 신청한 뒤에는 입력 실수로 이 글을 바꿀 수 없습니다. 결과가 저희 실수로 잘못 나온 경우에만 다시 만듭니다.</p>
        <p class="order-lock-notice" role="note">{{ animationEditLockedNotice }}</p>
        <dl>
          <dt>신랑</dt><dd>{{ form.profiles.groom.name }}</dd>
          <dt>신부</dt><dd>{{ form.profiles.bride.name }}</dd>
          <dt>청첩장 색상</dt><dd>{{ invitationDesign(form.design).name }}</dd>
          <dt>결제</dt><dd>{{ priceLabel }} · {{ form.paymentMethod === 'card' ? '신용카드' : '계좌이체' }}</dd>
          <dt>예식 일시</dt><dd>{{ reviewWhen }}</dd>
          <dt>예식장</dt><dd>{{ form.venue }}</dd>
          <dt>홀 · 층</dt><dd>{{ form.hall || '입력 없음' }}</dd>
        </dl>
        <p v-if="error" class="order-error" role="alert">{{ error }}</p>
        <label class="order-check"><input v-model="confirmedExact" type="checkbox"> <span>위 내용이 정확하고, 영상·자막·내레이션에 그대로 들어가는 것에 동의합니다.</span></label>
        <button class="order-submit" type="button" :disabled="!confirmedExact || sending" @click="sendOrder">{{ sending ? '신청하는 중…' : form.paymentMethod === 'card' ? '신청 후 카드 결제로 이동' : '이 내용으로 신청하기' }}</button>
        <button class="order-quiet" type="button" :disabled="sending" @click="closeReview">다시 수정</button>
      </dialog>
    </div>
  </div>
</template>

<style scoped>
.section-tools { display: flex; justify-content: flex-end; margin-top: .5rem; }
.section-tools button {
  background: transparent; border: 0; color: var(--accent); font-size: .9rem;
  font-weight: 600; padding: .65rem .3rem; cursor: pointer;
}
.order-page form > fieldset { margin-top: .55rem; padding: 0 1rem; min-width: 0; }
.section-tools + fieldset { margin-top: 0; }
.order-section[open] { padding-bottom: 1rem; }
.order-section > summary.order-section-title {
  display: flex; align-items: center; justify-content: space-between; gap: .75rem;
  min-height: 3.5rem; margin: 0 -1rem; padding: .85rem 1rem;
  cursor: pointer; list-style: none; border-radius: 1.2rem;
}
.order-section > summary::-webkit-details-marker { display: none; }
.order-section > summary::after {
  content: ''; flex: none; width: .48rem; height: .48rem; margin: -.2rem .35rem 0 0;
  border: solid var(--accent); border-width: 0 2px 2px 0; transform: rotate(45deg);
}
.order-section[open] > summary::after { transform: rotate(225deg); margin-top: .2rem; }
.order-section > summary:focus-visible { outline: 2px solid var(--accent); }
</style>
