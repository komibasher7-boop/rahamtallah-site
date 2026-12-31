// RAHAMTALLAH — App shell, theme, drawer, saved bookmarks, PWA install, 95+ live translation,
// search, share, reader comfort, consent, AdSense, privacy-friendly visitor counter, fresh SW.
(function () {
  'use strict';
  var d = document.documentElement, body = document.body;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var get = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var set = function (k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };
  var swap = function (fn) { document.startViewTransition ? document.startViewTransition(fn) : fn(); };
  var PAGE_LANG = d.lang;
  var toastTimer = null;
  function showToast(msg) {
    var t = $('#toast'); if (!t) return;
    if (msg) t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }

  // ---------- theme + browser chrome theme-color sync ----------
  function syncThemeColor(v) {
    var isDark = v === 'dark' || (v === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    var col = isDark ? '#080c14' : '#f5f7fa';
    $$('meta[name="theme-color"]').forEach(function (m) { m.setAttribute('content', col); });
  }
  function setTheme(v) { d.setAttribute('data-theme', v); syncThemeColor(v); set('theme', v); marks(); }
  function marks() { $$('[data-theme-set]').forEach(function (b) { b.setAttribute('aria-checked', b.getAttribute('data-theme-set') === d.getAttribute('data-theme')); }); }
  var tb = $('#themeBtn');
  if (tb) tb.addEventListener('click', function () { var o = ['system', 'light', 'dark']; setTheme(o[(o.indexOf(d.getAttribute('data-theme')) + 1) % 3]); });
  $$('[data-theme-set]').forEach(function (b) { b.addEventListener('click', function () { setTheme(b.getAttribute('data-theme-set')); }); });
  marks();

  // ---------- side drawer: auto-close on navigation, swipe to close ----------
  var drawer = $('#drawer');
  if (drawer) {
    drawer.addEventListener('click', function (e) { if (e.target.closest('a[href]') && drawer.hidePopover) drawer.hidePopover(); });
    var x0 = null;
    drawer.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    drawer.addEventListener('touchend', function (e) {
      if (x0 == null) return;
      var dx = e.changedTouches[0].clientX - x0; x0 = null;
      if ((d.dir === 'rtl' ? dx : -dx) > 70 && drawer.hidePopover) drawer.hidePopover();
    });
  }

  // ---------- saved bookmarks (offline-friendly reading list inside app drawer) ----------
  var SAVED_KEY = 'rt_saved';
  function readSaved() {
    try { var a = JSON.parse(get(SAVED_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function writeSaved(list) { set(SAVED_KEY, JSON.stringify(list.slice(0, 40))); }
  function renderSaved() {
    var sec = $('#savedSec'), listEl = $('#savedList');
    if (!sec || !listEl) return;
    var items = readSaved();
    sec.hidden = !items.length;
    listEl.textContent = '';
    items.forEach(function (it) {
      var li = document.createElement('li');
      var a = document.createElement('a'); a.href = it.u; a.textContent = it.t; a.dir = 'auto';
      var rm = document.createElement('button'); rm.type = 'button'; rm.setAttribute('aria-label', 'Remove'); rm.textContent = '×';
      rm.addEventListener('click', function () {
        writeSaved(readSaved().filter(function (x) { return x.u !== it.u; }));
        renderSaved();
        syncSaveBtn();
      });
      li.appendChild(a); li.appendChild(rm); listEl.appendChild(li);
    });
  }
  var saveBtn = $('[data-save]');
  function syncSaveBtn() {
    if (!saveBtn) return;
    var cur = location.pathname;
    var on = readSaved().some(function (x) { return x.u === cur; });
    saveBtn.classList.toggle('on', on);
    saveBtn.setAttribute('aria-pressed', String(on));
    var lbl = $('.lbl', saveBtn);
    if (lbl) lbl.textContent = saveBtn.getAttribute(on ? 'data-on' : 'data-off') || lbl.textContent;
  }
  if (saveBtn) {
    syncSaveBtn();
    saveBtn.addEventListener('click', function () {
      var cur = location.pathname, title = ($('.post-title') && $('.post-title').textContent.trim()) || document.title;
      var items = readSaved(), exists = items.some(function (x) { return x.u === cur; });
      if (exists) {
        writeSaved(items.filter(function (x) { return x.u !== cur; }));
        showToast(saveBtn.getAttribute('data-msg-off'));
      } else {
        items.unshift({ u: cur, t: title, at: Date.now() });
        writeSaved(items);
        showToast(saveBtn.getAttribute('data-msg-on'));
      }
      syncSaveBtn();
      renderSaved();
    });
  }
  renderSaved();

  // ---------- PWA install prompt (clean non-intrusive button inside drawer) ----------
  var installBtn = $('#installBtn'), deferredInstall = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstall = e;
    if (installBtn) installBtn.hidden = false;
  });
  window.addEventListener('appinstalled', function () {
    deferredInstall = null;
    if (installBtn) installBtn.hidden = true;
  });
  if (installBtn) {
    installBtn.addEventListener('click', function () {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      deferredInstall.userChoice.catch(function () {}).finally(function () {
        deferredInstall = null;
        installBtn.hidden = true;
      });
    });
  }

  // ---------- times in the reader's language ----------
  function times() {
    var lang = d.lang;
    var rtf = window.Intl && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }) : null;
    $$('time[data-rel]').forEach(function (t) {
      var dt = new Date(t.getAttribute('datetime'));
      if (isNaN(dt)) return;
      t.title = dt.toLocaleString(lang);
      var s = (dt - Date.now()) / 1000, a = Math.abs(s);
      if (!rtf || a > 7 * 86400) { t.textContent = dt.toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }); return; }
      t.textContent = a < 3600 ? rtf.format(Math.round(s / 60), 'minute') : a < 86400 ? rtf.format(Math.round(s / 3600), 'hour') : rtf.format(Math.round(s / 86400), 'day');
    });
  }
  try { times(); } catch (e) {}

  // ---------- trend category filters & image fallback ----------
  $$('[data-trend-filter]').forEach(function (bar) {
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-cat]'); if (!b) return;
      var cat = b.getAttribute('data-cat') || '';
      $$('button[data-cat]', bar).forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
      $$('.trend-item, .trends-page .trend').forEach(function (el) { el.hidden = !!cat && el.getAttribute('data-cat') !== cat; });
      $$('.trends-page .trends-sec').forEach(function (sec) {
        sec.hidden = !$$('.trend-item, .trend', sec).some(function (el) { return !el.hidden; });
      });
    });
  });
  $$('.card-img img').forEach(function (img) { img.addEventListener('error', function () { img.remove(); }); });
  setInterval(function () { if (!document.hidden) try { times(); } catch (e) {} }, 60000);

  // ---------- share ----------
  $$('[data-share]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (navigator.share) navigator.share({ title: document.title, url: location.href }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(function () { showToast(); });
    });
  });

  // ---------- instant client-side search ----------
  var q = $('#q'), res = $('#results');
  if (q && res) {
    var idx = null;
    var norm = function (s) { return String(s || '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); };
    var run = function () {
      var term = norm(q.value.trim());
      res.textContent = '';
      if (!term || !idx) return;
      var words = term.split(/\s+/);
      var hits = idx.map(function (x) {
        var t = norm(x.t), h = t + ' ' + norm(x.d) + ' ' + norm(x.w);
        if (!words.every(function (w) { return h.indexOf(w) > -1; })) return null;
        var score = words.reduce(function (n, w) { return n + (t.indexOf(w) > -1 ? 3 : 1); }, 0) + (x.k === 'article' ? 2 : 0);
        return { x: x, s: score };
      }).filter(Boolean).sort(function (a, b) { return b.s - a.s || String(b.x.a || '').localeCompare(String(a.x.a || '')); }).slice(0, 60).map(function (o) { return o.x; });
      if (!hits.length) { var li = document.createElement('li'); li.textContent = res.getAttribute('data-empty'); res.appendChild(li); return; }
      hits.forEach(function (x) {
        var li = document.createElement('li');
        var k = document.createElement('span'); k.className = 'k'; k.textContent = res.getAttribute('data-k-' + x.k) || '';
        var a = document.createElement('a'); a.href = x.u; a.textContent = x.t; a.dir = 'auto';
        if (/^https?:/.test(x.u) && x.u.indexOf(location.origin) !== 0) { a.target = '_blank'; a.rel = 'noopener nofollow'; }
        var s = document.createElement('small'); s.textContent = x.d; s.dir = 'auto';
        li.appendChild(k); li.appendChild(a); li.appendChild(s); res.appendChild(li);
      });
    };
    fetch(body.getAttribute('data-base') + body.getAttribute('data-pfx') + 'search.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (j) { idx = j; run(); });
    q.value = new URLSearchParams(location.search).get('q') || '';
    q.addEventListener('input', run);
    if (q.form) q.form.addEventListener('submit', function (e) { e.preventDefault(); run(); });
    if (!q.value) q.focus();
  }

  // =====================================================================
  // Live Translation: ar/en/fr are full static sites; 95+ extra languages built lazily inside #langSheet.
  // =====================================================================
  var EXTRA_LANGS = [
    ['es', 'Español', 'Spanish'], ['de', 'Deutsch', 'German'], ['it', 'Italiano', 'Italian'], ['pt', 'Português', 'Portuguese'],
    ['ru', 'Русский', 'Russian'], ['tr', 'Türkçe', 'Turkish'], ['fa', 'فارسی', 'Persian'], ['ur', 'اردو', 'Urdu'],
    ['hi', 'हिन्दी', 'Hindi'], ['bn', 'বাংলা', 'Bengali'], ['id', 'Bahasa Indonesia', 'Indonesian'], ['ms', 'Bahasa Melayu', 'Malay'],
    ['zh-CN', '中文（简体）', 'Chinese'], ['zh-TW', '中文（繁體）', 'Chinese Traditional'], ['ja', '日本語', 'Japanese'], ['ko', '한국어', 'Korean'],
    ['nl', 'Nederlands', 'Dutch'], ['pl', 'Polski', 'Polish'], ['uk', 'Українська', 'Ukrainian'], ['sv', 'Svenska', 'Swedish'],
    ['no', 'Norsk', 'Norwegian'], ['da', 'Dansk', 'Danish'], ['fi', 'Suomi', 'Finnish'], ['el', 'Ελληνικά', 'Greek'],
    ['iw', 'עברית', 'Hebrew'], ['ro', 'Română', 'Romanian'], ['hu', 'Magyar', 'Hungarian'], ['cs', 'Čeština', 'Czech'],
    ['sk', 'Slovenčina', 'Slovak'], ['bg', 'Български', 'Bulgarian'], ['sr', 'Српски', 'Serbian'], ['hr', 'Hrvatski', 'Croatian'],
    ['sl', 'Slovenščina', 'Slovenian'], ['bs', 'Bosanski', 'Bosnian'], ['sq', 'Shqip', 'Albanian'], ['mk', 'Македонски', 'Macedonian'],
    ['lt', 'Lietuvių', 'Lithuanian'], ['lv', 'Latviešu', 'Latvian'], ['et', 'Eesti', 'Estonian'], ['az', 'Azərbaycan', 'Azerbaijani'],
    ['kk', 'Қазақ', 'Kazakh'], ['uz', 'Oʻzbek', 'Uzbek'], ['ky', 'Кыргызча', 'Kyrgyz'], ['tg', 'Тоҷикӣ', 'Tajik'],
    ['tk', 'Türkmen', 'Turkmen'], ['mn', 'Монгол', 'Mongolian'], ['ps', 'پښتو', 'Pashto'], ['ckb', 'کوردی', 'Kurdish Sorani'],
    ['ku', 'Kurdî', 'Kurdish Kurmanji'], ['hy', 'Հայերեն', 'Armenian'], ['ka', 'ქართული', 'Georgian'], ['th', 'ไทย', 'Thai'],
    ['vi', 'Tiếng Việt', 'Vietnamese'], ['tl', 'Filipino', 'Filipino'], ['my', 'မြန်မာ', 'Burmese'], ['km', 'ខ្មែរ', 'Khmer'],
    ['lo', 'ລາວ', 'Lao'], ['ne', 'नेपाली', 'Nepali'], ['si', 'සිංහල', 'Sinhala'], ['ta', 'தமிழ்', 'Tamil'],
    ['te', 'తెలుగు', 'Telugu'], ['ml', 'മലയാളം', 'Malayalam'], ['kn', 'ಕನ್ನಡ', 'Kannada'], ['mr', 'मराठी', 'Marathi'],
    ['gu', 'ગુજરાતી', 'Gujarati'], ['pa', 'ਪੰਜਾਬੀ', 'Punjabi'], ['sd', 'سنڌي', 'Sindhi'], ['ug', 'ئۇيغۇرچە', 'Uyghur'],
    ['sw', 'Kiswahili', 'Swahili'], ['am', 'አማርኛ', 'Amharic'], ['ti', 'ትግርኛ', 'Tigrinya'], ['om', 'Oromoo', 'Oromo'],
    ['so', 'Soomaali', 'Somali'], ['ha', 'Hausa', 'Hausa'], ['yo', 'Yorùbá', 'Yoruba'], ['ig', 'Igbo', 'Igbo'],
    ['zu', 'isiZulu', 'Zulu'], ['xh', 'isiXhosa', 'Xhosa'], ['af', 'Afrikaans', 'Afrikaans'], ['mg', 'Malagasy', 'Malagasy'],
    ['rw', 'Kinyarwanda', 'Kinyarwanda'], ['ln', 'Lingála', 'Lingala'], ['wo', 'Wolof', 'Wolof'], ['ca', 'Català', 'Catalan'],
    ['eu', 'Euskara', 'Basque'], ['gl', 'Galego', 'Galician'], ['ga', 'Gaeilge', 'Irish'], ['cy', 'Cymraeg', 'Welsh'],
    ['is', 'Íslenska', 'Icelandic'], ['mt', 'Malti', 'Maltese'], ['lb', 'Lëtzebuergesch', 'Luxembourgish'], ['eo', 'Esperanto', 'Esperanto'],
    ['la', 'Latina', 'Latin'], ['ht', 'Kreyòl ayisyen', 'Haitian Creole'], ['yi', 'ייִדיש', 'Yiddish']
  ];
  var sheet = $('#langSheet'), status = sheet && $('.tr-status', sheet), find = $('#langFind');
  var RTL_L = ['ar', 'fa', 'ur', 'he', 'iw', 'ps', 'ckb', 'ug', 'yi', 'sd', 'dv'];
  var dirOf = function (code) { return RTL_L.indexOf(code) > -1 ? 'rtl' : 'ltr'; };
  var say = function (k) { if (status) status.textContent = k ? status.getAttribute('data-' + k) || '' : ''; };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var unesc = function (s) { var t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
  var langName = function (code) {
    for (var i = 0; i < EXTRA_LANGS.length; i++) if (EXTRA_LANGS[i][0] === code) return EXTRA_LANGS[i][1];
    return code;
  };
  var langGridBuilt = false;
  function buildLangGrid() {
    if (langGridBuilt || !sheet) return;
    var grid = $('.lang-grid', sheet); if (!grid) return;
    langGridBuilt = true;
    var frag = document.createDocumentFragment();
    EXTRA_LANGS.forEach(function (item) {
      var b = document.createElement('button');
      b.setAttribute('data-l', item[0]);
      b.setAttribute('data-en', item[2]);
      b.setAttribute('lang', item[0]);
      b.setAttribute('dir', dirOf(item[0]));
      b.textContent = item[1];
      frag.appendChild(b);
    });
    grid.appendChild(frag);
  }

  function cleanHtml(html) {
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

  var MEM_MAX = 1500;
  function memLoad(to) { try { return JSON.parse(get('mt:' + to) || '{}'); } catch (e) { return {}; } }
  function memSave(to, m) { var k = Object.keys(m); if (k.length > MEM_MAX) k.slice(0, k.length - MEM_MAX).forEach(function (x) { delete m[x]; }); try { localStorage.setItem('mt:' + to, JSON.stringify(m)); } catch (e) { try { localStorage.removeItem('mt:' + to); } catch (x) {} } }

  async function google(list, to) {
    var out = [];
    for (var i = 0; i < list.length;) {
      var form = new URLSearchParams(), size = 0, n = 0;
      while (i + n < list.length && (n === 0 || size + list[i + n].length < 4500) && n < 120) { form.append('q', list[i + n]); size += list[i + n].length; n++; }
      var r = await fetch('https://clients5.google.com/translate_a/t?client=dict-chrome-ex&format=html&sl=auto&tl=' + encodeURIComponent(to), { method: 'POST', body: form });
      if (!r.ok) throw new Error('live ' + r.status);
      var j = await r.json();
      if (!Array.isArray(j)) j = [j];
      j = j.map(function (x) { return Array.isArray(x) ? x[0] : x; });
      if (j.length !== n) throw new Error('bad answer');
      out = out.concat(j); i += n;
    }
    return out;
  }
  async function memory(list, to) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var text = unesc(list[i].replace(/<[^>]+>/g, ''));
      var r = await fetch('https://api.mymemory.translated.net/get?langpair=autodetect|' + to + '&q=' + encodeURIComponent(text.slice(0, 480)));
      var j = await r.json(); if (String(j.responseStatus) !== '200') throw new Error('memory');
      out.push(esc(j.responseData.translatedText));
    }
    return out;
  }
  async function mt(list, to) {
    var mem = memLoad(to), need = [], out = new Array(list.length);
    list.forEach(function (h, i) { if (mem[h] != null) out[i] = mem[h]; else need.push(i); });
    if (need.length) {
      var src = need.map(function (i) { return list[i]; }), got;
      try { got = await google(src, to); } catch (e) { got = await memory(src, to); }
      need.forEach(function (i, k) { out[i] = cleanHtml(got[k] || list[i]); mem[list[i]] = out[i]; });
      memSave(to, mem);
    }
    return out;
  }

  function units(el) { return /^(DIV|UL|OL|SECTION)$/.test(el.tagName) ? $$(':scope > *', el).filter(function (c) { return !c.classList.contains('ad'); }) : [el]; }

  function autoTranslate(to) {
    var todo = $$('[data-at]').filter(function (el) { var l = (el.getAttribute('lang') || '').slice(0, 2); return l && l !== to.slice(0, 2) && !el.hasAttribute('data-done'); });
    if (!todo.length) return;
    var post = $('.post');
    var run = function (els) {
      var parts = []; els.forEach(function (el) { el.setAttribute('data-done', ''); units(el).forEach(function (x) { parts.push(x); }); });
      parts.forEach(function (x) { x.setAttribute('data-orig', x.innerHTML); });
      mt(parts.map(function (x) { return x.innerHTML; }), to).then(function (out) {
        parts.forEach(function (x, i) { x.innerHTML = out[i]; });
        els.forEach(function (el) { el.setAttribute('lang', to); el.setAttribute('dir', dirOf(to)); });
      }).catch(function () { els.forEach(function (el) { el.removeAttribute('data-done'); }); });
    };
    var now = todo.filter(function (el) { return post && post.contains(el); });
    if (now.length) run(now);
    var later = todo.filter(function (el) { return now.indexOf(el) < 0; });
    if (!later.length) return;
    if (!('IntersectionObserver' in window)) { run(later); return; }
    var batch = [], timer = null;
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); batch.push(e.target); } });
      clearTimeout(timer); timer = setTimeout(function () { var b = batch; batch = []; if (b.length) run(b); }, 120);
    }, { rootMargin: '400px 0px' });
    later.forEach(function (el) { io.observe(el); });
  }

  var SKIP = 'script,style,svg,noscript,code,time,input,textarea,[translate=no],.lang-grid,.langs3';
  function textNodes(root) {
    var out = [], w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: function (n) {
      if (!/[\p{L}]/u.test(n.nodeValue) || n.nodeValue.trim().length < 2) return NodeFilter.FILTER_REJECT;
      var p = n.parentElement; return p && !p.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    } });
    while (w.nextNode()) out.push(w.currentNode);
    return out;
  }
  async function preparedArticle(to) {
    var post = $('.post'); if (!post) return false;
    var ready = (post.getAttribute('data-ready') || '').split(','), code = to === 'zh-CN' ? 'zh' : to;
    if (ready.indexOf(code) < 0) return false;
    var r = await fetch(post.getAttribute('data-tr-base') + code + '.json'); if (!r.ok) return false;
    var t = await r.json();
    var h1 = $('.post-title', post), lead = $('.post-lead', post), prose = $('.prose', post);
    h1.textContent = t.title; if (t.description) lead.textContent = t.description; prose.innerHTML = t.html;
    if (t.key_points && t.key_points.length) $$('.kp li', post).forEach(function (li, i) { if (t.key_points[i]) li.textContent = t.key_points[i]; });
    [h1, lead, prose].forEach(function (el) { el.setAttribute('translate', 'no'); el.removeAttribute('data-at'); el.setAttribute('lang', code); el.setAttribute('dir', t.dir || dirOf(code)); });
    return true;
  }
  async function translatePage(to) {
    say('wait'); d.classList.add('mt-busy');
    try {
      try { await preparedArticle(to); } catch (e) {}
      var nodes = textNodes(body);
      var list = nodes.map(function (n) { return esc(n.nodeValue.trim()); });
      var out = await mt(list, to);
      swap(function () {
        nodes.forEach(function (n, i) { var v = n.nodeValue, lead = v.match(/^\s*/)[0], tail = v.match(/\s*$/)[0]; n.nodeValue = lead + unesc(out[i].replace(/<[^>]+>/g, '')) + tail; });
        $$('[placeholder]').forEach(function (el) { el.setAttribute('data-ph', el.placeholder); });
        d.lang = to; d.dir = dirOf(to);
        var bar = $('#mtBar'); if (bar) { bar.hidden = false; $('.mt-name', bar).textContent = langName(to); }
        times();
      });
      say(''); if (sheet && sheet.hidePopover) try { sheet.hidePopover(); } catch (e) {}
      set('xl', to);
    } catch (e) { say('fail'); throw e; }
    finally { d.classList.remove('mt-busy', 'mt-wait'); }
  }

  if (sheet) {
    $$('.langs3 a[data-core]').forEach(function (a) { a.addEventListener('click', function () { set('xl', null); set('lang', a.getAttribute('data-core')); }); });
    if (find) find.addEventListener('input', function () {
      buildLangGrid();
      var v = find.value.trim().toLowerCase();
      $$('.lang-grid button', sheet).forEach(function (b) { b.hidden = !!v && (b.textContent + ' ' + b.getAttribute('data-en') + ' ' + b.getAttribute('data-l')).toLowerCase().indexOf(v) < 0; });
    });
    sheet.addEventListener('toggle', function (e) {
      if (e.newState === 'open') {
        buildLangGrid();
        say('');
        if (find && matchMedia('(hover: hover)').matches) find.focus();
        var cur = get('xl');
        $$('.lang-grid button', sheet).forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-l') === cur); });
      }
    });
    sheet.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-l]'); if (!b) return;
      var code = b.getAttribute('data-l');
      if (get('xl') && get('xl') !== code) { set('xl', code); location.reload(); return; }
      translatePage(code).catch(function () {});
    });
  }
  $$('[data-mt-off]').forEach(function (b) { b.addEventListener('click', function () { set('xl', null); location.reload(); }); });

  var xl = get('xl');
  if (xl) translatePage(xl).catch(function () { d.classList.remove('mt-wait'); autoTranslate(PAGE_LANG); });
  else autoTranslate(PAGE_LANG);

  // ---------- Gmail button: address assembled only on tap ----------
  $$('[data-mu]').forEach(function (a) {
    var to = function () { return a.getAttribute('data-mu').split('').reverse().join('') + '@' + a.getAttribute('data-md'); };
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var subject = encodeURIComponent(document.title.split(' | ')[0]);
      var web = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(to()) + '&su=' + subject;
      if (/Android|iPhone|iPad/i.test(navigator.userAgent)) { location.href = 'mailto:' + to() + '?subject=' + subject; setTimeout(function () { if (!document.hidden) open(web, '_blank', 'noopener'); }, 900); }
      else open(web, '_blank', 'noopener');
    });
  });

  // ---------- visit counter v2 (real external human visitors only; owner device & bots excluded) ----------
  (function () {
    try {
      if (sessionStorage.getItem('rt_owner_just_set') === '1') {
        sessionStorage.removeItem('rt_owner_just_set');
        var msg = PAGE_LANG === 'ar'
          ? 'تم استثناء هذا الجهاز من عدّاد الزيارات ✓'
          : PAGE_LANG === 'fr'
            ? 'Cet appareil est exclu du compteur de visites ✓'
            : 'This device is excluded from visit counting ✓';
        setTimeout(function () { showToast(msg); }, 350);
      }
    } catch (e) {}
    var isOwner = !!(get('rt_owner') || get('owner') || /(?:^|;\s*)rt_owner=1(?:;|$)/.test(document.cookie || ''));
    if (isOwner) return;
    var host = body.getAttribute('data-host');
    var ua = navigator.userAgent || '';
    var isBot = navigator.webdriver || window._phantom || window.callPhantom || window.__nightmare ||
      /bot|crawl|spider|slurp|mediapartners|adsbot|googleother|google-extended|storebot|lighthouse|pagespeed|inspectiontool|headless|preview|whatsapp|telegram|facebook|twitter|linkedin|discord|slack|skype|curl|wget|python|axios|okhttp|go-http|node-fetch|gptbot|claudebot|chatgpt|perplexity|yandex|baidu|sogou|ahrefs|semrush|mj12|dotbot|bytespider|petalbot|amazonbot|applebot|duckduck|bingpreview|scrapy|selenium|puppeteer|playwright/i.test(ua);
    if (!host || location.hostname.replace(/^www\./, '') !== host || isBot) return;

    var counted = false;
    var hit = function (k) {
      try { fetch('https://abacus.jasoncameron.dev/hit/rahamtallah-site/' + k, { keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(function () {}); } catch (e) {}
    };
    var countNow = function () {
      if (counted || document.visibilityState !== 'visible') return;
      counted = true;
      var now = Date.now();
      var day = new Date(now).toISOString().slice(0, 10);
      try {
        var last = JSON.parse(sessionStorage.getItem('rt_vp') || 'null');
        if (last && last.p === location.pathname && now - last.t < 10000) return;
        sessionStorage.setItem('rt_vp', JSON.stringify({ p: location.pathname, t: now }));
      } catch (e) {}
      var lastVisit = parseInt(get('rt_vts') || '0', 10) || 0;
      var isNewVisit = (now - lastVisit) > 30 * 60 * 1000;
      set('rt_vts', String(now));
      hit('v2-views-total');
      hit('v2-views-' + day);
      if (isNewVisit) {
        hit('v2-visits-total');
        hit('v2-visits-' + day);
      }
    };
    var schedule = function () {
      if (document.visibilityState === 'visible') {
        setTimeout(function () { if (document.visibilityState === 'visible') countNow(); }, 1200);
      } else {
        document.addEventListener('visibilitychange', function onVis() {
          if (document.visibilityState === 'visible') {
            document.removeEventListener('visibilitychange', onVis);
            setTimeout(function () { if (document.visibilityState === 'visible') countNow(); }, 1200);
          }
        });
      }
    };
    if (document.prerendering) document.addEventListener('prerenderingchange', schedule, { once: true });
    else schedule();
  })();

  // ---------- consent (Consent Mode v2 default already set once in boot.js) ----------
  var CV = 2, ck = $('#cookie'), opts = $('.ck-opts'), choice = null;
  try { choice = JSON.parse(get('consent') || 'null'); } catch (e) {}
  if (!choice || choice.v !== CV || Date.now() - choice.t > 180 * 864e5) choice = null;
  window.dataLayer = window.dataLayer || [];
  var gtag = window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  var signals = function (c) { var a = c && c.ads ? 'granted' : 'denied', s = c && c.stats ? 'granted' : 'denied'; return { ad_storage: a, ad_user_data: a, ad_personalization: a, analytics_storage: s, functionality_storage: 'granted', security_storage: 'granted' }; };
  var custom = function (on) { if (!ck) return; opts.hidden = !on; $('[data-consent=custom]', ck).hidden = on; $('[data-consent=save]', ck).hidden = !on; };
  var openCookies = function (full) {
    if (!ck) return;
    $$('[data-ck-opt]', ck).forEach(function (i) { i.checked = !!(choice && choice[i.getAttribute('data-ck-opt')]); });
    custom(!!full);
    ck.hidden = false; requestAnimationFrame(function () { ck.classList.add('show'); });
  };
  var closeCookies = function () { if (!ck) return; ck.classList.remove('show'); setTimeout(function () { ck.hidden = true; }, 280); };

  // ---------- ads (AdSense Auto Ads + optional manual slots) ----------
  var ADC = body.getAttribute('data-ads'), adsPushed = false;
  var ag = window.adsbygoogle = window.adsbygoogle || [];
  function loadAds() {
    if (!ADC || $('script[data-adsense]')) return;
    ag.requestNonPersonalizedAds = choice && choice.ads ? 0 : 1;
    var s = document.createElement('script'); s.async = true; s.crossOrigin = 'anonymous'; s.setAttribute('data-adsense', '');
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(ADC);
    document.head.appendChild(s);
  }
  function startAds(npa) {
    if (!ADC) return;
    loadAds();
    window.adsbygoogle.requestNonPersonalizedAds = npa != null ? npa : (choice && choice.ads ? 0 : 1);
    if (adsPushed) return;
    adsPushed = true;
    $$('.ad ins.adsbygoogle').forEach(function () { try { window.adsbygoogle.push({}); } catch (e) {} });
  }
  var choose = function (c) {
    var prevAds = choice ? !!choice.ads : false;
    choice = { v: CV, t: Date.now(), ads: c.ads ? 1 : 0, stats: c.stats ? 1 : 0 };
    set('consent', JSON.stringify(choice));
    gtag('consent', 'update', signals(choice));
    closeCookies();
    if (prevAds !== !!choice.ads && $('script[data-adsense]')) {
      window.adsbygoogle.requestNonPersonalizedAds = choice.ads ? 0 : 1;
      location.reload();
    } else {
      startAds();
    }
  };
  if (ck) ck.addEventListener('click', function (e) {
    var b = e.target.closest('[data-consent]'); if (!b) return;
    var k = b.getAttribute('data-consent');
    if (k === 'custom') return custom(true);
    choose(k === 'all' ? { ads: 1, stats: 1 } : k === 'none' ? {} : { ads: $('[data-ck-opt=ads]', ck).checked, stats: $('[data-ck-opt=stats]', ck).checked });
  });
  $$('[data-cookie-open]').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); var dr = $('#drawer'); if (dr && dr.hidePopover) try { dr.hidePopover(); } catch (x) {} openCookies(true); }); });

  function askNow() { if (location.hash !== '#cookies') openCookies(false); }
  if (location.hash === '#cookies') openCookies(true);
  if (choice) startAds();
  else if (!ADC) askNow();
  else {
    startAds(1);
    var asked = false, t0 = Date.now();
    var iv = setInterval(function () {
      if (choice || asked) return clearInterval(iv);
      if (window.__tcfapi) {
        clearInterval(iv); asked = true;
        window.__tcfapi('addEventListener', 2, function (d2, ok) {
          if (!ok) return askNow();
          if (d2.gdprApplies === false) { if (!choice) askNow(); }
          else if (d2.eventStatus === 'tcloaded' || d2.eventStatus === 'useractioncomplete') startAds(0);
        });
      } else if (Date.now() - t0 > 2000) { clearInterval(iv); asked = true; askNow(); }
    }, 150);
  }

  // ---------- ratings + public comments (only when Supabase is configured) ----------
  var CU = body.getAttribute('data-cu'), CK = body.getAttribute('data-ck');
  if (CU && CK) {
    var api = function (fn, args) {
      return fetch(CU.replace(/\/$/, '') + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: CK, Authorization: 'Bearer ' + CK, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
        .then(function (r) { return r.ok ? r.json() : r.text().then(function (t) { throw new Error(t); }); });
    };
    var voter = get('voter'); if (!voter) { voter = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); set('voter', voter); }
    var rate = $('.rate'), box = $('#comments');
    var slug = (rate || box) && (rate || box).getAttribute('data-slug');
    var fmt = function (iso) { try { return new Date(iso).toLocaleDateString(d.lang, { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { return ''; } };
    var paint = function (m) {
      if (rate) {
        $('.rate-avg', rate).textContent = m.n ? Number(m.avg).toFixed(1) + ' ★' : '–';
        $('.rate-n', rate).textContent = m.n || 0;
        var mine = +get('rated:' + slug) || 0;
        $$('[data-star]', rate).forEach(function (b) { var v = +b.getAttribute('data-star'); b.classList.toggle('on', v <= (mine || Math.round(m.avg || 0))); b.setAttribute('aria-checked', v === mine); });
      }
      if (box) {
        var list = $('.c-list', box); list.textContent = '';
        $('.c-n', box).textContent = (m.comments || []).length ? '(' + m.comments.length + ')' : '';
        if (!(m.comments || []).length) { var e0 = document.createElement('li'); e0.className = 'c-empty'; e0.textContent = box.getAttribute('data-empty'); list.appendChild(e0); }
        (m.comments || []).forEach(function (c) {
          var li = document.createElement('li'); li.className = 'c';
          var av = document.createElement('span'); av.className = 'c-av'; av.textContent = (c.name || '?').trim().charAt(0).toUpperCase(); av.style.setProperty('--h', ((c.name || '').length * 47 + (c.name || ' ').charCodeAt(0)) % 360);
          var h = document.createElement('div'); h.className = 'c-h';
          var n = document.createElement('b'); n.textContent = c.name; n.dir = 'auto';
          var t = document.createElement('small'); t.textContent = fmt(c.created_at);
          var p = document.createElement('p'); p.textContent = c.body; p.dir = 'auto';
          h.appendChild(n); h.appendChild(t);
          var w = document.createElement('div'); w.appendChild(h); w.appendChild(p);
          li.appendChild(av); li.appendChild(w); list.appendChild(li);
        });
      }
    };
    var load = function () { return api('article_meta', { p_slug: slug }).then(paint).catch(function () {}); };
    if (slug) {
      if ('IntersectionObserver' in window) { var io2 = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { io2.disconnect(); load(); } }, { rootMargin: '600px 0px' }); io2.observe(rate || box); } else load();
    }
    if (rate) rate.addEventListener('click', function (e) {
      var b = e.target.closest('[data-star]'); if (!b) return;
      var v = +b.getAttribute('data-star');
      set('rated:' + slug, v);
      $$('[data-star]', rate).forEach(function (x) { x.classList.toggle('on', +x.getAttribute('data-star') <= v); });
      api('rate', { p_slug: slug, p_voter: voter, p_stars: v }).then(function (m) { paint(m); showToast(rate.getAttribute('data-thanks')); }).catch(function () {});
    });
    var form = box && $('.c-form', box);
    if (form) {
      var nm = form.elements.name; nm.value = get('cname') || '';
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var st = $('.c-status', form), btn = $('button[type=submit]', form);
        if (form.elements.website.value) return;
        btn.disabled = true; st.textContent = '';
        set('cname', nm.value.trim());
        api('add_comment', { p_slug: slug, p_name: nm.value.trim(), p_body: form.elements.body.value.trim(), p_lang: d.lang, p_voter: voter })
          .then(function (m) { form.elements.body.value = ''; st.textContent = box.getAttribute('data-sent'); paint(m); })
          .catch(function () { st.textContent = box.getAttribute('data-fail'); })
          .finally(function () { btn.disabled = false; });
      });
    }
  }
  var ac = $('#adChoices');
  if (ac) ac.addEventListener('click', function (e) {
    e.preventDefault();
    var shown = false;
    try {
      window.googlefc = window.googlefc || {}; window.googlefc.callbackQueue = window.googlefc.callbackQueue || [];
      window.googlefc.callbackQueue.push(function () { if (window.googlefc.showRevocationMessage) { shown = true; window.googlefc.showRevocationMessage(); } });
    } catch (x) {}
    setTimeout(function () { if (!shown) { var dr = $('#drawer'); if (dr && dr.hidePopover) try { dr.hidePopover(); } catch (y) {} openCookies(true); } }, 600);
  });

  // ---------- reader comfort: font size, dock, reading progress fallback, auto-hide top bar, TTS ----------
  var fs = parseFloat(get('fs') || '1');
  var setFs = function (v) { fs = Math.min(1.4, Math.max(0.85, Math.round(v * 100) / 100)); if (fs === 1) d.style.removeProperty('--fs'); else d.style.setProperty('--fs', fs); set('fs', String(fs)); };
  if (fs !== 1) d.style.setProperty('--fs', fs);
  $$('[data-fs]').forEach(function (b) { b.addEventListener('click', function () { setFs(fs + 0.075 * +b.getAttribute('data-fs')); }); });

  var dock = $('.dock'), topBtn = $('[data-top]'), bar = $('.bar'), prog = $('.progress'), lastY = scrollY, busy = false;
  var upd = function () {
    busy = false;
    var y = scrollY, max = d.scrollHeight - innerHeight, p = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
    if (dock) dock.classList.toggle('show', y > innerHeight * 0.55);
    if (topBtn) topBtn.style.setProperty('--p', Math.round(p * 100));
    if (prog) prog.style.setProperty('--rp', p.toFixed(3));
    if (bar) { bar.classList.toggle('hide', y > lastY && y > 280); lastY = y; }
  };
  addEventListener('scroll', function () { if (!busy) { busy = true; requestAnimationFrame(upd); } }, { passive: true });
  upd();
  if (topBtn) topBtn.addEventListener('click', function () { scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });

  var btn = $('[data-listen]');
  if (btn) {
    if (!('speechSynthesis' in window)) { btn.hidden = true; }
    else {
      var queue = [], idxS = 0, playing = false;
      var label = function () { $('.lbl', btn).textContent = btn.getAttribute('data-' + (playing ? 'stop' : 'play')); btn.classList.toggle('on', playing); };
      var mark = function (el) { $$('.reading-now').forEach(function (e) { e.classList.remove('reading-now'); }); if (el) { el.classList.add('reading-now'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } };
      var voiceFor = function (lang) { return speechSynthesis.getVoices().filter(function (x) { return x.lang && x.lang.toLowerCase().indexOf(lang) === 0; })[0] || null; };
      var speak = function () {
        if (!playing) return;
        if (idxS >= queue.length) { playing = false; idxS = 0; mark(null); label(); return; }
        var el = queue[idxS], lang = ((el.closest('[lang]') || d).getAttribute('lang') || 'ar').slice(0, 2);
        var ut = new SpeechSynthesisUtterance(el.textContent);
        ut.lang = lang; var v = voiceFor(lang); if (v) ut.voice = v;
        ut.onend = ut.onerror = function () { idxS++; speak(); };
        mark(el.closest('.prose') ? el : null);
        speechSynthesis.speak(ut);
      };
      btn.addEventListener('click', function () {
        if (playing) { playing = false; speechSynthesis.cancel(); mark(null); label(); return; }
        queue = [$('.post-title'), $('.post-lead')].concat($$('.kp li'), $$('.prose > p, .prose > h2, .prose > h3, .prose > ul > li, .prose > ol > li, .prose > blockquote')).filter(Boolean);
        playing = true; label(); speechSynthesis.cancel(); speak();
      });
      addEventListener('pagehide', function () { speechSynthesis.cancel(); });
    }
  }

  // ---------- Always-fresh PWA Service Worker registration ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    addEventListener('load', function () {
      var swUrl = body.getAttribute('data-base') + 'sw.js';
      navigator.serviceWorker.register(swUrl, { updateViaCache: 'none' }).then(function (reg) {
        var lastCheck = Date.now();
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible' && Date.now() - lastCheck > 5 * 60 * 1000) {
            lastCheck = Date.now();
            reg.update().catch(function () {});
          }
        });
      }).catch(function () {});
    });
  }
})();
