import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(directory, 'storybook/overlay.css'), 'utf8')
const stage = readFileSync(resolve(directory, 'storybook/overlay-stage.html'), 'utf8').trim()
const script = readFileSync(resolve(directory, 'storybook/overlay.js'), 'utf8')

export const openingPoster = '/storybook/opening-book.webp'
export const openingVideo = '/storybook/opening.mp4?v=2'
export const universalOpeningVideo = '/storybook/opening-universal.mp4?v=1'

const fallbackCover = '/storybook/cherry-blossom-cover.jpg'
const designs = {
  burgundy: { cream: '#fbf4ed', line: '#dfc9c1', muted: '#675e53', deep: '#582436', surface: '#582436', text: '#fffaf0', accent: '#e4be8e', schedule: '#efe6d2' },
  ivory: { cream: '#fffcf5', line: '#e4d4bc', muted: '#675e53', deep: '#443024', surface: '#f0e5d1', text: '#443024', accent: '#725535', schedule: '#443024' },
  green: { cream: '#fbf7ee', line: '#e3d8c3', muted: '#675e53', deep: '#2b3f31', surface: '#2b3f31', text: '#fffaf0', accent: '#d8c79f', schedule: '#efe6d2' },
}

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  return String(value ?? '').replace(/[&<>"']/g, character => entities[character])
}

function mediaSrc(file) {
  return file?.id ? '/api/media/' + encodeURIComponent(file.id) : ''
}

function coverSrc(invitation) {
  return mediaSrc(invitation.cover) || mediaSrc(invitation.photos?.[0]) || mediaSrc(invitation.videoPoster) || fallbackCover
}

function weddingLabel(date, time) {
  if (!date || !time) return [date?.replaceAll('-', '.'), time].filter(Boolean).join(' ')
  const stamp = new Date(date + 'T' + time + ':00+09:00')
  if (Number.isNaN(stamp.getTime())) return [date.replaceAll('-', '.'), time].filter(Boolean).join(' ')
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'short',
  }).format(stamp)
}

function hasAccounts(accounts) {
  if (!accounts || typeof accounts !== 'object') return false
  return Object.values(accounts).some(account => account?.number)
}

function pageCardHtml(invitation) {
  const design = designs[invitation.design] || designs.green
  const groom = escapeHtml(invitation.groom)
  const bride = escapeHtml(invitation.bride)
  const cover = escapeHtml(coverSrc(invitation))
  const dateLabel = escapeHtml(weddingLabel(invitation.date, invitation.time))
  const venue = escapeHtml([invitation.venue, invitation.hall].filter(Boolean).join(' · '))
  const nav = ['영상']
  if (invitation.photos?.length) nav.push('갤러리')
  nav.push('오시는 길')
  if (hasAccounts(invitation.accounts)) nav.push('마음')
  nav.push('방명록')
  const navHtml = nav.map(label => '<span>' + escapeHtml(label) + '</span>').join('')
  return '<div id="sbPageCard" class="sb-page-card" aria-hidden="true"'
    + ' style="--sb-cream:' + design.cream + ';--sb-line:' + design.line + ';--sb-muted:' + design.muted
    + ';--sb-deep:' + design.deep + ';--sb-surface:' + design.surface + ';--sb-text:' + design.text
    + ';--sb-accent:' + design.accent + ';--sb-schedule:' + design.schedule + '">'
    + '<header class="sb-page-header">'
    + '<div class="sb-page-wordmark"><span>' + groom + ' ♥ ' + bride + '</span></div>'
    + '<nav class="sb-page-nav" aria-hidden="true">' + navHtml + '</nav>'
    + '</header>'
    + '<div class="sb-page-hero">'
    + '<img class="sb-page-cover" src="' + cover + '" alt="" width="1122" height="1402" decoding="sync" fetchpriority="high">'
    + '<div class="sb-page-text">'
    + '<p class="sb-page-eyebrow">THE WEDDING OF</p>'
    + '<p class="sb-page-names">' + groom + ' <span>&amp;</span> ' + bride + '</p>'
    + '<p class="sb-page-schedule"><strong>' + dateLabel + '</strong><br>' + venue + '</p>'
    + '</div></div></div>'
}

function preload(video, invitation) {
  let html = '<link rel="preload" href="' + openingPoster + '" as="image" type="image/webp">'
    + '\n    <link rel="preload" href="' + video + '" as="video" type="video/mp4">'
  if (invitation) {
    html += '\n    <link rel="preload" href="' + escapeHtml(coverSrc(invitation)) + '" as="image">'
  }
  return html
}

// Runs before the book markup. Locks the page as soon as the overlay is present,
// and remembers a tap during the long HTML parse so the opening can start later.
const arm = `<script id="sb-storybook-arm">
(function(){
  document.documentElement.classList.add('sb-locked');
  document.documentElement.classList.remove('mv-splash');
  window.__sbWantOpen = false;
  function arm(event){
    if (event.type === 'pointerdown' && event.button) return;
    if (event.target && event.target.closest && event.target.closest('#sbSkip')) return;
    window.__sbWantOpen = true;
    var video = document.getElementById('sbVideo');
    if (video) {
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      try {
        var play = video.play();
        if (play && play.catch) play.catch(function(){});
      } catch (e) {}
    }
    if (window.__sbBeginOpen) window.__sbBeginOpen();
  }
  function key(event){
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    arm(event);
  }
  addEventListener('pointerdown', arm, true);
  addEventListener('touchstart', arm, true);
  addEventListener('keydown', key, true);
  window.__sbDisarm = function(){
    removeEventListener('pointerdown', arm, true);
    removeEventListener('touchstart', arm, true);
    removeEventListener('keydown', key, true);
  };
})();
</script>`

function storybookHtml(template, video, label, invitation) {
  const card = invitation ? pageCardHtml(invitation) : ''
  const pageStage = stage.replaceAll('__OPENING_VIDEO__', video)
    .replace('<div class="prompt" id="prompt">', card + (card ? '\n  ' : '') + '<div class="prompt" id="prompt">')
  const withArm = template.replace('<head>', () => '<head>\n    ' + arm + '\n    ' + preload(video, invitation))
  const withCss = withArm.replace('</head>', () => '<style id="sb-storybook-css">\n' + css + '\n</style>\n  </head>')
  const withStage = withCss.replace('<body>', () => '<body>\n    ' + pageStage
    + '\n    <script id="sb-storybook-play">\n' + script + '\n</script>')
  const html = withStage
  if (html === template || !html.includes('id="sbStorybook"') || !html.includes('id="sb-storybook-css"')
    || !html.includes(video) || !html.includes(openingPoster) || html.includes('__OPENING_VIDEO__')
    || (invitation && !html.includes('id="sbPageCard"'))) {
    throw new Error(label + ' storybook overlay could not be injected')
  }
  return html
}

// The closed-book opening is injected into the sample document.
export function sampleStorybookHtml(template) {
  return storybookHtml(template, openingVideo, 'sample')
}

// Published customer invitations share the same opening with the universal film.
export function customerStorybookHtml(html, invitation) {
  return storybookHtml(html, universalOpeningVideo, 'customer', invitation)
}
