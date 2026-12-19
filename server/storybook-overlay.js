import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(directory, 'storybook/overlay.css'), 'utf8')
const stage = readFileSync(resolve(directory, 'storybook/overlay-stage.html'), 'utf8').trim()
const script = readFileSync(resolve(directory, 'storybook/overlay.js'), 'utf8')
const customerCss = readFileSync(resolve(directory, 'storybook/customer-overlay.css'), 'utf8')
const customerStage = readFileSync(resolve(directory, 'storybook/customer-stage.html'), 'utf8').trim()
const customerScript = readFileSync(resolve(directory, 'storybook/customer-overlay.js'), 'utf8')

export const openingPoster = '/storybook/opening-book.webp'
export const openingVideo = '/storybook/opening.mp4?v=2'
export const universalOpeningVideo = '/storybook/opening-universal.mp4?v=2'

const preload = '<link rel="preload" href="' + openingPoster + '" as="image" type="image/webp">'
  + '\n    <link rel="preload" href="' + openingVideo + '" as="video" type="video/mp4">'
const customerPreload = '<link rel="preload" href="' + openingPoster + '" as="image" type="image/webp">'
  + '\n    <link rel="preload" href="' + universalOpeningVideo + '" as="video" type="video/mp4">'

// Runs before the book markup. A tap during the long HTML parse is remembered
// and starts the opening as soon as the animation script is ready.
const arm = `<script id="sb-storybook-arm">
(function(){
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

// The closed-book opening is injected into the sample document only.
// Customer pages, the order page, and admin keep the built index.html unchanged.
export function sampleStorybookHtml(template) {
  const withArm = template.replace('<head>', () => '<head>\n    ' + arm + '\n    ' + preload)
  const withCss = withArm.replace('</head>', () => '<style id="sb-storybook-css">\n' + css + '\n</style>\n  </head>')
  const withStage = withCss.replace('<body>', () => '<body>\n    ' + stage
    + '\n    <script id="sb-storybook-play">\n' + script + '\n</script>')
  const html = withStage
  if (html === template || !html.includes('id="sbStorybook"') || !html.includes('id="sb-storybook-css"')
    || !html.includes(openingVideo) || !html.includes(openingPoster)) {
    throw new Error('sample storybook overlay could not be injected')
  }
  return html
}

const customerArm = `<script id="sb-storybook-arm">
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

// Published customer invitations use the universal light-and-petals opening.
// Sample, order, and admin documents stay on their original markup.
export function customerStorybookHtml(template) {
  const withArm = template.replace('<head>', () => '<head>\n    ' + customerArm + '\n    ' + customerPreload)
  const withCss = withArm.replace('</head>', () => '<style id="sb-storybook-css">\n' + customerCss + '\n</style>\n  </head>')
  const withStage = withCss.replace('<body>', () => '<body>\n    ' + customerStage
    + '\n    <script id="sb-storybook-play">\n' + customerScript + '\n</script>')
  const html = withStage
  if (html === template || !html.includes('id="sbStorybook"') || !html.includes('id="sb-storybook-css"')
    || !html.includes(universalOpeningVideo) || !html.includes(openingPoster)
    || html.includes('id="sbPageCard"') || html.includes(openingVideo)) {
    throw new Error('customer storybook overlay could not be injected')
  }
  return html
}
