<script setup>
import { invitationDesign } from '../invitation-designs.js'
import { computed, onMounted, ref } from 'vue'
import { accountSides } from '../accounts.js'
import { generatedImageRoles, generatedVideoRoles, orderStatuses, roleLabels, statusLabel } from '../order-shared.js'
import './admin.css'

const orders = ref([])
const photoOrders = ref([])
const statuses = ref(orderStatuses)
const filter = ref('')
const selectedId = ref('')
const message = ref('')
const mailDraft = ref(null)
const busy = ref(false)
const bank = ref(null)
const mailConfigured = ref(false)
const uploadRole = ref('main')
const uploadFile = ref(null)
const note = ref('')

const selected = computed(() => orders.value.find(order => order.id === selectedId.value) || photoOrders.value.find(order => order.id === selectedId.value) || null)
const visible = computed(() => {
  const invitationRows = orders.value.map(order => ({ ...order, productType: 'animation-invitation', productLabel: '애니메이션 청첩장' }))
  const photoRows = photoOrders.value.map(order => ({ ...order, productLabel: order.productLabel || '포토 식전영상' }))
  const rows = [...invitationRows, ...photoRows].sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0))
  return filter.value ? rows.filter(order => order.status === filter.value) : rows
})
const uploadRoles = computed(() => [...generatedImageRoles, ...generatedVideoRoles].map(id => ({ id, label: roleLabels[id] || id })))

onMounted(() => {
  document.title = '주문 관리 | 무비데이'
  load()
})

function when(value) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' }).format(value)
}

async function load() {
  message.value = ''
  try {
    const response = await fetch('/api/admin/orders')
    if (!response.ok) throw new Error('주문 목록을 불러오지 못했습니다.')
    const body = await response.json()
    orders.value = body.orders
    statuses.value = body.statuses
    bank.value = body.bank
    mailConfigured.value = body.mailConfigured
    const photoResponse = await fetch('/api/admin/photo-orders')
    photoOrders.value = photoResponse.ok ? (await photoResponse.json()).orders : []
    const requested = new URLSearchParams(location.search).get('order')
    const known = id => orders.value.some(order => order.id === id) || photoOrders.value.some(order => order.id === id)
    if (!selectedId.value && requested && known(requested)) selectedId.value = requested
    else if (!known(selectedId.value)) selectedId.value = visible.value[0]?.id || ''
  } catch (error) {
    message.value = error.message
  }
}

function filesOf(order, roles) {
  return order.files.filter(file => roles.includes(file.role))
}

async function changeStatus() {
  if (!selected.value || busy.value) return
  busy.value = true
  message.value = ''
  try {
    const response = await fetch('/api/admin/orders/' + selected.value.id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: selected.value.status, note: note.value }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '상태를 바꾸지 못했습니다.')
    replaceOrder(body)
    note.value = ''
    message.value = '상태를 ' + body.statusLabel + '로 저장했습니다. 제작 알림 결과는 잠시 후 아래에 표시됩니다.'
    const orderId = body.id
    window.setTimeout(() => refreshOne(orderId), 2500)
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

function replaceOrder(order) {
  orders.value = [order, ...orders.value.filter(item => item.id !== order.id)]
  selectedId.value = order.id
}

async function refreshOne(id) {
  if (selectedId.value !== id) return
  try {
    const response = await fetch('/api/admin/orders/' + id)
    if (!response.ok || selectedId.value !== id) return
    replaceOrder(await response.json())
  } catch {
    // The status is already saved. The webhook line appears on the next refresh.
  }
}

function webhookLabel(item) {
  if (item.event === 'payment_confirmed') return '결제확인'
  if (item.event === 'draft_selected') return '시안 선택'
  if (item.event === 'revision_requested') return '수정요청'
  if (item.event === 'order.created') return '새 주문'
  if (item.event === 'mail') return '고객 메일'
  if (item.event === 'order.status_changed') return '상태 변경' + (item.to ? ' → ' + statusLabel(item.to) : '')
  return item.event || '알림'
}

async function createDraft(makeNew = false) {
  if (!selected.value || busy.value) return
  busy.value = true
  message.value = ''
  try {
    const response = await fetch('/api/admin/orders/' + selected.value.id + '/draft' + (makeNew ? '?new=1' : ''), { method: 'POST' })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '초안을 만들지 못했습니다.')
    await load()
    selectedId.value = selected.value?.id || selectedId.value
    message.value = body.existed ? '이미 연결된 초안이 있습니다.' : '청첩장 초안을 만들었습니다.'
    if (body.invitationId) window.location.assign('/admin?draft=' + body.invitationId)
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

async function uploadGenerated() {
  if (!selected.value || !uploadFile.value || busy.value) return
  busy.value = true
  message.value = ''
  try {
    const payload = new FormData()
    payload.set('role', uploadRole.value)
    payload.set('file', uploadFile.value)
    const response = await fetch('/api/admin/orders/' + selected.value.id + '/files', { method: 'POST', body: payload })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '파일을 올리지 못했습니다.')
    replaceOrder(body)
    uploadFile.value = null
    message.value = (roleLabels[uploadRole.value] || '파일') + '을 주문에 저장했습니다.'
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

async function sendLink() {
  if (!selected.value || busy.value) return
  const warning = mailConfigured.value
    ? '고객 이메일로 청첩장 링크를 보냅니다. 이 버튼을 눌렀을 때만 발송됩니다.'
    : '메일 서버가 설정되지 않았습니다. 보낼 내용을 준비만 하고, 메일은 나가지 않습니다.'
  if (!window.confirm(warning)) return
  busy.value = true
  mailDraft.value = null
  try {
    const response = await fetch('/api/admin/orders/' + selected.value.id + '/send-link', { method: 'POST' })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '링크 전달을 준비하지 못했습니다.')
    if (body.sent) {
      message.value = '고객 이메일로 링크를 보냈습니다.'
      await load()
    } else {
      mailDraft.value = body
      message.value = '메일 설정이 없어 발송하지 않았습니다. 아래 내용을 복사해 직접 보내 주세요.'
    }
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

async function markDelivered() {
  if (!selected.value || busy.value) return
  if (!window.confirm('고객에게 링크를 전달한 것으로 표시합니다. 메일은 보내지 않습니다.')) return
  busy.value = true
  try {
    const response = await fetch('/api/admin/orders/' + selected.value.id + '/mark-delivered', { method: 'POST' })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new Error(body?.error || '표시하지 못했습니다.')
    replaceOrder(body)
    message.value = '전달 완료로 표시했습니다.'
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

async function movePhotos() {
  busy.value = true
  message.value = ''
  let moved = 0
  try {
    for (let step = 0; step < 80; step += 1) {
      const response = await fetch('/api/admin/orders/drive-photos?limit=5', { method: 'POST' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || '사진을 옮기지 못했습니다.')
      moved += body.moved || 0
      if (body.failed?.length) throw new Error(body.failed[0].error || '일부 사진을 옮기지 못했습니다.')
      if (!body.pending) break
      if (!body.moved) throw new Error('사진을 옮기지 못했습니다. 서버 파일은 그대로입니다.')
    }
    message.value = moved ? '고객 사진 ' + moved + '장을 드라이브로 옮겼습니다.' : '서버에 남은 고객 사진이 없습니다.'
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

async function moveFiles() {
  busy.value = true
  message.value = ''
  let moved = 0
  try {
    for (let step = 0; step < 80; step += 1) {
      const response = await fetch('/api/admin/orders/drive-files?limit=5', { method: 'POST' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || '파일을 옮기지 못했습니다.')
      moved += (body.moved || 0) + (body.cleared || 0)
      if (body.failed?.length) throw new Error(body.failed[0].error || '일부 파일을 옮기지 못했습니다.')
      if (!body.pending) break
      if (!(body.moved || body.cleared)) throw new Error('파일을 옮기지 못했습니다. 서버 파일은 그대로입니다.')
    }
    message.value = moved ? '제작 이미지와 청첩장 파일 ' + moved + '개를 드라이브로 옮겼습니다.' : '서버에 남은 제작 이미지와 청첩장 파일이 없습니다.'
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

async function moveVideos() {
  busy.value = true
  message.value = ''
  let moved = 0
  try {
    for (let step = 0; step < 100; step += 1) {
      const response = await fetch('/api/admin/orders/drive-videos?limit=1', { method: 'POST' })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || '영상을 옮기지 못했습니다.')
      moved += (body.moved || 0) + (body.cleared || 0)
      if (body.failed?.length) throw new Error(body.failed[0].error || '일부 영상을 옮기지 못했습니다.')
      if (!body.pending) break
      if (!(body.moved || body.cleared)) throw new Error('영상을 옮기지 못했습니다. 서버 파일은 그대로입니다.')
    }
    message.value = moved ? '초대 영상 ' + moved + '개를 드라이브로 옮겼습니다.' : '서버에 남은 초대 영상이 없습니다.'
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    message.value = '내용을 복사했습니다.'
  } catch {
    message.value = '내용을 선택해서 복사해 주세요.'
  }
}
</script>

<template>
  <div class="admin">
    <header class="admin-bar">
      <strong>무비데이</strong>
      <span>주문</span>
      <a href="/admin">청첩장</a>
    </header>
    <div class="admin-layout">
      <aside class="admin-side">
        <button type="button" class="admin-primary" @click="load">새로고침</button>
        <div class="order-filters">
          <button type="button" :aria-pressed="filter === ''" @click="filter = ''">전체</button>
          <button v-for="status in statuses" :key="status.id" type="button" :aria-pressed="filter === status.id" @click="filter = status.id">{{ status.label }}</button>
        </div>
        <p v-if="!visible.length">주문이 없습니다.</p>
        <button v-for="order in visible" :key="order.id" type="button" class="admin-draft" :aria-pressed="order.id === selectedId" @click="selectedId = order.id; mailDraft = null">
          {{ order.number }}
          <small>{{ order.productLabel }} · {{ order.groom }} · {{ order.bride }} · {{ order.statusLabel }}</small>
        </button>
      </aside>
      <main v-if="selected?.productType === 'photo-ceremony'" class="admin-main">
        <h1>{{ selected.number }}</h1>
        <p class="admin-note">상품 포토 식전영상 · 테스트 · {{ selected.statusLabel }}</p>
        <p>{{ selected.groom }} · {{ selected.bride }} · {{ selected.weddingDate }}</p>
        <dl class="order-facts">
          <div><dt>주문자</dt><dd>{{ selected.ordererName }}</dd></div>
          <div><dt>휴대폰</dt><dd>{{ selected.phone }}</dd></div>
          <div><dt>이메일</dt><dd>{{ selected.email }}</dd></div>
          <div><dt>음악</dt><dd>{{ selected.songTitle }}</dd></div>
        </dl>
        <h2>폴라로이드 문구</h2>
        <ul>
          <li v-for="(caption, index) in selected.captions" :key="index">{{ caption.kr }} / {{ caption.en }}</li>
        </ul>
        <h2>고객 사진</h2>
        <div class="order-photos">
          <figure v-for="file in selected.photos" :key="file.id">
            <img :src="file.url" :alt="file.name">
            <figcaption>{{ file.name }}</figcaption>
            <a :href="file.url + '?download=1'">다운로드</a>
          </figure>
        </div>
        <h2>완성 영상</h2>
        <p v-if="selected.video"><a :href="selected.video.url + '?download=1'">식전영상 다운로드</a></p>
        <p v-else class="admin-note">아직 완성 영상이 없습니다.</p>
        <p v-if="selected.failureNote" class="admin-note">{{ selected.failureNote }}</p>
        <p v-if="message" class="admin-note" role="status">{{ message }}</p>
      </main>
      <main v-else-if="selected" class="admin-main">
        <h1>{{ selected.number }}</h1>
        <p class="admin-note">상품 애니메이션 청첩장</p>
        <p class="admin-note">{{ selected.groom }} · {{ selected.bride }} · {{ selected.weddingDate }} {{ selected.payload.time }} · {{ selected.priceLabel }} · {{ selected.payload.cardId ? "신용카드" : "계좌이체" }}</p>
        <p v-if="!bank?.configured" class="admin-note">입금 계좌 환경변수가 비어 있습니다. 고객 화면에는 계좌 대신 안내 대기 문구가 나갑니다.</p>
        <p v-else class="admin-note">안내 계좌 {{ bank.name }} {{ bank.account }} {{ bank.holder }}</p>
        <p v-if="selected.revisionCount > 0" class="admin-note">수정 상태로 바뀐 횟수 {{ selected.revisionCount }}회. 고객 화면에서는 수정 신청을 받지 않습니다.</p>
        <p class="admin-note">청첩장에 쓰지 않는 파일 삭제 예정 {{ when(selected.filesPurgeAt) }} · 청첩장 페이지 정리일 {{ selected.pagePurgeOn }}</p>
        <div class="admin-actions">
          <button type="button" :disabled="busy" @click="moveVideos">서버에 남은 초대 영상을 드라이브로 옮기기</button>
          <button type="button" :disabled="busy" @click="movePhotos">서버에 남은 고객 사진을 드라이브로 옮기기</button>
          <button type="button" :disabled="busy" @click="moveFiles">서버에 남은 제작 이미지와 청첩장 파일을 드라이브로 옮기기</button>
        </div>

        <div class="admin-grid">
          <label>상태
            <select v-model="selected.status">
              <option v-for="status in statuses" :key="status.id" :value="status.id">{{ status.label }}</option>
            </select>
          </label>
          <label>메모<input v-model.trim="note" maxlength="500" placeholder="입금 확인, 수정 요청 등"></label>
        </div>
        <div class="admin-actions">
          <button type="button" class="admin-primary" :disabled="busy" @click="changeStatus">상태 저장</button>
        </div>
        <h2>제작 알림</h2>
        <p class="admin-note">계좌이체만 직접 확인해 주세요. 카드 승인 확인은 자동입니다. 카드 환불은 포트원에서 별도로 처리해 주세요. 그 순간 봇에 알림이 가고, 이후 시안 선택과 공개는 자동입니다. 알림 실패는 여기 남습니다.</p>
        <p v-if="!selected.webhookLog?.length" class="admin-note">아직 알림 기록이 없습니다.</p>
        <ul v-else class="order-webhook">
          <li v-for="(item, index) in selected.webhookLog" :key="index" :class="{ 'order-webhook-fail': !item.ok }">
            {{ when(item.createdAt) }} · {{ webhookLabel(item) }} · {{ item.ok ? '전송됨' : '실패 ' + item.error }}
          </li>
        </ul>

        <h2>신청 내용</h2>
        <dl class="order-facts">
          <div><dt>주문자</dt><dd>{{ selected.ordererName || '—' }}</dd></div>
          <div><dt>휴대폰</dt><dd>{{ selected.phone }}</dd></div>
          <div><dt>이메일</dt><dd>{{ selected.email }}</dd></div>
          <div><dt>청첩장 디자인</dt><dd>{{ invitationDesign(selected.payload.design).name }}</dd></div>
          <div><dt>예식장</dt><dd>{{ selected.payload.venue }} {{ selected.payload.hall }}</dd></div>
          <div><dt>주소</dt><dd>{{ selected.payload.address }}</dd></div>
          <div><dt>지하철</dt><dd>{{ selected.payload.subway || '—' }}</dd></div>
          <div><dt>버스</dt><dd>{{ selected.payload.bus || '—' }}</dd></div>
          <div><dt>주차</dt><dd>{{ selected.payload.parking || '—' }}</dd></div>
          <div><dt>식사</dt><dd>{{ selected.payload.meal || '—' }}</dd></div>
        </dl>
        <h2>프로필 카드 문구</h2>
        <div v-if="selected.profiles" class="profile-sheets">
          <article v-for="side in [{ key: 'groom', label: '신랑' }, { key: 'bride', label: '신부' }]" :key="side.key">
            <p class="profile-sheet-role">{{ side.label }}</p>
            <h3>{{ selected.profiles[side.key].name }}</h3>
            <p><span>직업</span> {{ selected.profiles[side.key].job }}</p>
            <div>
              <span>취미</span>
              <ul>
                <li v-for="hobby in selected.profiles[side.key].hobbies" :key="hobby">{{ hobby }}</li>
              </ul>
            </div>
            <p><span>성격·특징</span> {{ selected.profiles[side.key].traits.join(' ') }}</p>
          </article>
        </div>
        <h2>초대 문구</h2>
        <p class="order-copy">{{ selected.payload.greeting }}</p>
        <p v-if="selected.payload.greetingIsDefault" class="admin-note">고객이 비워 두어 기본 문구를 넣었습니다.</p>
        <h2>계좌</h2>
        <ul class="order-accounts">
          <li v-for="{ key, label } in accountSides" :key="key">
            {{ label }} · {{ selected.payload.accounts?.[key]?.bank || '—' }} · {{ selected.payload.accounts?.[key]?.holder || '—' }} · {{ selected.payload.accounts?.[key]?.number || '없음' }}
          </li>
        </ul>
        <h2>동의 기록</h2>
        <p class="admin-note">버전 {{ selected.consents.version }} · {{ when(selected.consents.acceptedAt) }}</p>

        <h2>고객 사진</h2>
        <p><a :href="'/api/admin/orders/' + selected.id + '/photos.zip'">고객 사진 ZIP 받기</a></p>
        <div class="order-photos">
          <figure v-for="file in filesOf(selected, ['groom-face', 'bride-face', 'gallery'])" :key="file.id">
            <img :src="'/api/admin/orders/' + selected.id + '/files/' + file.id" :alt="file.roleLabel">
            <figcaption>{{ file.roleLabel }}</figcaption>
            <a :href="'/api/admin/orders/' + selected.id + '/files/' + file.id + '?download=1'">다운로드</a>
          </figure>
        </div>

        <h2>생성된 파일</h2>
        <ul>
          <li v-for="file in filesOf(selected, uploadRoles.map(role => role.id))" :key="file.id">
            {{ file.roleLabel }} · {{ file.name }}
            <a :href="'/api/admin/orders/' + selected.id + '/files/' + file.id + '?download=1'">다운로드</a>
          </li>
        </ul>
        <div class="admin-grid">
          <label>종류
            <select v-model="uploadRole">
              <option v-for="role in uploadRoles" :key="role.id" :value="role.id">{{ role.label }}</option>
            </select>
          </label>
          <label>파일<input type="file" @change="uploadFile = $event.target.files[0] || null"></label>
        </div>
        <div class="admin-actions">
          <button type="button" :disabled="busy || !uploadFile" @click="uploadGenerated">생성 파일 올리기</button>
        </div>

        <h2>청첩장 초안</h2>
        <div class="admin-actions">
          <button type="button" class="admin-primary" :disabled="busy" @click="createDraft(false)">{{ selected.invitationId ? '연결된 초안 열기' : '이 주문으로 초안 만들기' }}</button>
          <button v-if="selected.invitationId" type="button" :disabled="busy" @click="createDraft(true)">새 초안으로 다시 만들기</button>
        </div>
        <p v-if="selected.invitationId" class="admin-note">초안 ID {{ selected.invitationId }}. 얼굴 사진은 청첩장에 넣지 않습니다. 청첩장에 연결된 파일은 페이지 정리일까지 남습니다.</p>

        <h2>고객에게 링크 전달</h2>
        <p class="admin-note">자동으로 보내지 않습니다. {{ mailConfigured ? '메일 서버가 설정되어 있어 아래 버튼을 누르면 그 순간 발송됩니다.' : '메일 서버가 없습니다. 버튼을 눌러도 메일은 나가지 않고, 복사할 내용만 만듭니다.' }} 공개 승인 대기 또는 완료 상태이고 청첩장이 공개되어 있어야 합니다.</p>
        <div class="admin-actions">
          <button type="button" :disabled="busy" @click="sendLink">{{ mailConfigured ? '고객 이메일로 보내기' : '보낼 내용 준비' }}</button>
          <button type="button" :disabled="busy" @click="markDelivered">전달 완료로 표시</button>
        </div>
        <p v-if="selected.customerNotifiedAt" class="admin-note">전달 표시 {{ when(selected.customerNotifiedAt) }}</p>
        <div v-if="mailDraft" class="order-mail">
          <p>받는 사람 {{ mailDraft.to }}</p>
          <p>{{ mailDraft.subject }}</p>
          <textarea :value="mailDraft.text" rows="12" readonly></textarea>
          <button type="button" @click="copyText(mailDraft.text)">내용 복사</button>
        </div>
        <p v-if="message" class="admin-note" role="status">{{ message }}</p>
      </main>
      <main v-else class="admin-main">
        <h1>주문</h1>
        <p>{{ message || '아직 들어온 주문이 없습니다.' }}</p>
      </main>
    </div>
  </div>
</template>
