(function(){
  var root = document.getElementById('sbStorybook');
  var stage = document.getElementById('stage');
  var video = document.getElementById('sbVideo');
  var prompt = document.getElementById('prompt');
  var skip = document.getElementById('sbSkip');
  var card = document.getElementById('sbPageCard');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var opened = false, finished = false, fading = false, revealed = false;
  var FADE_MS = 350;
  var FADE_LEAD = 0.55;
  var fadeWatch = 0;
  var VIDEO_W = 720;
  var VIDEO_H = 1280;
  // Full right-hand page in normalized video space:
  // t, left, top, right, bottom, coverTopX, coverBotX.
  // The card uses one uniform scale from the page size. Cover edges are
  // independent, so the invitation is uncovered without changing aspect.
  var PAGE_TRACK = [
    [2.10, 0.067, 0.310, 0.838, 0.848, 0.758, 0.798],
    [2.20, 0.062, 0.304, 0.846, 0.853, 0.728, 0.764],
    [2.30, 0.056, 0.298, 0.852, 0.858, 0.688, 0.726],
    [2.40, 0.050, 0.292, 0.856, 0.862, 0.630, 0.668],
    [2.50, 0.046, 0.285, 0.862, 0.866, 0.588, 0.626],
    [2.60, 0.042, 0.278, 0.868, 0.870, 0.554, 0.588],
    [2.70, 0.038, 0.271, 0.874, 0.874, 0.488, 0.520],
    [2.80, 0.040, 0.265, 0.882, 0.878, 0.422, 0.448],
    [2.90, 0.046, 0.258, 0.886, 0.882, 0.342, 0.370],
    [3.00, 0.055, 0.253, 0.889, 0.885, 0.268, 0.292],
    [3.05, 0.100, 0.250, 0.891, 0.887, 0.168, 0.188],
    [3.10, 0.162, 0.246, 0.893, 0.890, 0.140, 0.155],
    [3.15, 0.152, 0.243, 0.896, 0.892, 0.118, 0.132],
    [3.20, 0.142, 0.239, 0.900, 0.895, 0.100, 0.114],
    [3.30, 0.112, 0.232, 0.906, 0.898, 0.000, 0.000],
    [3.50, 0.076, 0.218, 0.920, 0.904, 0.000, 0.000],
    [3.80, 0.050, 0.194, 0.938, 0.914, 0.000, 0.000],
    [4.00, 0.036, 0.176, 0.952, 0.922, 0.000, 0.000],
    [4.30, 0.014, 0.146, 0.972, 0.940, 0.000, 0.000],
    [4.50, 0.004, 0.128, 0.986, 0.950, 0.000, 0.000],
    [4.80, 0.000, 0.092, 0.996, 0.966, 0.000, 0.000],
    [5.00, 0.000, 0.070, 1.000, 0.978, 0.000, 0.000],
    [5.20, 0.000, 0.046, 1.000, 0.988, 0.000, 0.000],
    [5.30, 0.000, 0.032, 1.000, 0.994, 0.000, 0.000],
    [5.45, 0.000, 0.016, 1.000, 1.000, 0.000, 0.000],
    [5.60, 0.000, 0.006, 1.000, 1.000, 0.000, 0.000],
    [6.04, 0.000, 0.000, 1.000, 1.000, 0.000, 0.000]
  ];

  function lock(){
    document.documentElement.classList.add('sb-locked');
    var app = document.getElementById('app');
    if (app) {
      app.setAttribute('aria-hidden', 'true');
      app.setAttribute('inert', '');
    }
    window.scrollTo(0, 0);
  }

  function unlock(){
    document.documentElement.classList.remove('sb-locked');
    var app = document.getElementById('app');
    if (app) {
      app.removeAttribute('aria-hidden');
      app.removeAttribute('inert');
    }
    window.scrollTo(0, 0);
  }

  function stopWatch(){
    if (!fadeWatch) return;
    cancelAnimationFrame(fadeWatch);
    fadeWatch = 0;
  }

  function finish(){
    if (finished) return;
    finished = true;
    stopWatch();
    if (window.__sbDisarm) window.__sbDisarm();
    try { video.pause(); } catch (e) {}
    root.hidden = true;
    root.style.display = 'none';
    unlock();
  }

  function fadeOut(){
    if (fading || finished) return;
    fading = true;
    stopWatch();
    prompt.style.opacity = '0';
    if (skip) skip.style.opacity = '0';
    root.classList.add('sb-fading');
    setTimeout(finish, reduce.matches ? 0 : FADE_MS);
  }

  function showVideo(){
    if (revealed || finished || fading) return;
    revealed = true;
    root.classList.add('sb-playing');
  }

  function playbackAdvancing(){
    return opened && !video.paused && video.currentTime > 0;
  }

  function lerp(a, b, t){ return a + (b - a) * t; }

  function sampleTrack(time){
    var last = PAGE_TRACK[PAGE_TRACK.length - 1];
    if (time <= PAGE_TRACK[0][0]) return PAGE_TRACK[0];
    if (time >= last[0]) return last;
    var i = 1;
    while (i < PAGE_TRACK.length && PAGE_TRACK[i][0] < time) i++;
    var a = PAGE_TRACK[i - 1], b = PAGE_TRACK[i];
    var u = (time - a[0]) / (b[0] - a[0]);
    var row = [time];
    for (var k = 1; k < a.length; k++) row[k] = lerp(a[k], b[k], u);
    return row;
  }

  function coverClip(coverNorm, cardLeft, cardWidth, ox, videoScale){
    if (!(coverNorm > 0) || cardWidth < 1) return 0;
    var coverPx = ox + coverNorm * VIDEO_W * videoScale;
    // Keep a hair of the cover edge so the card never paints onto the swinging cover.
    return Math.max(0, Math.min(1, (coverPx - cardLeft) / cardWidth + 0.012));
  }

  function paintPageCard(){
    if (!card) return;
    var t = video.currentTime || 0;
    if (t < 2.15) {
      card.style.opacity = '0';
      return;
    }
    var vw = stage.clientWidth;
    var vh = stage.clientHeight;
    var videoScale = Math.max(vw / VIDEO_W, vh / VIDEO_H);
    var ox = (vw - VIDEO_W * videoScale) / 2;
    var oy = (vh - VIDEO_H * videoScale) / 2;
    var track = sampleTrack(t);
    var pageLeft = ox + track[1] * VIDEO_W * videoScale;
    var pageTop = oy + track[2] * VIDEO_H * videoScale;
    var pageRight = ox + track[3] * VIDEO_W * videoScale;
    var pageBottom = oy + track[4] * VIDEO_H * videoScale;
    var pageW = pageRight - pageLeft;
    var pageH = pageBottom - pageTop;
    var cx = (pageLeft + pageRight) / 2;
    var cy = (pageTop + pageBottom) / 2;
    // One scale for both axes. Height leads, and the width cap keeps the
    // card inside the cream page on every viewport.
    var fit = 0.965;
    if (t > 4.8) fit = lerp(0.965, 1, Math.min(1, (t - 4.8) / 0.65));
    var s = Math.min(1, (pageH / vh) * fit, (pageW / vw) * fit);
    if (t >= 5.15) {
      var u = Math.min(1, (t - 5.15) / 0.30);
      u = u * u * (3 - 2 * u);
      s = lerp(s, 1, u);
      cx = lerp(cx, vw / 2, u);
      cy = lerp(cy, vh / 2, u);
    }
    var cardLeft = cx - (vw * s) / 2;
    var clipTop = 0;
    var clipBot = 0;
    if (t < 3.30) {
      clipTop = coverClip(track[5], cardLeft, vw * s, ox, videoScale);
      clipBot = coverClip(track[6], cardLeft, vw * s, ox, videoScale);
    }
    card.style.width = vw + 'px';
    card.style.height = vh + 'px';
    card.style.transform = 'translate3d(' + cardLeft + 'px,' + (cy - (vh * s) / 2) + 'px,0) scale(' + s + ')';
    card.style.clipPath = 'polygon(' + (clipTop * 100) + '% 0%, 100% 0%, 100% 100%, ' + (clipBot * 100) + '% 100%)';
    var opacity = 1;
    if (t < 2.45) opacity = 0.55 + 0.30 * ((t - 2.15) / 0.30);
    else if (t < 5.3) opacity = 0.85 + 0.15 * ((t - 2.45) / (5.3 - 2.45));
    card.style.opacity = String(Math.max(0, Math.min(1, opacity)));
  }

  function watchPlayback(){
    fadeWatch = 0;
    if (finished || fading) return;
    if (playbackAdvancing()) showVideo();
    paintPageCard();
    if (opened && video.duration && video.currentTime >= Math.max(0, video.duration - FADE_LEAD)) {
      fadeOut();
      return;
    }
    fadeWatch = requestAnimationFrame(watchPlayback);
  }

  function startWatch(){
    if (fadeWatch || finished || fading || !opened) return;
    fadeWatch = requestAnimationFrame(watchPlayback);
  }

  function armPlayback(){
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
  }

  function playVideo(){
    armPlayback();
    var attempt;
    try { attempt = video.play(); } catch (e) { fadeOut(); return; }
    if (attempt && typeof attempt.then === 'function') {
      attempt.then(function(){
        if (playbackAdvancing()) showVideo();
        startWatch();
      }).catch(function(){
        if (!video.paused && video.currentTime > 0) { showVideo(); startWatch(); return; }
        // Autoplay can fail if the original tap gesture is already gone.
        // Keep the closed book tappable instead of leaving a stuck overlay.
        opened = false;
        prompt.style.opacity = '1';
        stage.style.cursor = 'pointer';
      });
    } else {
      if (playbackAdvancing()) showVideo();
      startWatch();
    }
  }

  function open(){
    if (finished || fading) return;
    if (opened && (!video.paused || reduce.matches)) return;
    opened = true;
    prompt.style.opacity = '0';
    stage.style.cursor = 'default';
    if (reduce.matches) { fadeOut(); return; }
    playVideo();
  }

  lock();
  armPlayback();
  window.__sbBeginOpen = open;
  stage.addEventListener('pointerdown', function(event){
    if (event.button) return;
    if (skip && skip.contains(event.target)) return;
    open();
  });
  stage.addEventListener('click', function(event){
    if (skip && skip.contains(event.target)) return;
    open();
  });
  stage.addEventListener('keydown', function(event){
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
  });
  if (skip) {
    skip.addEventListener('pointerdown', function(event){ event.stopPropagation(); });
    skip.addEventListener('click', function(event){
      event.preventDefault();
      event.stopPropagation();
      fadeOut();
    });
  }
  video.addEventListener('playing', function(){
    if (!opened) return;
    showVideo();
    startWatch();
  });
  video.addEventListener('ended', fadeOut);
  video.addEventListener('error', fadeOut);
  if (card) {
    var cover = card.querySelector('.sb-page-cover');
    if (cover && cover.decode) cover.decode().catch(function(){});
  }
  if (reduce.matches) fadeOut();
  else if (window.__sbWantOpen) open();
})();
