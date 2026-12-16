// Runs before paint: apply saved theme + language (no flash).
(function () {
  var d = document.documentElement;
  try {
    var t = localStorage.getItem('theme');
    if (t === 'light' || t === 'dark' || t === 'system') d.setAttribute('data-theme', t);
    var l = localStorage.getItem('lang');
    if (!l) { var n = (navigator.language || 'ar').slice(0, 2); l = n === 'fr' ? 'fr' : n === 'en' ? 'en' : 'ar'; }
    if (l === 'en' || l === 'fr' || l === 'ar') { d.lang = l; d.dir = l === 'ar' ? 'rtl' : 'ltr'; }
  } catch (e) {}
})();
