import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(directory, 'storybook/customer-overlay.css'), 'utf8')
const stage = readFileSync(resolve(directory, 'storybook/customer-stage.html'), 'utf8').trim()
const script = readFileSync(resolve(directory, 'storybook/customer-overlay.js'), 'utf8')

export const openingPoster = '/storybook/opening-book.webp'
export const openingVideo = '/storybook/opening.mp4?v=2'
export const universalOpeningVideo = '/storybook/opening-universal.mp4?v=4'

const preload = '<link rel="preload" href="' + openingPoster + '" as="image" type="image/webp">'
  + '\n    <link rel="preload" href="' + universalOpeningVideo + '" as="video" type="video/mp4">'

// Runs before the book markup. A tap during the long HTML parse is remembered
// and starts the opening as soon as the animation script is ready.
const arm = `<script id="sb-storybook-arm">
(function(){
  document.documentElement.classList.add('sb-locked');
  document.documentElement.classList.remove('mv-splash');
  window.__sbWantOpen = false;
  window.__sbPlayArmed = false;
  function arm(event){
    if (event.type === 'pointerdown' && event.button) return;
    if (event.target && event.target.closest && event.target.closest('#sbSkip')) return;
    window.__sbWantOpen = true;
    var video = document.getElementById('sbVideo');
    if (video && !window.__sbPlayArmed) {
      window.__sbPlayArmed = true;
      video.muted = false;
      video.defaultMuted = false;
      video.volume = 1;
      video.removeAttribute('muted');
      video.playsInline = true;
      try {
        var play = video.play();
        if (play && play.catch) play.catch(function(){
          video.muted = true;
          video.defaultMuted = true;
          video.setAttribute('muted', '');
          try {
            var mutedPlay = video.play();
            if (mutedPlay && mutedPlay.catch) mutedPlay.catch(function(){});
          } catch (e2) {}
        });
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
  addEventListener('click', arm, true);
  addEventListener('keydown', key, true);
  window.__sbDisarm = function(){
    removeEventListener('pointerdown', arm, true);
    removeEventListener('touchstart', arm, true);
    removeEventListener('click', arm, true);
    removeEventListener('keydown', key, true);
  };
})();
</script>`

function injectUniversalStorybook(template, label) {
  const withArm = template.replace('<head>', () => '<head>\n    ' + arm + '\n    ' + preload)
  const withCss = withArm.replace('</head>', () => '<style id="sb-storybook-css">\n' + css + '\n</style>\n  </head>')
  const withStage = withCss.replace('<body>', () => '<body>\n    ' + stage
    + '\n    <script id="sb-storybook-play">\n' + script + '\n</script>')
  const html = withStage
  if (html === template || !html.includes('id="sbStorybook"') || !html.includes('id="sb-storybook-css"')
    || !html.includes(universalOpeningVideo) || !html.includes(openingPoster)
    || html.includes('id="sbPageCard"') || html.includes(openingVideo)) {
    throw new Error(label + ' storybook overlay could not be injected')
  }
  return html
}

// Sample and published customer invitations share the universal light-and-petals opening.
// Order and admin documents keep the built index.html unchanged.
export function sampleStorybookHtml(template) {
  return injectUniversalStorybook(template, 'sample')
}

export function customerStorybookHtml(template) {
  return injectUniversalStorybook(template, 'customer')
}
