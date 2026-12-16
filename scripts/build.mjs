// Static site generator → dist/. Zero dependencies.
// Design: a glass magazine floating over a living, animated background; AI-researched stories first.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, config, readJson, esc, md, listArticles, clip, hash } from './lib.mjs';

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
const explained = (readJson(path.join(DATA, 'trends-explained.json'), { items: [] }).items || []).filter((t) => (t.countries || []).some((c) => (cfg.trendGeos || []).includes(c)));
const sectionsRaw = readJson(path.join(DATA, 'sections.json'), {});
// Arabic headlines first, then the other languages, each group newest first
const sections = Object.fromEntries(Object.entries(sectionsRaw).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, [...v.filter((n) => n.lang === 'ar'), ...v.filter((n) => n.lang !== 'ar')]]));
const apps = readJson(path.join(DATA, 'apps.json'), { apps: [] }).apps.filter((a) => a.visible);
const articles = listArticles();

// ---------- i18n ----------
const S = {
  home: ['الرئيسية', 'Home', 'Accueil'],
  stories: ['قصص اليوم', 'Today’s stories', 'Les sujets du jour'],
  storiesSub: ['يتابع محررنا الآلي ما يتحدث عنه العالم، يتحقق منه في عدة مصادر، ثم يكتب تحليلاً أصلياً.', 'Our AI editor follows what the world is talking about, checks it across several sources and writes an original analysis.', 'Notre rédaction IA suit ce dont le monde parle, le vérifie auprès de plusieurs sources et écrit une analyse originale.'],
  news: ['الأخبار', 'News', 'Actus'],
  trends: ['الرائج', 'Trending', 'Tendances'],
  apps: ['التطبيقات', 'Apps', 'Applications'],
  search: ['بحث', 'Search', 'Recherche'],
  searchPh: ['ابحث في القصص والأخبار والتطبيقات', 'Search stories, news and apps', 'Rechercher sujets, actus et apps'],
  about: ['من نحن', 'About', 'À propos'],
  contact: ['تواصل معنا', 'Contact', 'Contact'],
  privacy: ['الخصوصية', 'Privacy', 'Confidentialité'],
  terms: ['شروط الاستخدام', 'Terms', 'Conditions'],
  whyTrending: ['الرائج حول العالم', 'Trending around the world', 'Tendances dans le monde'],
  sudan: ['السودان', 'Sudan', 'Soudan'],
  sports: ['الرياضة', 'Sports', 'Sport'],
  sudanNews: ['آخر أخبار السودان', 'Latest from Sudan', 'Dernières nouvelles du Soudan'],
  sportsNews: ['آخر الأخبار الرياضية', 'Latest sports news', 'Dernières actus sport'],
  allSudan: ['كل أخبار السودان', 'All Sudan news', 'Tout le Soudan'],
  allSports: ['كل الرياضة', 'All sports', 'Tout le sport'],
  whySub: ['أكثر ما يبحث عنه الناس اليوم، ومعه السبب في جملة واحدة.', 'What people search for most today, with the reason in one sentence.', 'Ce que l’on recherche le plus aujourd’hui, avec la raison en une phrase.'],
  verified: ['مصادر', 'sources', 'sources'],
  keyPoints: ['أهم النقاط', 'Key points', 'L’essentiel'],
  read: ['اقرأ التحليل', 'Read the analysis', 'Lire l’analyse'],
  minRead: ['دقائق قراءة', 'min read', 'min de lecture'],
  wire: ['من المصادر مباشرة', 'Straight from the sources', 'En direct des sources'],
  wireSub: ['آخر عناوين التقنية كما نشرتها المواقع، مع رابط الأصل.', 'The latest tech headlines as published, linked to the original.', 'Les derniers titres tech tels que publiés, avec le lien d’origine.'],
  allNews: ['كل الأخبار', 'All news', 'Toutes les actus'],
  allTrends: ['كل الرائج', 'All trends', 'Toutes les tendances'],
  allArticles: ['كل القصص', 'All stories', 'Tous les sujets'],
  allApps: ['كل التطبيقات', 'All apps', 'Toutes les apps'],
  mostRead: ['الأكثر قراءة في ويكيبيديا', 'Most read on Wikipedia', 'Les plus lus sur Wikipédia'],
  devTalk: ['حديث المطورين', 'Developers are talking about', 'Ce dont parlent les développeurs'],
  newRepos: ['مشاريع برمجية صاعدة', 'Rising open-source projects', 'Projets open source en hausse'],
  searchTrends: ['البحث الرائج حسب الدولة', 'Trending searches by country', 'Recherches tendance par pays'],
  views: ['قراءة', 'reads', 'lectures'],
  points: ['نقطة', 'points', 'points'],
  appsSoon: ['تطبيقات جديدة في الطريق', 'New apps are on the way', 'De nouvelles apps arrivent'],
  appsSoonSub: ['نعمل على تطبيقات تستحق مكانها في هاتفك.', 'We are building apps worth a place on your phone.', 'Nous préparons des apps qui méritent leur place sur votre téléphone.'],
  noArticles: ['أول قصة تصل قريباً.', 'The first story arrives soon.', 'Le premier sujet arrive bientôt.'],
  download: ['تحميل التطبيق', 'Download the app', 'Télécharger l’app'],
  getPlay: ['احصل عليه من Google Play', 'Get it on Google Play', 'Disponible sur Google Play'],
  version: ['الإصدار', 'Version', 'Version'],
  appPrivacy: ['خصوصية التطبيق', 'App privacy', 'Confidentialité de l’app'],
  safeDl: ['ملف موقّع من المطوّر، يُحمَّل مباشرة من GitHub.', 'Signed by the developer, downloaded straight from GitHub.', 'Signé par le développeur, téléchargé depuis GitHub.'],
  aiNote: ['كتب هذا التحليل محررنا الآلي بعد قراءة المصادر المذكورة في الأسفل ومقارنتها، وفق قواعد تمنع النسخ واختلاق المعلومات.', 'Written by our AI editor after reading and comparing the sources listed below, under rules that forbid copying and made-up facts.', 'Rédigé par notre rédaction IA après lecture et comparaison des sources ci-dessous, selon des règles qui interdisent la copie et l’invention.'],
  artNote: ['الصورة رسم توضيحي مولَّد.', 'The picture is a generated illustration.', 'L’image est une illustration générée.'],
  sources: ['المصادر', 'Sources', 'Sources'],
  share: ['مشاركة', 'Share', 'Partager'],
  copied: ['تم نسخ الرابط', 'Link copied', 'Lien copié'],
  updated: ['حُدّث', 'Updated', 'Mis à jour'],
  noResults: ['لا نتائج. جرّب كلمة أقصر أو تهجئة أخرى.', 'No results. Try a shorter word or another spelling.', 'Aucun résultat. Essayez un mot plus court ou une autre orthographe.'],
  allLangs: ['كل اللغات', 'All languages', 'Toutes les langues'],
  notFound: ['هذه الصفحة غير موجودة أو نُقلت.', 'This page doesn’t exist or has moved.', 'Cette page n’existe pas ou a été déplacée.'],
  backHome: ['العودة إلى الرئيسية', 'Back to home', 'Retour à l’accueil'],
  related: ['قصص أخرى', 'More stories', 'Autres sujets'],
  adPrivacy: ['خيارات الإعلانات', 'Ad choices', 'Choix publicitaires'],
  theme: ['تغيير المظهر', 'Change theme', 'Changer de thème'],
  lang: ['تغيير اللغة', 'Change language', 'Changer de langue'],
  now: ['الآن', 'Now', 'En ce moment'],
  translate: ['ترجمة', 'Translate', 'Traduire'],
  translateTo: ['ترجم إلى', 'Translate to', 'Traduire en'],
  instant: ['ترجمة فورية جاهزة', 'Ready instantly', 'Prête tout de suite'],
  viaGoogle: ['بلغات أخرى عبر Google Translate', 'Other languages with Google Translate', 'Autres langues avec Google Traduction'],
  translatedTo: ['مترجم إلى', 'Translated to', 'Traduit en'],
  showOriginal: ['عرض الأصل', 'Show original', 'Voir l’original'],
  translating: ['جارٍ الترجمة…', 'Translating…', 'Traduction…'],
  trFailed: ['تعذّرت الترجمة الآن. تحقّق من الاتصال وحاول مجدداً.', 'Translation failed. Check your connection and try again.', 'Échec de la traduction. Vérifiez la connexion et réessayez.'],
  close: ['إغلاق', 'Close', 'Fermer'],
  textSmaller: ['تصغير الخط', 'Smaller text', 'Texte plus petit'],
  textBigger: ['تكبير الخط', 'Bigger text', 'Texte plus grand'],
  listen: ['استمع', 'Listen', 'Écouter'],
  pause: ['إيقاف', 'Pause', 'Pause'],
  toTop: ['إلى الأعلى', 'Back to top', 'Haut de page'],
  left: ['دقائق متبقية', 'min left', 'min restantes'],
  findLang: ['ابحث عن لغة…', 'Find a language…', 'Chercher une langue…'],
  statStories: ['قصة محللة', 'stories analysed', 'sujets analysés'],
  statTrends: ['موضوعاً رائجاً', 'trending topics', 'tendances suivies'],
  statSources: ['مصدراً تمت قراءته', 'sources read', 'sources lues'],
};
const CAT = {
  tech: ['تقنية', 'Tech', 'Tech', 255], world: ['العالم', 'World', 'Monde', 215], business: ['اقتصاد', 'Business', 'Économie', 160],
  science: ['علوم', 'Science', 'Sciences', 190], culture: ['ثقافة وفن', 'Culture', 'Culture', 320], sports: ['رياضة', 'Sports', 'Sport', 140], health: ['صحة', 'Health', 'Santé', 170], sudan: ['السودان', 'Sudan', 'Soudan', 28],
  apps: ['تطبيقات', 'Apps', 'Apps', 265], trends: ['رائج', 'Trending', 'Tendance', 300], guide: ['دليل', 'Guide', 'Guide', 230],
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
const catOf = (c) => CAT[c] || CAT.tech;
const catT = (c) => `<span class="t">${LANGS.map((l, i) => `<span lang="${l}">${esc(catOf(c)[i])}</span>`).join('')}</span>`;
const time = (iso, cls = '') => { const d = new Date(iso); return isNaN(d) ? '' : `<time datetime="${d.toISOString()}" data-rel${cls ? ` class="${cls}"` : ''}>${d.toISOString().slice(0, 10)}</time>`; };
const host = (link) => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return ''; } };
const minutes = (txt) => Math.max(2, Math.round(String(txt).split(/\s+/).length / 200));
const summaryOf = (a) => a.summary || a.description || '';
const FLAG = { KR: '🇰🇷', MX: '🇲🇽', ES: '🇪🇸', IT: '🇮🇹', TR: '🇹🇷', ID: '🇮🇩', NG: '🇳🇬', CA: '🇨🇦', AU: '🇦🇺', BR: '🇧🇷', JP: '🇯🇵', SD: '🇸🇩', SA: '🇸🇦', EG: '🇪🇬', MA: '🇲🇦', AE: '🇦🇪', DZ: '🇩🇿', US: '🇺🇸', FR: '🇫🇷', GB: '🇬🇧', TN: '🇹🇳', DE: '🇩🇪', IN: '🇮🇳' };
const COUNTRY = { GB: ['بريطانيا', 'United Kingdom', 'Royaume-Uni'], IN: ['الهند', 'India', 'Inde'], BR: ['البرازيل', 'Brazil', 'Brésil'], DE: ['ألمانيا', 'Germany', 'Allemagne'], JP: ['اليابان', 'Japan', 'Japon'], KR: ['كوريا الجنوبية', 'South Korea', 'Corée du Sud'], MX: ['المكسيك', 'Mexico', 'Mexique'], ES: ['إسبانيا', 'Spain', 'Espagne'], IT: ['إيطاليا', 'Italy', 'Italie'], TR: ['تركيا', 'Türkiye', 'Turquie'], ID: ['إندونيسيا', 'Indonesia', 'Indonésie'], NG: ['نيجيريا', 'Nigeria', 'Nigeria'], CA: ['كندا', 'Canada', 'Canada'], AU: ['أستراليا', 'Australia', 'Australie'], SA: ['السعودية', 'Saudi Arabia', 'Arabie saoudite'], EG: ['مصر', 'Egypt', 'Égypte'], MA: ['المغرب', 'Morocco', 'Maroc'], AE: ['الإمارات', 'UAE', 'Émirats'], DZ: ['الجزائر', 'Algeria', 'Algérie'], US: ['أمريكا', 'United States', 'États-Unis'], FR: ['فرنسا', 'France', 'France'] };
const countryT = (c) => COUNTRY[c] ? `<span class="t">${LANGS.map((l, i) => `<span lang="${l}">${esc(COUNTRY[c][i])}</span>`).join('')}</span>` : esc(c);

// ---------- generated cover art (when a story has no illustration) ----------
function coverSvg(a) {
  const seed = parseInt(hash(a.slug, 8), 16);
  const rnd = (n) => { const x = Math.sin(seed * 0.0001 + n * 12.9898) * 43758.5453; return x - Math.floor(x); };
  const h = catOf(a.category)[3];
  const blobs = Array.from({ length: 6 }, (_, i) => `<circle cx="${Math.round(rnd(i) * 1280)}" cy="${Math.round(rnd(i + 9) * 720)}" r="${Math.round(160 + rnd(i + 3) * 260)}" fill="hsl(${(h + i * 34 + Math.round(rnd(i + 5) * 40)) % 360} 85% ${50 + Math.round(rnd(i + 7) * 16)}%)" opacity="${(0.55 + rnd(i + 11) * 0.4).toFixed(2)}"/>`).join('');
  const panes = Array.from({ length: 3 }, (_, i) => { const w = 260 + Math.round(rnd(i + 40) * 200); const x = 90 + i * 360 + Math.round(rnd(i + 20) * 80); const y = 120 + Math.round(rnd(i + 30) * 280); return `<rect x="${x}" y="${y}" width="${w}" height="${Math.round(w * 0.62)}" rx="34" fill="#fff" fill-opacity=".13" stroke="#fff" stroke-opacity=".5" stroke-width="2" transform="rotate(${Math.round(rnd(i + 50) * 24 - 12)} ${x + w / 2} ${y + w / 3})"/>`; }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="80"/></filter><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h} 70% 24%)"/><stop offset="1" stop-color="hsl(${(h + 60) % 360} 70% 12%)"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><g filter="url(#b)">${blobs}</g>${panes}<circle cx="${200 + Math.round(rnd(60) * 880)}" cy="${120 + Math.round(rnd(61) * 300)}" r="12" fill="#3be3c0"/></svg>`;
}
const imgOf = (a) => (a.image ? u(a.image) : u(`assets/covers/${a.slug}.svg`));

// ---------- pieces ----------
const ad = (slot) => (!ADS || !ADS.slots?.[slot]) ? '' : `<aside class="ad glass" aria-label="ad"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(ADS.client)}" data-ad-slot="${esc(ADS.slots[slot])}" data-ad-format="auto" data-full-width-responsive="true"></ins></aside>`;
const signature = (big = false) => `<a class="sig${big ? ' sig-big' : ''}" href="${u('about/')}" aria-label="RAHAMTALLAH" dir="ltr"><span class="sig-r">R</span><span class="sig-rest">AHAMTALLAH</span></a>`;
const badge = (a) => { const n = a.verified || (a.sources || []).length; return n ? `<span class="badge"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>${n} ${T('verified')}</span>` : ''; };
const head = (k, href, more, sub = '') => `<header class="sh reveal"><div><h2>${T(k)}</h2>${sub ? `<p>${T(sub)}</p>` : ''}</div>${href ? `<a class="more" href="${u(href)}">${T(more)}</a>` : ''}</header>`;
const trBtn = (url) => `<button class="tr-mini" data-tr-url="${esc(url)}" aria-label="${esc(S.translate[0])}"><svg viewBox="0 0 24 24"><path d="M4 5h9M8.5 3v2M6 5c0 4 2.5 7 6 8.5M11 5c-.5 3.5-3 7-7 9"/><path d="m12 21 4.5-10 4.5 10M13.5 18h6"/></svg></button>`;

const storyCard = (a, size = '') => `<article class="story glass tilt reveal ${size}" style="--h:${catOf(a.category)[3]}">
  <a href="${u(`articles/${a.slug}/`)}">
    <div class="story-img"><img src="${imgOf(a)}" alt="" loading="lazy" decoding="async"><span class="chip">${catT(a.category)}</span></div>
    <div class="story-txt"><h3>${esc(a.title)}</h3><p>${esc(clip(summaryOf(a), size === 'wide' ? 260 : 140))}</p><div class="story-m">${time(a.updated || a.date)}${badge(a)}</div></div>
  </a>
</article>`;

const trendCard = (t, i) => `<li class="trend glass tilt reveal" style="--h:${catOf(t.category)[3]}">
  <a href="${esc(t.news || `https://www.google.com/search?q=${encodeURIComponent(t.term)}`)}" target="_blank" rel="noopener nofollow">
    <span class="trend-n" aria-hidden="true">${i + 1}</span>
    <div class="trend-b"><h3 dir="auto">${esc(t.term)}</h3><p>${TL(t.why)}</p><span class="trend-f">${(t.countries || []).map((c) => `<span class="flag" title="${esc((COUNTRY[c] || [c])[0])}">${FLAG[c] || c}</span>`).join('')}<span class="chip sm">${catT(t.category)}</span></span></div>
  </a>
</li>`;

const wire = (items, { thumbs = false, filter = false } = {}) => `<ol class="wire"${filter ? ' id="newsList"' : ''}>${items.map((n) => `<li class="wire-i" data-lang="${esc(n.lang)}">${thumbs && n.image ? `<img src="${esc(n.image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}<div><span class="src">${esc(n.source)} · ${time(n.date)}${trBtn(n.link)}</span><a href="${esc(n.link)}" target="_blank" rel="noopener nofollow" lang="${esc(n.lang)}" dir="auto">${esc(n.title)}</a></div></li>`).join('')}</ol>`;

const rankList = (items, render) => `<ol class="rank">${items.map((x) => `<li>${render(x)}</li>`).join('')}</ol>`;
const wikiBlock = (n = 6) => {
  const langs = Object.keys(trends.wiki || {}).filter((l) => trends.wiki[l]?.length);
  if (!langs.length) return '';
  return `<div class="seg" role="tablist">${langs.map((l, i) => `<button role="tab" aria-selected="${i === 0}" data-tab="wiki-${l}">${{ ar: 'العربية', en: 'English', fr: 'Français' }[l] || l}</button>`).join('')}</div>
${langs.map((l, i) => `<div id="wiki-${l}"${i ? ' hidden' : ''}>${rankList(trends.wiki[l].slice(0, n), (t) => `<a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="${l}" dir="auto">${esc(t.title)}</a><small>${Number(t.views || 0).toLocaleString('en')} ${T('views')}</small>`)}</div>`).join('')}`;
};
const hnBlock = (n = 6) => (trends.hn || []).length ? rankList(trends.hn.slice(0, n), (t) => `<a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="en" dir="ltr">${esc(t.title)}</a><small><a href="${esc(t.comments)}" target="_blank" rel="noopener nofollow">${t.score} ${T('points')}</a></small>`) : '';
const ghBlock = (n = 6) => (trends.github || []).length ? rankList(trends.github.slice(0, n), (t) => `<a href="${esc(t.url)}" target="_blank" rel="noopener nofollow" lang="en" dir="ltr">${esc(t.title)}</a><small dir="auto">★ ${Number(t.stars).toLocaleString('en')}${t.description ? ` — ${esc(clip(t.description, 90))}` : ''}</small>`) : '';
const geoBlock = () => {
  const geos = Object.keys(trends.google || {}).filter((g) => trends.google[g]?.length);
  if (!geos.length) return '';
  return `<div class="seg wrapseg" role="tablist">${geos.map((g, i) => `<button role="tab" aria-selected="${i === 0}" data-tab="geo-${g}">${FLAG[g] || ''} ${countryT(g)}</button>`).join('')}</div>${geos.map((g, i) => `<div id="geo-${g}"${i ? ' hidden' : ''}>${rankList(trends.google[g].slice(0, 10), (t) => `<a href="${esc(t.news || `https://www.google.com/search?q=${encodeURIComponent(t.title)}`)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(t.title)}</a><small dir="auto">${esc(t.traffic || '')}${t.newsTitle ? ` — ${esc(clip(t.newsTitle, 90))}` : ''}</small>`)}</div>`).join('')}`;
};

function ticker() {
  const words = explained.length ? explained.map((t) => t.term) : [...new Set(Object.values(trends.google || {}).flat().map((t) => t.title))].slice(0, 24);
  if (!words.length) return '';
  const row = words.map((w) => `<a href="${u(`search/?q=${encodeURIComponent(w)}`)}" dir="auto">${esc(w)}</a>`).join('<i aria-hidden="true"></i>');
  return `<div class="wrap"><div class="ticker glass"><span class="ticker-l"><span class="live-dot" aria-hidden="true"></span>${T('now')}</span><div class="ticker-track"><div class="ticker-move">${row}<i aria-hidden="true"></i>${row}<i aria-hidden="true"></i></div></div></div></div>`;
}

function appIcon(a, size = 64) {
  if (a.icon) return `<img class="ic" src="${u(a.icon)}" width="${size}" height="${size}" alt="" loading="lazy">`;
  return `<span class="ic mono" style="--h:${(a.name.charCodeAt(0) * 47) % 360}">${esc(a.name[0])}</span>`;
}
const appTile = (a) => `<a class="app glass tilt reveal" href="${u(`apps/${a.slug}/`)}">${appIcon(a)}<b>${esc(a.name)}</b><small>${TL(a.short)}</small></a>`;
const appsEmpty = () => `<div class="apps-empty glass reveal"><svg viewBox="0 0 120 120" aria-hidden="true"><rect x="34" y="12" width="52" height="96" rx="12"/><circle cx="60" cy="94" r="4"/><path d="M48 44h24M48 56h16"/></svg><div><h3>${T('appsSoon')}</h3><p>${T('appsSoonSub')}</p></div></div>`;

// ---------- translator ----------
const TR_DIR = path.join(ROOT, 'content', 'translations');
const RTL = new Set(['ar', 'ur', 'fa', 'he']);
const trLangs = (slug) => { try { return fs.readdirSync(path.join(TR_DIR, slug)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch { return []; } };
// every language the in-page translator offers (the reader can search the list)
const LANG_LIST = [
  { code: 'en', name: 'English', en: 'English' },
  { code: 'fr', name: 'Français', en: 'French' },
  { code: 'es', name: 'Español', en: 'Spanish' },
  { code: 'de', name: 'Deutsch', en: 'German' },
  { code: 'it', name: 'Italiano', en: 'Italian' },
  { code: 'pt', name: 'Português', en: 'Portuguese' },
  { code: 'ru', name: 'Русский', en: 'Russian' },
  { code: 'tr', name: 'Türkçe', en: 'Turkish' },
  { code: 'fa', name: 'فارسی', en: 'Persian' },
  { code: 'ur', name: 'اردو', en: 'Urdu' },
  { code: 'hi', name: 'हिन्दी', en: 'Hindi' },
  { code: 'bn', name: 'বাংলা', en: 'Bengali' },
  { code: 'id', name: 'Bahasa Indonesia', en: 'Indonesian' },
  { code: 'ms', name: 'Bahasa Melayu', en: 'Malay' },
  { code: 'zh-CN', name: '中文（简体）', en: 'Chinese' },
  { code: 'zh-TW', name: '中文（繁體）', en: 'Chinese Traditional' },
  { code: 'ja', name: '日本語', en: 'Japanese' },
  { code: 'ko', name: '한국어', en: 'Korean' },
  { code: 'nl', name: 'Nederlands', en: 'Dutch' },
  { code: 'pl', name: 'Polski', en: 'Polish' },
  { code: 'uk', name: 'Українська', en: 'Ukrainian' },
  { code: 'sv', name: 'Svenska', en: 'Swedish' },
  { code: 'no', name: 'Norsk', en: 'Norwegian' },
  { code: 'da', name: 'Dansk', en: 'Danish' },
  { code: 'fi', name: 'Suomi', en: 'Finnish' },
  { code: 'el', name: 'Ελληνικά', en: 'Greek' },
  { code: 'iw', name: 'עברית', en: 'Hebrew' },
  { code: 'ro', name: 'Română', en: 'Romanian' },
  { code: 'hu', name: 'Magyar', en: 'Hungarian' },
  { code: 'cs', name: 'Čeština', en: 'Czech' },
  { code: 'sk', name: 'Slovenčina', en: 'Slovak' },
  { code: 'bg', name: 'Български', en: 'Bulgarian' },
  { code: 'sr', name: 'Српски', en: 'Serbian' },
  { code: 'hr', name: 'Hrvatski', en: 'Croatian' },
  { code: 'sl', name: 'Slovenščina', en: 'Slovenian' },
  { code: 'bs', name: 'Bosanski', en: 'Bosnian' },
  { code: 'sq', name: 'Shqip', en: 'Albanian' },
  { code: 'mk', name: 'Македонски', en: 'Macedonian' },
  { code: 'lt', name: 'Lietuvių', en: 'Lithuanian' },
  { code: 'lv', name: 'Latviešu', en: 'Latvian' },
  { code: 'et', name: 'Eesti', en: 'Estonian' },
  { code: 'az', name: 'Azərbaycan', en: 'Azerbaijani' },
  { code: 'kk', name: 'Қазақ', en: 'Kazakh' },
  { code: 'uz', name: 'Oʻzbek', en: 'Uzbek' },
  { code: 'ky', name: 'Кыргызча', en: 'Kyrgyz' },
  { code: 'tg', name: 'Тоҷикӣ', en: 'Tajik' },
  { code: 'tk', name: 'Türkmen', en: 'Turkmen' },
  { code: 'mn', name: 'Монгол', en: 'Mongolian' },
  { code: 'ps', name: 'پښتو', en: 'Pashto' },
  { code: 'ckb', name: 'کوردی', en: 'Kurdish Sorani' },
  { code: 'ku', name: 'Kurdî', en: 'Kurdish Kurmanji' },
  { code: 'hy', name: 'Հայերեն', en: 'Armenian' },
  { code: 'ka', name: 'ქართული', en: 'Georgian' },
  { code: 'th', name: 'ไทย', en: 'Thai' },
  { code: 'vi', name: 'Tiếng Việt', en: 'Vietnamese' },
  { code: 'tl', name: 'Filipino', en: 'Filipino' },
  { code: 'my', name: 'မြန်မာ', en: 'Burmese' },
  { code: 'km', name: 'ខ្មែរ', en: 'Khmer' },
  { code: 'lo', name: 'ລາວ', en: 'Lao' },
  { code: 'ne', name: 'नेपाली', en: 'Nepali' },
  { code: 'si', name: 'සිංහල', en: 'Sinhala' },
  { code: 'ta', name: 'தமிழ்', en: 'Tamil' },
  { code: 'te', name: 'తెలుగు', en: 'Telugu' },
  { code: 'ml', name: 'മലയാളം', en: 'Malayalam' },
  { code: 'kn', name: 'ಕನ್ನಡ', en: 'Kannada' },
  { code: 'mr', name: 'मराठी', en: 'Marathi' },
  { code: 'gu', name: 'ગુજરાતી', en: 'Gujarati' },
  { code: 'pa', name: 'ਪੰਜਾਬੀ', en: 'Punjabi' },
  { code: 'sd', name: 'سنڌي', en: 'Sindhi' },
  { code: 'ug', name: 'ئۇيغۇرچە', en: 'Uyghur' },
  { code: 'sw', name: 'Kiswahili', en: 'Swahili' },
  { code: 'am', name: 'አማርኛ', en: 'Amharic' },
  { code: 'ti', name: 'ትግርኛ', en: 'Tigrinya' },
  { code: 'om', name: 'Oromoo', en: 'Oromo' },
  { code: 'so', name: 'Soomaali', en: 'Somali' },
  { code: 'ha', name: 'Hausa', en: 'Hausa' },
  { code: 'yo', name: 'Yorùbá', en: 'Yoruba' },
  { code: 'ig', name: 'Igbo', en: 'Igbo' },
  { code: 'zu', name: 'isiZulu', en: 'Zulu' },
  { code: 'xh', name: 'isiXhosa', en: 'Xhosa' },
  { code: 'af', name: 'Afrikaans', en: 'Afrikaans' },
  { code: 'mg', name: 'Malagasy', en: 'Malagasy' },
  { code: 'rw', name: 'Kinyarwanda', en: 'Kinyarwanda' },
  { code: 'ln', name: 'Lingála', en: 'Lingala' },
  { code: 'wo', name: 'Wolof', en: 'Wolof' },
  { code: 'ca', name: 'Català', en: 'Catalan' },
  { code: 'eu', name: 'Euskara', en: 'Basque' },
  { code: 'gl', name: 'Galego', en: 'Galician' },
  { code: 'ga', name: 'Gaeilge', en: 'Irish' },
  { code: 'cy', name: 'Cymraeg', en: 'Welsh' },
  { code: 'is', name: 'Íslenska', en: 'Icelandic' },
  { code: 'mt', name: 'Malti', en: 'Maltese' },
  { code: 'lb', name: 'Lëtzebuergesch', en: 'Luxembourgish' },
  { code: 'eo', name: 'Esperanto', en: 'Esperanto' },
  { code: 'la', name: 'Latina', en: 'Latin' },
  { code: 'ht', name: 'Kreyòl ayisyen', en: 'Haitian Creole' },
  { code: 'yi', name: 'ייִדיש', en: 'Yiddish' },
];
function translator() {
  const btn = (l) => `<button data-l="${esc(l.code)}" data-en="${esc(l.en)}" lang="${esc(l.code)}" dir="${RTL.has(l.code) || ['ckb', 'ps', 'sd', 'ug', 'iw', 'yi'].includes(l.code) ? 'rtl' : 'ltr'}">${esc(l.name)}</button>`;
  return `<div class="tr-pop glass" id="trPop" popover>
  <div class="tr-head"><h2>${T('translateTo')}</h2><button class="tr-x" popovertarget="trPop" popovertargetaction="hide" aria-label="${esc(S.close[0])}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
  <label class="tr-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/></svg><input class="tr-find" type="search" autocomplete="off" ${LANGS.map((l, i) => `data-ph-${l}="${esc(S.findLang[i])}"`).join(' ')} placeholder="${esc(S.findLang[0])}" aria-label="${esc(S.findLang[0])}"></label>
  <div class="tr-grid">${LANG_LIST.map(btn).join('')}</div>
  <p class="tr-status" aria-live="polite" ${LANGS.map((l, i) => `data-wait-${l}="${esc(S.translating[i])}" data-fail-${l}="${esc(S.trFailed[i])}"`).join(' ')}></p>
</div>`;
}

// ---------- layout ----------
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'inline-speculation-rules'${ADS ? ' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://fundingchoicesmessages.google.com https://*.google.com https://*.gstatic.com https://*.adtrafficquality.google' : ''}`,
  "style-src 'self' 'unsafe-inline'", "img-src 'self' https: data:", "font-src 'self'",
  `connect-src 'self' https://clients5.google.com https://api.mymemory.translated.net${ADS ? ' https:' : ''}`, `frame-src ${ADS ? 'https:' : "'none'"}`,
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", 'upgrade-insecure-requests',
].join('; ');
const NAV = [['', 'home'], ['articles/', 'stories'], ['trends/', 'trends'], ['sudan/', 'sudan'], ['sports/', 'sports'], ['news/', 'news'], ['apps/', 'apps']];

function page({ path: p, title, description, body, type = 'website', jsonld = null, noindex = false, active = '', cls = '', image = '' }) {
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
<meta property="og:type" content="${type}"><meta property="og:title" content="${esc(fullTitle)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${abs(p)}"><meta property="og:site_name" content="${esc(cfg.name)}"><meta property="og:locale" content="ar_AR"><meta property="og:image" content="${esc(image || abs('assets/og.png'))}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0d0b22" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#e8e6fb" media="(prefers-color-scheme: light)">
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
<div class="sky" aria-hidden="true"><canvas id="sky"></canvas><div class="grain"></div></div>
<a class="skip" href="#main">${T('home')}</a>
<header class="bar glass">
  <a class="brand" href="${u()}" aria-label="${esc(cfg.name)}"><img src="${u('assets/logo.svg')}" width="38" height="38" alt=""><span>${esc(cfg.name)}</span></a>
  <nav class="nav" aria-label="main">${NAV.map(([h, k]) => `<a href="${u(h)}"${active === k ? ' aria-current="page"' : ''}>${T(k)}</a>`).join('')}<span class="nav-ink" aria-hidden="true"></span></nav>
  <div class="tools">
    <a class="tool" href="${u('search/')}" aria-label="search"${active === 'search' ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/></svg></a>
    <button class="tool" id="langBtn" ${dataT('lang')} aria-label="${esc(S.lang[0])}"><span class="lang-cur">ع</span></button>
    <button class="tool" id="themeBtn" ${dataT('theme')} aria-label="${esc(S.theme[0])}"><svg viewBox="0 0 24 24" class="ic-sys"><circle cx="12" cy="12" r="8"/><path d="M12 4v16a8 8 0 0 0 0-16z" fill="currentColor"/></svg><svg viewBox="0 0 24 24" class="ic-light"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg><svg viewBox="0 0 24 24" class="ic-dark"><path d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"/></svg></button>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="foot">
  <div class="wrap"><div class="foot-in glass">
    <a class="fsig" href="${u('about/')}" aria-label="RAHAMTALLAH" dir="ltr"><img src="${u('assets/logo.svg')}" width="64" height="64" alt=""><span class="fsig-name">RAHAMTALLAH</span></a>
    <p class="foot-tag">${TL(cfg.tagline)}</p>
    <nav>${[['about/', 'about'], ['contact/', 'contact'], ['privacy/', 'privacy'], ['terms/', 'terms']].map(([h, k]) => `<a href="${u(h)}">${T(k)}</a>`).join('')}${ADS ? `<a href="#" id="adChoices">${T('adPrivacy')}</a>` : ''}</nav>
    <p class="foot-meta">© ${new Date().getUTCFullYear()} ${esc(cfg.name)} · ${T('updated')} ${time(BUILD)}</p>
  </div></div>
</footer>
<div class="dock glass" aria-label="reader">${cls === 'reading' ? `<button class="dock-b" data-fs="-1" aria-label="${esc(S.textSmaller[0])}">A−</button><button class="dock-b" data-fs="1" aria-label="${esc(S.textBigger[0])}">A+</button><span class="dock-left" aria-live="off"><b></b> ${T('left')}</span>` : ''}<button class="dock-b top" data-top aria-label="${esc(S.toTop[0])}"><svg class="ring" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17"/><circle class="ring-v" cx="20" cy="20" r="17" pathLength="100"/></svg><svg viewBox="0 0 24 24"><path d="m6 14 6-6 6 6"/></svg></button></div>
<div class="toast glass" id="toast" role="status" aria-live="polite">${T('copied')}</div>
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

// ---------- build ----------
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(ROOT, 'assets'), path.join(OUT, 'assets'));
copyDir(path.join(ROOT, 'public'), OUT);
for (const a of articles) if (!a.image) write(`assets/covers/${a.slug}.svg`, coverSvg(a));

const lead = articles.find((a) => !['sudan', 'sports'].includes(a.category)) || articles[0];
const mainStories = articles.filter((a) => a !== lead && !['sudan', 'sports'].includes(a.category));
const secStories = (k) => articles.filter((a) => a.category === k);
function sectionBlock(k, newsKey, allKey) {
  const st = secStories(k).slice(0, 3), items = (sections[k] || []).slice(0, st.length ? 6 : 8);
  if (!st.length && !items.length) return '';
  return `<section class="block sec-${k}">${head(k, `${k}/`, allKey)}<div class="sec-grid${st.length ? '' : ' only-wire'}">${st.length ? `<div class="sec-stories">${st.map((a, i) => storyCard(a, i === 0 ? 'tall' : '')).join('')}</div>` : ''}<div class="glass pad reveal sec-wire"><h3 class="sec-h">${T(newsKey)}</h3>${wire(items, { thumbs: true })}</div></div></section>`;
}
function sectionPage(k, newsKey) {
  const st = secStories(k), first = st[0];
  page({
    path: `${k}/`, title: S[k][0], active: k, description: S[newsKey][0], image: first?.image ? abs(first.image) : '',
    body: `<div class="wrap"><header class="ph"><h1 class="mega split">${T(k)}</h1></header>
${st.length ? `<div class="stories">${st.map((a, i) => storyCard(a, i === 0 ? 'wide' : '')).join('')}</div>` : ''}
<section class="block">${head(newsKey)}<div class="glass pad">${wire(sections[k] || [], { thumbs: true })}</div></section>${ad('list')}</div>`,
  });
}
const trendTotal = explained.length || Object.values(trends.google || {}).flat().length;
const srcTotal = articles.reduce((s, a) => s + (a.verified || (a.sources || []).length), 0);

// HOME
page({
  path: '', active: 'home', cls: 'home', description: plain(cfg.tagline), image: lead?.image ? abs(lead.image) : '',
  jsonld: { '@context': 'https://schema.org', '@type': 'WebSite', name: cfg.name, url: abs(), inLanguage: ['ar', 'en', 'fr'], potentialAction: { '@type': 'SearchAction', target: `${abs('search/')}?q={q}`, 'query-input': 'required name=q' } },
  body: `${ticker()}
<div class="wrap">
  ${lead ? `<section class="hero glass" style="--h:${catOf(lead.category)[3]}">
    <a class="hero-a" href="${u(`articles/${lead.slug}/`)}">
      <div class="hero-img"><img src="${imgOf(lead)}" alt="" fetchpriority="high" data-parallax></div>
      <div class="hero-txt">
        <span class="chip">${catT(lead.category)}</span>
        <h1 class="mega split">${esc(lead.title)}</h1>
        <p>${esc(clip(summaryOf(lead), 300))}</p>
        ${(lead.key_points || []).length ? `<ul class="kp">${lead.key_points.slice(0, 3).map((k) => `<li>${esc(k)}</li>`).join('')}</ul>` : ''}
        <div class="hero-m">${time(lead.updated || lead.date)}<span>${minutes(lead.body)} ${T('minRead')}</span>${badge(lead)}<span class="go">${T('read')}</span></div>
      </div>
    </a>
  </section>` : ''}
  <section class="stats">
    <div class="stat glass reveal"><b data-count="${articles.length}">${articles.length}</b><span>${T('statStories')}</span></div>
    <div class="stat glass reveal"><b data-count="${trendTotal}">${trendTotal}</b><span>${T('statTrends')}</span></div>
    <div class="stat glass reveal"><b data-count="${srcTotal}">${srcTotal}</b><span>${T('statSources')}</span></div>
  </section>
  ${ad('home')}
  ${mainStories.length ? `<section class="block">${head('stories', 'articles/', 'allArticles')}<div class="stories">${mainStories.slice(0, 5).map((a, i) => storyCard(a, i === 0 ? 'wide' : '')).join('')}</div></section>` : ''}
  ${sectionBlock('sudan', 'sudanNews', 'allSudan')}
  ${explained.length ? `<section class="block">${head('whyTrending', 'trends/', 'allTrends')}<ol class="trends">${explained.slice(0, 9).map(trendCard).join('')}</ol></section>` : `<section class="block">${head('searchTrends', 'trends/', 'allTrends')}<div class="glass pad reveal">${geoBlock()}</div></section>`}
  ${sectionBlock('sports', 'sportsNews', 'allSports')}
  <div class="cols block">
    <section>${head('wire', 'news/', 'allNews', 'wireSub')}<div class="glass pad reveal">${wire((news.items || []).slice(0, 10), { thumbs: true })}</div></section>
    <aside class="side">
      <section class="glass pad reveal">${head('devTalk')}${hnBlock(5)}</section>
    </aside>
  </div>
  <section class="block">${head('apps', apps.length ? 'apps/' : '', 'allApps')}${apps.length ? `<div class="apps">${apps.slice(0, 8).map(appTile).join('')}</div>` : appsEmpty()}</section>
</div>`,
});

// STORIES
page({
  path: 'articles/', title: S.stories[0], active: 'stories', description: S.stories[0],
  body: `<div class="wrap"><header class="ph"><h1 class="mega split">${T('stories')}</h1></header>${articles.length ? `<div class="stories">${articles.map((a, i) => storyCard(a, i === 0 ? 'wide' : '')).join('')}</div>` : `<p class="glass pad">${T('noArticles')}</p>`}${ad('list')}</div>`,
});
for (const a of articles) {
  const related = articles.filter((x) => x.slug !== a.slug).slice(0, 3);
  page({
    path: `articles/${a.slug}/`, title: a.title, description: summaryOf(a), type: 'article', active: 'stories', cls: 'reading', image: a.image ? abs(a.image) : '',
    jsonld: { '@context': 'https://schema.org', '@type': 'NewsArticle', headline: a.title, description: summaryOf(a), image: [a.image ? abs(a.image) : abs('assets/og.png')], datePublished: a.date, dateModified: a.updated || a.date, inLanguage: 'ar', author: { '@type': 'Organization', name: cfg.name }, publisher: { '@type': 'Organization', name: cfg.name, logo: { '@type': 'ImageObject', url: abs('assets/logo.svg') } }, mainEntityOfPage: abs(`articles/${a.slug}/`), citation: (a.sources || []).map((s) => s.url) },
    body: `<div class="progress" aria-hidden="true"></div>
<article class="post wrap" data-slug="${esc(a.slug)}" data-tr-langs="${esc(trLangs(a.slug).join(','))}" style="--h:${catOf(a.category)[3]}">
  <header class="post-hero">
    <div class="post-img"><img src="${imgOf(a)}" alt="" fetchpriority="high" data-parallax></div>
    <div class="post-h glass">
      <span class="chip">${catT(a.category)}</span>
      <h1 class="mega split">${esc(a.title)}</h1>
      <p class="post-d">${esc(summaryOf(a))}</p>
      <p class="post-m">${time(a.updated || a.date)}<span>${minutes(a.body)} ${T('minRead')}</span>${badge(a)}</p>
      <p class="post-act"><button class="pillbtn ghost" data-listen ${LANGS.map((l, i) => `data-play-${l}="${esc(S.listen[i])}" data-stop-${l}="${esc(S.pause[i])}"`).join(' ')}><svg viewBox="0 0 24 24" class="ic-play"><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg><svg viewBox="0 0 24 24" class="ic-stop"><path d="M8 5v14M16 5v14"/></svg><span class="lbl">${T('listen')}</span></button><button class="pillbtn" data-tr-article><svg viewBox="0 0 24 24"><path d="M4 5h9M8.5 3v2M6 5c0 4 2.5 7 6 8.5M11 5c-.5 3.5-3 7-7 9"/><path d="m12 21 4.5-10 4.5 10M13.5 18h6"/></svg>${T('translate')}</button><button class="pillbtn ghost" data-share>${T('share')}</button></p>
    </div>
  </header>
  <div class="post-body glass">
    <p class="tr-bar" hidden><span class="tr-now">${T('translatedTo')} <b class="tr-name"></b></span><button class="linkish" data-tr-original>${T('showOriginal')}</button></p>
    ${(a.key_points || []).length ? `<section class="kp-box reveal"><h2>${T('keyPoints')}</h2><ul class="kp">${a.key_points.map((k) => `<li>${esc(k)}</li>`).join('')}</ul></section>` : ''}
    <div class="prose">${md(a.body)}</div>
    <p class="ai-note">${T('aiNote')}${a.image ? ` ${T('artNote')}` : ''}</p>
    ${ad('article')}
    ${(a.sources || []).length ? `<section class="sources"><h2>${T('sources')}</h2><ol>${a.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(s.title || host(s.url))}</a><small>${esc(s.publisher || host(s.url))}</small></li>`).join('')}</ol></section>` : ''}
  </div>
</article>
${related.length ? `<div class="wrap"><section class="block">${head('related')}<div class="stories">${related.map((r) => storyCard(r)).join('')}</div></section></div>` : ''}`,
  });
}

sectionPage('sudan', 'sudanNews');
sectionPage('sports', 'sportsNews');

// TRENDS
page({
  path: 'trends/', title: S.trends[0], active: 'trends', description: S.whyTrending[0],
  body: `<div class="wrap"><header class="ph"><h1 class="mega split">${T('whyTrending')}</h1></header>
${explained.length ? `<ol class="trends">${explained.map(trendCard).join('')}</ol>` : ''}
<div class="panels block">
<section class="glass pad reveal">${head('searchTrends')}${geoBlock()}</section>
<section class="glass pad reveal">${head('devTalk')}${hnBlock(10)}</section>
<section class="glass pad reveal">${head('newRepos')}${ghBlock(8)}</section>
</div>${ad('list')}</div>`,
});

// NEWS
page({
  path: 'news/', title: S.news[0], active: 'news', description: S.wireSub[0],
  body: `<div class="wrap narrow-w"><header class="ph"><h1 class="mega split">${T('wire')}</h1><p>${T('wireSub')}</p></header>
<div class="seg" data-filter="news"><button aria-pressed="true" data-v="all">${T('allLangs')}</button><button aria-pressed="false" data-v="ar">العربية</button><button aria-pressed="false" data-v="en">English</button><button aria-pressed="false" data-v="fr">Français</button></div>
<div class="glass pad">${wire(news.items || [], { thumbs: true, filter: true })}</div>${ad('list')}</div>`,
});

// APPS
page({
  path: 'apps/', title: S.apps[0], active: 'apps', description: 'تطبيقات أندرويد بتصميم أنيق وخصوصية واضحة.',
  body: `<div class="wrap"><header class="ph"><h1 class="mega split">${T('apps')}</h1></header>${apps.length ? `<div class="apps">${apps.map(appTile).join('')}</div>` : appsEmpty()}${ad('list')}</div>`,
});
for (const a of apps) {
  const desc = plain(a.short);
  page({
    path: `apps/${a.slug}/`, title: a.name, description: desc, active: 'apps', type: 'product',
    jsonld: { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: a.name, operatingSystem: 'Android', applicationCategory: a.category || 'UtilitiesApplication', softwareVersion: a.version, description: desc, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, ...(a.icon ? { image: abs(a.icon) } : {}) },
    body: `<div class="wrap narrow-w"><div class="glass pad app-page">
  <header class="app-h">${appIcon(a, 112)}<div><h1 class="mega">${esc(a.name)}</h1><p>${TL(a.short)}</p><small>${T('version')} ${esc(a.version || '')}</small></div></header>
  <div class="actions">${a.play ? `<a class="btn" href="${esc(a.play)}" target="_blank" rel="noopener">${T('getPlay')}</a>` : ''}${a.apk ? `<a class="btn${a.play ? ' ghost' : ''}" href="${esc(a.apk)}" rel="nofollow">${T('download')}</a>` : ''}${a.privacy ? `<a class="btn ghost" href="${u(`apps/${a.slug}/privacy-policy.html`)}">${T('appPrivacy')}</a>` : ''}</div>
  ${a.apk ? `<p class="fine">${T('safeDl')}</p>` : ''}
  <div class="prose">${LANGS.filter((l) => a.description?.[l]).length > 1 ? `<div class="t">${LANGS.map((l) => `<div lang="${l}">${md(a.description[l] || a.description.ar || '')}</div>`).join('')}</div>` : md(plain(a.description))}</div></div></div>`,
  });
}

// TRANSLATIONS
for (const a of articles) {
  for (const l of trLangs(a.slug)) {
    const t = readJson(path.join(TR_DIR, a.slug, `${l}.json`), null);
    if (t) write(`articles/${a.slug}/t/${l}.json`, JSON.stringify({ lang: l, dir: RTL.has(l) ? 'rtl' : 'ltr', title: t.title, description: t.description, html: md(t.body) }));
  }
}

// SEARCH
page({
  path: 'search/', title: S.search[0], active: 'search', description: S.searchPh[0],
  body: `<div class="wrap narrow-w"><header class="ph"><h1 class="mega split">${T('search')}</h1></header><form class="search glass" role="search" action="${u('search/')}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/></svg><input type="search" name="q" id="q" autocomplete="off" enterkeyhint="search" ${LANGS.map((l, i) => `data-ph-${l}="${esc(S.searchPh[i])}"`).join(' ')} placeholder="${esc(S.searchPh[0])}" aria-label="${esc(S.search[0])}"></form><ol class="results" id="results" ${LANGS.map((l, i) => `data-empty-${l}="${esc(S.noResults[i])}"`).join(' ')}></ol></div>`,
});
write('search.json', JSON.stringify([
  ...apps.map((a) => ({ t: a.name, d: plain(a.short), u: u(`apps/${a.slug}/`), k: 'app' })),
  ...articles.map((a) => ({ t: a.title, d: summaryOf(a), u: u(`articles/${a.slug}/`), k: 'article' })),
  ...explained.map((t) => ({ t: t.term, d: t.why.ar, u: t.news || `https://www.google.com/search?q=${encodeURIComponent(t.term)}`, k: 'news' })),
  ...(news.items || []).slice(0, 160).map((n) => ({ t: n.title, d: n.source, u: n.link, k: 'news' })),
]));

// STATIC PAGES
const pagesSrc = readJson(path.join(ROOT, 'content', 'pages.json'), {});
for (const [slug, pg] of Object.entries(pagesSrc)) {
  const fill = (s) => String(s).replaceAll('{{name}}', cfg.name).replaceAll('{{repo}}', cfg.repo).replaceAll('{{email}}', cfg.contactEmail || '—').replaceAll('{{whatsapp}}', cfg.contactWhatsapp || '—').replaceAll('{{date}}', BUILD.slice(0, 10));
  const blocks = LANGS.map((l) => `<div lang="${l}">${md(fill(pg[l] || ''))}${ADS && pg[`ads_${l}`] ? md(fill(pg[`ads_${l}`])) : ''}</div>`).join('');
  page({ path: `${slug}/`, title: pg.title.ar, description: pg.description || pg.title.ar, body: `<div class="wrap narrow-w"><header class="ph"><h1 class="mega split">${TL(pg.title)}</h1></header><div class="glass pad">${slug === 'about' ? `<div class="about-sig">${signature(true)}</div>` : ''}<div class="prose t">${blocks}</div></div></div>` });
}

// 404, feeds, sitemap…
page({ path: '404.html', title: '404', noindex: true, body: `<div class="wrap narrow-w lost glass pad"><p class="lost-n" aria-hidden="true">404</p><h1>${T('notFound')}</h1><a class="btn" href="${u()}">${T('backHome')}</a></div>` });
write('feed.xml', `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${esc(cfg.name)}</title><link>${abs()}</link><description>${esc(plain(cfg.tagline))}</description><language>ar</language><lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${articles.slice(0, 30).map((a) => `<item><title>${esc(a.title)}</title><link>${abs(`articles/${a.slug}/`)}</link><guid>${abs(`articles/${a.slug}/`)}</guid><pubDate>${new Date(a.updated || a.date).toUTCString()}</pubDate><description>${esc(summaryOf(a))}</description></item>`).join('\n')}
</channel></rss>`);
const urls = ['', 'articles/', 'trends/', 'sudan/', 'sports/', 'news/', 'apps/', ...Object.keys(pagesSrc).map((s) => `${s}/`), ...apps.map((a) => `apps/${a.slug}/`), ...articles.map((a) => `articles/${a.slug}/`)];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((p) => `<url><loc>${abs(p)}</loc><lastmod>${BUILD.slice(0, 10)}</lastmod></url>`).join('')}</urlset>`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${abs('sitemap.xml')}\n`);
if (ADS) write('ads.txt', `google.com, ${ADS.client.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);
write('manifest.webmanifest', JSON.stringify({ name: cfg.name, short_name: cfg.name, description: plain(cfg.tagline), start_url: u(), scope: u(), display: 'standalone', background_color: '#0d0b22', theme_color: '#3b2ef0', lang: 'ar', dir: 'rtl', icons: [{ src: u('assets/logo.svg'), sizes: 'any', type: 'image/svg+xml', purpose: 'any' }] }));
if (cfg.domain) write('CNAME', cfg.domain + '\n');
write('.nojekyll', '');
console.log(`Built ${BASE_URL}: ${articles.length} stories, ${explained.length} explained trends, ${(news.items || []).length} news, ${apps.length} apps.`);
