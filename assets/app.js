// RAHAMTALLAH — theme, menu, languages (3 full site languages + live translation of the whole site into any other),
// filters, times, share, search, reader comfort, consent, ads. No tracking without consent.
(function () {
  'use strict';
  var d = document.documentElement, body = document.body;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var get = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var set = function (k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };
  var swap = function (fn) { document.startViewTransition ? document.startViewTransition(fn) : fn(); };
  var PAGE_LANG = d.lang;

  // ---------- theme ----------
  function setTheme(v) { swap(function () { d.setAttribute('data-theme', v); }); set('theme', v); marks(); }
  function marks() { $$('[data-theme-set]').forEach(function (b) { b.setAttribute('aria-checked', b.getAttribute('data-theme-set') === d.getAttribute('data-theme')); }); }
  var tb = $('#themeBtn');
  if (tb) tb.addEventListener('click', function () { var o = ['system', 'light', 'dark']; setTheme(o[(o.indexOf(d.getAttribute('data-theme')) + 1) % 3]); });
  $$('[data-theme-set]').forEach(function (b) { b.addEventListener('click', function () { setTheme(b.getAttribute('data-theme-set')); }); });
  marks();

  // ---------- side menu: closes on navigation, swipe to close ----------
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

  // ---------- times in the reader's language ----------
  function times() {
    var lang = d.lang;
    var rtf = window.Intl && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }) : null;
    $$('time[data-rel]').forEach(function (t) {
      var dt = new Date(t.getAttribute('datetime'));
      t.title = dt.toLocaleString(lang);
      var s = (dt - Date.now()) / 1000, a = Math.abs(s);
      if (!rtf || a > 7 * 86400) { t.textContent = dt.toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }); return; }
      t.textContent = a < 3600 ? rtf.format(Math.round(s / 60), 'minute') : a < 86400 ? rtf.format(Math.round(s / 3600), 'hour') : rtf.format(Math.round(s / 86400), 'day');
    });
  }
  try { times(); } catch (e) {}

  // ---------- tabs, category chips, language filter ----------
  $$('.seg[role=tablist]').forEach(function (tabs) {
    tabs.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]'); if (!b) return;
      $$('button', tabs).forEach(function (x) { var on = x === b; x.setAttribute('aria-selected', on); var p = document.getElementById(x.getAttribute('data-tab')); if (p) p.hidden = !on; });
    });
  });
  var chips = $('[data-catfilter]');
  function filterCat(c) {
    if (!chips) return;
    $$('button', chips).forEach(function (x) { x.setAttribute('aria-pressed', x.getAttribute('data-c') === c); });
    swap(function () { $$('#cards > .card').forEach(function (el) { el.hidden = !!c && el.getAttribute('data-cat') !== c; }); });
  }
  if (chips) {
    chips.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; var c = b.getAttribute('data-c'); filterCat(c); history.replaceState(null, '', c ? '#' + c : location.pathname); });
    var h = location.hash.slice(1); if (h && $('button[data-c="' + h + '"]', chips)) filterCat(h);
  }
  $$('.seg[data-filter=wire]').forEach(function (c) {
    c.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var v = b.getAttribute('data-v');
      $$('button', c).forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
      $$('#wireList > li').forEach(function (li) { li.hidden = v !== 'all' && li.getAttribute('data-lang') !== v; });
    });
  });
  $$('.wire-i img, .card-img img').forEach(function (img) { img.addEventListener('error', function () { img.remove(); }); });

  // ---------- share ----------
  function toast() { var t = $('#toast'); if (!t) return; t.classList.add('show'); setTimeout(function () { t.classList.remove('show'); }, 1800); }
  $$('[data-share]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (navigator.share) navigator.share({ title: document.title, url: location.href }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(toast);
    });
  });

  // ---------- search ----------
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
  // Translation. Site languages ar/en/fr are real pages. Any other language: the whole page is
  // translated live (and every next page too, until "show original"). Texts that are not in the
  // page language (an untranslated story, a foreign headline) are translated automatically.
  // =====================================================================
  var sheet = $('#langSheet'), status = sheet && $('.tr-status', sheet), find = $('#langFind');
  var RTL_L = ['ar', 'fa', 'ur', 'he', 'iw', 'ps', 'ckb', 'ug', 'yi', 'sd', 'dv'];
  var dirOf = function (code) { return RTL_L.indexOf(code) > -1 ? 'rtl' : 'ltr'; };
  var say = function (k) { if (status) status.textContent = k ? status.getAttribute('data-' + k) || '' : ''; };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var unesc = function (s) { var t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
  var langName = function (code) { var b = sheet && $('button[data-l="' + code + '"]', sheet); return b ? b.textContent : code; };

  // keep only safe inline markup from a machine translation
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

  // a small memory of translations on this device: pages open instantly the second time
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
  // translate HTML snippets (cached); returns safe HTML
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

  // units of an element: block children for containers (story text, key points), else the element itself
  function units(el) { return /^(DIV|UL|OL|SECTION)$/.test(el.tagName) ? $$(':scope > *', el).filter(function (c) { return !c.classList.contains('ad'); }) : [el]; }

  // texts written in another language than the page: translated when they come into view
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

  // the whole page in any language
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
      var v = find.value.trim().toLowerCase();
      $$('.lang-grid button', sheet).forEach(function (b) { b.hidden = !!v && (b.textContent + ' ' + b.getAttribute('data-en') + ' ' + b.getAttribute('data-l')).toLowerCase().indexOf(v) < 0; });
    });
    sheet.addEventListener('toggle', function (e) { if (e.newState === 'open') { say(''); if (find && matchMedia('(hover: hover)').matches) find.focus(); var cur = get('xl'); $$('.lang-grid button', sheet).forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-l') === cur); }); } });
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

  // ---------- Gmail button: the address is assembled only on tap (never shown, harder to harvest) ----------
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

  // ---------- visit counter (totals only: no cookie, no identifier, nothing about the reader) ----------
  // The owner's own device is left out: opening the site once with #owner-device marks this browser.
  (function () {
    if (location.hash === '#owner-device') { set('owner', '1'); try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
    var host = body.getAttribute('data-host');
    if (!host || location.hostname.replace(/^www\./, '') !== host || get('owner') || navigator.webdriver || /bot|crawl|spider|slurp|mediapartners|lighthouse|inspectiontool|headless|preview/i.test(navigator.userAgent)) return;
    var hit = function (k) { try { fetch('https://abacus.jasoncameron.dev/hit/rahamtallah-site/' + k, { keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(function () {}); } catch (e) {} };
    var count = function () {
      var day = new Date().toISOString().slice(0, 10), first = false;
      try { first = !sessionStorage.getItem('seen'); sessionStorage.setItem('seen', '1'); } catch (e) {}
      hit('views-total'); hit('views-' + day);
      if (first) { hit('visits-total'); hit('visits-' + day); }
    };
    // a page prepared in advance counts only when it is really opened
    if (document.prerendering) document.addEventListener('prerenderingchange', count, { once: true }); else count();
  })();

  // ---------- consent: asked on the first visit, again after 6 months or when the text changes (CV) ----------
  // Nothing optional runs before a choice. The choice is passed on to Google as Consent Mode v2 signals.
  var CV = 2, ck = $('#cookie'), opts = $('.ck-opts'), choice = null;
  try { choice = JSON.parse(get('consent') || 'null'); } catch (e) {}
  if (!choice || choice.v !== CV || Date.now() - choice.t > 180 * 864e5) choice = null;
  window.dataLayer = window.dataLayer || [];
  var gtag = window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  var signals = function (c) { var a = c && c.ads ? 'granted' : 'denied', s = c && c.stats ? 'granted' : 'denied'; return { ad_storage: a, ad_user_data: a, ad_personalization: a, analytics_storage: s, functionality_storage: 'granted', security_storage: 'granted' }; };
  gtag('consent', 'default', Object.assign({ wait_for_update: 500 }, signals(choice)));
  gtag('set', 'ads_data_redaction', true);
  var openCookies = function (full) {
    if (!ck) return;
    $$('[data-ck-opt]', ck).forEach(function (i) { i.checked = !!(choice && choice[i.getAttribute('data-ck-opt')]); });
    custom(!!full);
    ck.hidden = false; void ck.offsetWidth; ck.classList.add('show');
  };
  var custom = function (on) { opts.hidden = !on; $('[data-consent=custom]', ck).hidden = on; $('[data-consent=save]', ck).hidden = !on; };
  var closeCookies = function () { ck.classList.remove('show'); setTimeout(function () { ck.hidden = true; }, 300); };
  var choose = function (c) {
    var before = choice; choice = { v: CV, t: Date.now(), ads: c.ads ? 1 : 0, stats: c.stats ? 1 : 0 };
    set('consent', JSON.stringify(choice)); gtag('consent', 'update', signals(choice)); closeCookies();
    // ads already on the page keep the old choice until it reloads
    if (before && before.ads !== choice.ads && $('script[data-adsense]')) location.reload(); else startAds();
  };
  if (ck) ck.addEventListener('click', function (e) {
    var b = e.target.closest('[data-consent]'); if (!b) return;
    var k = b.getAttribute('data-consent');
    if (k === 'custom') return custom(true);
    choose(k === 'all' ? { ads: 1, stats: 1 } : k === 'none' ? {} : { ads: $('[data-ck-opt=ads]', ck).checked, stats: $('[data-ck-opt=stats]', ck).checked });
  });
  $$('[data-cookie-open]').forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); var dr = $('#drawer'); if (dr && dr.hidePopover) try { dr.hidePopover(); } catch (x) {} openCookies(true); }); });

  // ---------- ads (only when an AdSense account is configured; never before a choice) ----------
  // In Europe Google's own certified message asks instead: ours steps aside when it is there.
  var ADC = body.getAttribute('data-ads'), adsOn = false;
  var ag = window.adsbygoogle = window.adsbygoogle || [];
  function loadAds() {
    if (!ADC || $('script[data-adsense]')) return;
    ag.requestNonPersonalizedAds = choice && choice.ads ? 0 : 1;
    var s = document.createElement('script'); s.async = true; s.crossOrigin = 'anonymous'; s.setAttribute('data-adsense', '');
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(ADC);
    document.head.appendChild(s);
  }
  function startAds(npa) {
    if (!ADC || adsOn) return; adsOn = true;
    loadAds();
    window.adsbygoogle.requestNonPersonalizedAds = npa != null ? npa : choice && choice.ads ? 0 : 1;
    window.adsbygoogle.pauseAdRequests = 0;
    var push = function (el) { try { window.adsbygoogle.push({}); } catch (e) {} };
    $$('.ad ins.adsbygoogle').forEach(push);
  }
  function askNow() { if (location.hash !== '#cookies') openCookies(false); }
  if (location.hash === '#cookies') openCookies(true);
  if (choice) startAds();
  else if (!ADC) askNow();
  else {
    loadAds();
    startAds(1);   // ads show at once, non-personalised; personalised only after "Accept"
    var asked = false, t0 = Date.now();
    var iv = setInterval(function () {
      if (choice || asked) return clearInterval(iv);
      if (window.__tcfapi) {
        clearInterval(iv); asked = true;
        window.__tcfapi('addEventListener', 2, function (d2, ok) {
          if (!ok) return askNow();
          if (d2.gdprApplies === false) { if (!choice) askNow(); }
          else if (d2.eventStatus === 'tcloaded' || d2.eventStatus === 'useractioncomplete') startAds(0);   // Google reads the visitor's answer itself
        });
      } else if (Date.now() - t0 > 2000) { clearInterval(iv); asked = true; askNow(); }
    }, 150);
  }

  // ---------- ratings + public comments ----------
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
      api('rate', { p_slug: slug, p_voter: voter, p_stars: v }).then(function (m) { paint(m); var t = $('#toast'); if (t) { t.textContent = rate.getAttribute('data-thanks'); t.classList.add('show'); setTimeout(function () { t.classList.remove('show'); }, 1800); } }).catch(function () {});
    });
    var form = box && $('.c-form', box);
    if (form) {
      var nm = form.elements.name; nm.value = get('cname') || '';
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var st = $('.c-status', form), btn = $('button[type=submit]', form);
        if (form.elements.website.value) return; // bots fill the hidden field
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
    // Google's own privacy message (when it is set up in AdSense), otherwise our cookie and ad settings
    try {
      window.googlefc = window.googlefc || {}; window.googlefc.callbackQueue = window.googlefc.callbackQueue || [];
      window.googlefc.callbackQueue.push(function () { if (window.googlefc.showRevocationMessage) { shown = true; window.googlefc.showRevocationMessage(); } });
    } catch (x) {}
    setTimeout(function () { if (!shown) { var dr = $('#drawer'); if (dr && dr.hidePopover) try { dr.hidePopover(); } catch (y) {} openCookies(true); } }, 600);
  });

  // ---------- offline + instant repeat visits ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') addEventListener('load', function () { navigator.serviceWorker.register(body.getAttribute('data-base') + 'sw.js').catch(function () {}); });
})();

// ================= reader comfort =================
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var root = document.documentElement;
  var fs = parseFloat((function () { try { return localStorage.getItem('fs'); } catch (e) { return null; } })() || '1');
  var setFs = function (v) { fs = Math.min(1.4, Math.max(0.85, Math.round(v * 100) / 100)); root.style.setProperty('--fs', fs); try { localStorage.setItem('fs', fs); } catch (e) {} };
  setFs(fs);
  $$('[data-fs]').forEach(function (b) { b.addEventListener('click', function () { setFs(fs + 0.075 * +b.getAttribute('data-fs')); }); });

  var dock = $('.dock'), top = $('[data-top]'), busy = false;
  var upd = function () {
    busy = false;
    var max = root.scrollHeight - innerHeight, p = max > 0 ? scrollY / max : 0;
    if (dock) dock.classList.toggle('show', scrollY > innerHeight * 0.6);
    if (top) top.style.setProperty('--p', Math.round(p * 100));
  };
  addEventListener('scroll', function () { if (!busy) { busy = true; requestAnimationFrame(upd); } }, { passive: true });
  upd();
  if (top) top.addEventListener('click', function () { scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });

  // ---------- ad blocker: the site lives from its ads, so a visitor who blocks them is asked to allow them ----------
  var abw = $('#abw');
  if (abw && ADC && !/bot|crawl|spider|slurp|mediapartners|adsbot|google-inspectiontool|lighthouse|pagespeed|headless/i.test(navigator.userAgent)) {
    var bait = document.createElement('div');
    bait.className = 'adsbox ad-banner ad-placement pub_300x250 textads banner-ads sponsor-ad';
    bait.setAttribute('aria-hidden', 'true');
    bait.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:3px;height:3px';
    bait.innerHTML = '&nbsp;';
    document.body.appendChild(bait);
    var baitHidden = function () { var cs = getComputedStyle(bait); return !document.body.contains(bait) || bait.offsetHeight === 0 || cs.display === 'none' || cs.visibility === 'hidden'; };
    var probe = function () {
      return fetch('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(ADC), { method: 'HEAD', mode: 'no-cors', cache: 'no-store' })
        .then(function () { return false; }, function () { return navigator.onLine !== false; });
    };
    var show = function (on) { abw.hidden = !on; document.documentElement.classList.toggle('abw-on', on); if (on) { var b = $('[data-abw-retry]', abw); if (b) b.focus(); } };
    var check = function () { probe().then(function (netBlocked) { show(netBlocked || baitHidden()); }); };
    setTimeout(check, 1200);
    setInterval(function () { if (!abw.hidden) check(); }, 4000);
    abw.addEventListener('click', function (e) { if (e.target.closest('[data-abw-retry]')) location.reload(); });
    abw.addEventListener('keydown', function (e) { if (e.key === 'Escape') e.preventDefault(); });
  }

  // header hides while reading down, comes back on the way up
  var bar = $('.bar'), lastY = scrollY;
  if (bar) addEventListener('scroll', function () { var y = scrollY; bar.classList.toggle('hide', y > lastY && y > 300); lastY = y; }, { passive: true });

  // listen to the story with the device's own voice
  var btn = $('[data-listen]');
  if (btn) {
    if (!('speechSynthesis' in window)) { btn.hidden = true; return; }
    var queue = [], idx = 0, playing = false;
    var label = function () { $('.lbl', btn).textContent = btn.getAttribute('data-' + (playing ? 'stop' : 'play')); btn.classList.toggle('on', playing); };
    var mark = function (el) { $$('.reading-now').forEach(function (e) { e.classList.remove('reading-now'); }); if (el) { el.classList.add('reading-now'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } };
    var voiceFor = function (lang) { return speechSynthesis.getVoices().filter(function (x) { return x.lang && x.lang.toLowerCase().indexOf(lang) === 0; })[0] || null; };
    var speak = function () {
      if (!playing) return;
      if (idx >= queue.length) { playing = false; idx = 0; mark(null); label(); return; }
      var el = queue[idx], lang = ((el.closest('[lang]') || root).getAttribute('lang') || 'ar').slice(0, 2);
      var ut = new SpeechSynthesisUtterance(el.textContent);
      ut.lang = lang; var v = voiceFor(lang); if (v) ut.voice = v;
      ut.onend = ut.onerror = function () { idx++; speak(); };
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
})();
