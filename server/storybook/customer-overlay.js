(function(){
  var root = document.getElementById('sbStorybook');
  var stage = document.getElementById('stage');
  var video = document.getElementById('sbVideo');
  var prompt = document.getElementById('prompt');
  var skip = document.getElementById('sbSkip');
  var wait = document.getElementById('sbWait');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var opened = false, finished = false, fading = false, revealed = false, instant = false;
  var primed = false, priming = false, filmReady = false, attaching = false;
  var FADE_AT = 5.60;
  var FADE_MS = 1100;
  var STALL_MS = 2500;
  var fadeWatch = 0, fadeStart = 0, lastTime = 0, lastAdvance = 0, stallTimer = 0;

  function appNode(){
    return document.getElementById('app');
  }

  function lock(){
    document.documentElement.classList.add('sb-locked');
    document.documentElement.classList.remove('mv-splash');
    var app = appNode();
    if (app) {
      app.setAttribute('aria-hidden', 'true');
      app.setAttribute('inert', '');
      app.style.transformOrigin = '50% 50vh';
      app.style.transform = 'scale(0.94)';
      app.style.opacity = '0';
    }
    window.scrollTo(0, 0);
  }

  function clearReveal(){
    var app = appNode();
    document.documentElement.classList.remove('sb-reveal');
    if (!app) return;
    app.style.transform = 'none';
    app.style.removeProperty('opacity');
    app.style.removeProperty('transform-origin');
    app.style.transform = 'none';
  }

  function unlock(){
    document.documentElement.classList.remove('sb-locked');
    document.documentElement.classList.remove('sb-reveal');
    var app = appNode();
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

  function stopStall(){
    if (!stallTimer) return;
    clearTimeout(stallTimer);
    stallTimer = 0;
  }

  function smootherstep(u){
    u = Math.max(0, Math.min(1, u));
    return u * u * u * (u * (u * 6 - 15) + 10);
  }

  function paintReveal(progress){
    var eased = smootherstep(progress);
    root.style.opacity = String(1 - eased);
    var app = appNode();
    if (!app) return;
    app.style.opacity = String(eased);
    app.style.transform = 'scale(' + (0.94 + 0.06 * eased) + ')';
  }

  function finish(){
    if (finished) return;
    finished = true;
    fading = false;
    stopWatch();
    stopStall();
    hideWait();
    if (window.__sbDisarm) window.__sbDisarm();
    try {
      video.pause();
      video.muted = true;
      video.defaultMuted = true;
      video.volume = 0;
      video.setAttribute('muted', '');
    } catch (e) {}
    root.hidden = true;
    root.style.display = 'none';
    root.style.opacity = '';
    clearReveal();
    unlock();
  }

  function tickFade(now){
    fadeWatch = 0;
    if (finished) return;
    if (!fadeStart) fadeStart = now;
    var progress = instant || reduce.matches ? 1 : Math.min(1, (now - fadeStart) / FADE_MS);
    paintReveal(progress);
    if (progress >= 1) {
      finish();
      return;
    }
    fadeWatch = requestAnimationFrame(tickFade);
  }

  function releaseInvitationMedia(){
    if (window.__sbMediaReleased) return;
    window.__sbMediaReleased = true;
    window.dispatchEvent(new Event('sb-opening-done'));
  }

  function fadeOut(skipMotion){
    if (finished) return;
    if (fading && !skipMotion) return;
    releaseInvitationMedia();
    fading = true;
    instant = !!skipMotion;
    stopWatch();
    stopStall();
    hideWait();
    prompt.style.opacity = '0';
    if (skip) skip.style.opacity = '0';
    document.documentElement.classList.add('sb-reveal');
    root.classList.add('sb-fading');
    if (instant || reduce.matches) {
      finish();
      return;
    }
    fadeStart = 0;
    fadeWatch = requestAnimationFrame(tickFade);
  }

  function showVideo(){
    if (revealed || finished || fading) return;
    revealed = true;
    root.classList.add('sb-playing');
  }

  function playbackAdvancing(){
    return opened && !video.paused && video.currentTime > 0;
  }

  function markAdvance(){
    lastTime = video.currentTime || 0;
    lastAdvance = Date.now();
  }

  function watchStall(){
    stallTimer = 0;
    if (finished || fading || !opened) return;
    if ((video.currentTime || 0) > lastTime + 0.01) markAdvance();
    if (Date.now() - lastAdvance >= STALL_MS) {
      fadeOut(true);
      return;
    }
    stallTimer = setTimeout(watchStall, 250);
  }

  function startStall(){
    if (stallTimer || finished || fading || !opened) return;
    if (!lastAdvance) markAdvance();
    stallTimer = setTimeout(watchStall, 250);
  }

  function watchPlayback(){
    fadeWatch = 0;
    if (finished || fading) return;
    if (playbackAdvancing()) showVideo();
    if ((video.currentTime || 0) > lastTime + 0.01) markAdvance();
    var duration = video.duration || 0;
    var fadeAt = duration ? Math.min(FADE_AT, Math.max(0, duration - 0.44)) : FADE_AT;
    if (opened && video.currentTime >= fadeAt) {
      fadeOut(false);
      return;
    }
    fadeWatch = requestAnimationFrame(watchPlayback);
  }

  function startWatch(){
    if (fadeWatch || finished || fading || !opened) return;
    fadeWatch = requestAnimationFrame(watchPlayback);
  }

  function showWait(){
    root.classList.add('sb-waiting');
    if (wait) wait.hidden = false;
  }

  function hideWait(){
    root.classList.remove('sb-waiting');
    if (wait && (filmReady || window.__sbFilmFailed)) wait.hidden = true;
  }

  function markFilmReady(){
    filmReady = true;
    document.documentElement.classList.add('sb-film-ready');
    if (!opened) hideWait();
  }

  function usePosterFallback(){
    var poster = document.getElementById('sbPoster');
    var local = window.__sbPosterUrl || '/storybook/opening-book.webp';
    if (poster && poster.getAttribute('src') !== local) poster.src = local;
    if (video.getAttribute('poster') !== local) video.setAttribute('poster', local);
  }

  function armPlayback(){
    video.playsInline = true;
    video.playbackRate = 1;
    video.preload = 'auto';
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('preload', 'auto');
    if (opened || window.__sbWantOpen) return;
    video.muted = true;
    video.defaultMuted = true;
    video.setAttribute('muted', '');
  }

  function enableSound(){
    video.muted = false;
    video.defaultMuted = false;
    video.volume = 1;
    video.removeAttribute('muted');
    video.playsInline = true;
    video.playbackRate = 1;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
  }

  function mutePlayback(){
    video.muted = true;
    video.defaultMuted = true;
    video.setAttribute('muted', '');
  }

  function filmAttached(){
    var src = video.getAttribute('src') || '';
    return filmReady && src.indexOf('blob:') === 0;
  }

  function attachFilm(){
    if (finished || attaching) return;
    if (window.__sbBlobReady && window.__sbBlobUrl) {
      attaching = true;
      markFilmReady();
      if (video.getAttribute('src') !== window.__sbBlobUrl) video.src = window.__sbBlobUrl;
      attaching = false;
      if (opened || window.__sbWantOpen) startOpenedPlayback();
      else primePlayback();
      return;
    }
    if (window.__sbFilmFailed) {
      attaching = true;
      markFilmReady();
      if (!video.getAttribute('src')) video.src = window.__sbFilmUrl || '';
      attaching = false;
      if (opened || window.__sbWantOpen) startOpenedPlayback();
      else primePlayback();
    }
  }

  function finishPrime(){
    priming = false;
    primed = true;
    if (opened || window.__sbWantOpen || finished) return;
    try { video.pause(); } catch (e) {}
    mutePlayback();
  }

  function primePlayback(){
    if (!filmAttached() && !(window.__sbFilmFailed && video.getAttribute('src'))) return;
    if (opened || primed || priming || finished || fading || reduce.matches) return;
    if (window.__sbWantOpen) return;
    if (video.readyState < 2) return;
    priming = true;
    mutePlayback();
    video.playsInline = true;
    var attempt;
    try { attempt = video.play(); } catch (e) { priming = false; return; }
    function afterPlay(){
      if (opened || window.__sbWantOpen) {
        priming = false;
        primed = true;
        return;
      }
      if (video.requestVideoFrameCallback) {
        var primedFrame = false;
        video.requestVideoFrameCallback(function(){
          if (primedFrame) return;
          primedFrame = true;
          finishPrime();
        });
        setTimeout(function(){
          if (primedFrame) return;
          primedFrame = true;
          finishPrime();
        }, 120);
        return;
      }
      finishPrime();
    }
    if (attempt && typeof attempt.then === 'function') {
      attempt.then(afterPlay).catch(function(){ priming = false; });
    } else {
      afterPlay();
    }
  }

  function revealPaintedFrame(){
    if (!opened || revealed || finished || fading) return;
    if (video.requestVideoFrameCallback) {
      video.requestVideoFrameCallback(function(){
        if (playbackAdvancing() || (!video.paused && video.readyState >= 2)) showVideo();
      });
      return;
    }
    if (playbackAdvancing()) showVideo();
  }

  function onPlayStarted(){
    hideWait();
    revealPaintedFrame();
    if (playbackAdvancing()) showVideo();
    startWatch();
    startStall();
  }

  function playMutedFallback(){
    mutePlayback();
    var fallback;
    try { fallback = video.play(); } catch (e) { fadeOut(true); return; }
    if (fallback && typeof fallback.then === 'function') {
      fallback.then(onPlayStarted).catch(function(){
        if (!video.paused && video.currentTime > 0) { onPlayStarted(); return; }
        fadeOut(true);
      });
    } else {
      onPlayStarted();
    }
  }

  function playVideo(){
    enableSound();
    if (!video.paused) {
      onPlayStarted();
      return;
    }
    var attempt;
    try { attempt = video.play(); } catch (e) { playMutedFallback(); return; }
    if (attempt && typeof attempt.then === 'function') {
      attempt.then(onPlayStarted).catch(function(){
        if (!video.paused && video.currentTime > 0) { onPlayStarted(); return; }
        playMutedFallback();
      });
    } else {
      onPlayStarted();
    }
  }

  function startOpenedPlayback(){
    if (finished || fading || !opened) return;
    if (!filmReady) {
      showWait();
      return;
    }
    hideWait();
    playVideo();
  }

  function open(){
    if (finished || fading) return;
    if (!filmReady && !window.__sbBlobReady && !window.__sbFilmFailed) {
      showWait();
      return;
    }
    if (opened && (!video.paused || reduce.matches || !filmReady)) return;
    opened = true;
    priming = false;
    root.classList.add('sb-opening');
    prompt.style.opacity = '0';
    stage.style.cursor = 'default';
    markAdvance();
    if (reduce.matches) { fadeOut(true); return; }
    if (!filmReady) {
      showWait();
      attachFilm();
      return;
    }
    playVideo();
  }

  lock();
  armPlayback();
  window.__sbAttachFilm = attachFilm;
  window.__sbBeginOpen = open;
  var poster = document.getElementById('sbPoster');
  if (poster) poster.addEventListener('error', usePosterFallback);
  if (!window.__sbBlobReady && !window.__sbFilmFailed) showWait();
  attachFilm();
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
      try {
        video.pause();
        video.muted = true;
        video.defaultMuted = true;
        video.volume = 0;
        video.setAttribute('muted', '');
      } catch (e) {}
      fadeOut(true);
    });
  }
  video.addEventListener('loadeddata', primePlayback);
  video.addEventListener('canplay', primePlayback);
  video.addEventListener('playing', function(){
    if (!opened) return;
    revealPaintedFrame();
    markAdvance();
    startWatch();
    startStall();
  });
  video.addEventListener('ended', function(){ fadeOut(false); });
  video.addEventListener('error', function(){
    if (!filmReady) return;
    fadeOut(true);
  });
  if (reduce.matches) fadeOut(true);
  else if (window.__sbWantOpen) open();
  else if (filmReady) primePlayback();
})();
