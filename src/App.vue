<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import QRCode from 'qrcode'
import Guestbook from './Guestbook.vue'
import { invitationUrl } from './invitation-url.js'
import { accountList } from './accounts.js'
import defaultInvitation from './data/invitation.json'
import { calendarDays, daysUntil, weddingTime } from './wedding-date.js'

const props = defineProps({ details: Object, preview: Boolean, invitationId: String, homeAccounts: Object })
const invitation = props.details ?? {
  ...defaultInvitation,
  ...JSON.parse(import.meta.env.VITE_INVITATION_DETAILS || '{}'),
}
const { couple, date, time, greeting, venue, video, photos } = invitation
const accounts = computed(() => props.homeAccounts ? accountList(props.homeAccounts) : invitation.accounts || [])
const calendar = calendarDays(date)
const dateLabel = weddingTime(date, time)
const weekdays = ['일', '월', '화', '수', '목', '금', '토']
const now = ref(new Date())
const dayCount = computed(() => daysUntil(date, now.value))
const countdown = computed(() => dayCount.value === 0 ? 'D-DAY' : dayCount.value > 0 ? 'D−' + dayCount.value : 'D+' + Math.abs(dayCount.value))
const title = couple.groom + ' · ' + couple.bride + '의 결혼식'
const inviteIsOnline = !props.preview && /^https?:$/.test(window.location.protocol)
const shareUrl = invitationUrl(window.location.pathname, window.location.origin).href
const videoFailed = ref(false)
const videoPlayer = ref()
const videoStarted = ref(false)
const fallbackVideoPoster = photos[0]?.src || ''
const videoPoster = ref(video.poster || fallbackVideoPoster)
const status = ref('')
const copyValue = ref('')
const copyDialog = ref()
const photoDialog = ref()
const qrDialog = ref()
const photoIndex = ref(0)
const qrImage = ref('')
const qrMessage = ref('')
let clock
let statusTimer

onMounted(() => {
  if (!props.preview) document.title = title + ' | 무비데이'
  clock = setInterval(() => { now.value = new Date() }, 1000)
})
onUnmounted(() => {
  clearInterval(clock)
  clearTimeout(statusTimer)
})

function handlePosterError() {
  videoPoster.value = videoPoster.value === fallbackVideoPoster ? '' : fallbackVideoPoster
}

async function playInvitation() {
  try {
    await videoPlayer.value.play()
    videoPlayer.value.focus()
  } catch {
    videoStarted.value = true
    announce('영상 아래의 재생 버튼을 눌러 주세요.')
  }
}

function announce(message) {
  status.value = message
  clearTimeout(statusTimer)
  statusTimer = setTimeout(() => { status.value = '' }, 3000)
}

async function copy(text, label) {
  try {
    await navigator.clipboard.writeText(text)
    announce(label + '을 복사했어요.')
  } catch {
    copyValue.value = text
    copyDialog.value.showModal()
  }
}

async function share() {
  if (navigator.share) {
    try {
      await navigator.share({ title, url: shareUrl })
      return
    } catch (error) {
      if (error.name === 'AbortError') return
    }
  }
  await copy(shareUrl, '청첩장 링크')
}

async function openQr() {
  qrDialog.value.showModal()
  if (qrImage.value) return
  qrMessage.value = 'QR 코드를 만드는 중입니다.'
  try {
    qrImage.value = await QRCode.toDataURL(shareUrl, { width: 320, margin: 4, errorCorrectionLevel: 'M' })
  } catch {
    qrMessage.value = 'QR 코드를 만들 수 없습니다. 링크를 복사해 주세요.'
  }
}

function showPhoto(index) {
  photoIndex.value = index
  photoDialog.value.showModal()
}

function changePhoto(direction) {
  photoIndex.value = (photoIndex.value + direction + photos.length) % photos.length
}

const mapQuery = encodeURIComponent(venue.address.replace(/\s*\(예시 주소\)$/, ''))
</script>

<template>
  <header class="site-header">
    <a class="wordmark" href="#cover" aria-label="청첩장 첫 화면">MOVIEDAY</a>
    <nav aria-label="청첩장 메뉴">
      <a href="#schedule">예식 안내</a>
      <a v-if="photos.length" href="#gallery">갤러리</a>
      <a href="#location">오시는 길</a>
    </nav>
  </header>

  <main class="page">
    <section id="cover" class="cover" aria-labelledby="names">
      <div class="cover-text">
        <p class="eyebrow">THE WEDDING OF</p>
        <h1 id="names">{{ couple.groom }} <span>&amp;</span> {{ couple.bride }}</h1>
        <p class="date-number">{{ date.replaceAll('-', ' . ') }}</p>
        <p>{{ dateLabel }}<br>{{ venue.name }} · {{ venue.hall }}</p>
        <a class="cover-link" href="#schedule">{{ countdown }} <span>예식 날짜</span></a>
      </div>
      <img v-if="photos.length" class="cover-photo" :src="photos[0].src" :alt="photos[0].alt" fetchpriority="high">
    </section>

    <section v-if="greeting.length" class="section greeting" aria-labelledby="greeting-title">
      <p class="eyebrow">INVITATION</p>
      <h2 id="greeting-title">소중한 분들을 초대합니다</h2>
      <p class="greeting-copy"><span v-for="line of greeting" :key="line">{{ line }}</span></p>
    </section>

    <section class="section panel" aria-labelledby="video-title">
      <p class="eyebrow">WEDDING FILM</p>
      <h2 id="video-title">영상으로 전하는 초대</h2>
      <div v-if="video.src && !videoFailed" class="video-frame">
        <video ref="videoPlayer" :src="video.src"
          controls playsinline preload="metadata" @playing="videoStarted = true" @error="videoFailed = true">
          브라우저에서 영상 재생을 지원하지 않습니다.
        </video>
        <img v-if="videoPoster && !videoStarted" class="video-poster" :src="videoPoster" alt="" @error="handlePosterError">
        <button v-if="videoPoster && !videoStarted" type="button" class="video-play" @click="playInvitation">
          초대 영상 보기
        </button>
      </div>
      <p v-else class="video-placeholder">{{ videoFailed ? '영상을 불러올 수 없어요.' : '초대 영상은 아직 공개되지 않았어요.' }}</p>
    </section>

    <section id="schedule" class="section" aria-labelledby="schedule-title">
      <p class="eyebrow">SAVE THE DATE</p>
      <h2 id="schedule-title">예식 안내</h2>
      <p>{{ dateLabel }}<br>{{ venue.name }} · {{ venue.hall }}</p>
      <table class="calendar">
        <caption>{{ calendar.year }}년 {{ calendar.month }}월</caption>
        <thead><tr><th v-for="day of weekdays" :key="day" scope="col">{{ day }}</th></tr></thead>
        <tbody>
          <tr v-for="row in Math.ceil(calendar.cells.length / 7)" :key="row">
            <td v-for="column in 7" :key="column">
              <span v-if="calendar.cells[(row - 1) * 7 + column - 1] === calendar.day"
                class="wedding-day" :aria-label="calendar.day + '일 결혼식'">{{ calendar.day }}</span>
              <span v-else>{{ calendar.cells[(row - 1) * 7 + column - 1] }}</span>
            </td>
          </tr>
        </tbody>
      </table>
      <p class="countdown">{{ countdown }}</p>
    </section>

    <section v-if="photos.length" id="gallery" class="section" aria-labelledby="gallery-title">
      <p class="eyebrow">GALLERY</p>
      <h2 id="gallery-title">우리의 순간</h2>
      <div class="gallery">
        <button v-for="(photo, index) in photos" :key="photo.src" type="button" @click="showPhoto(index)" :aria-label="photo.alt + ' 크게 보기'">
          <img :src="photo.src" :alt="photo.alt" loading="lazy">
        </button>
      </div>
    </section>

    <section id="location" class="section panel" aria-labelledby="location-title">
      <p class="eyebrow">LOCATION</p>
      <h2 id="location-title">오시는 길</h2>
      <p><strong>{{ venue.name }} · {{ venue.hall }}</strong><br>{{ venue.address }}</p>
      <div class="actions">
        <a class="button" :href="'https://map.naver.com/p/search/' + mapQuery" target="_blank" rel="noopener noreferrer">네이버 지도</a>
        <a class="button" :href="'https://map.kakao.com/link/search/' + mapQuery" target="_blank" rel="noopener noreferrer">카카오맵</a>
      </div>
    </section>

    <section v-if="accounts.length" class="section" aria-labelledby="accounts-title">
      <p class="eyebrow">WITH LOVE</p>
      <h2 id="accounts-title">마음 전하실 곳</h2>
      <div class="accounts">
        <details v-for="account in accounts" :key="account.side + account.number">
          <summary>{{ account.side }} 계좌</summary>
          <p>{{ account.bank }} {{ account.number }}<template v-if="account.holder"><br>예금주 {{ account.holder }}</template></p>
          <button class="button" type="button" @click="copy(account.number, '계좌번호')">계좌번호 복사</button>
        </details>
      </div>
    </section>

    <Guestbook v-if="invitationId" :invitation-id="invitationId" />

    <footer class="section share" v-if="inviteIsOnline">
      <h2>청첩장 공유</h2>
      <div class="actions">
        <button class="button gold" type="button" @click="share">링크 공유</button>
        <button class="button" type="button" @click="openQr">QR 코드</button>
      </div>
      <p v-if="invitation.isSample" class="sample-note">확인용 미리보기입니다. 이름과 예식 정보는 예시입니다.</p>
    </footer><p v-else-if="!preview" class="section sample-note">확인용 미리보기입니다. 이름과 예식 정보는 예시입니다.</p>
  </main>

  <p class="toast" role="status" :class="{ visible: status }">{{ status }}</p>

  <dialog ref="photoDialog" class="photo-dialog" aria-label="갤러리 사진" @keydown.left="changePhoto(-1)" @keydown.right="changePhoto(1)">
    <form method="dialog"><button class="button" autofocus>닫기</button></form>
    <img v-if="photos.length" :src="photos[photoIndex].src" :alt="photos[photoIndex].alt" loading="lazy">
    <div v-if="photos.length > 1" class="actions">
      <button class="button" type="button" @click="changePhoto(-1)">이전</button>
      <span aria-live="polite">{{ photoIndex + 1 }} / {{ photos.length }}</span>
      <button class="button" type="button" @click="changePhoto(1)">다음</button>
    </div>
  </dialog>

  <dialog ref="qrDialog" aria-labelledby="qr-title">
    <h2 id="qr-title">청첩장 QR 코드</h2>
    <img v-if="qrImage" class="qr" :src="qrImage" alt="스캔하면 현재 청첩장을 여는 QR 코드">
    <p v-else role="status">{{ qrMessage }}</p>
    <p class="qr-url">{{ shareUrl }}</p>
    <a v-if="qrImage" class="button" :href="qrImage" download="movieday-qr.png">QR 이미지 저장</a>
    <form method="dialog"><button class="button" autofocus>닫기</button></form>
  </dialog>

  <dialog ref="copyDialog" aria-labelledby="copy-title">
    <h2 id="copy-title">직접 복사</h2>
    <input :value="copyValue" readonly aria-label="복사할 내용" autofocus @focus="$event.target.select()">
    <form method="dialog"><button class="button">닫기</button></form>
  </dialog>
</template>
