import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(directory, 'storybook/customer-overlay.css'), 'utf8')
const stage = readFileSync(resolve(directory, 'storybook/customer-stage.html'), 'utf8').trim()
const script = readFileSync(resolve(directory, 'storybook/customer-overlay.js'), 'utf8')

export const openingPoster = '/storybook/opening-book.webp'
export const openingVideo = '/storybook/opening.mp4?v=2'
export const universalOpeningVideo = '/storybook/opening-universal.mp4?v=7'
export const openingFilmBytes = 2691813
export const openingPosterBytes = 243620
export const openingFilmCdn = 'https://cdn.jsdelivr.net/gh/choi9132356-lgtm/movieday-invitation@feat/mobile-invitation-mvp/public/storybook/opening-universal.mp4?v=7'
export const openingPosterCdn = 'https://cdn.jsdelivr.net/gh/choi9132356-lgtm/movieday-invitation@feat/mobile-invitation-mvp/public/storybook/opening-book.webp'

const preload = '<link rel="preload" href="' + openingPosterCdn + '" as="image" type="image/webp" crossorigin>'

// Runs before the book markup. Prefer the CDN copy, fall back to same-origin,
// and keep the cover closed until the whole file is in memory.
const arm = `<script id="sb-storybook-arm">
(function(){
  document.documentElement.classList.add('sb-locked');
  document.documentElement.classList.remove('mv-splash');
  window.__sbWantOpen = false;
  window.__sbPlayArmed = false;
  window.__sbBlobReady = false;
  window.__sbBlobUrl = '';
  window.__sbFilmUrl = '${universalOpeningVideo}';
  window.__sbFilmCdn = '${openingFilmCdn}';
  window.__sbFilmBytes = ${openingFilmBytes};
  window.__sbPosterUrl = '${openingPoster}';
  window.__sbPosterCdn = '${openingPosterCdn}';
  function acceptFilm(blob){
    if (window.__sbBlobReady || !blob || blob.size !== window.__sbFilmBytes) return false;
    window.__sbBlobUrl = URL.createObjectURL(blob);
    window.__sbBlobReady = true;
    document.documentElement.classList.add('sb-film-ready');
    if (window.__sbAllowMainMedia) window.__sbAllowMainMedia();
    if (window.__sbAttachFilm) window.__sbAttachFilm();
    return true;
  }
  function fetchFilm(url, credentials){
    var check = url === window.__sbFilmCdn
      ? fetch(url, { method: 'HEAD', cache: 'force-cache', credentials: credentials, mode: 'cors' }).then(function(head){
          var length = Number(head.headers.get('content-length') || 0);
          if (!head.ok || (length && length !== window.__sbFilmBytes)) throw new Error('stale');
        })
      : Promise.resolve();
    return check.then(function(){
      return fetch(url, { cache: 'force-cache', credentials: credentials, mode: 'cors' });
    }).then(function(res){
      if (!res.ok) throw new Error('film');
      var length = Number(res.headers.get('content-length') || 0);
      if (length && length !== window.__sbFilmBytes) throw new Error('stale');
      window.__sbFilmHeaders = true;
      return res.blob();
    }).then(function(blob){
      if (!acceptFilm(blob)) throw new Error('film');
      return blob;
    });
  }
  var originStarted = false;
  function startOriginFilm(){
    if (originStarted || window.__sbBlobReady) return;
    originStarted = true;
    fetchFilm(window.__sbFilmUrl, 'same-origin').catch(function(){
      if (window.__sbBlobReady) return;
      window.__sbFilmFailed = true;
      document.documentElement.classList.add('sb-film-ready');
      if (window.__sbAttachFilm) window.__sbAttachFilm();
    });
  }
  window.__sbAllowMainMedia = function(){
    if (window.__sbMainMedia) return;
    window.__sbMainMedia = true;
    document.documentElement.classList.add('sb-main-media');
    window.dispatchEvent(new Event('sb-main-media'));
  };
  setTimeout(window.__sbAllowMainMedia, 2500);
  window.__sbFilmFetch = fetchFilm(window.__sbFilmCdn, 'omit').catch(function(){
    startOriginFilm();
  });
  setTimeout(function(){
    if (!window.__sbBlobReady && !window.__sbFilmHeaders) startOriginFilm();
  }, 900);
  setTimeout(function(){
    if (!window.__sbBlobReady) startOriginFilm();
  }, 8000);
  function arm(event){
    if (event.type === 'pointerdown' && event.button) return;
    if (event.target && event.target.closest && event.target.closest('#sbSkip')) return;
    if (!window.__sbBlobReady && !window.__sbFilmFailed) return;
    window.__sbWantOpen = true;
    var video = document.getElementById('sbVideo');
    if (video && window.__sbBlobReady && window.__sbBlobUrl && !window.__sbPlayArmed) {
      window.__sbPlayArmed = true;
      if (video.getAttribute('src') !== window.__sbBlobUrl) video.src = window.__sbBlobUrl;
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
