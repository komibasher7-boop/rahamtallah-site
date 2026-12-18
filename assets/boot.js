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
    if (!/^404/.test(document.title) && (want === 'ar' || want === 'en' || want === 'fr') && (cur === 'ar' || cur === 'en' || cur === 'fr') && want !== cur && !/[?&]keep\b/.test(location.search)) {
      var rest = location.pathname.slice(base.length).replace(/^(en|fr)\//, '');
      location.replace(base + (want === 'ar' ? '' : want + '/') + rest + location.search + location.hash);
    }
  } catch (e) {}
  // before Google's ad code (loaded in <head>): Consent Mode v2 defaults + requests paused until the visitor chooses
  try {
    var c = null; try { c = JSON.parse(localStorage.getItem('consent') || 'null'); } catch (e) {}
    if (!c || c.v !== 2 || Date.now() - c.t > 180 * 864e5) c = null;
    var a = c && c.ads ? 'granted' : 'denied', st = c && c.stats ? 'granted' : 'denied';
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', { ad_storage: a, ad_user_data: a, ad_personalization: a, analytics_storage: st, functionality_storage: 'granted', security_storage: 'granted', wait_for_update: 500 });
    var ag = window.adsbygoogle = window.adsbygoogle || [];
    if (!c) ag.pauseAdRequests = 1;
    ag.requestNonPersonalizedAds = c && c.ads ? 0 : 1;
  } catch (e) {}
  // never shown inside someone else's frame (clickjacking), except Google's own tools
  try {
    if (window.top !== window.self) {
      var anc = (location.ancestorOrigins && location.ancestorOrigins[0]) || document.referrer || '';
      if (!/^https?:\/\/([a-z0-9-]+\.)*(google\.[a-z.]+|googleusercontent\.com|googlesyndication\.com|doubleclick\.net|translate\.goog|bing\.com)(\/|$)/i.test(anc)) {
        d.style.display = 'none';
        window.top.location.replace(window.self.location.href);
      }
    }
  } catch (e) {}
})();
