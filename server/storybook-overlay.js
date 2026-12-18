import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(directory, 'storybook/overlay.css'), 'utf8')
const stage = readFileSync(resolve(directory, 'storybook/overlay-stage.html'), 'utf8').trim()
const script = readFileSync(resolve(directory, 'storybook/overlay.js'), 'utf8')
const picture = readFileSync(resolve(directory, 'storybook/overlay-picture.txt'), 'utf8').trim()

// Runs before the book markup. A tap during the long HTML parse is remembered
// and starts the opening as soon as the animation script is ready.
const arm = `<script id="sb-storybook-arm">
(function(){
  window.__sbWantOpen = false;
  function arm(event){
    if (event.type === 'pointerdown' && event.button) return;
    window.__sbWantOpen = true;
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
  const withArm = template.replace('<head>', () => '<head>\n    ' + arm)
  const withCss = withArm.replace('</head>', () => '<style id="sb-storybook-css">\n' + css + '\n</style>\n  </head>')
  // The play script sits immediately after the cover, before the couple picture.
  // Otherwise a slow connection cannot start the turn until that picture arrives.
  const withStage = withCss.replace('<div id="app"></div>', () => stage
    + '\n    <script id="sb-storybook-play">\n' + script + '\n</script>\n'
    + '<script id="sb-storybook-picture">document.getElementById("sbPic").src=' + JSON.stringify(picture) + '</script>\n'
    + '    <div id="app"></div>')
  const html = withStage
  if (html === template || !html.includes('id="sbStorybook"') || !html.includes('id="sb-storybook-css"')) {
    throw new Error('sample storybook overlay could not be injected')
  }
  return html
}
