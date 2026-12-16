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
  $$('.tl-item img').forEach(function (img) { img.addEventListener('error', function () { img.remove(); }); });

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

  // ---------- Translator ----------
  // Articles: AI translations prepared in advance (instant), any other language through Google Translate.
  // News: the original story opens in Google Translate in the chosen language.
  var pop = $('#trPop');
  if (pop && pop.showPopover) {
    var post = $('.post'), ctx = null, original = null;
    var status = $('.tr-status', pop);
    var GOOGLE = { zh: 'zh-CN' };
    var say = function (k) { status.textContent = k ? status.getAttribute('data-' + k + '-' + d.lang) || '' : ''; };
    var langName = function (code) { var b = $('button[data-l="' + code + '"]', pop); return b ? b.textContent : code; };
    function open(c) {
      ctx = c; say('');
      var ready = c.kind === 'article' ? (post.getAttribute('data-tr-langs') || '').split(',').filter(Boolean) : [];
      $$('.tr-ready button', pop).forEach(function (b) { b.classList.toggle('is-ready', ready.indexOf(b.getAttribute('data-l')) > -1); });
      $$('.tr-sub', pop).forEach(function (p) { p.hidden = c.kind !== 'article'; });
      pop.showPopover();
      var first = $('.tr-grid button', pop); if (first) first.focus();
    }
    function googleUrl(code, url) { return 'https://translate.google.com/translate?sl=auto&tl=' + (GOOGLE[code] || code) + '&hl=' + (GOOGLE[code] || code) + '&u=' + encodeURIComponent(url); }
    function articleText() {
      return [$('.post-h h1', post).textContent, $('.post-d', post).textContent].concat($$('.prose > *', post).map(function (e) { return e.textContent; })).join('\n\n');
    }
    function showTranslated(t, code) {
      if (!original) original = { h: $('.post-h h1', post).innerHTML, d: $('.post-d', post).innerHTML, b: $('.prose', post).innerHTML };
      swap(function () {
        $('.post-h h1', post).textContent = t.title;
        $('.post-d', post).textContent = t.description || '';
        $('.prose', post).innerHTML = t.html;
        [$('.post-h h1', post), $('.post-d', post), $('.prose', post)].forEach(function (el) { el.setAttribute('lang', code); el.setAttribute('dir', t.dir || 'auto'); });
        var bar = $('.tr-bar', post); bar.hidden = false;
        $('.tr-name', bar).textContent = langName(code);
      });
    }
    async function translateArticle(code) {
      var ready = (post.getAttribute('data-tr-langs') || '').split(',');
      if (ready.indexOf(code) > -1) {
        var r = await fetch('t/' + code + '.json'); if (!r.ok) throw new Error(r.status);
        showTranslated(await r.json(), code); return true;
      }
      if (window.Translator) { // on-device translation in recent Chrome
        var tr = await Translator.create({ sourceLanguage: 'ar', targetLanguage: code });
        var nodes = [$('.post-h h1', post), $('.post-d', post)].concat($$('.prose > *', post));
        var out = [];
        for (var i = 0; i < nodes.length; i++) out.push(await tr.translate(nodes[i].textContent));
        var html = $$('.prose > *', post).map(function (e, i) { var tag = e.tagName.toLowerCase(); return '<' + tag + '>' + out[i + 2].replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }) + '</' + tag + '>'; }).join('');
        showTranslated({ title: out[0], description: out[1], html: html, dir: ['ur', 'fa', 'he'].indexOf(code) > -1 ? 'rtl' : 'ltr' }, code); return true;
      }
      var text = articleText().slice(0, 1800);
      window.open('https://translate.google.com/?sl=ar&tl=' + (GOOGLE[code] || code) + '&op=translate&text=' + encodeURIComponent(text), '_blank', 'noopener');
      return true;
    }
    pop.addEventListener('click', async function (e) {
      var b = e.target.closest('button[data-l]'); if (!b || !ctx) return;
      var code = b.getAttribute('data-l');
      if (ctx.kind === 'news') { window.open(googleUrl(code, ctx.url), '_blank', 'noopener'); pop.hidePopover(); return; }
      say('wait'); post.classList.add('is-translating');
      try { await translateArticle(code); pop.hidePopover(); }
      catch (err) { say('fail'); }
      finally { post.classList.remove('is-translating'); }
    });
    $$('[data-tr-article]').forEach(function (b) { b.addEventListener('click', function () { open({ kind: 'article' }); }); });
    $$('[data-tr-original]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!original) return;
        swap(function () {
          $('.post-h h1', post).innerHTML = original.h; $('.post-d', post).innerHTML = original.d; $('.prose', post).innerHTML = original.b;
          [$('.post-h h1', post), $('.post-d', post), $('.prose', post)].forEach(function (el) { el.removeAttribute('lang'); el.removeAttribute('dir'); }); $('.tr-bar', post).hidden = true;
        });
      });
    });
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tr-url]'); if (!b) return;
      e.preventDefault(); open({ kind: 'news', url: b.getAttribute('data-tr-url') });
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
