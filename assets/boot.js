// Runs before paint: owner exclusion, saved theme + theme-color sync, saved font size, Consent Mode v2.
(function () {
  var d = document.documentElement;
  d.classList.add('js');
  try {
    // Owner device exclusion: persisted immediately BEFORE any redirect (localStorage + first-party cookie)
    var qOwner = /[?&]owner=(0|1)\b/.exec(location.search);
    if (location.hash === '#owner-device' || (qOwner && qOwner[1] === '1')) {
      localStorage.setItem('rt_owner', '1');
      localStorage.setItem('owner', '1');
      document.cookie = 'rt_owner=1; path=/; max-age=315360000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
      try { sessionStorage.setItem('rt_owner_just_set', '1'); } catch (e) {}
      var cleanSearch = location.search.replace(/([?&])owner=1(&|$)/, function (_, p1, p2) { return p2 ? p1 : ''; }).replace(/[?&]$/, '');
      try { history.replaceState(null, '', location.pathname + cleanSearch); } catch (e) {}
    } else if (location.hash === '#owner-device-off' || (qOwner && qOwner[1] === '0')) {
      localStorage.removeItem('rt_owner');
      localStorage.removeItem('owner');
      document.cookie = 'rt_owner=; path=/; max-age=0; SameSite=Lax';
      var cleanSearch0 = location.search.replace(/([?&])owner=0(&|$)/, function (_, p1, p2) { return p2 ? p1 : ''; }).replace(/[?&]$/, '');
      try { history.replaceState(null, '', location.pathname + cleanSearch0); } catch (e) {}
    }
    var qt = /[?&]theme=(light|dark|system)\b/.exec(location.search);
    if (qt) localStorage.setItem('theme', qt[1]);
    var t = localStorage.getItem('theme');
    if (t === 'light' || t === 'dark' || t === 'system') {
      d.setAttribute('data-theme', t);
      if (t !== 'system') {
        var col = t === 'dark' ? '#080c14' : '#f5f7fa';
        var metas = document.querySelectorAll('meta[name="theme-color"]');
        for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', col);
      }
    }
    var fs = parseFloat(localStorage.getItem('fs') || '1');
    if (fs >= 0.85 && fs <= 1.4 && fs !== 1) d.style.setProperty('--fs', String(fs));
    if (localStorage.getItem('xl')) d.classList.add('mt-wait');
  } catch (e) {}
  // Single Consent Mode v2 initialization before Google AdSense loads in <head>
  try {
    var c = null;
    try { c = JSON.parse(localStorage.getItem('consent') || 'null'); } catch (e) {}
    if (!c || c.v !== 2 || Date.now() - c.t > 180 * 864e5) c = null;
    var a = c && c.ads ? 'granted' : 'denied', st = c && c.stats ? 'granted' : 'denied';
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', { ad_storage: a, ad_user_data: a, ad_personalization: a, analytics_storage: st, functionality_storage: 'granted', security_storage: 'granted', wait_for_update: 500 });
    window.gtag('set', 'ads_data_redaction', true);
    var ag = window.adsbygoogle = window.adsbygoogle || [];
    ag.requestNonPersonalizedAds = c && c.ads ? 0 : 1;
  } catch (e) {}
})();
