// Runs before paint: owner exclusion, saved theme, saved site language (ar / en / fr), Consent Mode v2.
(function () {
  var d = document.documentElement; d.classList.add('js');
  try {
    // Owner device exclusion: persisted immediately BEFORE any language redirect (localStorage + first-party cookie)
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
  // a visitor arriving from outside (search, social) sees the story in the language of their country:
  // country from the device time zone + browser language; only once per visit, never for robots, never
  // against a language the reader picked; the page must really exist in that language (hreflang)
  try {
    var ua = navigator.userAgent;
    var fromOutside = !document.referrer || document.referrer.indexOf(location.host) < 0;
    if (fromOutside && !localStorage.getItem('lang') && !sessionStorage.getItem('al') && !/bot|crawl|spider|slurp|mediapartners|adsbot|googleother|google-extended|lighthouse|inspectiontool|headless/i.test(ua) && !/[?&]keep\b/.test(location.search)) {
      sessionStorage.setItem('al', '1');
      var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
      var TZ = [
        [/^(Asia\/(Riyadh|Dubai|Baghdad|Kuwait|Qatar|Bahrain|Muscat|Amman|Beirut|Damascus|Aden|Gaza|Hebron)|Africa\/(Cairo|Casablanca|El_Aaiun|Algiers|Khartoum|Tunis|Tripoli|Nouakchott))$/, 'ar'],
        [/^(America\/(Sao_Paulo|Fortaleza|Recife|Bahia|Belem|Manaus|Maceio|Cuiaba|Campo_Grande|Porto_Velho|Boa_Vista|Rio_Branco|Araguaina|Santarem|Noronha)|Europe\/Lisbon)$/, 'pt'],
        [/^(Europe\/Madrid|Atlantic\/Canary|America\/(Mexico_City|Monterrey|Merida|Cancun|Tijuana|Chihuahua|Hermosillo|Mazatlan|Bogota|Lima|Santiago|Caracas|Guayaquil|La_Paz|Asuncion|Montevideo|Argentina\/.+|Guatemala|Havana|Panama|Costa_Rica|El_Salvador|Tegucigalpa|Managua|Santo_Domingo))$/, 'es'],
        [/^Europe\/(Berlin|Vienna|Zurich)$/, 'de'], [/^Europe\/Rome$/, 'it'], [/^Europe\/Istanbul$/, 'tr'], [/^Asia\/(Jakarta|Makassar|Jayapura|Pontianak)$/, 'id'],
        [/^Asia\/(Kolkata|Calcutta)$/, 'hi'], [/^Asia\/Karachi$/, 'ur'], [/^Asia\/Tokyo$/, 'ja'], [/^Asia\/Seoul$/, 'ko'], [/^Europe\/(Moscow|Volgograd)$/, 'ru'],
        [/^Asia\/(Shanghai|Taipei|Hong_Kong)$/, 'zh'], [/^Europe\/(Paris|Brussels)$|^Africa\/(Dakar|Abidjan)$/, 'fr'], [/^Europe\/Amsterdam$/, 'nl'], [/^Europe\/Warsaw$/, 'pl'], [/^Asia\/Tehran$/, 'fa']
      ];
      var want2 = [];
      for (var i = 0; i < TZ.length; i++) if (TZ[i][0].test(tz)) { want2.push(TZ[i][1]); break; }
      (navigator.languages || [navigator.language || '']).forEach(function (l) { l = String(l).slice(0, 2).toLowerCase(); if (l && want2.indexOf(l) < 0) want2.push(l); });
      if (want2.length && want2.indexOf(cur) < 0) {
        var alt = null;
        for (var k = 0; k < want2.length && !alt; k++) alt = document.querySelector('link[rel="alternate"][hreflang="' + want2[k] + '"]');
        if (!alt && cur === 'ar' && want2.indexOf('ar') < 0) alt = document.querySelector('link[rel="alternate"][hreflang="en"]');
        if (alt && alt.href && alt.href !== location.href.split('#')[0]) location.replace(alt.href + location.hash);
      }
    }
  } catch (e) {}
  // Single Consent Mode v2 initialization before Google AdSense loads in <head>
  try {
    var c = null; try { c = JSON.parse(localStorage.getItem('consent') || 'null'); } catch (e) {}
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
