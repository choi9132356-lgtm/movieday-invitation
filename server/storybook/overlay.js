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
  var FADE_LEAD = card ? 0.25 : 0.55;
  var fadeWatch = 0;
  var VIDEO_W = 720;
  var VIDEO_H = 1280;
  // Full right-hand page after the book is open: t, left, top, right, bottom.
  // The card stays hidden until the cream page is flat, then fades in and
  // zooms with one uniform scale.
  var PAGE_TRACK = [
    [3.25, 0.120, 0.236, 0.904, 0.896],
    [3.30, 0.112, 0.232, 0.906, 0.898],
    [3.50, 0.076, 0.218, 0.920, 0.904],
    [3.80, 0.050, 0.194, 0.938, 0.914],
    [4.00, 0.036, 0.176, 0.952, 0.922],
    [4.30, 0.014, 0.146, 0.972, 0.940],
    [4.50, 0.004, 0.128, 0.986, 0.950],
    [4.60, 0.002, 0.118, 0.992, 0.956],
    [4.80, 0.000, 0.092, 0.996, 0.966],
    [5.00, 0.000, 0.070, 1.000, 0.978],
    [5.20, 0.000, 0.046, 1.000, 0.988],
    [5.30, 0.000, 0.032, 1.000, 0.994],
    [5.45, 0.000, 0.016, 1.000, 1.000],
    [5.60, 0.000, 0.006, 1.000, 1.000],
    [6.04, 0.000, 0.000, 1.000, 1.000]
  ];
  var CARD_IN = 3.30;
  var CARD_SHOWN = 5.00;
  var CARD_FIT_END = 5.75;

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

  function smoothstep(u){
    u = Math.max(0, Math.min(1, u));
    return u * u * (3 - 2 * u);
  }

  function smootherstep(u){
    u = Math.max(0, Math.min(1, u));
    return u * u * u * (u * (u * 6 - 15) + 10);
  }

  function paintPageCard(){
    if (!card) return;
    var t = video.currentTime || 0;
    if (t < CARD_IN) {
      card.style.opacity = '0';
      card.style.visibility = 'hidden';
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
    // One scale for both axes, glued to the page while the inset eases away.
    var progress = Math.max(0, Math.min(1, (t - CARD_IN) / (CARD_FIT_END - CARD_IN)));
    var ease = smoothstep(progress);
    var fit = lerp(0.92, 1, ease);
    var s = Math.min(1, (pageH / vh) * fit, (pageW / vw) * fit);
    cx = lerp(cx, vw / 2, ease);
    cy = lerp(cy, vh / 2, ease);
    var opacity = t >= CARD_SHOWN ? 1 : smootherstep((t - CARD_IN) / (CARD_SHOWN - CARD_IN));
    card.style.visibility = 'visible';
    card.style.width = vw + 'px';
    card.style.height = vh + 'px';
    card.style.transform = 'translate3d(' + (cx - (vw * s) / 2) + 'px,' + (cy - (vh * s) / 2) + 'px,0) scale(' + s + ')';
    card.style.opacity = String(opacity);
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
