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

function preload(video) {
  return '<link rel="preload" href="' + openingPoster + '" as="image" type="image/webp">'
    + '\n    <link rel="preload" href="' + video + '" as="video" type="video/mp4">'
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

function storybookHtml(template, video, label) {
  const pageStage = stage.replaceAll('__OPENING_VIDEO__', video)
  const withArm = template.replace('<head>', () => '<head>\n    ' + arm + '\n    ' + preload(video))
  const withCss = withArm.replace('</head>', () => '<style id="sb-storybook-css">\n' + css + '\n</style>\n  </head>')
  const withStage = withCss.replace('<body>', () => '<body>\n    ' + pageStage
    + '\n    <script id="sb-storybook-play">\n' + script + '\n</script>')
  const html = withStage
  if (html === template || !html.includes('id="sbStorybook"') || !html.includes('id="sb-storybook-css"')
    || !html.includes(video) || !html.includes(openingPoster) || html.includes('__OPENING_VIDEO__')) {
    throw new Error(label + ' storybook overlay could not be injected')
  }
  return html
}

// The closed-book opening is injected into the sample document.
export function sampleStorybookHtml(template) {
  return storybookHtml(template, openingVideo, 'sample')
}

// Published customer invitations share the same opening with the universal film.
export function customerStorybookHtml(html) {
  return storybookHtml(html, universalOpeningVideo, 'customer')
}
