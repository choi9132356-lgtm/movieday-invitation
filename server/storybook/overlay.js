(function(){
  var root = document.getElementById('sbStorybook');
  var stage = document.getElementById('stage');
  var video = document.getElementById('sbVideo');
  var prompt = document.getElementById('prompt');
  var skip = document.getElementById('sbSkip');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var opened = false, finished = false, fading = false, revealed = false;
  var FADE_MS = 350;
  var FADE_LEAD = 0.55;
  var fadeWatch = 0;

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

  function watchPlayback(){
    fadeWatch = 0;
    if (finished || fading) return;
    if (playbackAdvancing()) showVideo();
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
  if (reduce.matches) fadeOut();
  else if (window.__sbWantOpen) open();
})();
