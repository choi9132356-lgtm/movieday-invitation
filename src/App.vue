<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import QRCode from 'qrcode'
import Guestbook from './Guestbook.vue'
import CoupleEdit from './CoupleEdit.vue'
import { invitationDesign } from './invitation-designs.js'
import { invitationFromDraft } from './invitations.js'
import { invitationUrl } from './invitation-url.js'
import { accountList } from './accounts.js'
import defaultInvitation from './data/invitation.json'
import { calendarDays, daysUntil, weddingTime } from './wedding-date.js'

const props = defineProps({ details: Object, preview: Boolean, invitationId: String, homeAccounts: Object, design: String })
const invitation = props.details ?? {
  ...defaultInvitation,
  ...JSON.parse(import.meta.env.VITE_INVITATION_DETAILS || '{}'),
}
const page = ref(invitation)
const design = computed(() => invitationDesign(props.design ?? page.value.design).id)
const manageKey = new URLSearchParams(location.hash.slice(1)).get('manage') || ''
const { couple, date, time, video } = invitation
const greeting = computed(() => page.value.greeting)
const venue = computed(() => page.value.venue)
const photos = computed(() => page.value.photos)
const offlineSample = !props.details && invitation.isSample && location.protocol === 'file:'
const accounts = computed(() => {
  if (props.homeAccounts) return accountList(props.homeAccounts)
  if (offlineSample) return [
    { side: '신랑 측', holder: couple.groom, bank: '예시 은행', number: '000-0000-0001' },
    { side: '신부 측', holder: couple.bride, bank: '예시 은행', number: '000-0000-0002' },
  ]
  return page.value.accounts || []
})
const calendar = calendarDays(date)
const dateLabel = weddingTime(date, time)
const weekdays = ['일', '월', '화', '수', '목', '금', '토']
const now = ref(new Date())
const dayCount = computed(() => daysUntil(date, now.value))
const countdown = computed(() => dayCount.value === 0 ? 'D-DAY' : dayCount.value > 0 ? 'D−' + dayCount.value : 'D+' + Math.abs(dayCount.value))
const title = couple.groom + ' · ' + couple.bride + '의 결혼식'
const inviteIsOnline = !props.preview && /^https?:$/.test(window.location.protocol)
const sharedInvitation = invitationUrl(window.location.pathname, window.location.origin)
if (props.invitationId === 'home' && props.design) sharedInvitation.searchParams.set('design', design.value)
const shareUrl = sharedInvitation.href
const videoFailed = ref(false)
const videoPlayer = ref()
const videoStarted = ref(false)
const weddingArtwork = '/storybook/cherry-blossom-cover.jpg'
const coverImage = invitation.cover || invitation.photos?.[0]?.src || video.poster || weddingArtwork
const endingImage = invitation.ending || '/storybook/wedding-ending.jpg'
const mapPinImage = invitation.mapPin || '/storybook/map-couple.jpg'
const portraits = {
  신랑: invitation.groomPortrait || '/storybook/groom-portrait.jpg',
  신부: invitation.bridePortrait || '/storybook/bride-portrait.jpg',
}
const coverFailed = ref(false)
const coverLandscape = ref(false)
const theater = invitation.theme === 'theater'
const popup = invitation.theme === 'popup'
const startTheme = theater ? 'theater' : popup ? 'popup' : 'storybook'
const samplePlayback = Boolean(invitation.isSample)
const tapOpening = !invitation.isSample && (theater || popup || invitation.opening === 'tap')
const showStarted = ref(false)
const soundOn = ref(false)
const holdHeavyMedia = ref(typeof document !== 'undefined' && document.documentElement.classList.contains('sb-locked') && !window.__sbMainMedia)
function releaseHeavyMedia() {
  holdHeavyMedia.value = false
}
function mediaFallback(event, fallback) {
  const node = event.currentTarget
  if (!fallback || node.dataset.fallbackUsed) return
  node.dataset.fallbackUsed = '1'
  node.src = fallback
}
function noteCoverShape(event) {
  const image = event.currentTarget
  coverLandscape.value = image.naturalWidth > image.naturalHeight
}
const directions = computed(() => [
  { label: '지하철', icon: '🚇', text: venue.value.subway },
  { label: '버스', icon: '🚌', text: venue.value.bus },
  { label: '주차', icon: '🚘', text: venue.value.parking },
].filter(item => item.text))
const notices = computed(() => [
  { label: '식사 안내', text: venue.value.meal },
  { label: '주차 안내', text: venue.value.parking },
].filter(item => item.text))
const noticeIndex = ref(0)
const calendarFile = computed(() => {
  const escape = value => value.replace(/[\\;,\n]/g, character => character === '\n' ? '\\n' : '\\' + character)
  const start = new Date(date + 'T' + time + ':00+09:00').toISOString().replace(/[-:]/g, '').replace('.000', '')
  const stamp = now.value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const event = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Movieday//Wedding//KO',
    'BEGIN:VEVENT', 'UID:' + encodeURIComponent(shareUrl), 'DTSTAMP:' + stamp,
    'DTSTART:' + start, 'SUMMARY:' + escape(title), 'LOCATION:' + escape(venue.value.address),
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(event)
})
const status = ref('')
const copyValue = ref('')
const copyDialog = ref()
const photoDialog = ref()
const qrDialog = ref()
const photoIndex = ref(0)
const initialPhotoCount = 9
const galleryExpanded = ref(false)
const remainingPhotos = computed(() => Math.max(0, photos.value.length - initialPhotoCount))
const visiblePhotos = computed(() => galleryExpanded.value ? photos.value : photos.value.slice(0, initialPhotoCount))
const qrImage = ref('')
const qrMessage = ref('')
let clock
let statusTimer

let revealer
let sectionSpy
const activeSection = ref('cover')
const navItems = computed(() => [
  { id: 'film', label: '영상', show: true },
  { id: 'gallery', label: '갤러리', show: photos.value.length > 0 },
  { id: 'location', label: '오시는 길', show: true },
  { id: 'accounts', label: '마음', show: accounts.value.length > 0 },
  { id: 'guestbook', label: '방명록', show: Boolean(props.invitationId || offlineSample || props.preview) },
].filter(item => item.show))
onMounted(() => {
  if (holdHeavyMedia.value) {
    if (window.__sbMainMedia || window.__sbBlobReady) releaseHeavyMedia()
    else window.addEventListener('sb-main-media', releaseHeavyMedia)
  }
  document.querySelectorAll('.storybook-cover, .theater-start-frame > img').forEach(image => {
    if (image.complete && image.naturalWidth) noteCoverShape({ currentTarget: image })
  })
  if (!props.preview) document.title = title + ' | 무비데이'
  clock = setInterval(() => { now.value = new Date() }, 1000)
  const motionOk = window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches && 'IntersectionObserver' in window
  if (motionOk) {
    document.documentElement.classList.add('mv-motion')
    revealer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('in'); revealer.unobserve(entry.target) }
    }), { threshold: .05, rootMargin: '0px 0px -6% 0px' })
    document.querySelectorAll('.page .section').forEach(section => revealer.observe(section))
  }
  sectionSpy = new IntersectionObserver(entries => {
    const visible = entries.filter(entry => entry.isIntersecting)
      .sort((left, right) => right.intersectionRatio - left.intersectionRatio)[0]
    if (visible) activeSection.value = visible.target.id
  }, { rootMargin: '-40% 0px -45% 0px', threshold: [0.15, 0.4, 0.7] })
  document.querySelectorAll('.page section[id]').forEach(section => sectionSpy.observe(section))
  if (samplePlayback) playMutedSample()
})
onUnmounted(() => {
  window.removeEventListener('sb-main-media', releaseHeavyMedia)
  revealer?.disconnect()
  sectionSpy?.disconnect()
  clearInterval(clock)
  clearTimeout(statusTimer)
})

async function startShow() {
  showStarted.value = true
  await nextTick()
  const player = videoPlayer.value
  if (!player) return
  player.muted = false
  player.playsInline = true
  try {
    await player.play()
    videoStarted.value = true
  } catch {
    announce('영상 아래의 재생 버튼을 눌러 주세요.')
  }
  document.getElementById('film')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function playMutedSample() {
  await nextTick()
  const player = videoPlayer.value
  if (!player || soundOn.value) return
  player.muted = true
  player.defaultMuted = true
  player.playsInline = true
  try {
    await player.play()
    videoStarted.value = true
  } catch {
    videoStarted.value = false
  }
}

async function enableSampleSound() {
  const player = videoPlayer.value
  if (!player) return
  player.pause()
  player.currentTime = 0
  player.muted = false
  player.defaultMuted = false
  soundOn.value = true
  try {
    await player.play()
    videoStarted.value = true
  } catch {
    soundOn.value = false
    announce('영상 아래의 재생 버튼을 눌러 주세요.')
  }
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

let swipeX = 0
function swipeStart(event) { swipeX = event.changedTouches[0].clientX }
function swipeEnd(event) {
  const delta = event.changedTouches[0].clientX - swipeX
  if (Math.abs(delta) > 48 && photos.length > 1) changePhoto(delta < 0 ? 1 : -1)
}

function changePhoto(direction) {
  photoIndex.value = (photoIndex.value + direction + photos.value.length) % photos.value.length
}

async function refreshInvitation(message) {
  if (!props.invitationId) return
  const response = await fetch('/api/invitations/' + props.invitationId)
  if (!response.ok) return
  page.value = invitationFromDraft(await response.json(), file => '/api/media/' + file.id)
  if (noticeIndex.value >= notices.value.length) noticeIndex.value = 0
  announce(message || '청첩장에 반영했습니다.')
}

const mapQuery = computed(() => encodeURIComponent(venue.value.address.replace(/\s*\(예시 주소\)$/, '')))

function navigateSection(event) {
  const link = event.target.closest('a[href^="#"]')
  if (!link || !event.currentTarget.contains(link)) return
  const section = document.getElementById(link.getAttribute('href').slice(1))
  if (!section) return
  event.preventDefault()
  const header = event.currentTarget.getBoundingClientRect().height
  const top = section.getBoundingClientRect().top + window.scrollY - header - 8
  window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
}
</script>

<template>
  <div v-if="tapOpening && !showStarted" class="theater-start" :class="{ 'theater-start-landscape': coverLandscape }" :data-theme="startTheme">
    <div v-if="coverLandscape" class="theater-start-bg" aria-hidden="true">
      <img v-if="coverImage" :src="coverImage" alt="">
    </div>
    <div class="theater-start-frame">
      <img v-if="coverImage" :src="coverImage" alt="" @load="noteCoverShape">
      <button type="button" @click="startShow">▶ 상영 시작</button>
    </div>
  </div>
  <header class="site-header" :data-design="design" @click="navigateSection">
    <a class="wordmark" href="#cover" :aria-label="couple.groom + ' · ' + couple.bride + ' 청첩장 첫 화면'">
      <span>{{ couple.groom }} ♥ {{ couple.bride }}</span>
    </a>
    <nav aria-label="청첩장 메뉴">
      <a v-for="item in navItems" :key="item.id" :href="'#' + item.id" :class="{ active: activeSection === item.id }" :aria-current="activeSection === item.id ? 'true' : undefined">{{ item.label }}</a>
    </nav>
  </header>

  <main class="page" :data-design="design">
    <section id="cover" class="cover" :class="{ 'cover-landscape': coverLandscape }" aria-labelledby="names">
      <img class="storybook-cover" :src="holdHeavyMedia ? null : (coverFailed ? weddingArtwork : coverImage)" :alt="title + ' 표지'" width="1122" height="1402" fetchpriority="high" @load="noteCoverShape" @error="mediaFallback($event, invitation.coverFallback); coverFailed = !invitation.coverFallback">
      <div class="cover-text">
        <p class="eyebrow">THE WEDDING OF</p>
        <h1 id="names">{{ couple.groom }} <span>&amp;</span> {{ couple.bride }}</h1>
        <p class="cover-schedule"><strong>{{ dateLabel }}</strong><br>{{ venue.name }} · {{ venue.hall }}</p>
      </div>
    </section>

    <section v-if="greeting.length" id="greeting" class="section greeting" aria-labelledby="greeting-title">
      <div class="greeting-card">
        <h2 id="greeting-title">두 사람이 한 길을 걷습니다</h2>
        <div class="greeting-divider" aria-hidden="true">♥</div>
        <p class="greeting-copy"><span v-for="(line, index) of greeting" :key="index">{{ line }}</span></p>
        <p class="greeting-names">{{ couple.groom }} <span>·</span> {{ couple.bride }}</p>
      </div>
    </section>

    <section id="film" class="section film" aria-labelledby="video-title">
      <img class="rings-sticker" :src="holdHeavyMedia ? null : '/img/rings-3d.png'" alt="" width="900" height="316" loading="lazy">
      <p class="eyebrow">WEDDING FILM</p>
      <h2 id="video-title">영상으로 전하는 초대</h2>
      <div v-if="video.src && !videoFailed" class="video-frame">
        <video ref="videoPlayer" :src="holdHeavyMedia ? null : video.src" :poster="holdHeavyMedia ? null : (video.poster || undefined)"
          :muted="samplePlayback && !soundOn" :autoplay="samplePlayback" controls playsinline preload="auto" @playing="videoStarted = true" @error="video.fallback && $event.currentTarget.src !== video.fallback ? ($event.currentTarget.src = video.fallback) : (videoFailed = true)">
          브라우저에서 영상 재생을 지원하지 않습니다.
        </video>
        <img v-if="!videoStarted" class="video-poster" :src="holdHeavyMedia ? null : (video.poster || coverImage)" alt="" fetchpriority="high" @error="mediaFallback($event, video.posterFallback || invitation.coverFallback)">
        <button v-if="samplePlayback && !soundOn" type="button" class="video-play video-sound" @click="enableSampleSound">
          <span>🔊 소리 켜기</span>
        </button>
        <button v-else-if="!videoStarted" type="button" class="video-play" @click="playInvitation">
          <span>초대 영상 보기</span>
        </button>
      </div>
      <p v-else class="video-placeholder">{{ videoFailed ? '영상을 불러올 수 없어요.' : '초대 영상은 아직 공개되지 않았어요.' }}</p>
    </section>

    <section id="schedule" class="section" aria-labelledby="schedule-title">
      <div class="calendar-card">
      <img class="calendar-decoration" :src="holdHeavyMedia ? null : '/storybook/calendar-garland.png'" alt="" loading="lazy">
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
      <p class="countdown">{{ dayCount > 0 ? '결혼식까지 ' + dayCount + '일' : countdown }}</p>
      <a class="button primary calendar-download" :href="calendarFile" download="wedding.ics">캘린더에 추가</a>
      </div>
    </section>

    <section v-if="photos.length" id="gallery" class="section" aria-labelledby="gallery-title">
      <img class="storybook-sticker" :src="holdHeavyMedia ? null : '/storybook/camera.png'" alt="" loading="lazy">
      <p class="eyebrow">GALLERY</p>
      <h2 id="gallery-title">우리의 순간</h2>
      <div id="gallery-photos" class="gallery">
        <button v-for="(photo, index) in visiblePhotos" :key="photo.src" type="button" @click="showPhoto(index)" :aria-label="photo.alt + ' 크게 보기'">
          <img :src="holdHeavyMedia ? null : photo.src" :alt="photo.alt" :loading="index < 4 ? 'eager' : 'lazy'" :fetchpriority="index < 2 ? 'high' : 'auto'"
            :style="photo.position && { objectPosition: `${photo.position[0]}% ${photo.position[1]}%` }" @error="mediaFallback($event, photo.fallback)">
        </button>
      </div>
      <button v-if="remainingPhotos" type="button" class="button gallery-toggle"
        :aria-expanded="galleryExpanded" aria-controls="gallery-photos" @click="galleryExpanded = !galleryExpanded">
        {{ galleryExpanded ? '사진 접기' : '사진 ' + remainingPhotos + '장 더 보기' }}
        <span class="gallery-chevron" aria-hidden="true"></span>
      </button>
    </section>

    <section id="location" class="section panel" aria-labelledby="location-title">
      <p class="eyebrow">LOCATION</p>
      <h2 id="location-title">오시는 길</h2>
      <p><strong>{{ venue.name }} · {{ venue.hall }}</strong><br>{{ venue.address }}</p>
      <a class="venue-map" :href="'https://map.naver.com/p/search/' + mapQuery" target="_blank" rel="noopener noreferrer">
        <span class="couple-pin" aria-hidden="true"><img :src="holdHeavyMedia ? null : mapPinImage" alt="" loading="lazy"></span>
        <span>네이버 지도에서 위치 보기</span>
      </a>
      <div class="actions">
        <a class="button" :href="'https://map.naver.com/p/search/' + mapQuery" target="_blank" rel="noopener noreferrer">네이버 지도</a>
        <a class="button" :href="'https://map.kakao.com/link/search/' + mapQuery" target="_blank" rel="noopener noreferrer">카카오맵</a>
        <button v-if="venue.address" class="button" type="button" @click="copy(venue.address, '주소')">주소 복사</button>
      </div>
      <dl v-if="directions.length" class="direction-card">
        <div v-for="item in directions" :key="item.label">
          <dt><span aria-hidden="true">{{ item.icon }}</span> {{ item.label }}</dt>
          <dd>{{ item.text }}</dd>
        </div>
      </dl>
    </section>

    <section v-if="notices.length" class="section notice" aria-labelledby="notice-title">
      <img class="storybook-sticker" :src="holdHeavyMedia ? null : '/storybook/envelope.png'" alt="" loading="lazy">
      <h2 id="notice-title">안내 사항</h2>
      <div class="actions notice-buttons">
        <button v-for="(item, index) in notices" :key="item.label" class="button" type="button"
          :aria-pressed="noticeIndex === index" @click="noticeIndex = index">{{ item.label }}</button>
      </div>
      <p class="notice-copy">{{ notices[noticeIndex].text }}</p>
    </section>

    <section v-if="accounts.length" id="accounts" class="section" aria-labelledby="accounts-title">
      <p class="eyebrow">WITH LOVE</p>
      <h2 id="accounts-title">마음 전하실 곳</h2>
      <p class="accounts-intro">참석이 어려워 직접 축하를 전하지 못하는 분들을 위해<br>계좌번호를 안내드립니다.<br>너그러운 마음으로 양해 부탁드립니다.</p>
      <div class="accounts">
        <details v-for="side in ['신랑', '신부'].filter(label => accounts.some(account => account.side.startsWith(label)))" :key="side" class="account-side" :class="{ 'account-bride': side === '신부' }">
          <summary>
            <img class="account-avatar" :src="holdHeavyMedia ? null : portraits[side]" alt="" loading="lazy">
            <span>{{ side }} 측 계좌번호</span>
            <span class="account-chevron" aria-hidden="true"></span>
          </summary>
          <ul class="account-list">
            <li v-for="account in accounts.filter(item => item.side.startsWith(side))" :key="account.side">
              <p>
                <span class="account-role">{{ account.side }}</span>
                <span class="account-holder">{{ account.holder || account.side }}</span>
                <span class="account-number">{{ account.bank }} {{ account.number }}</span>
              </p>
              <button class="button" type="button" :aria-label="(account.holder || account.side) + ' 계좌번호 복사'" @click="copy(account.number, '계좌번호')">복사</button>
            </li>
          </ul>
        </details>
      </div>
    </section>

    <Guestbook v-if="invitationId || offlineSample || preview" :invitation-id="invitationId" :sample="!invitationId" />
    <CoupleEdit v-if="invitationId && manageKey" :invitation-id="invitationId" :manage-key="manageKey" @saved="refreshInvitation" />

    <footer class="share">
      <div class="closing-scene">
        <img :src="holdHeavyMedia ? null : endingImage" :alt="couple.groom + ' · ' + couple.bride + '의 엔딩 이미지'" width="896" height="1120" loading="lazy">
        <div class="closing-caption">
          <p>함께 축하해 주셔서 감사합니다.</p>
          <p class="closing-names">{{ couple.groom }} · {{ couple.bride }}</p>
          <div v-if="inviteIsOnline" class="actions">
            <button class="button" type="button" @click="share">링크 공유</button>
            <button class="button" type="button" @click="openQr">QR 코드</button>
          </div>
        </div>
      </div>
      <p v-if="invitation.isSample" class="sample-note">청첩장 디자인 미리보기입니다.</p>
      <p v-if="invitationId === 'home'" class="sample-note"><a href="/order">애니메이션 청첩장 신청하기</a> · <a href="/order/lookup">신청 내역 찾기</a></p>
    </footer>
  </main>

  <p class="toast" role="status" :class="{ visible: status }">{{ status }}</p>

  <dialog ref="photoDialog" class="photo-dialog" aria-label="갤러리 사진" @keydown.left="changePhoto(-1)" @keydown.right="changePhoto(1)" @touchstart.passive="swipeStart" @touchend.passive="swipeEnd">
    <form method="dialog"><button class="button" autofocus>닫기</button></form>
    <img v-if="photos.length" :src="photos[photoIndex].src" :alt="photos[photoIndex].alt" loading="lazy">
    <div v-if="photos.length > 1" class="actions">
      <button class="button" type="button" @click="changePhoto(-1)">이전</button>
      <span class="photo-count" aria-live="polite">{{ photoIndex + 1 }} / {{ photos.length }}</span>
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
