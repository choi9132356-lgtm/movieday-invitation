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
  // t, TL, TR, BR, BL as normalized video-space corners, then clipLeft.
  var PAGE_TRACK = [
    [2.10, 0.760, 0.318, 0.858, 0.322, 0.872, 0.838, 0.778, 0.836, 1.000],
    [2.20, 0.700, 0.308, 0.856, 0.314, 0.874, 0.842, 0.722, 0.840, 0.940],
    [2.40, 0.500, 0.286, 0.850, 0.292, 0.878, 0.846, 0.520, 0.844, 0.620],
    [2.50, 0.430, 0.280, 0.850, 0.288, 0.886, 0.850, 0.450, 0.852, 0.430],
    [2.60, 0.400, 0.272, 0.858, 0.278, 0.896, 0.854, 0.418, 0.856, 0.300],
    [2.80, 0.405, 0.264, 0.868, 0.268, 0.910, 0.859, 0.420, 0.861, 0.040],
    [3.00, 0.298, 0.259, 0.872, 0.264, 0.914, 0.867, 0.292, 0.869, 0.015],
    [3.20, 0.128, 0.244, 0.886, 0.248, 0.928, 0.884, 0.118, 0.887, 0.000],
    [3.30, 0.118, 0.230, 0.890, 0.234, 0.933, 0.895, 0.108, 0.898, 0.000],
    [3.50, 0.108, 0.223, 0.886, 0.230, 0.933, 0.898, 0.100, 0.900, 0.000],
    [3.80, 0.072, 0.195, 0.922, 0.200, 0.958, 0.914, 0.064, 0.916, 0.000],
    [4.00, 0.047, 0.177, 0.947, 0.181, 0.975, 0.919, 0.039, 0.920, 0.000],
    [4.30, 0.019, 0.144, 0.972, 0.148, 0.989, 0.941, 0.014, 0.942, 0.000],
    [4.60, 0.000, 0.118, 1.000, 0.122, 1.000, 0.954, 0.000, 0.955, 0.000],
    [5.00, 0.000, 0.073, 1.000, 0.077, 1.000, 0.980, 0.000, 0.981, 0.000],
    [5.20, 0.000, 0.051, 1.000, 0.055, 1.000, 0.991, 0.000, 0.992, 0.000],
    [5.30, 0.000, 0.038, 1.000, 0.041, 1.000, 1.000, 0.000, 1.000, 0.000],
    [5.45, 0.000, 0.022, 1.000, 0.025, 1.000, 1.000, 0.000, 1.000, 0.000],
    [5.60, 0.000, 0.008, 1.000, 0.010, 1.000, 1.000, 0.000, 1.000, 0.000],
    [6.04, 0.000, 0.000, 1.000, 0.000, 1.000, 1.000, 0.000, 1.000, 0.000]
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

  function adj(m){
    return [
      m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4],
      m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
      m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]
    ];
  }

  function multmm(a, b){
    var c = [], i, j, k, sum;
    for (i = 0; i < 3; i++) {
      for (j = 0; j < 3; j++) {
        sum = 0;
        for (k = 0; k < 3; k++) sum += a[3 * i + k] * b[3 * k + j];
        c[3 * i + j] = sum;
      }
    }
    return c;
  }

  function multmv(m, v){
    return [
      m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
      m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
      m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
    ];
  }

  function basisToPoints(x1, y1, x2, y2, x3, y3, x4, y4){
    var m = [x1, x2, x3, y1, y2, y3, 1, 1, 1];
    var v = multmv(adj(m), [x4, y4, 1]);
    return multmm(m, [v[0], 0, 0, 0, v[1], 0, 0, 0, v[2]]);
  }

  function pageMatrix(width, height, corners){
    var src = basisToPoints(0, 0, width, 0, width, height, 0, height);
    var dst = basisToPoints(corners[0], corners[1], corners[2], corners[3], corners[4], corners[5], corners[6], corners[7]);
    var m = multmm(dst, adj(src));
    var i;
    for (i = 0; i < 9; i++) m[i] /= m[8];
    return 'matrix3d('
      + m[0] + ',' + m[3] + ',0,' + m[6] + ','
      + m[1] + ',' + m[4] + ',0,' + m[7] + ','
      + '0,0,1,0,'
      + m[2] + ',' + m[5] + ',0,' + m[8]
      + ')';
  }

  function insetCorners(corners, amount){
    if (!amount) return corners;
    var cx = (corners[0] + corners[2] + corners[4] + corners[6]) / 4;
    var cy = (corners[1] + corners[3] + corners[5] + corners[7]) / 4;
    var out = [], i;
    for (i = 0; i < 8; i += 2) {
      out[i] = lerp(corners[i], cx, amount);
      out[i + 1] = lerp(corners[i + 1], cy, amount);
    }
    return out;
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
    var scale = Math.max(vw / VIDEO_W, vh / VIDEO_H);
    var ox = (vw - VIDEO_W * scale) / 2;
    var oy = (vh - VIDEO_H * scale) / 2;
    var track = sampleTrack(t);
    var corners = [];
    var i;
    for (i = 0; i < 4; i++) {
      corners[i * 2] = ox + track[1 + i * 2] * VIDEO_W * scale;
      corners[i * 2 + 1] = oy + track[2 + i * 2] * VIDEO_H * scale;
    }
    var inset = t >= 5.3 ? 0 : 0.034 * Math.max(0, 1 - Math.max(0, t - 4.55) / 0.75);
    corners = insetCorners(corners, inset);
    for (i = 0; i < 4; i++) {
      corners[i * 2] = Math.max(0, Math.min(vw, corners[i * 2]));
      corners[i * 2 + 1] = Math.max(0, Math.min(vh, corners[i * 2 + 1]));
    }
    if (t >= 5.15) {
      var u = Math.min(1, (t - 5.15) / 0.30);
      u = u * u * (3 - 2 * u);
      var full = [0, 0, vw, 0, vw, vh, 0, vh];
      for (i = 0; i < 8; i++) corners[i] = lerp(corners[i], full[i], u);
    }
    card.style.width = vw + 'px';
    card.style.height = vh + 'px';
    card.style.transform = pageMatrix(vw, vh, corners);
    card.style.clipPath = 'inset(0 0 0 ' + (Math.max(0, Math.min(1, track[9])) * 100) + '%)';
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
