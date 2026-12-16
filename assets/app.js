// Theme, language, tabs, filters, relative dates, share, search, ads. No tracking.
(function () {
  var d = document.documentElement;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var store = function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} };

  // Theme: system → light → dark
  var themeBtn = $('#themeBtn');
  if (themeBtn) themeBtn.addEventListener('click', function () {
    var order = ['system', 'light', 'dark'];
    var next = order[(order.indexOf(d.getAttribute('data-theme')) + 1) % 3];
    d.setAttribute('data-theme', next); store('theme', next);
  });

  // Language: ar → en → fr
  var LBL = { ar: 'ع', en: 'EN', fr: 'FR' };
  function applyLang() {
    var l = d.lang;
    var cur = $('.lang-cur'); if (cur) cur.textContent = LBL[l] || 'ع';
    $$('[data-ph-' + l + ']').forEach(function (el) { el.placeholder = el.getAttribute('data-ph-' + l); });
    relDates();
  }
  var langBtn = $('#langBtn');
  if (langBtn) langBtn.addEventListener('click', function () {
    var order = ['ar', 'en', 'fr'];
    var l = order[(order.indexOf(d.lang) + 1) % 3];
    d.lang = l; d.dir = l === 'ar' ? 'rtl' : 'ltr'; store('lang', l); applyLang();
  });

  // Relative dates in the chosen language
  function relDates() {
    var rtf = window.Intl && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(d.lang, { numeric: 'auto' }) : null;
    $$('time[data-rel]').forEach(function (t) {
      var dt = new Date(t.getAttribute('datetime'));
      var s = (dt - Date.now()) / 1000, a = Math.abs(s);
      if (!rtf || a > 30 * 86400) { t.textContent = dt.toLocaleDateString(d.lang); return; }
      t.textContent = a < 3600 ? rtf.format(Math.round(s / 60), 'minute') : a < 86400 ? rtf.format(Math.round(s / 3600), 'hour') : rtf.format(Math.round(s / 86400), 'day');
      t.title = dt.toLocaleString(d.lang);
    });
    $$('[data-today]').forEach(function (el) {
      el.textContent = new Date().toLocaleDateString(d.lang, { weekday: 'long', day: 'numeric', month: 'long' });
    });
  }
  applyLang();

  // Tabs (trends per country / wiki language)
  $$('.tabs').forEach(function (tabs) {
    tabs.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]'); if (!b) return;
      $$('button', tabs).forEach(function (x) {
        var on = x === b; x.setAttribute('aria-selected', on);
        var p = document.getElementById(x.getAttribute('data-tab')); if (p) p.hidden = !on;
      });
    });
  });

  // News language filter
  $$('.chips[data-filter=news]').forEach(function (c) {
    c.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var v = b.getAttribute('data-v');
      $$('button', c).forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
      $$('#newsList .news').forEach(function (n) { n.hidden = v !== 'all' && n.getAttribute('data-lang') !== v; });
    });
  });

  // Hide broken news thumbnails
  $$('.news img').forEach(function (img) { img.addEventListener('error', function () { img.remove(); }); });

  // Share
  function toast() { var t = $('#toast'); if (!t) return; t.classList.add('show'); setTimeout(function () { t.classList.remove('show'); }, 1800); }
  $$('[data-share]').forEach(function (b) {
    b.addEventListener('click', function () {
      var data = { title: document.title, url: location.href };
      if (navigator.share) navigator.share(data).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(toast);
    });
  });

  // Search
  var q = $('#q'), res = $('#results');
  if (q && res) {
    var idx = null;
    var base = document.body.getAttribute('data-base') || '/';
    var K = { app: { ar: 'تطبيق', en: 'App', fr: 'App' }, article: { ar: 'مقال', en: 'Article', fr: 'Article' }, news: { ar: 'خبر', en: 'News', fr: 'Actu' } };
    var norm = function (s) { return String(s || '').toLowerCase().replace(/[ً-ْ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); };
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
    q.form && q.form.addEventListener('submit', function (e) { e.preventDefault(); run(); });
  }

  // Ads (only present when an AdSense account is configured)
  if ($('.adsbygoogle')) $$('.adsbygoogle').forEach(function () { try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {} });
  var ac = $('#adChoices');
  if (ac) ac.addEventListener('click', function (e) {
    e.preventDefault();
    try { (window.googlefc = window.googlefc || {}).callbackQueue = window.googlefc.callbackQueue || []; window.googlefc.callbackQueue.push(function () { window.googlefc.showRevocationMessage(); }); } catch (x) {}
  });
})();
