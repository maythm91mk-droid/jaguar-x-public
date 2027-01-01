(function () {
  // "try the remote": tabs swap the screen
  var tabs = [].slice.call(document.querySelectorAll('.tabs [role=tab]'));
  var shot = document.getElementById('try-i');
  var desc = document.getElementById('try-d');
  function pick(t, focus) {
    tabs.forEach(function (b) {
      var on = b === t;
      b.setAttribute('aria-selected', on);
      b.tabIndex = on ? 0 : -1;
    });
    desc.textContent = t.dataset.d;
    var src = 'img/pro-' + t.dataset.i + '.webp';
    var next = new Image();
    shot.classList.add('sw');
    next.onload = function () { shot.src = src; shot.classList.remove('sw'); };
    next.src = src;
    if (focus) t.focus();
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { pick(t); });
    t.addEventListener('keydown', function (e) {
      var d = { ArrowDown: 1, ArrowLeft: 1, ArrowUp: -1, ArrowRight: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      pick(tabs[(i + d + tabs.length) % tabs.length], true);
    });
  });

  // download: version + device choose one panel
  var st = { n: 'pro', j: 'tv' };
  var segs = [].slice.call(document.querySelectorAll('.seg button'));
  var panels = [].slice.call(document.querySelectorAll('.panel'));
  function show() {
    segs.forEach(function (b) { b.setAttribute('aria-pressed', st[b.dataset.k] === b.dataset.v); });
    panels.forEach(function (p) { p.hidden = p.dataset.p !== st.n + '-' + st.j; });
  }
  segs.forEach(function (b) {
    b.addEventListener('click', function () { st[b.dataset.k] = b.dataset.v; show(); });
  });
  [].forEach.call(document.querySelectorAll('a[data-n]'), function (a) {
    a.addEventListener('click', function () { st.n = a.dataset.n; show(); });
  });
  // version clips play only while on screen
  var clips = [].slice.call(document.querySelectorAll('video.jawla'));
  var calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (clips.length && calm) clips.forEach(function (v) { v.controls = true; });
  else if (clips.length && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.isIntersecting) { var p = e.target.play(); if (p && p.catch) p.catch(function () {}); }
        else e.target.pause();
      });
    }, { threshold: 0.4 });
    clips.forEach(function (v) { io.observe(v); });
  }

  // live download count
  var dl = document.getElementById('dl-n');
  if (dl && window.fetch) fetch('https://jaguar-dl-count.maythm91-mk.workers.dev/').then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.total > 0) dl.textContent = Number(d.total).toLocaleString('en-US');
  }).catch(function () {});

  if (/Android/i.test(navigator.userAgent) && !/TV|AFT|BRAVIA/i.test(navigator.userAgent)) st.j = 'mob';
  show();
})();
