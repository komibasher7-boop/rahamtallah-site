// Static site generator → dist/. Zero dependencies.
// Design: "the digital pulse of the day" — a trend equalizer hero, a timeline of tech news, kufic display type.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, config, readJson, esc, md, listArticles, clip } from './lib.mjs';

const cfg = config();
const OUT = path.join(ROOT, 'dist');
const BASE_URL = (cfg.domain ? `https://${cfg.domain}` : cfg.baseUrl).replace(/\/$/, '');
const BASE = new URL(BASE_URL + '/').pathname;
const u = (p = '') => BASE + String(p).replace(/^\//, '');
const abs = (p = '') => BASE_URL + '/' + String(p).replace(/^\//, '');
const ADS = cfg.adsense?.client?.startsWith('ca-pub-') ? cfg.adsense : null;
const BUILD = new Date().toISOString();
const V = BUILD.replace(/\D/g, '').slice(0, 12);

const news = readJson(path.join(DATA, 'news.json'), { items: [] });
const trends = readJson(path.join(DATA, 'trends.json'), { google: {}, wiki: {}, hn: [], github: [] });
const apps = readJson(path.join(DATA, 'apps.json'), { apps: [] }).apps.filter((a) => a.visible);
const articles = listArticles();

// ---------- i18n ----------
const S = {
  home: ['الرئيسية', 'Home', 'Accueil'],
  apps: ['التطبيقات', 'Apps', 'Applications'],
  news: ['أخبار التقنية', 'Tech news', 'Actu tech'],
  trends: ['الرائج', 'Trending', 'Tendances'],
  articles: ['المقالات', 'Articles', 'Articles'],
  search: ['بحث', 'Search', 'Recherche'],
  searchPh: ['ابحث في الأخبار والمقالات والتطبيقات', 'Search news, articles and apps', 'Rechercher actus, articles et apps'],
  about: ['من نحن', 'About', 'À propos'],
  contact: ['تواصل معنا', 'Contact', 'Contact'],
  privacy: ['الخصوصية', 'Privacy', 'Confidentialité'],
  terms: ['شروط الاستخدام', 'Terms', 'Conditions'],
  pulse: ['نبض اليوم', 'Today’s pulse', 'Le pouls du jour'],
  pulseSub: ['أكثر ما يبحث عنه الناس الآن، دولةً دولة. اضغط على أي موضوع لتعرف لماذا يتصدّر.', 'What people are searching for right now, country by country. Tap a topic to see why it’s rising.', 'Ce que les gens recherchent en ce moment, pays par pays. Touchez un sujet pour savoir pourquoi il monte.'],
  searches: ['عملية بحث', 'searches', 'recherches'],
  todayArticle: ['مقال اليوم', 'Today’s article', 'L’article du jour'],
  read: ['اقرأ المقال', 'Read the article', 'Lire l’article'],
  minRead: ['دقائق قراءة', 'min read', 'min de lecture'],
  newsLine: ['خط الأخبار', 'News line', 'Le fil'],
  newsSub: ['آخر ما نشرته مصادر التقنية، بالترتيب الزمني.', 'The latest from tech sources, in order of time.', 'Les dernières infos tech, dans l’ordre chronologique.'],
  allNews: ['كل الأخبار', 'All news', 'Toutes les actus'],
  allTrends: ['كل الرائج', 'Everything trending', 'Toutes les tendances'],
  allArticles: ['كل المقالات', 'All articles', 'Tous les articles'],
  allApps: ['كل التطبيقات', 'All apps', 'Toutes les apps'],
  mostRead: ['الأكثر قراءة في ويكيبيديا', 'Most read on Wikipedia', 'Les plus lus sur Wikipédia'],
  devTalk: ['حديث المطورين', 'Developers are talking about', 'Ce dont parlent les développeurs'],
  newRepos: ['مشاريع برمجية صاعدة هذا الأسبوع', 'Open-source projects rising this week', 'Projets open source en hausse cette semaine'],
  searchTrends: ['عمليات البحث الرائجة', 'Trending searches', 'Recherches tendance'],
  views: ['قراءة', 'reads', 'lectures'],
  points: ['نقطة', 'points', 'points'],
  appsSoon: ['تطبيقات جديدة في الطريق', 'New apps are on the way', 'De nouvelles apps arrivent'],
  appsSoonSub: ['نعمل على تطبيقات تستحق مكانها في هاتفك. تابع الموقع لتكون أول من يجرّبها.', 'We are building apps worth a place on your phone. Follow the site to try them first.', 'Nous préparons des apps qui méritent leur place sur votre téléphone. Suivez le site pour les essayer en premier.'],
  noArticles: ['أول مقال يصل صباح الغد.', 'The first article arrives tomorrow morning.', 'Le premier article arrive demain matin.'],
  download: ['تحميل التطبيق', 'Download the app', 'Télécharger l’app'],
  getPlay: ['احصل عليه من Google Play', 'Get it on Google Play', 'Disponible sur Google Play'],
  version: ['الإصدار', 'Version', 'Version'],
  appPrivacy: ['خصوصية التطبيق', 'App privacy', 'Confidentialité de l’app'],
  safeDl: ['ملف موقّع من المطوّر، يُحمَّل مباشرة من GitHub.', 'Signed by the developer, downloaded straight from GitHub.', 'Signé par le développeur, téléchargé depuis GitHub.'],
  aiNote: ['أُعدّ هذا المقال بمساعدة الذكاء الاصطناعي وفق قواعد تحريرية تمنع اختلاق المعلومات. المصادر في الأسفل.', 'Prepared with the help of AI under editorial rules that forbid made-up facts. Sources are listed below.', 'Préparé avec l’aide de l’IA selon des règles qui interdisent toute invention. Les sources sont en bas.'],
  sources: ['المصادر', 'Sources', 'Sources'],
  share: ['مشاركة', 'Share', 'Partager'],
  copied: ['تم نسخ الرابط', 'Link copied', 'Lien copié'],
  now: ['الآن', 'Now', 'En ce moment'],
  latest: ['آخر الأخبار', 'Latest', 'En continu'],
  topTech: ['أبرز أخبار التقنية', 'Top tech stories', 'L’essentiel de la tech'],
  moreNews: ['المزيد من الأخبار', 'More news', 'Plus d’actus'],
  analysis: ['تحليل', 'Analysis', 'Analyse'],
  translate: ['ترجمة', 'Translate', 'Traduire'],
  translateTo: ['ترجم إلى', 'Translate to', 'Traduire en'],
  instant: ['ترجمة فورية جاهزة', 'Ready instantly', 'Prête tout de suite'],
  viaGoogle: ['بلغات أخرى عبر Google Translate', 'Other languages with Google Translate', 'Autres langues avec Google Traduction'],
  translatedTo: ['مترجم إلى', 'Translated to', 'Traduit en'],
  showOriginal: ['عرض الأصل', 'Show original', 'Voir l’original'],
  translating: ['جارٍ الترجمة…', 'Translating…', 'Traduction…'],
  trFailed: ['تعذّرت الترجمة الآن. تحقّق من الاتصال وحاول مجدداً.', 'Translation failed. Check your connection and try again.', 'Échec de la traduction. Vérifiez la connexion et réessayez.'],
  close: ['إغلاق', 'Close', 'Fermer'],
  updated: ['حُدّث', 'Updated', 'Mis à jour'],
  noResults: ['لا نتائج. جرّب كلمة أقصر أو تهجئة أخرى.', 'No results. Try a shorter word or another spelling.', 'Aucun résultat. Essayez un mot plus court ou une autre orthographe.'],
  allLangs: ['كل اللغات', 'All languages', 'Toutes les langues'],
  notFound: ['هذه الصفحة غير موجودة أو نُقلت.', 'This page doesn’t exist or has moved.', 'Cette page n’existe pas ou a été déplacée.'],
  backHome: ['العودة إلى الرئيسية', 'Back to home', 'Retour à l’accueil'],
  related: ['اقرأ أيضاً', 'Read next', 'À lire ensuite'],
  adPrivacy: ['خيارات الإعلانات', 'Ad choices', 'Choix publicitaires'],
  theme: ['تغيير المظهر', 'Change theme', 'Changer de thème'],
  lang: ['تغيير اللغة', 'Change language', 'Changer de langue'],
  menu: ['القائمة', 'Menu', 'Menu'],
  earlier: ['قبل ذلك', 'Earlier', 'Plus tôt'],
};
const LANGS = ['ar', 'en', 'fr'];
const T = (k) => `<span class="t">${LANGS.map((l, i) => `<span lang="${l}">${esc(S[k][i])}</span>`).join('')}</span>`;
const TL = (obj) => {
  if (!obj) return '';
  if (typeof obj === 'string') return esc(obj);
  const have = LANGS.filter((l) => obj[l]);
  if (have.length <= 1) return esc(obj[have[0]] || '');
  return `<span class="t">${LANGS.map((l) => `<span lang="${l}">${esc(obj[l] || obj.ar || obj.en || '')}</span>`).join('')}</span>`;
};
const plain = (obj, l = 'ar') => (typeof obj === 'string' ? obj : obj?.[l] || obj?.ar || obj?.en || '');
const dataT = (k) => LANGS.map((l, i) => `data-${l}="${esc(S[k][i])}"`).join(' ');

const time = (iso, cls = '') => {
  const d = new Date(iso);
  return isNaN(d) ? '' : `<time datetime="${d.toISOString()}" data-rel${cls ? ` class="${cls}"` : ''}>${d.toISOString().slice(0, 10)}</time>`;
};
const host = (link) => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return ''; } };
const minutes = (txt) => Math.max(2, Math.round(String(txt).split(/\s+/).length / 200));
const traffic = (s) => {
  const m = /([\d.]+)\s*([KMB])?/i.exec(String(s || '').replace(/,/g, ''));
  if (!m) return 0;
  return Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[String(m[2] || '').toUpperCase()] || 1);
};

// ---------- pieces ----------
const ad = (slot) => (!ADS || !ADS.slots?.[slot]) ? '' :
  `<aside class="ad" aria-label="ad"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(ADS.client)}" data-ad-slot="${esc(ADS.slots[slot])}" data-ad-format="auto" data-full-width-responsive="true"></ins></aside>`;
const signature = (big = false) => `<a class="sig${big ? ' sig-big' : ''}" href="${u('about/')}" aria-label="RAHAMTALLAH" dir="ltr"><span class="sig-r">R</span><span class="sig-rest">AHAMTALLAH</span></a>`;

const COUNTRY = {
  SA: ['السعودية', 'Saudi Arabia', 'Arabie saoudite'], EG: ['مصر', 'Egypt', 'Égypte'], MA: ['المغرب', 'Morocco', 'Maroc'],
  AE: ['الإمارات', 'UAE', 'Émirats'], DZ: ['الجزائر', 'Algeria', 'Algérie'], US: ['أمريكا', 'United States', 'États-Unis'],
  FR: ['فرنسا', 'France', 'France'], GB: ['بريطانيا', 'United Kingdom', 'Royaume-Uni'], TN: ['تونس', 'Tunisia', 'Tunisie'], SD: ['السودان', 'Sudan', 'Soudan'],
};
const countryT = (g) => `<span class="t">${LANGS.map((l, i) => `<span lang="${l}">${esc((COUNTRY[g] || [g, g, g])[i])}</span>`).join('')}</span>`;

/** The signature piece: an equalizer — one column per country, height = search volume, topics stacked inside. */
function equalizer() {
  const geos = Object.keys(trends.google || {}).filter((g) => trends.google[g]?.length);
  if (!geos.length) return '';
  const totals = geos.map((g) => trends.google[g].reduce((s, t) => s + traffic(t.traffic), 0) || 1);
  const max = Math.log10(Math.max(...totals) + 10), min = Math.log10(Math.min(...totals) + 10);
  return `<div class="eq" role="list">${geos.map((g, i) => {
    const level = min === max ? 1 : 0.5 + 0.5 * (Math.log10(totals[i] + 10) - min) / (max - min);
    const list = trends.google[g].slice(0, 10);
    return `<div class="eq-col" role="listitem" style="--lvl:${level.toFixed(3)};--i:${i}">
  <ol class="eq-terms">${list.map((t, k) => `<li style="--k:${k}"><a href="${esc(t.news || `https://www.google.com/search?q=${encodeURIComponent(t.title)}`)}" target="_blank" rel="noopener nofollow" dir="auto" title="${esc(t.newsTitle || t.title)}">${esc(t.title)}</a></li>`).join('')}</ol>
  <div class="eq-base"><b>${countryT(g)}</b><small>${esc(list[0]?.traffic || '')}</small></div>
</div>`;
  }).join('')}</div>`;
}

const rankList = (items, render) => `<ol class="rank">${items.map((x) => `<li>${render(x)}</li>`).join('')}</ol>`;
const wikiBlock = (n = 6) => {
  const langs = Object.keys(trends.wiki || {}).filter((l) => trends.wiki[l]?.length);
  if (!langs.length) return '';
  return `<div class="seg" role="tablist">${langs.map((l, i) => `<button role="tab" aria-selected="${i === 0}" data-tab="wiki-${l}">${{ ar: 'العربية', en: 'English', fr: 'Français' }[l] || l}</button>`).join('')}</div>
${langs.map((l, i) => `<div id="wiki-${l}"${i ? ' hidden' : ''}>${rankList(trends.wiki[l].slice(0, n), (t) => `<a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="${l}" dir="auto">${esc(t.title)}</a><small>${Number(t.views || 0).toLocaleString('en')} ${T('views')}</small>`)}</div>`).join('')}`;
};
const hnBlock = (n = 6) => (trends.hn || []).length ? rankList(trends.hn.slice(0, n), (t) => `<a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="en" dir="ltr">${esc(t.title)}</a><small><a href="${esc(t.comments)}" target="_blank" rel="noopener nofollow">${t.score} ${T('points')}</a></small>`) : '';
const ghBlock = (n = 6) => (trends.github || []).length ? rankList(trends.github.slice(0, n), (t) => `<a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="en" dir="ltr">${esc(t.title)}</a><small dir="auto">★ ${Number(t.stars).toLocaleString('en')}${t.description ? ` — ${esc(clip(t.description, 90))}` : ''}</small>`) : '';

/** News as a real timeline, grouped by hour. */
function timeline(items, { thumbs = false, filter = false } = {}) {
  let lastKey = '';
  const out = [];
  for (const n of items) {
    const d = new Date(n.date);
    const key = d.toISOString().slice(0, 13);
    if (key !== lastKey) {
      out.push(`<li class="tl-mark" aria-hidden="true">${time(new Date(key + ':00:00Z').toISOString(), 'hour')}</li>`);
      lastKey = key;
    }
    out.push(`<li class="tl-item" data-lang="${esc(n.lang)}">${thumbs && n.image ? `<img src="${esc(n.image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}<div><span class="src">${esc(n.source)}<button class="tr-mini" data-tr-url="${esc(n.link)}" data-tr-from="${esc(n.lang)}" aria-label="${esc(S.translate[0])}"><svg viewBox="0 0 24 24"><path d="M4 5h9M8.5 3v2M6 5c0 4 2.5 7 6 8.5M11 5c-.5 3.5-3 7-7 9"/><path d="m12 21 4.5-10 4.5 10M13.5 18h6"/></svg></button></span><a href="${esc(n.link)}" target="_blank" rel="noopener nofollow" lang="${esc(n.lang)}" dir="auto">${esc(n.title)}</a>${thumbs && n.summary ? `<p dir="auto" lang="${esc(n.lang)}">${esc(clip(n.summary, 180))}</p>` : ''}</div></li>`);
  }
  return `<ol class="tl"${filter ? ' id="newsList"' : ''}>${out.join('')}</ol>`;
}

function homeNews() {
  // Arabic first on the home page, then the rest by time
  const all = news.items || [];
  const ar = all.filter((n) => n.lang === 'ar').slice(0, 6);
  const rest = all.filter((n) => n.lang !== 'ar').slice(0, 10);
  return [...ar, ...rest].sort((a, b) => b.date.localeCompare(a.date));
}

function appIcon(a, size = 64) {
  if (a.icon) return `<img class="ic" src="${u(a.icon)}" width="${size}" height="${size}" alt="" loading="lazy">`;
  return `<span class="ic mono" style="--h:${(a.name.charCodeAt(0) * 47) % 360}">${esc(a.name[0])}</span>`;
}
const appTile = (a) => `<a class="app" href="${u(`apps/${a.slug}/`)}">${appIcon(a)}<b>${esc(a.name)}</b><small>${TL(a.short)}</small></a>`;
const appsEmpty = () => `<div class="apps-empty"><svg viewBox="0 0 120 120" aria-hidden="true"><rect x="34" y="12" width="52" height="96" rx="12"/><circle cx="60" cy="94" r="4"/><path d="M48 44h24M48 56h16"/></svg><div><h3>${T('appsSoon')}</h3><p>${T('appsSoonSub')}</p></div></div>`;

const articleRow = (a) => `<li><a href="${u(`articles/${a.slug}/`)}"><span class="ar-t">${esc(a.title)}</span><span class="ar-m">${time(a.updated || a.date)}<span>${minutes(a.body)} ${T('minRead')}</span></span></a></li>`;

// ---------- portal pieces ----------
function breaking() {
  const items = (news.items || []).slice(0, 12);
  if (!items.length) return '';
  const row = items.map((n) => `<a href="${esc(n.link)}" target="_blank" rel="noopener nofollow" dir="auto" lang="${esc(n.lang)}">${esc(n.title)}</a>`).join('<i aria-hidden="true"></i>');
  return `<div class="breaking"><div class="wrap breaking-in"><span class="breaking-l">${T('now')}</span><div class="breaking-track"><div class="breaking-move">${row}<i aria-hidden="true"></i>${row}<i aria-hidden="true"></i></div></div></div></div>`;
}
function cover(a) {
  const h = parseInt(a.slug.replace(/\D/g, '').slice(-3) || '0', 10) % 360;
  return `<div class="cover" style="--h:${h}" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div>`;
}
const leadStory = (a) => `<a class="lead-story" href="${u(`articles/${a.slug}/`)}">${cover(a)}<div class="lead-txt"><span class="tag">${T('analysis')}</span><h1>${esc(a.title)}</h1><p>${esc(a.description)}</p><span class="meta">${time(a.updated || a.date)}<span>${minutes(a.body)} ${T('minRead')}</span></span></div></a>`;
const newsLead = (n) => `<a class="lead-story" href="${esc(n.link)}" target="_blank" rel="noopener nofollow"><img class="lead-img" src="${esc(n.image)}" alt="" referrerpolicy="no-referrer"><div class="lead-txt"><span class="tag">${esc(n.source)}</span><h1 dir="auto" lang="${esc(n.lang)}">${esc(n.title)}</h1><span class="meta">${time(n.date)}</span></div></a>`;
const newsCard = (n) => `<article class="ncard"><a href="${esc(n.link)}" target="_blank" rel="noopener nofollow"><div class="ncard-img"><img src="${esc(n.image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></div><span class="src">${esc(n.source)}</span><h3 dir="auto" lang="${esc(n.lang)}">${esc(n.title)}</h3></a><footer>${time(n.date)}<button class="tr-mini" data-tr-url="${esc(n.link)}" aria-label="${esc(S.translate[0])}"><svg viewBox="0 0 24 24"><path d="M4 5h9M8.5 3v2M6 5c0 4 2.5 7 6 8.5M11 5c-.5 3.5-3 7-7 9"/><path d="m12 21 4.5-10 4.5 10M13.5 18h6"/></svg></button></footer></article>`;

// ---------- translator ----------
const TR_DIR = path.join(ROOT, 'content', 'translations');
const RTL = new Set(['ar', 'ur', 'fa', 'he']);
const trLangs = (slug) => { try { return fs.readdirSync(path.join(TR_DIR, slug)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch { return []; } };
const LANG_LIST = (cfg.languages || []).filter((l) => l.code !== 'ar');
function translator() {
  const btn = (l) => `<button data-l="${esc(l.code)}" lang="${esc(l.code)}" dir="${RTL.has(l.code) ? 'rtl' : 'ltr'}">${esc(l.name)}</button>`;
  const ready = LANG_LIST.filter((l) => (cfg.translateLangs || []).includes(l.code));
  const others = LANG_LIST.filter((l) => !(cfg.translateLangs || []).includes(l.code));
  return `<div class="tr-pop" id="trPop" popover>
  <div class="tr-head"><h2>${T('translateTo')}</h2><button class="tr-x" popovertarget="trPop" popovertargetaction="hide" aria-label="${esc(S.close[0])}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
  <p class="tr-sub tr-ready-l">${T('instant')}</p>
  <div class="tr-grid tr-ready">${ready.map(btn).join('')}</div>
  <p class="tr-sub">${T('viaGoogle')}</p>
  <div class="tr-grid tr-other">${others.map(btn).join('')}</div>
  <p class="tr-status" aria-live="polite" ${LANGS.map((l, i) => `data-wait-${l}="${esc(S.translating[i])}" data-fail-${l}="${esc(S.trFailed[i])}"`).join(' ')}></p>
</div>`;
}

// ---------- layout ----------
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'inline-speculation-rules'${ADS ? ' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://fundingchoicesmessages.google.com https://*.google.com https://*.gstatic.com https://*.adtrafficquality.google' : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data:",
  "font-src 'self'",
  `connect-src 'self'${ADS ? ' https:' : ''}`,
  `frame-src ${ADS ? 'https:' : "'none'"}`,
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", 'upgrade-insecure-requests',
].join('; ');
const NAV = [['', 'home'], ['news/', 'news'], ['trends/', 'trends'], ['articles/', 'articles'], ['apps/', 'apps']];

function page({ path: p, title, description, body, type = 'website', jsonld = null, noindex = false, active = '', cls = '' }) {
  const fullTitle = title ? `${title} | ${cfg.name}` : `${cfg.name} | ${plain(cfg.tagline)}`;
  const desc = clip(description || plain(cfg.tagline), 200);
  const html = `<!doctype html>
<html lang="ar" dir="rtl" data-theme="system">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="color-scheme" content="light dark">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(desc)}">
${noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="canonical" href="${abs(p)}">
<meta property="og:type" content="${type}"><meta property="og:title" content="${esc(fullTitle)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${abs(p)}"><meta property="og:site_name" content="${esc(cfg.name)}"><meta property="og:locale" content="ar_AR"><meta property="og:image" content="${abs('assets/og.png')}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#120f24" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#f1f2f6" media="(prefers-color-scheme: light)">
<link rel="icon" href="${u('assets/logo.svg')}" type="image/svg+xml">
<link rel="manifest" href="${u('manifest.webmanifest')}">
<link rel="alternate" type="application/rss+xml" title="${esc(cfg.name)}" href="${u('feed.xml')}">
<link rel="preload" href="${u('assets/fonts/Cairo-arabic.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${u(`assets/fonts.css?v=${V}`)}">
<link rel="stylesheet" href="${u(`assets/style.css?v=${V}`)}">
<script src="${u(`assets/boot.js?v=${V}`)}"></script>
<script type="speculationrules">{"prerender":[{"where":{"href_matches":"${BASE}*"},"eagerness":"moderate"}]}</script>
${ADS ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(ADS.client)}" crossorigin="anonymous"></script>` : ''}
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body data-base="${BASE}" class="${cls}">
<a class="skip" href="#main">${T('home')}</a>
<div class="util"><div class="wrap util-in">
  <span class="util-date" data-today></span>
  <div class="tools">
    <a class="tool" href="${u('search/')}" aria-label="search"${active === 'search' ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/></svg></a>
    <button class="tool" id="langBtn" ${dataT('lang')} aria-label="${esc(S.lang[0])}"><span class="lang-cur">ع</span></button>
    <button class="tool" id="themeBtn" ${dataT('theme')} aria-label="${esc(S.theme[0])}"><svg viewBox="0 0 24 24" class="ic-sys"><circle cx="12" cy="12" r="8"/><path d="M12 4v16a8 8 0 0 0 0-16z" fill="currentColor"/></svg><svg viewBox="0 0 24 24" class="ic-light"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg><svg viewBox="0 0 24 24" class="ic-dark"><path d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"/></svg></button>
  </div>
</div></div>
<header class="mast"><div class="wrap mast-in">
  <a class="brand" href="${u()}" aria-label="${esc(cfg.name)}"><img src="${u('assets/logo.svg')}" width="52" height="52" alt=""><span class="brand-t"><b>${esc(cfg.name)}</b><small>${TL(cfg.tagline)}</small></span></a>
</div></header>
<nav class="sections" aria-label="main"><div class="wrap sections-in">${NAV.map(([h, k]) => `<a href="${u(h)}"${active === k ? ' aria-current="page"' : ''}>${T(k)}</a>`).join('')}</div></nav>
${breaking()}
<main id="main">
${body}
</main>
<footer class="foot">
  <div class="foot-in">
    ${signature(true)}
    <p class="foot-tag">${TL(cfg.tagline)}</p>
    <nav>${[['about/', 'about'], ['contact/', 'contact'], ['privacy/', 'privacy'], ['terms/', 'terms']].map(([h, k]) => `<a href="${u(h)}">${T(k)}</a>`).join('')}<a href="${u('feed.xml')}">RSS</a>${ADS ? `<a href="#" id="adChoices">${T('adPrivacy')}</a>` : ''}</nav>
    <p class="foot-meta">© ${new Date().getUTCFullYear()} ${esc(cfg.name)}. ${T('updated')} ${time(BUILD)}</p>
  </div>
</footer>
<div class="toast" id="toast" role="status" aria-live="polite">${T('copied')}</div>
${translator()}
<script src="${u(`assets/app.js?v=${V}`)}" defer></script>
</body>
</html>`;
  write(p.endsWith('/') || p === '' ? path.join(p, 'index.html') : p, html);
}
function write(rel, content) {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}
function copyDir(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}
const head = (k, href, more, sub = '') => `<header class="sh"><h2>${T(k)}</h2>${sub ? `<p>${T(sub)}</p>` : ''}${href ? `<a class="more" href="${u(href)}">${T(more)}</a>` : ''}</header>`;

// ---------- build ----------
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(ROOT, 'assets'), path.join(OUT, 'assets'));
copyDir(path.join(ROOT, 'public'), OUT);

const lead = articles[0];

// HOME — news portal: lead story + latest column, top stories with photos, trends, more news, analyses
const withImg = (news.items || []).filter((n) => n.image);
const topStories = [...withImg.filter((n) => n.lang === 'ar').slice(0, 4), ...withImg.filter((n) => n.lang !== 'ar')].slice(0, 8);
const usedTop = new Set(topStories.map((n) => n.id));
const moreNews = (news.items || []).filter((n) => !usedTop.has(n.id)).slice(0, 14);
page({
  path: '', active: 'home', cls: 'home', description: plain(cfg.tagline),
  jsonld: { '@context': 'https://schema.org', '@type': 'WebSite', name: cfg.name, url: abs(), inLanguage: ['ar', 'en', 'fr'], potentialAction: { '@type': 'SearchAction', target: `${abs('search/')}?q={q}`, 'query-input': 'required name=q' } },
  body: `<div class="wrap portal">
  <section class="front">
    ${lead ? leadStory(lead) : topStories[0] ? newsLead(topStories[0]) : ''}
    <aside class="latest">
      <h2 class="latest-h"><span class="live-dot" aria-hidden="true"></span>${T('latest')}</h2>
      <ol>${(news.items || []).slice(0, 9).map((n) => `<li><time datetime="${esc(n.date)}" data-rel class="clock">${esc(n.date.slice(11, 16))}</time><a href="${esc(n.link)}" target="_blank" rel="noopener nofollow" dir="auto" lang="${esc(n.lang)}">${esc(n.title)}</a></li>`).join('')}</ol>
      <a class="more" href="${u('news/')}">${T('allNews')}</a>
    </aside>
  </section>
  ${ad('home')}
  <section class="block">
    ${head('topTech', 'news/', 'allNews')}
    <div class="cards4">${topStories.slice(lead ? 0 : 1, lead ? 4 : 5).map(newsCard).join('')}</div>
  </section>
  <section class="block pulse-block">
    ${head('pulse', 'trends/', 'allTrends', 'pulseSub')}
    ${equalizer()}
  </section>
  <div class="cols">
    <section class="block">
      ${head('moreNews', 'news/', 'allNews')}
      <div class="cards2">${topStories.slice(lead ? 4 : 5, 8).map(newsCard).join('')}</div>
      ${timeline(moreNews, { thumbs: true })}
    </section>
    <aside class="side">
      <section class="panel">${head('mostRead')}${wikiBlock(6)}</section>
      <section class="panel">${head('devTalk')}${hnBlock(6)}</section>
    </aside>
  </div>
  ${articles.length > 1 ? `<section class="block">${head('analysis', 'articles/', 'allArticles')}<ol class="arts">${articles.slice(1, 7).map(articleRow).join('')}</ol></section>` : ''}
  <section class="block">${head('apps', apps.length ? 'apps/' : '', 'allApps')}${apps.length ? `<div class="apps">${apps.slice(0, 8).map(appTile).join('')}</div>` : appsEmpty()}</section>
</div>`,
});

// NEWS
page({
  path: 'news/', title: S.news[0], active: 'news', description: 'آخر أخبار التقنية من أهم المصادر العربية والعالمية، محدّثة كل ثلاث ساعات.',
  body: `<div class="page"><header class="ph"><h1>${T('news')}</h1><p>${T('newsSub')}</p></header>
<div class="seg" data-filter="news"><button aria-pressed="true" data-v="all">${T('allLangs')}</button><button aria-pressed="false" data-v="ar">العربية</button><button aria-pressed="false" data-v="en">English</button><button aria-pressed="false" data-v="fr">Français</button></div>
${timeline(news.items || [], { thumbs: true, filter: true })}${ad('list')}</div>`,
});

// TRENDS
page({
  path: 'trends/', title: S.trends[0], active: 'trends', description: 'أكثر ما يبحث عنه الناس اليوم في الدول العربية والعالم، والأكثر قراءة، وما يتحدث عنه المطورون.',
  body: `<section class="pulse pulse-page"><div class="pulse-head"><h1>${T('pulse')}</h1><p class="pulse-date" data-today></p><p class="pulse-sub">${T('pulseSub')}</p></div>${equalizer()}</section>
<div class="page wide"><div class="panels">
<section class="panel">${head('mostRead')}${wikiBlock(12)}</section>
<section class="panel">${head('devTalk')}${hnBlock(12)}</section>
<section class="panel">${head('newRepos')}${ghBlock(10)}</section>
</div>${ad('list')}</div>`,
});

// ARTICLES
page({
  path: 'articles/', title: S.articles[0], active: 'articles', description: 'مقالات تحليلية يومية عن التقنية والتطبيقات والمواضيع الرائجة.',
  body: `<div class="page"><header class="ph"><h1>${T('articles')}</h1></header>${articles.length ? `<ol class="arts big">${articles.map(articleRow).join('')}</ol>` : `<p class="empty">${T('noArticles')}</p>`}</div>`,
});
for (const a of articles) {
  const related = articles.filter((x) => x.slug !== a.slug).sort((x, y) => (y.tags || []).filter((t) => a.tags?.includes(t)).length - (x.tags || []).filter((t) => a.tags?.includes(t)).length).slice(0, 3);
  page({
    path: `articles/${a.slug}/`, title: a.title, description: a.description, type: 'article', active: 'articles', cls: 'reading',
    jsonld: { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: a.title, description: a.description, datePublished: a.date, dateModified: a.updated || a.date, inLanguage: 'ar', author: { '@type': 'Organization', name: cfg.name }, publisher: { '@type': 'Organization', name: cfg.name, logo: { '@type': 'ImageObject', url: abs('assets/logo.svg') } }, mainEntityOfPage: abs(`articles/${a.slug}/`) },
    body: `<div class="progress" aria-hidden="true"></div>
<article class="post" data-slug="${esc(a.slug)}" data-tr-langs="${esc(trLangs(a.slug).join(','))}">
  <header class="post-h">
    <h1>${esc(a.title)}</h1>
    <p class="post-d">${esc(a.description)}</p>
    <p class="post-m">${time(a.updated || a.date)}<span>${minutes(a.body)} ${T('minRead')}</span><button class="pillbtn" data-tr-article><svg viewBox="0 0 24 24"><path d="M4 5h9M8.5 3v2M6 5c0 4 2.5 7 6 8.5M11 5c-.5 3.5-3 7-7 9"/><path d="m12 21 4.5-10 4.5 10M13.5 18h6"/></svg>${T('translate')}</button><button class="pillbtn ghost" data-share>${T('share')}</button></p>
  </header>
  <p class="tr-bar" hidden><span class="tr-now">${T('translatedTo')} <b class="tr-name"></b></span><button class="linkish" data-tr-original>${T('showOriginal')}</button></p>
  <p class="ai-note">${T('aiNote')}</p>
  <div class="prose">${md(a.body)}</div>
  ${(a.tags || []).length ? `<ul class="tags">${a.tags.map((t) => `<li><a href="${u(`search/?q=${encodeURIComponent(t)}`)}">${esc(t)}</a></li>`).join('')}</ul>` : ''}
  ${ad('article')}
  ${a.sources?.length ? `<section class="sources"><h2>${T('sources')}</h2><ol>${a.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(s.title || host(s.url))}</a><small>${esc(host(s.url))}</small></li>`).join('')}</ol></section>` : ''}
</article>
${related.length ? `<section class="archive narrow">${head('related')}<ol class="arts">${related.map(articleRow).join('')}</ol></section>` : ''}`,
  });
}

// APPS
page({
  path: 'apps/', title: S.apps[0], active: 'apps', description: 'تطبيقات أندرويد بتصميم أنيق وخصوصية واضحة، بالعربية والإنجليزية والفرنسية.',
  body: `<div class="page wide"><header class="ph"><h1>${T('apps')}</h1></header>${apps.length ? `<div class="apps">${apps.map(appTile).join('')}</div>` : appsEmpty()}${ad('list')}</div>`,
});
for (const a of apps) {
  const desc = plain(a.short);
  page({
    path: `apps/${a.slug}/`, title: a.name, description: desc, active: 'apps', type: 'product',
    jsonld: { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: a.name, operatingSystem: 'Android', applicationCategory: a.category || 'UtilitiesApplication', softwareVersion: a.version, description: desc, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, ...(a.icon ? { image: abs(a.icon) } : {}) },
    body: `<div class="page app-page">
  <header class="app-h">${appIcon(a, 112)}<div><h1>${esc(a.name)}</h1><p>${TL(a.short)}</p><small>${T('version')} ${esc(a.version || '')}</small></div></header>
  <div class="actions">
    ${a.play ? `<a class="btn" href="${esc(a.play)}" target="_blank" rel="noopener">${T('getPlay')}</a>` : ''}
    ${a.apk ? `<a class="btn${a.play ? ' ghost' : ''}" href="${esc(a.apk)}" rel="nofollow">${T('download')}</a>` : ''}
    ${a.privacy ? `<a class="btn ghost" href="${u(`apps/${a.slug}/privacy-policy.html`)}">${T('appPrivacy')}</a>` : ''}
  </div>
  ${a.apk ? `<p class="fine">${T('safeDl')}</p>` : ''}
  <div class="prose">${LANGS.filter((l) => a.description?.[l]).length > 1 ? `<div class="t">${LANGS.map((l) => `<div lang="${l}">${md(a.description[l] || a.description.ar || '')}</div>`).join('')}</div>` : md(plain(a.description))}</div>
  ${ad('article')}
</div>`,
  });
}

// TRANSLATIONS → dist/articles/<slug>/t/<lang>.json (rendered HTML, fetched on click)
for (const a of articles) {
  for (const l of trLangs(a.slug)) {
    const t = readJson(path.join(TR_DIR, a.slug, `${l}.json`), null);
    if (t) write(`articles/${a.slug}/t/${l}.json`, JSON.stringify({ lang: l, dir: RTL.has(l) ? 'rtl' : 'ltr', title: t.title, description: t.description, html: md(t.body) }));
  }
}

// SEARCH
page({
  path: 'search/', title: S.search[0], active: 'search', description: S.searchPh[0],
  body: `<div class="page"><header class="ph"><h1>${T('search')}</h1></header><form class="search" role="search" action="${u('search/')}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/></svg><input type="search" name="q" id="q" autocomplete="off" enterkeyhint="search" ${LANGS.map((l, i) => `data-ph-${l}="${esc(S.searchPh[i])}"`).join(' ')} placeholder="${esc(S.searchPh[0])}" aria-label="${esc(S.search[0])}"></form><ol class="results" id="results" ${LANGS.map((l, i) => `data-empty-${l}="${esc(S.noResults[i])}"`).join(' ')}></ol></div>`,
});
write('search.json', JSON.stringify([
  ...apps.map((a) => ({ t: a.name, d: plain(a.short), u: u(`apps/${a.slug}/`), k: 'app' })),
  ...articles.map((a) => ({ t: a.title, d: a.description, u: u(`articles/${a.slug}/`), k: 'article' })),
  ...(news.items || []).slice(0, 160).map((n) => ({ t: n.title, d: n.source, u: n.link, k: 'news' })),
]));

// STATIC PAGES
const pagesSrc = readJson(path.join(ROOT, 'content', 'pages.json'), {});
for (const [slug, pg] of Object.entries(pagesSrc)) {
  const fill = (s) => String(s)
    .replaceAll('{{name}}', cfg.name).replaceAll('{{repo}}', cfg.repo)
    .replaceAll('{{email}}', cfg.contactEmail || '—').replaceAll('{{whatsapp}}', cfg.contactWhatsapp || '—')
    .replaceAll('{{date}}', BUILD.slice(0, 10));
  const blocks = LANGS.map((l) => `<div lang="${l}">${md(fill(pg[l] || ''))}${ADS && pg[`ads_${l}`] ? md(fill(pg[`ads_${l}`])) : ''}</div>`).join('');
  page({ path: `${slug}/`, title: pg.title.ar, description: pg.description || pg.title.ar, body: `<div class="page"><header class="ph"><h1>${TL(pg.title)}</h1></header>${slug === 'about' ? `<div class="about-sig">${signature(true)}</div>` : ''}<div class="prose t">${blocks}</div></div>` });
}

// 404, feeds, sitemap…
page({ path: '404.html', title: '404', noindex: true, body: `<div class="page lost"><p class="lost-n" aria-hidden="true">404</p><h1>${T('notFound')}</h1><a class="btn" href="${u()}">${T('backHome')}</a></div>` });
write('feed.xml', `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${esc(cfg.name)}</title><link>${abs()}</link><description>${esc(plain(cfg.tagline))}</description><language>ar</language><lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${articles.slice(0, 30).map((a) => `<item><title>${esc(a.title)}</title><link>${abs(`articles/${a.slug}/`)}</link><guid>${abs(`articles/${a.slug}/`)}</guid><pubDate>${new Date(a.updated || a.date).toUTCString()}</pubDate><description>${esc(a.description)}</description></item>`).join('\n')}
</channel></rss>`);
const urls = ['', 'news/', 'trends/', 'articles/', 'apps/', ...Object.keys(pagesSrc).map((s) => `${s}/`), ...apps.map((a) => `apps/${a.slug}/`), ...articles.map((a) => `articles/${a.slug}/`)];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((p) => `<url><loc>${abs(p)}</loc><lastmod>${BUILD.slice(0, 10)}</lastmod></url>`).join('')}</urlset>`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${abs('sitemap.xml')}\n`);
if (ADS) write('ads.txt', `google.com, ${ADS.client.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);
write('manifest.webmanifest', JSON.stringify({ name: cfg.name, short_name: cfg.name, description: plain(cfg.tagline), start_url: u(), scope: u(), display: 'standalone', background_color: '#120f24', theme_color: '#3b2ef0', lang: 'ar', dir: 'rtl', icons: [{ src: u('assets/logo.svg'), sizes: 'any', type: 'image/svg+xml', purpose: 'any' }] }));
if (cfg.domain) write('CNAME', cfg.domain + '\n');
write('.nojekyll', '');
console.log(`Built ${BASE_URL}: ${apps.length} apps, ${articles.length} articles, ${(news.items || []).length} news, ${Object.keys(trends.google || {}).length} trend regions.`);
