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
const offlineSample = !props.details && invitation.isSample && location.protocol === 'file:'
const accounts = computed(() => {
  if (props.homeAccounts) return accountList(props.homeAccounts)
  if (offlineSample) return [
    { side: '신랑 측', holder: couple.groom, bank: '예시 은행', number: '000-0000-0001' },
    { side: '신부 측', holder: couple.bride, bank: '예시 은행', number: '000-0000-0002' },
  ]
  return invitation.accounts || []
})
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
const weddingArtwork = '/storybook/cherry-blossom-cover.jpg'
const coverImage = invitation.cover || photos[0]?.src || video.poster || weddingArtwork
const endingImage = invitation.ending || '/storybook/wedding-ending.jpg'
const mapPinImage = invitation.mapPin || '/storybook/map-couple.jpg'
const portraits = {
  신랑: invitation.groomPortrait || '/storybook/groom-portrait.jpg',
  신부: invitation.bridePortrait || '/storybook/bride-portrait.jpg',
}
const profiles = [
  { key: 'groom', name: couple.groom, role: '신랑', intro: invitation.groomIntro, video: invitation.groomProfileVideo, image: invitation.groomProfileImage },
  { key: 'bride', name: couple.bride, role: '신부', intro: invitation.brideIntro, video: invitation.brideProfileVideo, image: invitation.brideProfileImage },
].map(person => ({
  ...person,
  cardName: person.intro?.name || person.name,
  job: person.intro?.job || '',
  hobbies: person.intro?.hobbies || [],
  traits: person.intro?.traits || [],
})).filter(person => person.job || person.hobbies.length || person.traits.length || person.video || person.image)
const coverFailed = ref(false)
const directions = [
  { label: '지하철', icon: '🚇', text: venue.subway },
  { label: '버스', icon: '🚌', text: venue.bus },
  { label: '주차', icon: '🚘', text: venue.parking },
].filter(item => item.text)
const notices = [
  { label: '식사 안내', text: venue.meal },
  { label: '주차 안내', text: venue.parking },
].filter(item => item.text)
const noticeIndex = ref(0)
const calendarFile = computed(() => {
  const escape = value => value.replace(/[\\;,\n]/g, character => character === '\n' ? '\\n' : '\\' + character)
  const start = new Date(date + 'T' + time + ':00+09:00').toISOString().replace(/[-:]/g, '').replace('.000', '')
  const stamp = now.value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const event = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Movieday//Wedding//KO',
    'BEGIN:VEVENT', 'UID:' + encodeURIComponent(shareUrl), 'DTSTAMP:' + stamp,
    'DTSTART:' + start, 'SUMMARY:' + escape(title), 'LOCATION:' + escape(venue.address),
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(event)
})
const status = ref('')
const copyValue = ref('')
const copyDialog = ref()
const photoDialog = ref()
const qrDialog = ref()
const photoIndex = ref(0)
const initialPhotoCount = 10
const galleryExpanded = ref(false)
const remainingPhotos = Math.max(0, photos.length - initialPhotoCount)
const visiblePhotos = computed(() => galleryExpanded.value ? photos : photos.slice(0, initialPhotoCount))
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

function navigateSection(event) {
  if (!new URLSearchParams(location.hash.slice(1)).has('manage')) return
  const link = event.target.closest('a[href^="#"]')
  if (!link) return
  const section = document.getElementById(link.hash.slice(1))
  if (!section) return
  event.preventDefault()
  section.scrollIntoView()
}
</script>

<template>
  <header class="site-header" @click="navigateSection">
    <a class="wordmark" href="#cover" :aria-label="couple.groom + ' · ' + couple.bride + ' 청첩장 첫 화면'">
      <span>{{ couple.groom }} ♥ {{ couple.bride }}</span>
    </a>
    <nav aria-label="청첩장 메뉴">
      <a v-if="greeting.length" href="#greeting">인사말</a>
      <a v-if="profiles.length" href="#profiles">소개</a>
      <a v-if="photos.length" href="#gallery">갤러리</a>
      <a href="#location">오시는 길</a>
      <a v-if="accounts.length" href="#accounts">마음</a>
      <a v-if="invitationId || offlineSample || preview" href="#guestbook">방명록</a>
    </nav>
  </header>

  <main class="page">
    <section id="cover" class="cover" aria-labelledby="names">
      <img class="storybook-cover" :src="coverFailed ? weddingArtwork : coverImage" :alt="title + ' 표지'" width="1122" height="1402" fetchpriority="high" @error.once="coverFailed = true">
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

    <section v-if="profiles.length" id="profiles" class="section profiles-section" aria-labelledby="profiles-title">
      <p class="eyebrow">GROOM &amp; BRIDE</p>
      <h2 id="profiles-title">신랑 · 신부 소개</h2>
      <div class="profiles">
        <article v-for="person in profiles" :key="person.key" class="profile-card">
          <p class="profile-role">{{ person.role }}</p>
          <h3>{{ person.cardName }}</h3>
          <video v-if="person.video" :src="person.video" :poster="person.image || undefined" controls playsinline preload="metadata">
            브라우저에서 영상 재생을 지원하지 않습니다.
          </video>
          <img v-else-if="person.image" :src="person.image" :alt="person.cardName + ' 프로필'" loading="lazy">
          <div class="profile-copy">
            <p v-if="person.job"><span>직업</span>{{ person.job }}</p>
            <div v-if="person.hobbies.length">
              <span>취미</span>
              <ul>
                <li v-for="hobby in person.hobbies" :key="hobby">{{ hobby }}</li>
              </ul>
            </div>
            <p v-if="person.traits.length"><span>성격·특징</span>{{ person.traits.join(' ') }}</p>
          </div>
        </article>
      </div>
    </section>

    <section class="section film" aria-labelledby="video-title">
      <img class="storybook-sticker" src="/storybook/kitten.png" alt="" loading="lazy">
      <p class="eyebrow">WEDDING FILM</p>
      <h2 id="video-title">영상으로 전하는 초대</h2>
      <div v-if="video.src && !videoFailed" class="video-frame">
        <video ref="videoPlayer" :src="video.src" :poster="video.poster || undefined"
          controls playsinline preload="none" @playing="videoStarted = true" @error="videoFailed = true">
          브라우저에서 영상 재생을 지원하지 않습니다.
        </video>
        <button v-if="!videoStarted" type="button" class="video-play" @click="playInvitation">
          초대 영상 보기
        </button>
      </div>
      <p v-else class="video-placeholder">{{ videoFailed ? '영상을 불러올 수 없어요.' : '초대 영상은 아직 공개되지 않았어요.' }}</p>
    </section>

    <section id="schedule" class="section" aria-labelledby="schedule-title">
      <div class="calendar-card">
      <img class="calendar-decoration" src="/storybook/calendar-garland.png" alt="" loading="lazy">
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
      <a class="button calendar-download" :href="calendarFile" download="wedding.ics">캘린더에 추가</a>
      </div>
    </section>

    <section v-if="photos.length" id="gallery" class="section" aria-labelledby="gallery-title">
      <img class="storybook-sticker" src="/storybook/camera.png" alt="" loading="lazy">
      <p class="eyebrow">GALLERY</p>
      <h2 id="gallery-title">우리의 순간</h2>
      <div id="gallery-photos" class="gallery">
        <button v-for="(photo, index) in visiblePhotos" :key="photo.src" type="button" @click="showPhoto(index)" :aria-label="photo.alt + ' 크게 보기'">
          <img :src="photo.src" :alt="photo.alt" loading="lazy"
            :style="photo.position && { objectPosition: `${photo.position[0]}% ${photo.position[1]}%` }">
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
        <span class="couple-pin" aria-hidden="true"><img :src="mapPinImage" alt="" loading="lazy"></span>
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
      <img class="storybook-sticker" src="/storybook/envelope.png" alt="" loading="lazy">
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
      <div class="accounts">
        <section v-for="side in ['신랑', '신부'].filter(label => accounts.some(account => account.side.startsWith(label)))" :key="side" class="account-side" :class="{ 'account-bride': side === '신부' }">
          <h3>{{ side }} 측</h3>
          <div class="account-portrait" aria-hidden="true"><img :src="portraits[side]" alt="" loading="lazy"></div>
          <div class="account-cards">
            <div v-for="account in accounts.filter(item => item.side.startsWith(side))" :key="account.side" class="account-card">
              <p><strong>{{ account.holder || account.side }}</strong><br>{{ account.bank }}<br>{{ account.number }}</p>
              <button class="button" type="button" @click="copy(account.number, '계좌번호')">복사</button>
            </div>
          </div>
        </section>
      </div>
    </section>

    <Guestbook v-if="invitationId || offlineSample || preview" :invitation-id="invitationId" :sample="!invitationId" />

    <footer class="share">
      <div class="closing-scene">
        <img :src="endingImage" :alt="couple.groom + ' · ' + couple.bride + '의 엔딩 이미지'" width="896" height="1120" loading="lazy">
        <div class="closing-caption">
          <p>함께 축하해 주셔서 감사합니다.</p>
          <p class="closing-names">{{ couple.groom }} · {{ couple.bride }}</p>
          <div v-if="inviteIsOnline" class="actions">
            <button class="button" type="button" @click="share">링크 공유</button>
            <button class="button" type="button" @click="openQr">QR 코드</button>
          </div>
        </div>
      </div>
      <p v-if="invitation.isSample" class="sample-note">확인용 미리보기입니다. 이름과 예식 정보는 예시입니다.</p>
      <p v-if="invitationId === 'home'" class="sample-note"><a href="/order">애니메이션 청첩장 신청하기</a> · <a href="/order/lookup">신청 내역 찾기</a></p>
    </footer>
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
