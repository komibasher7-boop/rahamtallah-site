// Runs before paint: apply saved theme + language (no flash).
(function () {
  var d = document.documentElement; d.classList.add('js');
  try {
    var qt = /[?&]theme=(light|dark|system)\b/.exec(location.search); if (qt) localStorage.setItem('theme', qt[1]);
    var t = localStorage.getItem('theme');
    if (t === 'light' || t === 'dark' || t === 'system') d.setAttribute('data-theme', t);
    var q = /[?&]lang=(ar|en|fr)\b/.exec(location.search); if (q) localStorage.setItem('lang', q[1]);
    var l = localStorage.getItem('lang');
    if (!l) { var n = (navigator.language || 'ar').slice(0, 2); l = n === 'fr' ? 'fr' : n === 'en' ? 'en' : 'ar'; }
    if (l === 'en' || l === 'fr' || l === 'ar') { d.lang = l; d.dir = l === 'ar' ? 'rtl' : 'ltr'; }
  } catch (e) {}
})();
