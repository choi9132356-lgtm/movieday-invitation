
(function(){
  var stage = document.getElementById('stage');
  var book = document.getElementById('book');
  var cover = document.getElementById('coverLeaf');
  var fly = document.getElementById('fly');
  var ground = document.getElementById('ground');
  var prompt = document.getElementById('prompt');
  var picShade = document.getElementById('picShade');
  var coverShade = document.getElementById('coverShade');
  var invitation = document; // the real sample invitation is the page itself
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var opened = false, finished = false, raf = 0, t0 = 0, manual = false;

  // timeline (ms)
  var T = { press: 260, coverStart: 220, coverEnd: 2120, flyStart: 1250, flyEnd: 2750, zoomStart: 2750, zoomEnd: 4100 };

  function clamp(x,a,b){return Math.max(a,Math.min(b,x));}
  function seg(t,a,b){return clamp((t-a)/(b-a),0,1);}
  function easeInOut(x){return x<.5 ? 4*x*x*x : 1-Math.pow(-2*x+2,3)/2;}
  function easeOut(x){return 1-Math.pow(1-x,3);}
  function easeIn(x){return x*x*x;}

  function layout(){
    var W = stage.clientWidth, H = stage.clientHeight;
    var bw = clamp(W*0.74, 240, 330);
    document.getElementById('sbStorybook').style.setProperty('--bw', bw+'px');
    document.getElementById('sbStorybook').style.setProperty('--bh', (bw*1.4)+'px');
  }
  layout();
  window.addEventListener('resize', function(){ layout(); zt = null; });

  function setClosed(){
    book.style.transform = 'translate(-50%,-50%) rotateX(7deg) rotateY(-17deg) rotateZ(-1.5deg)';
    book.style.opacity = 1;
    cover.style.transform = 'translateZ(5px) rotateY(0deg)';
    fly.style.transform = 'translateZ(2px) rotateY(0deg)';
    fly.style.visibility = 'visible';
    cover.style.visibility = 'visible';
    picShade.style.opacity = .55;
    stage.style.opacity = 1;
    stage.style.display = '';
    ground.style.opacity = 1;
    prompt.style.opacity = 1;
  }

  function render(t){
    // press: small squash/settle
    var press = Math.sin(seg(t,0,T.press)*Math.PI);
    var coverP = easeInOut(seg(t,T.coverStart,T.coverEnd));
    var flyP = easeInOut(seg(t,T.flyStart,T.flyEnd));
    var zoomP = easeInOut(seg(t,T.zoomStart,T.zoomEnd));

    var coverA = -178 * coverP;
    var flyA = -176 * flyP;
    cover.style.transform = 'translateZ(5px) rotateY(' + coverA.toFixed(2) + 'deg)';
    fly.style.transform = 'translateZ(2px) rotateY(' + flyA.toFixed(2) + 'deg)';

    // book turns to face camera and recenters as it opens (open spread is twice as wide)
    var face = easeInOut(seg(t,T.coverStart,T.coverEnd));
    var rx = 7 - 5*face + 0*zoomP;
    var ry = -17 + 15*face;
    var rz = -1.5 + 1.5*face;
    var bw = book.offsetWidth, bh = book.offsetHeight;
    var openScale = 1 - (1 - spreadScale(bw)) * face;
    var shiftX = 0.5*bw*face*openScale;  // recenter on the spread (spread is scaled down to fit)

    // zoom: move picture page to fill the invitation cover image area.
    // Before the cover photo can be measured, stay on the open pose (zoomP 0).
    var W = stage.clientWidth;
    var measured = (!skipZoom && t >= T.zoomStart) ? zoomTarget() : null;
    zoomP = measured ? zoomP : 0;
    var targetScale = measured ? measured.scale : openScale;
    var targetDx = measured ? measured.dx : 0;
    var targetDy = measured ? measured.dy : 0;
    var s = openScale + (targetScale - openScale) * zoomP;
    var cx = shiftX * (1 - zoomP) + targetDx * zoomP;
    var cy = targetDy * zoomP;
    rx = rx * (1 - zoomP); ry = ry * (1 - zoomP); rz = rz * (1 - zoomP);
    var sc = s * (1 - 0.015*press);
    book.style.transform = 'translate(-50%,-50%) translate(' + cx.toFixed(2) + 'px,' + cy.toFixed(2) + 'px) rotateX(' + rx.toFixed(2) + 'deg) rotateY(' + ry.toFixed(2) + 'deg) rotateZ(' + rz.toFixed(2) + 'deg) scale(' + sc.toFixed(4) + ')';

    // shadows
    var lift = Math.sin(Math.PI*clamp(coverP,0,1));
    coverShade.style.opacity = (0.55*lift).toFixed(3);
    var under = Math.max(Math.sin(Math.PI*flyP)*0.6, 0.55*(1-flyP));
    picShade.style.opacity = (under * (1 - zoomP)).toFixed(3);
    ground.style.opacity = (1 - zoomP).toFixed(3);
    prompt.style.opacity = (1 - seg(t,0,300)).toFixed(3);

    // fade book into the real invitation. If the cover never becomes measurable,
    // fade from the open pose instead of waiting on the book.
    var fade = skipZoom ? seg(t, T.zoomStart, T.zoomStart + 500) : seg(t, T.zoomEnd - 60, T.zoomEnd + 440);
    book.style.opacity = (1 - fade).toFixed(3);
    stage.style.opacity = (1 - easeOut(fade)).toFixed(3);
  }

  function spreadScale(bw){
    var W = stage.clientWidth;
    return Math.min(1, (W - 26) / (2*bw + 16));
  }

  var zt = null;
  var skipZoom = false;
  var held = 0;
  var waitingSince = 0;
  var coverWait = 8000;
  function coverReady(){
    var img = document.querySelector('#cover img');
    if (!img || !img.complete || !img.naturalWidth) return false;
    var box = img.getBoundingClientRect();
    return box.width >= 20 && box.height >= 20;
  }
  function zoomTarget(){
    if (zt) return zt;
    if (!coverReady()) return null;
    // measure with the book untransformed, facing the camera, at scale 1
    var prev = book.style.transform, prevO = book.style.opacity;
    book.style.opacity = 0;
    book.style.transform = 'translate(-50%,-50%)';
    var pg = document.getElementById('picPage').getBoundingClientRect();
    var pc = document.querySelector('#picPage .pic').getBoundingClientRect();
    book.style.transform = prev; book.style.opacity = prevO;
    if (!pc.width) return null;
    var img = document.querySelector('#cover img').getBoundingClientRect();
    var bw = book.offsetWidth;
    var scale = img.width / pc.width;
    var W = stage.clientWidth, H = stage.clientHeight;
    // page-center offset from the book center (layout px), and picture-center offset from the page center
    var pageOffX = (pg.left + pg.width/2) - W/2;
    var pageOffY = (pg.top + pg.height/2) - H*0.46;
    var picOffX = (pc.left + pc.width/2) - (pg.left + pg.width/2);
    var picOffY = (pc.top + pc.height/2) - (pg.top + pg.height/2);
    var dx = (img.left + img.width/2) - W/2 - scale * (pageOffX + picOffX);
    var dy = (img.top + img.height/2) - H*0.46 - scale * (pageOffY + picOffY);
    zt = { scale: scale, dx: dx, dy: dy };
    return zt;
  }

  function finish(){
    finished = true;
    stage.style.display = 'none';
    document.documentElement.classList.remove('sb-locked');
    document.getElementById('app').removeAttribute('aria-hidden');
    document.getElementById('app').removeAttribute('inert');
    window.scrollTo(0,0);
  }

  function tick(now){
    if (manual) return;
    if (waitingSince && !skipZoom && coverReady()){
      held += now - waitingSince;
      waitingSince = 0;
    }
    var t = now - t0 - held;
    if (!skipZoom && !waitingSince && t >= T.zoomStart && !coverReady()){
      waitingSince = now;
      held += t - T.zoomStart;
      t = T.zoomStart;
    }
    if (waitingSince){
      if (now - waitingSince >= coverWait){
        held += now - waitingSince;
        waitingSince = 0;
        skipZoom = true;
        t = T.zoomStart;
      } else {
        render(T.zoomStart);
        raf = requestAnimationFrame(tick);
        return;
      }
    }
    render(t);
    var done = skipZoom ? t >= T.zoomStart + 500 : t >= T.zoomEnd + 460;
    if (!done) raf = requestAnimationFrame(tick);
    else finish();
  }

  function chime(){
    try{
      var AC = window.AudioContext || window.webkitAudioContext; if(!AC) return;
      var ctx = new AC();
      var master = ctx.createGain(); master.gain.value = 0.0001; master.connect(ctx.destination);
      // soft page rustle: filtered noise bursts
      function rustle(at, dur, freq, vol){
        var len = Math.floor(ctx.sampleRate*dur);
        var buf = ctx.createBuffer(1, len, ctx.sampleRate);
        var d = buf.getChannelData(0);
        for (var i=0;i<len;i++){ d[i] = (Math.random()*2-1) * Math.pow(1 - i/len, 1.5); }
        var src = ctx.createBufferSource(); src.buffer = buf;
        var bp = ctx.createBiquadFilter(); bp.type='bandpass'; bp.frequency.value=freq; bp.Q.value=0.8;
        var g = ctx.createGain(); g.gain.value = vol;
        src.connect(bp); bp.connect(g); g.connect(master);
        src.start(ctx.currentTime + at);
      }
      rustle(0.25, 0.9, 1800, 0.35);
      rustle(1.3, 0.8, 2400, 0.28);
      // gentle bell chord
      [523.25, 659.25, 783.99, 1046.5].forEach(function(f, i){
        var o = ctx.createOscillator(); o.type='sine'; o.frequency.value=f;
        var g = ctx.createGain(); var st = ctx.currentTime + 2.8 + i*0.09;
        g.gain.setValueAtTime(0.0001, st); g.gain.exponentialRampToValueAtTime(0.12/(i+1), st+0.02); g.gain.exponentialRampToValueAtTime(0.0001, st+2.2);
        o.connect(g); g.connect(master); o.start(st); o.stop(st+2.4);
      });
      master.gain.setValueAtTime(0.6, ctx.currentTime);
      setTimeout(function(){ ctx.close(); }, 6000);
    }catch(e){}
  }

  function open(){
    if (opened || finished) return;
    opened = true;
    if (window.__sbDisarm) window.__sbDisarm();
    stage.style.cursor = 'default';
    if (reduce.matches){
      prompt.style.opacity = 0;
      var st = performance.now();
      (function f(now){ var p = seg(now-st,0,600); stage.style.opacity = (1-p).toFixed(3); if (p<1) requestAnimationFrame(f); else finish(); })(st);
      return;
    }
    chime();
    t0 = performance.now();
    raf = requestAnimationFrame(tick);
  }

  // lock page scroll while the book covers the invitation
  document.documentElement.classList.add('sb-locked');
  var app = document.getElementById('app');
  app.setAttribute('aria-hidden','true'); app.setAttribute('inert','');
  window.scrollTo(0,0);
  // A tap can land before this script is parsed. The early listener records it.
  window.__sbBeginOpen = open;
  stage.addEventListener('pointerdown', function(event){ if (event.button) return; open(); });
  stage.addEventListener('click', open);
  stage.addEventListener('keydown', function(e){ if (e.key==='Enter' || e.key===' ') { e.preventDefault(); open(); } });
  setClosed();
  if (window.__sbWantOpen) open();

  // hooks for sample recording / screenshots
  window.__storybook = {
    seek: function(t){ manual = true; opened = true; cancelAnimationFrame(raf); if (finished){ finished=false; stage.style.display=''; } render(t); if (t >= T.zoomEnd + 460) finish(); },
    open: open,
    timeline: T
  };
})();
