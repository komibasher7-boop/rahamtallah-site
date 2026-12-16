// Static site generator → dist/. Zero dependencies.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, config, readJson, esc, md, listArticles, clip, safeUrl } from './lib.mjs';

const cfg = config();
const OUT = path.join(ROOT, 'dist');
const BASE_URL = (cfg.domain ? `https://${cfg.domain}` : cfg.baseUrl).replace(/\/$/, '');
const BASE = new URL(BASE_URL + '/').pathname; // "/" or "/rahamtallah-site/"
const u = (p = '') => BASE + String(p).replace(/^\//, '');
const abs = (p = '') => BASE_URL + '/' + String(p).replace(/^\//, '');
const ADS = cfg.adsense?.client?.startsWith('ca-pub-') ? cfg.adsense : null;
const BUILD = new Date().toISOString();

const news = readJson(path.join(DATA, 'news.json'), { items: [] });
const trends = readJson(path.join(DATA, 'trends.json'), { google: {}, wiki: {}, hn: [], github: [] });
const apps = readJson(path.join(DATA, 'apps.json'), { apps: [] }).apps.filter((a) => a.visible);
const articles = listArticles();

// ---------- i18n (Arabic first, English + French in the page; CSS shows the chosen language) ----------
const S = {
  home: ['الرئيسية', 'Home', 'Accueil'],
  apps: ['التطبيقات', 'Apps', 'Applications'],
  news: ['أخبار التقنية', 'Tech news', 'Actu tech'],
  trends: ['الرائج اليوم', 'Trending today', 'Tendances du jour'],
  articles: ['المقالات', 'Articles', 'Articles'],
  search: ['بحث', 'Search', 'Recherche'],
  searchPh: ['ابحث في التطبيقات والأخبار والمقالات…', 'Search apps, news and articles…', 'Rechercher apps, actus et articles…'],
  about: ['من نحن', 'About', 'À propos'],
  contact: ['تواصل معنا', 'Contact', 'Contact'],
  privacy: ['سياسة الخصوصية', 'Privacy policy', 'Confidentialité'],
  terms: ['شروط الاستخدام', 'Terms of use', 'Conditions d’utilisation'],
  theme: ['المظهر', 'Theme', 'Thème'],
  lang: ['اللغة', 'Language', 'Langue'],
  today: ['اليوم', 'Today', 'Aujourd’hui'],
  readMore: ['اقرأ المقال', 'Read article', 'Lire l’article'],
  allApps: ['كل التطبيقات', 'All apps', 'Toutes les apps'],
  allNews: ['كل الأخبار', 'All news', 'Toutes les actus'],
  allTrends: ['كل الرائج', 'All trends', 'Toutes les tendances'],
  allArticles: ['كل المقالات', 'All articles', 'Tous les articles'],
  download: ['تحميل التطبيق', 'Download app', 'Télécharger'],
  getPlay: ['على Google Play', 'On Google Play', 'Sur Google Play'],
  version: ['الإصدار', 'Version', 'Version'],
  appPrivacy: ['خصوصية التطبيق', 'App privacy', 'Confidentialité de l’app'],
  searchTrends: ['عمليات البحث الرائجة', 'Trending searches', 'Recherches tendance'],
  mostRead: ['الأكثر قراءة في ويكيبيديا', 'Most read on Wikipedia', 'Les plus lus sur Wikipédia'],
  devTalk: ['حديث المطورين', 'Developers are talking about', 'Ce dont parlent les développeurs'],
  newRepos: ['مشاريع برمجية صاعدة', 'Rising open-source projects', 'Projets open source en vogue'],
  aiNote: ['أُعدّ هذا المقال بمساعدة الذكاء الاصطناعي وراجعته قواعد تحريرية تمنع اختلاق المعلومات. تحقّق دائماً من المصادر.', 'This article was prepared with the help of AI under editorial rules that forbid made-up facts. Always check the sources.', 'Cet article a été préparé avec l’aide de l’IA selon des règles éditoriales qui interdisent toute invention. Vérifiez toujours les sources.'],
  sources: ['المصادر', 'Sources', 'Sources'],
  share: ['مشاركة', 'Share', 'Partager'],
  copied: ['تم نسخ الرابط', 'Link copied', 'Lien copié'],
  updated: ['آخر تحديث', 'Last update', 'Mise à jour'],
  noApps: ['قريباً… تطبيقات جديدة في الطريق.', 'New apps are on the way.', 'De nouvelles apps arrivent.'],
  noArticles: ['أول مقال يصل قريباً.', 'The first article is coming soon.', 'Le premier article arrive bientôt.'],
  noResults: ['لا توجد نتائج', 'No results', 'Aucun résultat'],
  allLangs: ['كل اللغات', 'All languages', 'Toutes les langues'],
  views: ['مشاهدة', 'views', 'vues'],
  stars: ['نجمة', 'stars', 'étoiles'],
  notFound: ['الصفحة غير موجودة', 'Page not found', 'Page introuvable'],
  backHome: ['العودة للرئيسية', 'Back home', 'Retour à l’accueil'],
  related: ['اقرأ أيضاً', 'Read also', 'À lire aussi'],
  adPrivacy: ['خيارات الإعلانات والخصوصية', 'Ad & privacy choices', 'Choix publicité et confidentialité'],
  safeDl: ['ملف موقّع من المطوّر، يُحمَّل مباشرة من GitHub.', 'Signed by the developer, downloaded straight from GitHub.', 'Signé par le développeur, téléchargé depuis GitHub.'],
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

const fmtDate = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return `<time datetime="${d.toISOString()}" data-rel>${d.toISOString().slice(0, 10)}</time>`;
};
const host = (link) => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return ''; } };

// ---------- pieces ----------
function ad(slot) {
  if (!ADS || !ADS.slots?.[slot]) return '';
  return `<div class="ad"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(ADS.client)}" data-ad-slot="${esc(ADS.slots[slot])}" data-ad-format="auto" data-full-width-responsive="true"></ins></div>`;
}
const designed = () => `<a class="sig" href="${u('about/')}" aria-label="RAHAMTALLAH"><span class="sig-r">R</span><span class="sig-rest">AHAMTALLAH</span></a>`;

function appIcon(a, size = 56) {
  if (a.icon) return `<img class="app-ic" src="${u(a.icon)}" width="${size}" height="${size}" alt="" loading="lazy">`;
  return `<span class="app-ic mono" style="--h:${(a.name.charCodeAt(0) * 47) % 360}">${esc(a.name[0])}</span>`;
}
const appCard = (a) => `<a class="app" href="${u(`apps/${a.slug}/`)}">${appIcon(a)}<span class="app-tx"><b>${esc(a.name)}</b><small>${TL(a.short)}</small></span></a>`;

function newsItem(n, withImg = false) {
  return `<li class="news" data-lang="${esc(n.lang)}">${withImg && n.image ? `<img src="${esc(n.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<div><a href="${esc(n.link)}" target="_blank" rel="noopener nofollow" lang="${esc(n.lang)}" dir="auto">${esc(n.title)}</a><span class="meta"><span class="src">${esc(n.source)}</span> · ${fmtDate(n.date)}</span></div></li>`;
}

const articleCard = (a, big = false) => `<article class="card${big ? ' big' : ''}"><a href="${u(`articles/${a.slug}/`)}"><span class="kicker">${esc(a.tags?.[0] || '')}</span><h3>${esc(a.title)}</h3>${big ? `<p>${esc(a.description)}</p>` : ''}<span class="meta">${fmtDate(a.updated || a.date)}</span></a></article>`;

const GEO = { SA: '🇸🇦', EG: '🇪🇬', MA: '🇲🇦', AE: '🇦🇪', DZ: '🇩🇿', US: '🇺🇸', FR: '🇫🇷', GB: '🇬🇧', TN: '🇹🇳', SD: '🇸🇩' };
function trendsBlock(limit = 8) {
  const geos = Object.keys(trends.google || {}).filter((g) => trends.google[g]?.length);
  if (!geos.length) return '';
  return `<div class="tabs" role="tablist">${geos.map((g, i) => `<button role="tab" aria-selected="${i === 0}" data-tab="geo-${g}">${GEO[g] || ''} ${g}</button>`).join('')}</div>
${geos.map((g, i) => `<ol class="trend-list" id="geo-${g}"${i ? ' hidden' : ''}>${trends.google[g].slice(0, limit).map((t, k) => `<li><span class="rank">${k + 1}</span><a href="https://www.google.com/search?q=${encodeURIComponent(t.title)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(t.title)}</a>${t.traffic ? `<span class="traffic">${esc(t.traffic)}</span>` : ''}${t.news ? `<a class="why" href="${esc(t.news)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(t.newsTitle || host(t.news))}</a>` : ''}</li>`).join('')}</ol>`).join('')}`;
}
function wikiBlock(limit = 6) {
  const langs = Object.keys(trends.wiki || {}).filter((l) => trends.wiki[l]?.length);
  if (!langs.length) return '';
  return `<div class="tabs" role="tablist">${langs.map((l, i) => `<button role="tab" aria-selected="${i === 0}" data-tab="wiki-${l}">${l.toUpperCase()}</button>`).join('')}</div>
${langs.map((l, i) => `<ol class="trend-list" id="wiki-${l}"${i ? ' hidden' : ''}>${trends.wiki[l].slice(0, limit).map((t, k) => `<li><span class="rank">${k + 1}</span><a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="${l}" dir="auto">${esc(t.title)}</a><span class="traffic">${Number(t.views || 0).toLocaleString('en')} ${T('views')}</span></li>`).join('')}</ol>`).join('')}`;
}
const hnBlock = (limit = 6) => (trends.hn || []).length ? `<ol class="trend-list">${trends.hn.slice(0, limit).map((t, k) => `<li><span class="rank">${k + 1}</span><a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="en" dir="ltr">${esc(t.title)}</a><a class="traffic" href="${esc(t.comments)}" target="_blank" rel="noopener nofollow">▲ ${t.score}</a></li>`).join('')}</ol>` : '';
const ghBlock = (limit = 6) => (trends.github || []).length ? `<ol class="trend-list">${trends.github.slice(0, limit).map((t, k) => `<li><span class="rank">${k + 1}</span><a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="en" dir="ltr">${esc(t.title)}</a><span class="traffic">★ ${Number(t.stars).toLocaleString('en')}</span>${t.description ? `<span class="why" dir="auto">${esc(t.description)}</span>` : ''}</li>`).join('')}</ol>` : '';

function ticker() {
  const words = [...new Set(Object.values(trends.google || {}).flat().map((t) => t.title))].slice(0, 30);
  if (!words.length) return '';
  const row = words.map((w) => `<a href="https://www.google.com/search?q=${encodeURIComponent(w)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(w)}</a>`).join('<i>•</i>');
  return `<div class="ticker" aria-label="trending"><span class="ticker-lbl">${T('trends')}</span><div class="ticker-track"><div class="ticker-move">${row}<i>•</i>${row}</div></div></div>`;
}

// ---------- layout ----------
const CSP = [
  "default-src 'self'",
  `script-src 'self'${ADS ? ' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://fundingchoicesmessages.google.com https://*.google.com https://*.gstatic.com https://*.adtrafficquality.google' : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data:",
  "font-src 'self'",
  `connect-src 'self'${ADS ? ' https:' : ''}`,
  `frame-src ${ADS ? 'https:' : "'none'"}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ');

function page({ path: p, title, description, body, type = 'website', jsonld = null, image = '', noindex = false, active = '' }) {
  const fullTitle = title ? `${title} | ${cfg.name}` : `${cfg.name} — ${plain(cfg.tagline)}`;
  const desc = clip(description || plain(cfg.tagline), 200);
  const nav = [['', 'home'], ['apps/', 'apps'], ['news/', 'news'], ['trends/', 'trends'], ['articles/', 'articles']];
  const html = `<!doctype html>
<html lang="ar" dir="rtl" data-theme="system">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(desc)}">
${noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="canonical" href="${abs(p)}">
<meta property="og:type" content="${type}"><meta property="og:title" content="${esc(fullTitle)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${abs(p)}"><meta property="og:site_name" content="${esc(cfg.name)}"><meta property="og:locale" content="ar_AR">
${image ? `<meta property="og:image" content="${esc(image)}">` : `<meta property="og:image" content="${abs('assets/og.png')}">`}
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0b0d12" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#f5f2ea" media="(prefers-color-scheme: light)">
<link rel="icon" href="${u('assets/logo.svg')}" type="image/svg+xml">
<link rel="manifest" href="${u('manifest.webmanifest')}">
<link rel="alternate" type="application/rss+xml" title="${esc(cfg.name)}" href="${u('feed.xml')}">
<link rel="preload" href="${u('assets/fonts/IBMPlexSansArabic-400-arabic.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${u('assets/fonts.css')}">
<link rel="stylesheet" href="${u(`assets/style.css?v=${BUILD.slice(0, 13)}`)}">
<script src="${u('assets/boot.js')}"></script>
${ADS ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(ADS.client)}" crossorigin="anonymous"></script>` : ''}
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body data-base="${BASE}">
<a class="skip" href="#main">↓</a>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="${u()}" aria-label="${esc(cfg.name)}"><img src="${u('assets/logo.svg')}" width="34" height="34" alt=""><span class="brand-tx"><b>${esc(cfg.name)}</b><small>${TL(cfg.tagline)}</small></span></a>
    <nav class="nav" aria-label="main">${nav.map(([h, k]) => `<a href="${u(h)}"${active === k ? ' aria-current="page"' : ''}>${T(k)}</a>`).join('')}</nav>
    <div class="tools">
      <a class="icon-btn" href="${u('search/')}" aria-label="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></a>
      <button class="icon-btn" id="langBtn" aria-label="language"><span class="lang-cur">ع</span></button>
      <button class="icon-btn" id="themeBtn" aria-label="theme"><svg viewBox="0 0 24 24" class="ic-sys"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg><svg viewBox="0 0 24 24" class="ic-light"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg><svg viewBox="0 0 24 24" class="ic-dark"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg></button>
    </div>
  </div>
  <nav class="nav-m" aria-label="mobile">${nav.map(([h, k]) => `<a href="${u(h)}"${active === k ? ' aria-current="page"' : ''}>${T(k)}</a>`).join('')}</nav>
</header>
<main id="main">
${body}
</main>
<footer class="foot">
  <div class="wrap foot-in">
    <div>${designed()}<p class="muted">${TL(cfg.tagline)}</p></div>
    <nav>${[['about/', 'about'], ['contact/', 'contact'], ['privacy/', 'privacy'], ['terms/', 'terms']].map(([h, k]) => `<a href="${u(h)}">${T(k)}</a>`).join('')}<a href="${u('feed.xml')}">RSS</a>${ADS ? `<a href="#" id="adChoices">${T('adPrivacy')}</a>` : ''}</nav>
    <p class="muted small">© ${new Date().getUTCFullYear()} ${esc(cfg.name)} · ${T('updated')}: ${fmtDate(BUILD)}</p>
  </div>
</footer>
<div class="toast" id="toast" role="status" aria-live="polite">${T('copied')}</div>
<script src="${u(`assets/app.js?v=${BUILD.slice(0, 13)}`)}" defer></script>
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
const section = (k, href, inner, extra = '') => `<section class="sec ${extra}"><div class="sec-h"><h2>${T(k)}</h2>${href ? `<a class="more" href="${u(href)}">${T(href.startsWith('apps') ? 'allApps' : href.startsWith('news') ? 'allNews' : href.startsWith('trends') ? 'allTrends' : 'allArticles')} ←</a>` : ''}</div>${inner}</section>`;

// ---------- build ----------
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(ROOT, 'assets'), path.join(OUT, 'assets'));
copyDir(path.join(ROOT, 'public'), OUT);

const latest = articles[0];
const newsSorted = news.items || [];

// Home: left = apps + tech news + articles, side = trending today
page({
  path: '',
  description: plain(cfg.tagline),
  active: 'home',
  jsonld: { '@context': 'https://schema.org', '@type': 'WebSite', name: cfg.name, url: abs(), inLanguage: ['ar', 'en', 'fr'], potentialAction: { '@type': 'SearchAction', target: `${abs('search/')}?q={q}`, 'query-input': 'required name=q' } },
  body: `${ticker()}
<div class="wrap">
  <section class="hero">
    <div class="hero-date"><span>${T('today')}</span><b data-today></b></div>
    ${latest ? articleCard(latest, true) : `<div class="card big empty"><h3>${TL(cfg.tagline)}</h3><p>${T('noArticles')}</p></div>`}
    <div class="hero-side">${articles.slice(1, 4).map((a) => articleCard(a)).join('')}</div>
  </section>
  ${ad('home')}
  <div class="split">
    <div class="col-main">
      ${section('apps', 'apps/', apps.length ? `<div class="apps-row">${apps.slice(0, 8).map(appCard).join('')}</div>` : `<p class="muted">${T('noApps')}</p>`)}
      ${section('news', 'news/', `<ul class="news-list">${newsSorted.slice(0, 14).map((n) => newsItem(n, true)).join('')}</ul>`)}
      ${articles.length > 4 ? section('articles', 'articles/', `<div class="cards">${articles.slice(4, 10).map((a) => articleCard(a)).join('')}</div>`) : ''}
    </div>
    <aside class="col-side">
      ${section('trends', 'trends/', `<h3 class="sub">${T('searchTrends')}</h3>${trendsBlock(10)}<h3 class="sub">${T('mostRead')}</h3>${wikiBlock(6)}<h3 class="sub">${T('devTalk')}</h3>${hnBlock(5)}`, 'side-box')}
    </aside>
  </div>
</div>`,
});

// Apps
page({
  path: 'apps/', title: S.apps[0], active: 'apps', description: 'تطبيقات أندرويد بتصميم أنيق وخصوصية واضحة، بالعربية والإنجليزية والفرنسية.',
  body: `<div class="wrap"><h1 class="page-h">${T('apps')}</h1>${apps.length ? `<div class="apps-grid">${apps.map(appCard).join('')}</div>` : `<p class="muted">${T('noApps')}</p>`}${ad('list')}</div>`,
});
for (const a of apps) {
  const desc = plain(a.short);
  page({
    path: `apps/${a.slug}/`, title: a.name, description: desc, active: 'apps', type: 'product',
    image: a.icon ? abs(a.icon) : '',
    jsonld: { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: a.name, operatingSystem: 'Android', applicationCategory: a.category || 'UtilitiesApplication', softwareVersion: a.version, description: desc, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, ...(a.icon ? { image: abs(a.icon) } : {}) },
    body: `<div class="wrap narrow app-page">
  <div class="app-head">${appIcon(a, 96)}<div><h1>${esc(a.name)}</h1><p class="lead">${TL(a.short)}</p><p class="muted small">${T('version')} ${esc(a.version || '')}${a.updated ? ` · ${fmtDate(a.updated)}` : ''}</p></div></div>
  <div class="app-actions">
    ${a.play ? `<a class="btn" href="${esc(a.play)}" target="_blank" rel="noopener">${T('getPlay')}</a>` : ''}
    ${a.apk ? `<a class="btn ${a.play ? 'ghost' : ''}" href="${esc(a.apk)}" rel="nofollow">${T('download')} (APK)</a>` : ''}
    ${a.privacy ? `<a class="btn ghost" href="${u(`apps/${a.slug}/privacy-policy.html`)}">${T('appPrivacy')}</a>` : ''}
  </div>
  ${a.apk ? `<p class="muted small">${T('safeDl')}</p>` : ''}
  ${(a.screens || []).length ? `<div class="shots">${a.screens.map((s) => `<img src="${u(s)}" alt="" loading="lazy">`).join('')}</div>` : ''}
  <div class="prose">${LANGS.filter((l) => a.description?.[l]).length > 1 ? `<div class="t">${LANGS.map((l) => `<div lang="${l}">${md(a.description[l] || a.description.ar || '')}</div>`).join('')}</div>` : md(plain(a.description))}</div>
  ${ad('article')}
</div>`,
  });
}

// News
const langChips = `<div class="chips" data-filter="news"><button aria-pressed="true" data-v="all">${T('allLangs')}</button><button aria-pressed="false" data-v="ar">العربية</button><button aria-pressed="false" data-v="en">English</button><button aria-pressed="false" data-v="fr">Français</button></div>`;
page({
  path: 'news/', title: S.news[0], active: 'news', description: 'آخر أخبار التقنية من أهم المصادر العربية والعالمية، محدثة كل ثلاث ساعات.',
  body: `<div class="wrap"><h1 class="page-h">${T('news')}</h1>${langChips}<ul class="news-list wide" id="newsList">${newsSorted.map((n) => newsItem(n, true)).join('')}</ul>${ad('list')}</div>`,
});

// Trends
page({
  path: 'trends/', title: S.trends[0], active: 'trends', description: 'أكثر ما يبحث عنه الناس اليوم في الدول العربية والعالم، والأكثر قراءة، وما يتحدث عنه المطورون.',
  body: `<div class="wrap"><h1 class="page-h">${T('trends')}</h1><div class="trend-grid">
<section class="sec side-box"><h2 class="sub">${T('searchTrends')}</h2>${trendsBlock(15)}</section>
<section class="sec side-box"><h2 class="sub">${T('mostRead')}</h2>${wikiBlock(12)}</section>
<section class="sec side-box"><h2 class="sub">${T('devTalk')}</h2>${hnBlock(12)}</section>
<section class="sec side-box"><h2 class="sub">${T('newRepos')}</h2>${ghBlock(10)}</section>
</div>${ad('list')}</div>`,
});

// Articles
page({
  path: 'articles/', title: S.articles[0], active: 'articles', description: 'مقالات تحليلية يومية عن التقنية والتطبيقات والمواضيع الرائجة.',
  body: `<div class="wrap"><h1 class="page-h">${T('articles')}</h1>${articles.length ? `<div class="cards">${articles.map((a) => articleCard(a, true)).join('')}</div>` : `<p class="muted">${T('noArticles')}</p>`}</div>`,
});
for (const a of articles) {
  const related = articles.filter((x) => x.slug !== a.slug && x.tags?.some((t) => a.tags?.includes(t))).concat(articles.filter((x) => x.slug !== a.slug)).filter((x, i, arr) => arr.indexOf(x) === i).slice(0, 3);
  page({
    path: `articles/${a.slug}/`, title: a.title, description: a.description, type: 'article', active: 'articles',
    jsonld: { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: a.title, description: a.description, datePublished: a.date, dateModified: a.updated || a.date, inLanguage: 'ar', author: { '@type': 'Organization', name: cfg.name }, publisher: { '@type': 'Organization', name: cfg.name, logo: { '@type': 'ImageObject', url: abs('assets/logo.svg') } }, mainEntityOfPage: abs(`articles/${a.slug}/`) },
    body: `<article class="wrap narrow post">
  <p class="kicker">${(a.tags || []).map(esc).join(' · ')}</p>
  <h1>${esc(a.title)}</h1>
  <p class="lead">${esc(a.description)}</p>
  <p class="meta">${fmtDate(a.updated || a.date)} · <button class="link" data-share>${T('share')}</button></p>
  <p class="ai-note">${T('aiNote')}</p>
  <div class="prose">${md(a.body)}</div>
  ${ad('article')}
  ${a.sources?.length ? `<section class="sources"><h2>${T('sources')}</h2><ol>${a.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(s.title || host(s.url))}</a> <span class="muted small">${esc(host(s.url))}</span></li>`).join('')}</ol></section>` : ''}
  ${related.length ? `<section class="sec"><h2>${T('related')}</h2><div class="cards">${related.map((r) => articleCard(r)).join('')}</div></section>` : ''}
</article>`,
  });
}

// Search (client side, over search.json)
page({ path: 'search/', title: S.search[0], description: S.searchPh[0], body: `<div class="wrap narrow"><h1 class="page-h">${T('search')}</h1><form class="search" role="search" action="${u('search/')}"><input type="search" name="q" id="q" autocomplete="off" data-ph-ar="${esc(S.searchPh[0])}" data-ph-en="${esc(S.searchPh[1])}" data-ph-fr="${esc(S.searchPh[2])}" placeholder="${esc(S.searchPh[0])}"></form><ul class="results" id="results" data-empty-ar="${esc(S.noResults[0])}" data-empty-en="${esc(S.noResults[1])}" data-empty-fr="${esc(S.noResults[2])}"></ul></div>` });
write('search.json', JSON.stringify([
  ...apps.map((a) => ({ t: a.name, d: plain(a.short), u: u(`apps/${a.slug}/`), k: 'app' })),
  ...articles.map((a) => ({ t: a.title, d: a.description, u: u(`articles/${a.slug}/`), k: 'article' })),
  ...newsSorted.slice(0, 120).map((n) => ({ t: n.title, d: n.source, u: n.link, k: 'news' })),
]));

// Static pages
const pagesSrc = readJson(path.join(ROOT, 'content', 'pages.json'), {});
for (const [slug, pg] of Object.entries(pagesSrc)) {
  const fill = (s) => String(s)
    .replaceAll('{{name}}', cfg.name).replaceAll('{{repo}}', cfg.repo)
    .replaceAll('{{email}}', cfg.contactEmail || '—').replaceAll('{{whatsapp}}', cfg.contactWhatsapp || '—')
    .replaceAll('{{ads}}', ADS ? 'on' : 'off').replaceAll('{{date}}', BUILD.slice(0, 10));
  const blocks = LANGS.map((l) => `<div lang="${l}">${md(fill(pg[l] || ''))}${l === 'ar' && ADS && pg.ads_ar ? md(fill(pg.ads_ar)) : ''}${l === 'en' && ADS && pg.ads_en ? md(fill(pg.ads_en)) : ''}${l === 'fr' && ADS && pg.ads_fr ? md(fill(pg.ads_fr)) : ''}</div>`).join('');
  page({ path: `${slug}/`, title: pg.title.ar, description: pg.description || pg.title.ar, body: `<div class="wrap narrow"><h1 class="page-h">${TL(pg.title)}</h1>${slug === 'about' ? `<div class="sig-big">${designed()}</div>` : ''}<div class="prose t">${blocks}</div></div>` });
}

// 404, feed, sitemap, robots, ads.txt, manifest, CNAME
page({ path: '404.html', title: S.notFound[0], noindex: true, body: `<div class="wrap narrow center"><h1 class="huge">404</h1><p>${T('notFound')}</p><a class="btn" href="${u()}">${T('backHome')}</a></div>` });
write('feed.xml', `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${esc(cfg.name)}</title><link>${abs()}</link><description>${esc(plain(cfg.tagline))}</description><language>ar</language><lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${articles.slice(0, 30).map((a) => `<item><title>${esc(a.title)}</title><link>${abs(`articles/${a.slug}/`)}</link><guid>${abs(`articles/${a.slug}/`)}</guid><pubDate>${new Date(a.updated || a.date).toUTCString()}</pubDate><description>${esc(a.description)}</description></item>`).join('\n')}
</channel></rss>`);
const urls = ['', 'apps/', 'news/', 'trends/', 'articles/', ...Object.keys(pagesSrc).map((s) => `${s}/`), ...apps.map((a) => `apps/${a.slug}/`), ...articles.map((a) => `articles/${a.slug}/`)];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((p) => `<url><loc>${abs(p)}</loc><lastmod>${BUILD.slice(0, 10)}</lastmod></url>`).join('')}</urlset>`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${abs('sitemap.xml')}\n`);
if (ADS) write('ads.txt', `google.com, ${ADS.client.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);
write('manifest.webmanifest', JSON.stringify({ name: cfg.name, short_name: cfg.name, start_url: u(), display: 'standalone', background_color: '#0b0d12', theme_color: '#0b0d12', lang: 'ar', dir: 'rtl', icons: [{ src: u('assets/logo.svg'), sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }] }));
if (cfg.domain) write('CNAME', cfg.domain + '\n');
write('.nojekyll', '');

console.log(`Built ${BASE_URL}: ${apps.length} apps, ${articles.length} articles, ${newsSorted.length} news, ${Object.keys(trends.google || {}).length} trend regions.`);
