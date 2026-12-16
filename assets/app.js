// Theme, language, tabs, filters, times, share, search, ads. No tracking, no cookies.
(function () {
  var d = document.documentElement;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var store = function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} };
  var swap = function (fn) { document.startViewTransition ? document.startViewTransition(fn) : fn(); };

  // Theme: system → light → dark
  var themeBtn = $('#themeBtn');
  if (themeBtn) themeBtn.addEventListener('click', function () {
    var order = ['system', 'light', 'dark'];
    var next = order[(order.indexOf(d.getAttribute('data-theme')) + 1) % 3];
    swap(function () { d.setAttribute('data-theme', next); });
    store('theme', next);
  });

  // Language: ar → en → fr
  var LBL = { ar: 'ع', en: 'EN', fr: 'FR' };
  function applyLang() {
    var l = d.lang;
    var cur = $('.lang-cur'); if (cur) cur.textContent = LBL[l] || 'ع';
    $$('[data-ph-' + l + ']').forEach(function (el) { el.placeholder = el.getAttribute('data-ph-' + l); });
    $$('#langBtn,#themeBtn').forEach(function (b) { var v = b.getAttribute('data-' + l); if (v) b.setAttribute('aria-label', v); });
    times();
  }
  var langBtn = $('#langBtn');
  if (langBtn) langBtn.addEventListener('click', function () {
    var order = ['ar', 'en', 'fr'];
    var l = order[(order.indexOf(d.lang) + 1) % 3];
    swap(function () { d.lang = l; d.dir = l === 'ar' ? 'rtl' : 'ltr'; applyLang(); });
    store('lang', l);
  });

  // Times in the reader's language and time zone
  function times() {
    var rtf = window.Intl && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(d.lang, { numeric: 'auto' }) : null;
    var todayKey = new Date().toDateString();
    $$('time[data-rel]').forEach(function (t) {
      var dt = new Date(t.getAttribute('datetime'));
      t.title = dt.toLocaleString(d.lang);
      if (t.classList.contains('clock')) { t.textContent = dt.toLocaleTimeString(d.lang, { hour: '2-digit', minute: '2-digit' }); return; }
      if (t.classList.contains('hour')) {
        var hh = dt.toLocaleTimeString(d.lang, { hour: 'numeric', minute: '2-digit' });
        t.textContent = dt.toDateString() === todayKey ? hh : dt.toLocaleDateString(d.lang, { weekday: 'long' }) + ' ' + hh;
        return;
      }
      var s = (dt - Date.now()) / 1000, a = Math.abs(s);
      if (!rtf || a > 7 * 86400) { t.textContent = dt.toLocaleDateString(d.lang, { day: 'numeric', month: 'long', year: 'numeric' }); return; }
      t.textContent = a < 3600 ? rtf.format(Math.round(s / 60), 'minute') : a < 86400 ? rtf.format(Math.round(s / 3600), 'hour') : rtf.format(Math.round(s / 86400), 'day');
    });
    $$('[data-today]').forEach(function (el) {
      el.textContent = new Date().toLocaleDateString(d.lang, { weekday: 'long', day: 'numeric', month: 'long' });
    });
  }
  applyLang();

  // Segmented tabs (Wikipedia languages)
  $$('.seg[role=tablist]').forEach(function (tabs) {
    tabs.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]'); if (!b) return;
      $$('button', tabs).forEach(function (x) {
        var on = x === b; x.setAttribute('aria-selected', on);
        var p = document.getElementById(x.getAttribute('data-tab')); if (p) p.hidden = !on;
      });
    });
  });

  // News language filter (hour marks hide when their hour has nothing left)
  $$('.seg[data-filter=news]').forEach(function (c) {
    c.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var v = b.getAttribute('data-v');
      $$('button', c).forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
      swap(function () {
        var mark = null, seen = false;
        $$('#newsList > li').forEach(function (li) {
          if (li.classList.contains('tl-mark')) { if (mark) mark.hidden = !seen; mark = li; seen = false; return; }
          var show = v === 'all' || li.getAttribute('data-lang') === v;
          li.hidden = !show; if (show) seen = true;
        });
        if (mark) mark.hidden = !seen;
      });
    });
  });

  // Broken thumbnails disappear
  $$('.wire-i img, .story-img img').forEach(function (img) { img.addEventListener('error', function () { img.remove(); }); });

  // Equalizer: start scrolled to the first country on mobile, wheel scrolls sideways
  var eq = $('.eq');
  if (eq) eq.addEventListener('wheel', function (e) {
    if (eq.scrollWidth > eq.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { eq.scrollLeft += (d.dir === 'rtl' ? -1 : 1) * e.deltaY; e.preventDefault(); }
  }, { passive: false });

  // Share
  function toast() { var t = $('#toast'); if (!t) return; t.classList.add('show'); setTimeout(function () { t.classList.remove('show'); }, 1800); }
  $$('[data-share]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (navigator.share) navigator.share({ title: document.title, url: location.href }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(toast);
    });
  });

  // Search over search.json (Arabic-aware normalisation)
  var q = $('#q'), res = $('#results');
  if (q && res) {
    var idx = null;
    var base = document.body.getAttribute('data-base') || '/';
    var K = { app: { ar: 'تطبيق', en: 'App', fr: 'App' }, article: { ar: 'مقال', en: 'Article', fr: 'Article' }, news: { ar: 'خبر', en: 'News', fr: 'Actu' } };
    var norm = function (s) { return String(s || '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); };
    var run = function () {
      var term = norm(q.value.trim());
      res.textContent = '';
      if (!term || !idx) return;
      var words = term.split(/\s+/);
      var hits = idx.filter(function (x) { var h = norm(x.t + ' ' + x.d); return words.every(function (w) { return h.indexOf(w) > -1; }); }).slice(0, 40);
      if (!hits.length) { var li = document.createElement('li'); li.textContent = res.getAttribute('data-empty-' + d.lang); res.appendChild(li); return; }
      hits.forEach(function (x) {
        var li = document.createElement('li');
        var k = document.createElement('span'); k.className = 'k'; k.textContent = (K[x.k] || {})[d.lang] || '';
        var a = document.createElement('a'); a.href = x.u; a.textContent = x.t; a.dir = 'auto';
        if (x.k === 'news') { a.target = '_blank'; a.rel = 'noopener nofollow'; }
        var s = document.createElement('small'); s.textContent = x.d; s.dir = 'auto';
        li.appendChild(k); li.appendChild(a); li.appendChild(s); res.appendChild(li);
      });
    };
    fetch(base + 'search.json').then(function (r) { return r.json(); }).then(function (j) { idx = j; run(); });
    q.value = new URLSearchParams(location.search).get('q') || '';
    q.addEventListener('input', run);
    if (q.form) q.form.addEventListener('submit', function (e) { e.preventDefault(); run(); });
    if (!q.value) q.focus();
  }

  // ---------- Translator (everything happens inside the page) ----------
  // Article: 1) translation prepared in advance by our AI editor (instant, best quality)
  //          2) live machine translation, any language, links and bold kept
  //          3) the browser's own on-device translator   4) a second online service
  // News headline: translated in place; tap the button again to see the original.
  var pop = $('#trPop');
  if (pop && pop.showPopover) {
    var post = $('.post'), ctx = null, original = null;
    var status = $('.tr-status', pop), find = $('.tr-find', pop);
    var RTL_L = ['ar', 'fa', 'ur', 'he', 'iw', 'ps', 'ckb', 'ug', 'yi', 'sd', 'dv'];
    var PREP = { 'zh-CN': 'zh' };
    var say = function (k) { status.textContent = k ? status.getAttribute('data-' + k + '-' + d.lang) || '' : ''; };
    var langName = function (code) { var b = $('button[data-l="' + code + '"]', pop); return b ? b.textContent : code; };
    var dirOf = function (code) { return RTL_L.indexOf(code) > -1 ? 'rtl' : 'ltr'; };

    // keep only safe inline markup from a machine translation
    function clean(html) {
      var doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
      var walk = function (node) {
        Array.prototype.slice.call(node.childNodes).forEach(function (n) {
          if (n.nodeType !== 1) return;
          var tag = n.tagName.toLowerCase();
          if (['a', 'strong', 'em', 'b', 'i', 'code', 'br'].indexOf(tag) < 0) { walk(n); while (n.firstChild) node.insertBefore(n.firstChild, n); node.removeChild(n); return; }
          Array.prototype.slice.call(n.attributes).forEach(function (a) { if (!(tag === 'a' && a.name === 'href' && /^https:\/\//.test(a.value))) n.removeAttribute(a.name); });
          if (tag === 'a') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener nofollow'); }
          walk(n);
        });
      };
      var root = doc.body.firstChild; walk(root); return root.innerHTML;
    }
    var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

    // live translation of a list of HTML snippets, in batches
    async function google(list, from, to) {
      var out = [];
      for (var i = 0; i < list.length;) {
        var body = new URLSearchParams(), size = 0, n = 0;
        while (i + n < list.length && (n === 0 || size + list[i + n].length < 4500)) { body.append('q', list[i + n]); size += list[i + n].length; n++; }
        var r = await fetch('https://clients5.google.com/translate_a/t?client=dict-chrome-ex&format=html&sl=' + from + '&tl=' + to, { method: 'POST', body: body });
        if (!r.ok) throw new Error('live ' + r.status);
        var j = await r.json();
        j = j.map(function (x) { return Array.isArray(x) ? x[0] : x; });
        if (j.length !== n) throw new Error('live: bad answer');
        out = out.concat(j); i += n;
      }
      return out.map(clean);
    }
    async function onDevice(list, from, to) {
      if (!window.Translator) throw new Error('no on-device translator');
      var tr = await Translator.create({ sourceLanguage: from === 'auto' ? 'en' : from, targetLanguage: to.split('-')[0] });
      var out = [];
      for (var i = 0; i < list.length; i++) out.push(esc(await tr.translate(new DOMParser().parseFromString(list[i], 'text/html').body.textContent)));
      return out;
    }
    async function memory(list, from, to) {
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var text = new DOMParser().parseFromString(list[i], 'text/html').body.textContent;
        var parts = text.match(/[^.!?؟。]+[.!?؟。]*\s*/g) || [text], chunk = '', res = '';
        var send = async function (t) {
          if (!t.trim()) return '';
          var r = await fetch('https://api.mymemory.translated.net/get?langpair=' + (from === 'auto' ? 'autodetect' : from) + '|' + to + '&q=' + encodeURIComponent(t));
          var j = await r.json(); if (j.responseStatus !== 200 && j.responseStatus !== '200') throw new Error('memory'); return j.responseData.translatedText + ' ';
        };
        for (var k = 0; k < parts.length; k++) { if ((chunk + parts[k]).length > 450) { res += await send(chunk); chunk = ''; } chunk += parts[k]; }
        res += await send(chunk);
        out.push(esc(res.trim()));
      }
      return out;
    }
    async function machine(list, from, to) {
      var key = 'tr:' + to + ':' + location.pathname + ':' + list.length + ':' + (list[0] || '').length;
      try { var hit = sessionStorage.getItem(key); if (hit) return JSON.parse(hit); } catch (e) {}
      var engines = [google, onDevice, memory], last;
      for (var i = 0; i < engines.length; i++) {
        try { var out = await engines[i](list, from, to); try { sessionStorage.setItem(key, JSON.stringify(out)); } catch (e) {} return out; }
        catch (err) { last = err; }
      }
      throw last;
    }

    // what gets translated in an article
    function parts() {
      return [$('.post-h h1', post), $('.post-d', post)].concat($$('.kp-box .kp li', post), $$('.prose > *', post), $$('.ai-note', post)).filter(Boolean);
    }
    function remember() {
      if (!original) original = { items: parts().map(function (el) { return el.innerHTML; }), prose: $('.prose', post).innerHTML };
    }
    function restoreDom() {
      $('.prose', post).innerHTML = original.prose;
      parts().forEach(function (el, i) { el.innerHTML = original.items[i]; el.removeAttribute('lang'); el.removeAttribute('dir'); });
      $('.tr-bar', post).hidden = true;
    }
    function mark(code) {
      parts().forEach(function (el) { el.setAttribute('lang', code); el.setAttribute('dir', dirOf(code)); });
      var bar = $('.tr-bar', post); bar.hidden = false; $('.tr-name', bar).textContent = langName(code);
    }
    async function translateArticle(code) {
      remember();
      var ready = (post.getAttribute('data-tr-langs') || '').split(','), prep = PREP[code] || code;
      if (ready.indexOf(prep) > -1) {
        var r = await fetch('t/' + prep + '.json');
        if (r.ok) {
          var t = await r.json();
          // key points + note are not in the prepared file: translate them live (kept in Arabic if that fails)
          var nKp = $$('.kp-box .kp li', post).length, nNote = $$('.ai-note', post).length;
          var extra = original.items.slice(2, 2 + nKp).concat(nNote ? original.items.slice(-nNote) : []);
          var exOut = extra.length ? await machine(extra, 'ar', code).catch(function () { return null; }) : [];
          swap(function () {
            restoreDom();
            $('.post-h h1', post).textContent = t.title;
            $('.post-d', post).textContent = t.description || '';
            $('.prose', post).innerHTML = t.html;
            if (exOut) $$('.kp-box .kp li', post).concat($$('.ai-note', post)).forEach(function (el, i) { if (exOut[i]) el.innerHTML = exOut[i]; });
            mark(code);
          });
          return;
        }
      }
      var out = await machine(original.items, 'ar', code);
      swap(function () { restoreDom(); parts().forEach(function (el, i) { if (out[i]) el.innerHTML = out[i]; }); mark(code); });
    }
    function restoreArticle() { if (original) swap(restoreDom); }
    async function translateNews(code) {
      var a = ctx.item, from = a.getAttribute('lang') || 'auto';
      var out = await machine([esc(a.textContent)], from === code ? 'auto' : from, code);
      a.setAttribute('data-orig', a.textContent); a.setAttribute('data-orig-lang', from);
      a.innerHTML = out[0]; a.setAttribute('lang', code); a.setAttribute('dir', dirOf(code));
      ctx.btn.classList.add('on');
    }

    function open(c) {
      ctx = c; say('');
      var ready = c.kind === 'article' ? (post.getAttribute('data-tr-langs') || '').split(',').filter(Boolean) : [];
      $$('.tr-grid button', pop).forEach(function (b) { var l = b.getAttribute('data-l'); b.classList.toggle('is-ready', ready.indexOf(PREP[l] || l) > -1); b.hidden = false; });
      if (find) find.value = '';
      pop.showPopover();
      if (find && matchMedia('(hover: hover)').matches) find.focus();
    }
    if (find) find.addEventListener('input', function () {
      var q = find.value.trim().toLowerCase();
      $$('.tr-grid button', pop).forEach(function (b) { b.hidden = q && (b.textContent + ' ' + (b.getAttribute('data-en') || '') + ' ' + b.getAttribute('data-l')).toLowerCase().indexOf(q) < 0; });
    });
    pop.addEventListener('click', async function (e) {
      var b = e.target.closest('button[data-l]'); if (!b || !ctx) return;
      var code = b.getAttribute('data-l');
      say('wait');
      var target = ctx.kind === 'article' ? post : ctx.item;
      target.classList.add('is-translating');
      try {
        if (ctx.kind === 'article') await translateArticle(code); else await translateNews(code);
        say(''); pop.hidePopover();
      } catch (err) { say('fail'); }
      finally { target.classList.remove('is-translating'); }
    });
    $$('[data-tr-article]').forEach(function (b) { b.addEventListener('click', function () { open({ kind: 'article' }); }); });
    $$('[data-tr-original]').forEach(function (b) { b.addEventListener('click', restoreArticle); });
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tr-url]'); if (!b) return;
      e.preventDefault();
      var li = b.closest('li, article'), a = li && $('a[href="' + CSS.escape(b.getAttribute('data-tr-url')) + '"]:not(.tr-mini)', li);
      if (!a) a = li && $$('a', li).filter(function (x) { return x.textContent.trim().length > 15; })[0];
      if (!a) return;
      if (a.hasAttribute('data-orig')) { // second tap: back to the original headline
        a.textContent = a.getAttribute('data-orig'); a.setAttribute('lang', a.getAttribute('data-orig-lang')); a.setAttribute('dir', 'auto');
        a.removeAttribute('data-orig'); b.classList.remove('on'); return;
      }
      open({ kind: 'news', item: a, btn: b });
    });
  }

  // Ads only exist when an AdSense account is configured
  $$('.adsbygoogle').forEach(function () { try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {} });
  var ac = $('#adChoices');
  if (ac) ac.addEventListener('click', function (e) {
    e.preventDefault();
    try { window.googlefc = window.googlefc || {}; window.googlefc.callbackQueue = window.googlefc.callbackQueue || []; window.googlefc.callbackQueue.push(function () { window.googlefc.showRevocationMessage(); }); } catch (x) {}
  });
})();

// ================= living page =================
(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // 1. animated sky: soft colour orbs drifting (canvas, blurred by CSS), following the pointer a little
  var cv = document.getElementById('sky');
  if (cv && !reduce) {
    var ctx = cv.getContext('2d'), W = 0, H = 0, px = 0.5, py = 0.3, sy = 0;
    var css = getComputedStyle(document.documentElement);
    var cols = ['--sky-1', '--sky-2', '--sky-3', '--sky-4', '--sky-1'].map(function (v) { return css.getPropertyValue(v).trim() || '#6c5cff'; });
    var orbs = cols.map(function (c, i) { return { c: c, a: Math.random() * 6.28, s: 0.00012 + Math.random() * 0.00018, r: 0.28 + Math.random() * 0.22, ox: (i * 0.23 + 0.1) % 1, oy: (i * 0.37 + 0.15) % 1 }; });
    var size = function () { W = cv.width = Math.ceil(innerWidth / 6); H = cv.height = Math.ceil(innerHeight / 6); };
    size(); addEventListener('resize', size);
    addEventListener('pointermove', function (e) { px = e.clientX / innerWidth; py = e.clientY / innerHeight; }, { passive: true });
    addEventListener('scroll', function () { sy = scrollY; }, { passive: true });
    var run = true;
    var draw = function (t) {
      if (!run) return;
      ctx.clearRect(0, 0, W, H);
      orbs.forEach(function (o, i) {
        var x = (o.ox + Math.sin(t * o.s + o.a) * 0.22 + (px - 0.5) * 0.08 * (i % 2 ? 1 : -1)) * W;
        var y = (o.oy + Math.cos(t * o.s * 1.3 + o.a) * 0.2 + (py - 0.5) * 0.06 - (sy / 4000) * (i % 3)) * H;
        var r = o.r * Math.max(W, H) * (1 + Math.sin(t * 0.0006 + i) * 0.08);
        var g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, o.c); g.addColorStop(1, 'transparent');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      });
      requestAnimationFrame(draw);
    };
    document.addEventListener('visibilitychange', function () { run = !document.hidden; if (run) requestAnimationFrame(draw); });
    requestAnimationFrame(draw);
  }

  // 2. bold headlines revealed word by word
  $$('.split').forEach(function (h) {
    var walk = function (el) {
      Array.prototype.slice.call(el.childNodes).forEach(function (n) {
        if (n.nodeType === 3 && n.textContent.trim()) {
          var frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach(function (w) {
            if (!w) return;
            if (/^\s+$/.test(w)) { frag.appendChild(document.createTextNode(w)); return; }
            var s = document.createElement('span'); s.className = 'w'; s.textContent = w; frag.appendChild(s);
          });
          el.replaceChild(frag, n);
        } else if (n.nodeType === 1) walk(n);
      });
    };
    walk(h);
    $$('.w', h).forEach(function (w, i) { w.style.setProperty('--i', i % 14); });
    setTimeout(function () { h.classList.add('in'); }, 120);
  });

  // 3. reveal on scroll, staggered inside each row
  if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        var el = e.target, sibs = el.parentElement ? $$(':scope > .reveal', el.parentElement) : [];
        el.style.transitionDelay = Math.min(Math.max(sibs.indexOf(el), 0), 6) * 70 + 'ms';
        el.classList.add('in'); io.unobserve(el);
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    $$('.reveal').forEach(function (el) { io.observe(el); });
  } else $$('.reveal').forEach(function (el) { el.classList.add('in'); });

  // 4. glass cards tilt toward the pointer, with a moving highlight
  if (!reduce && matchMedia('(hover: hover)').matches) {
    $$('.tilt').forEach(function (c) {
      c.addEventListener('pointermove', function (e) {
        var r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        c.style.transitionDelay = '0ms';
        c.style.transform = 'perspective(900px) rotateX(' + ((0.5 - y) * 6).toFixed(2) + 'deg) rotateY(' + ((x - 0.5) * 8).toFixed(2) + 'deg) translateY(-4px)';
        c.style.setProperty('--mx', (x * 100).toFixed(1) + '%'); c.style.setProperty('--my', (y * 100).toFixed(1) + '%');
      });
      c.addEventListener('pointerleave', function () { c.style.transform = ''; });
    });
  }

  // 5. sliding glass pill under the menu
  var nav = document.querySelector('.nav'), ink = document.querySelector('.nav-ink');
  if (nav && ink) {
    var cur = nav.querySelector('a[aria-current]');
    var place = function (a) {
      if (!a) { ink.classList.toggle('on', false); return; }
      ink.style.left = a.offsetLeft + 'px'; ink.style.width = a.offsetWidth + 'px'; ink.classList.toggle('on', true);
    };
    place(cur);
    $$('a', nav).forEach(function (a) { a.addEventListener('pointerenter', function () { place(a); }); });
    nav.addEventListener('pointerleave', function () { place(cur); });
    addEventListener('resize', function () { place(cur); });
    new MutationObserver(function () { setTimeout(function () { place(cur); }, 60); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    if (document.fonts) document.fonts.ready.then(function () { place(cur); });
    if (cur && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = cur.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2;
  }

  // 6. counters
  $$('[data-count]').forEach(function (el) {
    var to = +el.getAttribute('data-count') || 0; if (reduce || !to) { el.textContent = to; return; }
    var t0 = 0; el.textContent = '0';
    var step = function (t) { if (!t0) t0 = t; var p = Math.min(1, (t - t0) / 1400); el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))).toLocaleString('en'); if (p < 1) requestAnimationFrame(step); };
    setTimeout(function () { requestAnimationFrame(step); }, 400);
  });

  // 7. parallax on hero pictures
  var par = $$('[data-parallax]');
  if (par.length && !reduce) {
    var busy = false;
    var upd = function () {
      par.forEach(function (img) { var r = img.parentElement.getBoundingClientRect(); var k = (r.top + r.height / 2 - innerHeight / 2) / innerHeight; img.style.transform = 'translateY(' + (-6 + k * -10).toFixed(2) + '%)'; });
      busy = false;
    };
    addEventListener('scroll', function () { if (!busy) { busy = true; requestAnimationFrame(upd); } }, { passive: true });
    upd();
  }
})();

// ================= reader comfort =================
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var root = document.documentElement;

  // text size, remembered on this device
  var fs = parseFloat(localStorage.getItem('fs') || '1');
  var setFs = function (v) { fs = Math.min(1.4, Math.max(0.85, Math.round(v * 100) / 100)); root.style.setProperty('--fs', fs); try { localStorage.setItem('fs', fs); } catch (e) {} };
  setFs(fs);
  $$('[data-fs]').forEach(function (b) { b.addEventListener('click', function () { setFs(fs + 0.075 * +b.getAttribute('data-fs')); }); });

  // floating dock: shows after the first screen; ring = how far you have read; minutes left on articles
  var dock = $('.dock'), top = $('[data-top]'), left = $('.dock-left b'), prose = $('.prose');
  var words = prose ? prose.textContent.trim().split(/\s+/).length : 0;
  var busy = false;
  var upd = function () {
    busy = false;
    var max = document.documentElement.scrollHeight - innerHeight, p = max > 0 ? scrollY / max : 0;
    if (dock) dock.classList.toggle('show', scrollY > innerHeight * 0.6);
    if (top) top.style.setProperty('--p', Math.round(p * 100));
    if (left && prose) {
      var r = prose.getBoundingClientRect(), done = Math.min(1, Math.max(0, (innerHeight * 0.5 - r.top) / r.height));
      left.textContent = Math.max(0, Math.ceil(words * (1 - done) / 200)).toLocaleString(root.lang === 'ar' ? 'ar' : 'en');
    }
  };
  addEventListener('scroll', function () { if (!busy) { busy = true; requestAnimationFrame(upd); } }, { passive: true });
  addEventListener('resize', upd); upd();
  if (top) top.addEventListener('click', function () { scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });

  // listen to the article (the device's own voice), paragraph by paragraph, highlighting what is read
  var btn = $('[data-listen]');
  if (btn) {
    if (!('speechSynthesis' in window)) { btn.hidden = true; return; }
    var queue = [], idx = 0, playing = false;
    var label = function () { var l = root.lang; $('.lbl', btn).textContent = btn.getAttribute('data-' + (playing ? 'stop' : 'play') + '-' + l); btn.classList.toggle('on', playing); };
    var mark = function (el) { $$('.reading-now').forEach(function (e) { e.classList.toggle('reading-now', false); }); if (el) { el.classList.add('reading-now'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } };
    var voiceFor = function (lang) { var v = speechSynthesis.getVoices(); return v.filter(function (x) { return x.lang && x.lang.toLowerCase().indexOf(lang) === 0; })[0] || null; };
    var speak = function () {
      if (!playing) return;
      if (idx >= queue.length) { playing = false; idx = 0; mark(null); label(); return; }
      var el = queue[idx], lang = (el.getAttribute('lang') || el.closest('[lang]').getAttribute('lang') || 'ar').slice(0, 2);
      var u = new SpeechSynthesisUtterance(el.textContent);
      u.lang = lang; var v = voiceFor(lang); if (v) u.voice = v; u.rate = 1;
      u.onend = function () { idx++; speak(); };
      u.onerror = function () { idx++; speak(); };
      mark(el.closest('.prose') ? el : null);
      speechSynthesis.speak(u);
    };
    btn.addEventListener('click', function () {
      if (playing) { playing = false; speechSynthesis.cancel(); mark(null); label(); return; }
      queue = [$('.post-h h1'), $('.post-d')].concat($$('.kp-box .kp li'), $$('.prose > p, .prose > h2, .prose > h3, .prose > ul > li, .prose > ol > li, .prose > blockquote')).filter(Boolean);
      playing = true; label(); speechSynthesis.cancel(); speak();
    });
    addEventListener('pagehide', function () { speechSynthesis.cancel(); });
    new MutationObserver(label).observe(root, { attributes: true, attributeFilter: ['lang'] });
  }
})();
