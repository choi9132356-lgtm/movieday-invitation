import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(directory, 'storybook/overlay.css'), 'utf8')
const stage = readFileSync(resolve(directory, 'storybook/overlay-stage.html'), 'utf8').trim()
const script = readFileSync(resolve(directory, 'storybook/overlay.js'), 'utf8')

export const openingPoster = '/storybook/opening-book.webp'
export const openingVideo = '/storybook/opening.mp4?v=2'

const preload = '<link rel="preload" href="' + openingPoster + '" as="image" type="image/webp">'
  + '\n    <link rel="preload" href="' + openingVideo + '" as="video" type="video/mp4">'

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
