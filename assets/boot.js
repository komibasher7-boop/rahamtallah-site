// Runs before paint: saved theme, saved site language (ar / en / fr), no flash.
(function () {
  var d = document.documentElement; d.classList.add('js');
  try {
    var qt = /[?&]theme=(light|dark|system)\b/.exec(location.search); if (qt) localStorage.setItem('theme', qt[1]);
    var t = localStorage.getItem('theme');
    if (t === 'light' || t === 'dark' || t === 'system') d.setAttribute('data-theme', t);
    // a reader who chose a site language keeps it on every page (search engines never have a saved choice)
    var base = (document.currentScript && document.currentScript.getAttribute('data-base')) || '/';
    var want = localStorage.getItem('lang'), cur = d.lang;
    if (localStorage.getItem('xl')) d.classList.add('mt-wait');
    if (!/^404/.test(document.title) && (want === 'ar' || want === 'en' || want === 'fr') && want !== cur && !/[?&]keep\b/.test(location.search)) {
      var rest = location.pathname.slice(base.length).replace(/^(en|fr)\//, '');
      location.replace(base + (want === 'ar' ? '' : want + '/') + rest + location.search + location.hash);
    }
  } catch (e) {}
})();
