// Static site generator → dist/. Zero dependencies.
// Arabic at /, English at /en/, French at /fr/ — each page fully in its language.
// Any other language: the whole page is translated live in the browser (assets/app.js).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, DATA, config, readJson, esc, md, listArticles, clip, hash, slugify, audienceLangs, licenseUrlOf, safeUrl, isNoiseTrendTerm, isStrongTrend, isReady, isSearchTrend, isWithdrawn } from './lib.mjs';
import { isOpen } from './quality.mjs';
import { entries, twins, near } from './similar.mjs';
import { PhotoSet } from './photos.mjs';

const cfg = config();
const OUT = path.join(ROOT, 'dist');
const BASE_URL = (cfg.domain ? `https://${cfg.domain}` : cfg.baseUrl).replace(/\/$/, '');
const BASE = new URL(BASE_URL + '/').pathname;
// ads: set adsense.client ("ca-pub-…") in config.json → automatic ads; add slots (home, list, article, articleEnd) for fixed places.
// ADS_PREVIEW=1 node scripts/build.mjs → shows where the ads will be, without Google.
const PREVIEW = process.env.ADS_PREVIEW === '1';
// the whole AdSense script, its address or "pub-…" pasted as the client also works: only the number is kept
const PUB = String(cfg.adsense?.client || '').match(/pub-(\d{10,20})/)?.[1];
const ADS = PUB ? { ...cfg.adsense, client: `ca-pub-${PUB}` } : PREVIEW ? { client: '', slots: { home: '1', list: '1', article: '1', articleEnd: '1' } } : null;
const BUILD = new Date().toISOString();
const EMAIL = cfg.contactEmail || '';
const WA = String(cfg.contactWhatsapp || '').replace(/[^\d]/g, '');
const WA_URL = WA ? `https://wa.me/${WA}` : '';
const COMMUNITY = cfg.community?.url && cfg.community?.anonKey ? cfg.community : null;
const INDEXNOW_KEY = cfg.indexNowKey || hash(`${cfg.repo}|indexnow`, 32);

const newsRaw = readJson(path.join(DATA, 'news.json'), { items: [] });
const news = { ...newsRaw, items: (newsRaw.items || []).filter((n) => n.date && !isNaN(new Date(n.date)) && Date.now() - new Date(n.date).getTime() < 4 * 864e5) };
const trends = readJson(path.join(DATA, 'trends.json'), { google: {} });
const explainedRaw = readJson(path.join(DATA, 'trends-explained.json'), { items: [] });
const explainedIsFresh = explainedRaw.updated && (Date.now() - new Date(explainedRaw.updated).getTime() < 48 * 3600e3);
const explained = explainedIsFresh
  ? (explainedRaw.items || []).filter((t) => !isNoiseTrendTerm(t.term) && (t.countries || []).some((c) => (cfg.trendGeos || []).includes(c)))
  : [];
const sectionsRaw = readJson(path.join(DATA, 'sections.json'), {});
const sections = Object.fromEntries(Object.entries(sectionsRaw).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, [...v.filter((n) => n.lang === 'ar' && n.date && Date.now() - new Date(n.date).getTime() < 4 * 864e5), ...v.filter((n) => n.lang !== 'ar' && n.date && Date.now() - new Date(n.date).getTime() < 4 * 864e5)]]));
const apps = readJson(path.join(DATA, 'apps.json'), { apps: [] }).apps.filter((a) => a.visible);
const writtenArticles = listArticles();
const allArticles = writtenArticles.filter((a) => !isWithdrawn(a));
// a complete article for each trending topic (scripts/research-stories.mjs → data/trend-articles/)
const TA_DIR = path.join(DATA, 'trend-articles');
const writtenTrends = (fs.existsSync(TA_DIR) ? fs.readdirSync(TA_DIR).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(TA_DIR, f), null)) : [])
  .filter((a) => a?.slug && a.body?.ar && a.title?.ar && !isNoiseTrendTerm(a.term) && isStrongTrend(a)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
const allTrendArts = writtenTrends.filter((a) => !isWithdrawn(a));
// No AI-made picture is shown: until a real photo is found the story gets the site's own title card.
// (A picture the owner made or uploaded in SiteStudio carries neither mark and stays.)
for (const a of [...allArticles, ...allTrendArts]) if (String(a.image || '').startsWith('assets/stories/') && (a.image_ai || a.image_prompt)) a.image = '';
// Pictures taken from other publishers' servers are never shown (their rights, their speed); the page opens with its title until
// a free, credited photo is found. Neither is a "related" file photo that already illustrates another subject.
{
  const seen = new Set([...allArticles, ...allTrendArts].filter((a) => a.archive && !a.archive.related).map((a) => a.archive.file));
  for (const a of [...allArticles, ...allTrendArts]) {
    if (/^https?:/.test(a.image || '')) a.image = '';
    if (a.archive && a.image === a.archive.wide && /screen ?shot|simulation|\bplot\b|diagram|\bchart\b|\blogo\b|freier.?fall|\.py\b/i.test(`${a.archive.title} ${a.archive.name?.en}`)) a.image = '';   // a screen or a drawing is not a news photo
    if (a.archive?.related && a.image === a.archive.wide) { if (seen.has(a.archive.file)) a.image = ''; else seen.add(a.archive.file); }
  }
}
// One picture, one story: should two writers (phone and cloud) ever pick the same one, only the oldest story keeps it.
{
  const taken = new PhotoSet();
  for (const a of [...allArticles, ...allTrendArts].sort((x, y) => String(x.published || x.date).localeCompare(String(y.published || y.date)))) {
    const all = [...(a.photos || []), ...(a.archive ? [a.archive] : [])], cover = all.find((p) => p.wide === a.image || p.file === a.image);
    const lost = new Set(all.filter((p) => taken.has(p.title)));
    all.forEach((p) => taken.add(p.title));
    if (!lost.size) continue;
    if (a.photos) a.photos = a.photos.filter((p) => !lost.has(p));
    if (a.archive && lost.has(a.archive)) delete a.archive;
    if (cover && lost.has(cover)) a.image = a.photos?.[0]?.wide || a.archive?.wide || '';
  }
}
// one page per event: the others lead to it (scripts/similar.mjs)
const twinOf = twins(entries(allArticles, allTrendArts));
const articles = allArticles.filter((a) => !twinOf.has(`articles/${a.slug}/`));
const trendArts = allTrendArts.filter((a) => !twinOf.has(`trends/${a.slug}/`));
// Lists, search engines and ads only get the complete stories (isReady in lib.mjs); the others stay readable at their address.
// data/quality.json (scripts/quality.mjs): with "gate": "approved" a story needs that pass AND an approval before it is
// offered to search engines, lists and ads; until then it stays readable at its address only, with noindex.
const openArticle = (a) => isReady(a) && isOpen(`articles/${a.slug}/`, a), openTrend = (a) => isReady(a) && isOpen(`trends/${a.slug}/`, a);
const readyArticles = articles.filter(openArticle), readyTrends = trendArts.filter(openTrend);
// config.trendsInSearch: "best" offers only the best trend stories (isSearchTrend) to search engines and the home page, without ads;
// true offers all the complete ones, with ads; false none
const TREND_ADS = cfg.trendsInSearch === true;
const searchTrends = readyTrends.filter((a) => TREND_ADS || (cfg.trendsInSearch === 'best' && isSearchTrend(a)));
const trendOut = ((ok) => (a) => ok.has(a))(new Set(searchTrends));
const closest = (() => {
  const all = near(entries(articles, trendArts), 60), ok = new Set([...readyArticles, ...searchTrends]);
  return new Map([...all].map(([id, l]) => [id, l.filter((e) => ok.has(e.x)).slice(0, 12)]));
})();
const trendArt = new Map(allTrendArts.map((a) => { const t = twinOf.get(`trends/${a.slug}/`); return [String(a.term).toLowerCase(), t ? trendArts.find((x) => `trends/${x.slug}/` === t) : a]; }).filter(([, a]) => a && isReady(a)));

// ---------- languages ----------
const CORE = ['ar', 'en', 'fr'];
const PFX = { ar: '', en: 'en/', fr: 'fr/' };
for (const l of cfg.languages || []) if (!(l.code in PFX)) PFX[l.code] = `${l.code}/`;   // extra story languages: /<lang>/…
const LOCALE = { ar: 'ar_AR', en: 'en_US', fr: 'fr_FR', es: 'es_ES', de: 'de_DE', tr: 'tr_TR', ur: 'ur_PK', id: 'id_ID', pt: 'pt_BR', it: 'it_IT', ru: 'ru_RU', zh: 'zh_CN', hi: 'hi_IN', fa: 'fa_IR', ms: 'ms_MY', bn: 'bn_BD', ja: 'ja_JP', ko: 'ko_KR', nl: 'nl_NL', pl: 'pl_PL', sw: 'sw_KE', ha: 'ha_NG', so: 'so_SO', am: 'am_ET' };
const NAME = { ar: 'العربية', en: 'English', fr: 'Français' };
let L = 'ar', LI = 0;
const clean = (p) => String(p || '').replace(/^\//, '');
const ua = (p = '') => BASE + clean(p);                       // assets & shared files
const u = (p = '', l = L) => BASE + PFX[l] + clean(p);         // pages in a language
const abs = (p = '', l = L) => BASE_URL + '/' + PFX[l] + clean(p);
const absA = (p = '') => BASE_URL + '/' + clean(p);

const S = {
  home: ['الرئيسية', 'Home', 'Accueil'],
  homeTitle: ['أخبار اليوم: السودان والعالم والتقنية والرياضة', 'World News Today: Tech, Sudan, Sports and Trends', 'Actualités du jour : monde, Soudan, tech et sport'],
  homeDesc: ['آخر أخبار اليوم من السودان والعالم والتقنية والرياضة، مع تحليلات من عدة مصادر وأبرز المواضيع الرائجة عالمياً، بالعربية والإنجليزية والفرنسية.', 'Today’s news from around the world: technology, Sudan, business and sports, with analysis drawn from several sources and the topics trending worldwide.', 'L’actualité du jour dans le monde : technologie, Soudan, économie et sport, avec des analyses croisant plusieurs sources et les grandes tendances mondiales.'],
  newsDesc: ['كل الأخبار والتحليلات: السياسة والاقتصاد والتقنية والعلوم والصحة والرياضة، مع روابط المصادر في كل مقال.', 'All news and analysis: world affairs, business, technology, science, health and sports, with the sources linked in every article.', 'Toutes les actualités et analyses : monde, économie, technologie, sciences, santé et sport, avec les sources citées dans chaque article.'],
  sudanDesc: ['آخر أخبار السودان اليوم: التطورات السياسية والأمنية والوضع الإنساني والاقتصاد، من مصادر متعددة.', 'Latest Sudan news today: politics, security, the humanitarian situation and the economy, from several sources.', 'Dernières nouvelles du Soudan : politique, sécurité, situation humanitaire et économie, à partir de plusieurs sources.'],
  sportsDesc: ['آخر الأخبار الرياضية اليوم: كرة القدم والبطولات والانتقالات وأبرز نتائج المباريات وتحليلاتها.', 'Latest sports news today: football, tournaments, transfers and the main matches explained.', 'Dernières actualités sportives : football, compétitions, transferts et grands matchs expliqués.'],
  newsroom: ['فريق التحرير', 'Newsroom', 'La rédaction'],
  latestTrends: ['أحدث المقالات الرائجة', 'Latest trending stories', 'Derniers articles tendance'],
  movedTo: ['انتقلت هذه الصفحة إلى عنوان جديد.', 'This page has moved to a new address.', 'Cette page a changé d’adresse.'],
  goThere: ['فتح الصفحة', 'Open the page', 'Ouvrir la page'],
  news: ['الأخبار', 'News', 'Actualités'],
  trends: ['الرائج', 'Trending', 'Tendances'],
  apps: ['التطبيقات', 'Apps', 'Applications'],
  sudan: ['السودان', 'Sudan', 'Soudan'],
  sports: ['الرياضة', 'Sports', 'Sport'],
  search: ['بحث', 'Search', 'Recherche'],
  searchPh: ['ابحث في الأخبار والرائج والتطبيقات', 'Search news, trends and apps', 'Rechercher actualités, tendances et apps'],
  about: ['من نحن', 'About us', 'À propos'],
  contact: ['تواصل معنا', 'Contact', 'Contact'],
  privacy: ['سياسة الخصوصية', 'Privacy policy', 'Confidentialité'],
  terms: ['شروط الاستخدام', 'Terms of use', 'Conditions d’utilisation'],
  editorial: ['سياسة التحرير', 'Editorial policy', 'Charte éditoriale'],
  menu: ['القائمة', 'Menu', 'Menu'],
  close: ['إغلاق', 'Close', 'Fermer'],
  latest: ['آخر الأخبار', 'Latest news', 'Dernières actualités'],
  allNews: ['كل الأخبار', 'All news', 'Toutes les actualités'],
  allCats: ['الكل', 'All', 'Tout'],
  trendsTitle: ['الرائج حول العالم', 'Trending around the world', 'Tendances dans le monde'],
  trendsSub: ['أكثر ما يبحث عنه الناس اليوم، مع ملخص كامل لكل موضوع.', 'What people search for most today, with a full summary of each topic.', 'Ce que l’on recherche le plus aujourd’hui, avec un résumé complet de chaque sujet.'],
  allTrends: ['كل الرائج', 'All trends', 'Toutes les tendances'],
  sudanNews: ['آخر أخبار السودان', 'Latest from Sudan', 'Dernières nouvelles du Soudan'],
  sportsNews: ['آخر الأخبار الرياضية', 'Latest sports news', 'Dernières actus sport'],
  more: ['المزيد', 'More', 'Plus'],
  wire: ['عناوين من المصادر', 'Headlines from the sources', 'Titres des sources'],
  wireSub: ['آخر العناوين كما نشرتها المواقع، مع رابط الأصل.', 'The latest headlines as published, linked to the original.', 'Les derniers titres tels que publiés, avec le lien d’origine.'],
  keyPoints: ['أهم النقاط', 'Key points', 'L’essentiel'],
  minRead: ['د قراءة', 'min read', 'min de lecture'],
  sourcesN: ['مصادر', 'sources', 'sources'],
  sources: ['المصادر', 'Sources', 'Sources'],
  source: ['المصدر', 'Source', 'Source'],
  share: ['مشاركة', 'Share', 'Partager'],
  copied: ['تم نسخ الرابط', 'Link copied', 'Lien copié'],
  updated: ['آخر تحديث', 'Updated', 'Mis à jour'],
  noResults: ['لا نتائج. جرّب كلمة أقصر أو تهجئة أخرى.', 'No results. Try a shorter word or another spelling.', 'Aucun résultat. Essayez un mot plus court ou une autre orthographe.'],
  allLangs: ['كل اللغات', 'All languages', 'Toutes les langues'],
  notFound: ['هذه الصفحة غير موجودة أو نُقلت.', 'This page doesn’t exist or has moved.', 'Cette page n’existe pas ou a été déplacée.'],
  backHome: ['العودة إلى الرئيسية', 'Back to home', 'Retour à l’accueil'],
  related: ['أخبار أخرى', 'More news', 'Autres actualités'],
  theme: ['المظهر', 'Theme', 'Thème'],
  themeSys: ['تلقائي', 'Auto', 'Auto'], themeLight: ['فاتح', 'Light', 'Clair'], themeDark: ['داكن', 'Dark', 'Sombre'],
  lang: ['اللغة', 'Language', 'Langue'],
  siteLangs: ['لغة الموقع', 'Site language', 'Langue du site'],
  moreLangs: ['كل لغات العالم — يُترجم الموقع كاملاً فوراً', 'Every language — the whole site is translated instantly', 'Toutes les langues — tout le site traduit instantanément'],
  findLang: ['ابحث عن لغة…', 'Find a language…', 'Chercher une langue…'],
  translating: ['جارٍ الترجمة…', 'Translating…', 'Traduction…'],
  trFailed: ['تعذّرت الترجمة الآن. تحقّق من الاتصال وحاول مجدداً.', 'Translation failed. Check your connection and try again.', 'Échec de la traduction. Vérifiez la connexion et réessayez.'],
  translatedTo: ['الموقع مترجم إلى', 'Site translated to', 'Site traduit en'],
  autoTr: ['ترجمة تلقائية', 'Automatic translation', 'Traduction automatique'],
  showOriginal: ['عرض الأصل', 'Show original', 'Voir l’original'],
  translate: ['ترجمة', 'Translate', 'Traduire'],
  textSmaller: ['تصغير الخط', 'Smaller text', 'Texte plus petit'],
  textBigger: ['تكبير الخط', 'Bigger text', 'Texte plus grand'],
  listen: ['استمع', 'Listen', 'Écouter'],
  pause: ['إيقاف', 'Pause', 'Pause'],
  toTop: ['إلى الأعلى', 'Back to top', 'Haut de page'],
  searchTrends: ['البحث الرائج حسب الدولة', 'Trending searches by country', 'Recherches tendance par pays'],
  artNote: ['صورة توضيحية', 'Illustration', 'Illustration'],
  appsSoon: ['تطبيقات جديدة في الطريق', 'New apps are on the way', 'De nouvelles apps arrivent'],
  appsSoonSub: ['نعمل على تطبيقات تستحق مكانها في هاتفك.', 'We are building apps worth a place on your phone.', 'Nous préparons des apps qui méritent leur place sur votre téléphone.'],
  download: ['تحميل التطبيق', 'Download the app', 'Télécharger l’app'],
  getPlay: ['احصل عليه من Google Play', 'Get it on Google Play', 'Disponible sur Google Play'],
  version: ['الإصدار', 'Version', 'Version'],
  appPrivacy: ['خصوصية التطبيق', 'App privacy', 'Confidentialité de l’app'],
  safeDl: ['ملف موقّع من المطوّر.', 'Signed by the developer.', 'Signé par le développeur.'],
  now: ['الآن', 'Now', 'En ce moment'],
  sections: ['الأقسام', 'Sections', 'Rubriques'],
  site: ['الموقع', 'Site', 'Site'],
  writeUs: ['راسلنا على', 'Write to us at', 'Écrivez-nous à'],
  waChat: ['تحدث معنا على واتساب', 'Chat with us on WhatsApp', 'Discutez avec nous sur WhatsApp'],
  gmail: ['راسلنا عبر Gmail', 'Email us with Gmail', 'Écrivez-nous avec Gmail'],
  cookieTitle: ['خصوصيتك وملفات تعريف الارتباط', 'Your privacy and cookies', 'Votre vie privée et les cookies'],
  cookieText: ['نحفظ اختياراتك (اللغة والمظهر) على جهازك ليعمل الموقع. وبموافقتك فقط، قد تُستخدم ملفات تعريف الارتباط للإعلانات المخصّصة وقياس الزيارات. وقبل اختيارك تظهر إعلانات غير مخصّصة فقط.', 'We keep your choices (language, theme) on your device so the site works. Only with your consent, cookies may be used for personalised ads and visit statistics. Until you choose, only non-personalised ads are shown.', 'Nous gardons vos choix (langue, thème) sur votre appareil pour faire fonctionner le site. Avec votre accord seulement, des cookies peuvent servir aux publicités personnalisées et aux statistiques. Avant votre choix, seules des publicités non personnalisées s’affichent.'],
  cookieAccept: ['قبول الكل', 'Accept all', 'Tout accepter'],
  cookieRefuse: ['رفض الكل', 'Reject all', 'Tout refuser'],
  cookieCustom: ['تخصيص', 'Customise', 'Personnaliser'],
  cookieSave: ['حفظ اختياري', 'Save my choice', 'Enregistrer mon choix'],
  cookieMore: ['سياسة الخصوصية', 'Privacy policy', 'Politique de confidentialité'],
  ckNeed: ['ضرورية', 'Necessary', 'Nécessaires'], ckNeedD: ['اللغة والمظهر وحجم الخط. لا يعمل الموقع جيداً من دونها.', 'Language, theme and text size. The site needs them to work well.', 'Langue, thème et taille du texte. Nécessaires au bon fonctionnement.'],
  ckAds: ['إعلانات مخصّصة', 'Personalised ads', 'Publicités personnalisées'], ckAdsD: ['إعلانات أقرب لاهتماماتك. عند الرفض تظهر إعلانات عامة فقط.', 'Ads closer to your interests. If refused, only general ads are shown.', 'Des annonces proches de vos centres d’intérêt. En cas de refus, annonces générales uniquement.'],
  ckStats: ['قياس الزيارات', 'Visit statistics', 'Statistiques de visite'], ckStatsD: ['أرقام مجمّعة تساعدنا على تحسين الموقع.', 'Aggregated numbers that help us improve the site.', 'Des chiffres agrégés qui nous aident à améliorer le site.'],
  ckAlways: ['دائماً', 'Always on', 'Toujours actifs'],
  adLabel: ['إعلان', 'Advertisement', 'Publicité'],
  photo: ['الصورة', 'Photo', 'Photo'], archPhoto: ['صورة أرشيفية', 'File photo', 'Photo d’archives'], archive: ['أرشيف', 'archive', 'archives'],
  archives: ['الأرشيف', 'Archive', 'Archives'], archivesSub: ['كل ما نشرناه، شهراً بشهر', 'Everything we published, month by month', 'Tout ce que nous avons publié, mois par mois'],
  posts: ['منشور', 'posts', 'articles'],
  moreOn: ['المزيد عن', 'More about', 'En savoir plus sur'],
  topicSub: ['كل ما نشرناه عن', 'Everything we published about', 'Tous nos articles sur'],
  topics: ['شخصيات في الأخبار', 'People in the news', 'Personnalités à la une'],
  cookieSettings: ['إعدادات الخصوصية والإعلانات', 'Privacy and ad settings', 'Confidentialité et publicités'],
  bigReads: ['قصص كبرى', 'Big stories', 'Grands récits'],
  rateTitle: ['ما رأيك في هذا المقال؟', 'What did you think of this article?', 'Qu’avez-vous pensé de cet article ?'],
  rateThanks: ['شكراً لتقييمك!', 'Thanks for your rating!', 'Merci pour votre note !'],
  ratings: ['تقييم', 'ratings', 'notes'],
  comments: ['التعليقات', 'Comments', 'Commentaires'],
  ours: ['من تحريرنا', 'Our story', 'Notre article'],
  readAlso: ['اقرأ أيضاً', 'Read also', 'À lire aussi'],
  older: ['الأقدم', 'Older', 'Plus ancien'], newer: ['الأحدث', 'Newer', 'Plus récent'], pageN: ['صفحة', 'Page', 'Page'],
  noComments: ['لا تعليقات بعد. كن أول من يعلّق.', 'No comments yet. Be the first.', 'Pas encore de commentaire. Soyez le premier.'],
  yourName: ['اسمك', 'Your name', 'Votre nom'],
  yourComment: ['اكتب تعليقك…', 'Write your comment…', 'Écrivez votre commentaire…'],
  send: ['نشر التعليق', 'Post comment', 'Publier'],
  sent: ['تم نشر تعليقك.', 'Your comment is published.', 'Votre commentaire est publié.'],
  sendFail: ['تعذّر النشر. تحقّق من النص وحاول لاحقاً.', 'Could not post. Check your text and try again later.', 'Échec de la publication. Vérifiez le texte et réessayez plus tard.'],
  commentRules: ['التعليقات عامة. لا روابط ولا إساءة؛ تُحذف المخالفات.', 'Comments are public. No links, no abuse; violations are removed.', 'Les commentaires sont publics. Pas de liens ni d’insultes ; les abus sont supprimés.'],
  catNews: ['أخبار', 'news', 'actualités'],
  readFull: ['اقرأ المقال كاملاً', 'Read the full article', 'Lire l’article complet'],
  trendingIn: ['رائج في', 'Trending in', 'Tendance en'],
  save: ['حفظ', 'Save', 'Enregistrer'],
  savedOn: ['محفوظ', 'Saved', 'Enregistré'],
  savedMsg: ['حُفظ المقال على هذا الجهاز', 'Story saved on this device', 'Article enregistré sur cet appareil'],
  unsavedMsg: ['أُزيل من المحفوظات', 'Removed from saved', 'Retiré des enregistrements'],
  savedList: ['محفوظاتك', 'Saved stories', 'Articles enregistrés'],
  install: ['تثبيت التطبيق', 'Install the app', 'Installer l’application'],
  offline: ['لا يوجد اتصال بالإنترنت', 'You are offline', 'Vous êtes hors ligne'],
  retry: ['إعادة المحاولة', 'Try again', 'Réessayer'],
  reply: ['نرد عادة خلال يوم أو يومين.', 'We usually reply within one or two days.', 'Nous répondons en général sous un ou deux jours.'],
};
const CAT = {
  tech: ['تقنية', 'Tech', 'Tech', 255], world: ['العالم', 'World', 'Monde', 215], business: ['اقتصاد', 'Business', 'Économie', 160],
  science: ['علوم', 'Science', 'Sciences', 190], culture: ['ثقافة وفن', 'Culture', 'Culture', 320], sports: ['رياضة', 'Sports', 'Sport', 140], health: ['صحة', 'Health', 'Santé', 170], sudan: ['السودان', 'Sudan', 'Soudan', 28],
  apps: ['تطبيقات', 'Apps', 'Apps', 265], trends: ['رائج', 'Trending', 'Tendance', 300], guide: ['دليل', 'Guide', 'Guide', 230],
};
const T = (k) => esc(S[k][LI]);
const PL = (obj) => (typeof obj === 'string' ? obj : obj?.[L] || obj?.ar || obj?.en || '');
const TL = (obj) => esc(PL(obj));
const catOf = (c) => CAT[c] || CAT.tech;
const catT = (c) => esc(catOf(c)[LI]);
const time = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : `<time datetime="${d.toISOString()}" data-rel>${d.toISOString().slice(0, 10)}</time>`; };
const host = (link) => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return ''; } };
const minutes = (txt) => Math.max(2, Math.round(String(txt).split(/\s+/).length / 200));
const summaryOf = (a) => a.summary || a.description || '';
const FLAG = { IQ: '🇮🇶', KR: '🇰🇷', MX: '🇲🇽', ES: '🇪🇸', IT: '🇮🇹', TR: '🇹🇷', ID: '🇮🇩', NG: '🇳🇬', CA: '🇨🇦', AU: '🇦🇺', BR: '🇧🇷', JP: '🇯🇵', SD: '🇸🇩', SA: '🇸🇦', EG: '🇪🇬', MA: '🇲🇦', AE: '🇦🇪', DZ: '🇩🇿', US: '🇺🇸', FR: '🇫🇷', GB: '🇬🇧', TN: '🇹🇳', DE: '🇩🇪', IN: '🇮🇳' };
const COUNTRY = { IQ: ['العراق', 'Iraq', 'Irak'],  GB: ['بريطانيا', 'United Kingdom', 'Royaume-Uni'], IN: ['الهند', 'India', 'Inde'], BR: ['البرازيل', 'Brazil', 'Brésil'], DE: ['ألمانيا', 'Germany', 'Allemagne'], JP: ['اليابان', 'Japan', 'Japon'], KR: ['كوريا الجنوبية', 'South Korea', 'Corée du Sud'], MX: ['المكسيك', 'Mexico', 'Mexique'], ES: ['إسبانيا', 'Spain', 'Espagne'], IT: ['إيطاليا', 'Italy', 'Italie'], TR: ['تركيا', 'Türkiye', 'Turquie'], ID: ['إندونيسيا', 'Indonesia', 'Indonésie'], NG: ['نيجيريا', 'Nigeria', 'Nigeria'], CA: ['كندا', 'Canada', 'Canada'], AU: ['أستراليا', 'Australia', 'Australie'], SA: ['السعودية', 'Saudi Arabia', 'Arabie saoudite'], EG: ['مصر', 'Egypt', 'Égypte'], MA: ['المغرب', 'Morocco', 'Maroc'], AE: ['الإمارات', 'UAE', 'Émirats'], DZ: ['الجزائر', 'Algeria', 'Algérie'], US: ['أمريكا', 'United States', 'États-Unis'], FR: ['فرنسا', 'France', 'France'] };
const countryT = (c) => esc(COUNTRY[c]?.[LI] || c);

// ---------- article in the page language ----------
const TR_DIR = path.join(ROOT, 'content', 'translations');
const RTL = new Set(['ar', 'ur', 'fa', 'he', 'iw', 'ps', 'ckb', 'sd', 'ug', 'yi']);
const trLangs = (slug) => { try { return fs.readdirSync(path.join(TR_DIR, slug)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch { return []; } };
// extra languages of a story (its audience: see audienceLangs) that are ready — published as real pages /<lang>/…
const LNAME = Object.fromEntries((cfg.languages || []).map((l) => [l.code, l.name]));
const extraOf = (a) => audienceLangs(a).filter((l) => trLangs(a.slug).includes(l));
const extraT = (ta) => audienceLangs(ta).filter((l) => ta.title?.[l] && ta.body?.[l]);
const alsoIn = (langs, pathOf, cur) => { const o = langs.filter((l) => l !== cur); return o.length ? `<nav class="also-in" aria-label="languages">${I.globe}${o.map((l) => `<a href="${BASE}${PFX[l] ?? ''}${pathOf}" hreflang="${l}" lang="${l}">${esc(LNAME[l] || NAME[l] || l)}</a>`).join('')}</nav>` : ''; };
const trCache = new Map();
function loc(a, l = L) {
  if (l === 'ar') return { ...a, lang: 'ar', ok: true };
  const key = `${a.slug}/${l}`;
  if (!trCache.has(key)) trCache.set(key, readJson(path.join(TR_DIR, a.slug, `${l}.json`), null));
  const t = trCache.get(key);
  if (!t?.title || !t?.body) return { ...a, lang: 'ar', ok: false };
  return { ...a, title: t.title, description: t.description || a.description, summary: t.summary || t.description || '', key_points: t.key_points || [], body: t.body, lang: l, ok: true };
}
const at = (x) => (x.ok ? '' : ' lang="ar" dir="rtl" data-at');
const indexable = (a, l) => l === 'ar' || loc(a, l).ok;

// ---------- pictures ----------
function webpSize(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
    const k = b.toString('ascii', 12, 16);
    if (k === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (k === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (k === 'VP8L') { const n = b.readUInt32LE(21); return [1 + (n & 0x3fff), 1 + ((n >> 14) & 0x3fff)]; }
  } catch {}
  return null;
}
const sizeCache = new Map();
const imgSize = (a) => {
  if (!a.image) return [1280, 720];
  if (!sizeCache.has(a.image)) sizeCache.set(a.image, webpSize(path.join(ROOT, a.image)) || [1280, 720]);
  return sizeCache.get(a.image);
};
/** Photo credit when the cover is a real photograph (scripts/photos.mjs). */
const coverPhoto = (a) => [...(a.photos || []), ...(a.archive ? [a.archive] : [])].find((p) => p.wide === a.image || p.file === a.image) || null;
const isLocal = (x) => Boolean(x) && !/^https?:/.test(x);
// lighter copies for phones (made at build time when cwebp is there)
// (kept in .cache between two builds: a picture is only resized once)
const CACHE = path.join(ROOT, '.cache', 's');
const smallCache = new Map();
function small(rel, w = 640) {
  const key = `${rel}@${w}`;
  if (!smallCache.has(key)) {
    const out = rel.replace(/^assets\/(.*)\.webp$/, `assets/s/$1${w === 640 ? '' : '-' + w}.webp`), kept = path.join(CACHE, path.basename(out));
    let ok = false;
    if (out !== rel && fs.existsSync(path.join(ROOT, rel)) && (webpSize(path.join(ROOT, rel)) || [0])[0] > w * 1.1) {
      try {
        if (!fs.existsSync(kept)) { fs.mkdirSync(CACHE, { recursive: true }); execFileSync('cwebp', ['-quiet', '-q', w > 400 ? '74' : '70', '-m', '4', '-resize', String(w), '0', path.join(ROOT, rel), '-o', kept]); }
        fs.mkdirSync(path.dirname(path.join(OUT, out)), { recursive: true }); fs.copyFileSync(kept, path.join(OUT, out)); ok = true;
      } catch {}
    }
    smallCache.set(key, ok ? out : '');
  }
  return smallCache.get(key);
}
const setOf = (rel) => { const l = [320, 640, 800].map((w) => [small(rel, w), w]).filter(([f]) => f); return l.length ? [...l.map(([f, w]) => `${ua(f)} ${w}w`), `${ua(rel)} ${(webpSize(path.join(ROOT, rel)) || [1280])[0]}w`].join(', ') : ''; };
const srcset = (rel, sizes) => { const l = setOf(rel); return l ? ` srcset="${l}" sizes="${sizes}"` : ''; };
const SIZES = { lead: '(min-width:1100px) 620px, (min-width:760px) 92vw, 100vw', mini: '132px', wide: '(min-width:760px) 640px, 100vw', mag: '(min-width:1000px) 420px, (min-width:640px) 48vw, 100vw', magxl: '(min-width:1000px) 720px, 100vw', feat: '(min-width:1000px) 280px, (min-width:640px) 44vw, 100vw', '': '(min-width:760px) 380px, 100vw', post: '(min-width:840px) 780px, 100vw' };
/** The first picture starts loading with the page: exactly the size this screen will show (never two downloads). */
const preloadImg = (rel, sizes) => { const l = setOf(rel); return `<link rel="preload" as="image" href="${ua(rel)}"${l ? ` imagesrcset="${l}" imagesizes="${sizes}"` : ''} fetchpriority="high">`; };
const credit = (p) => { const lu = licenseUrlOf(p); return `${p.archive ? `<b>${T('archPhoto')}</b> · ` : ''}${esc(PL(p.name))}${p.team ? ` (${esc(PL(p.team))})` : ''}${p.year ? `، ${T('archive')} ${p.year}`.replace('،', L === 'ar' ? '،' : ',') : ''} — <a href="${esc(p.source)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(p.author)}</a> / ${lu ? `<a href="${esc(lu)}" target="_blank" rel="noopener nofollow license">${esc(p.license)}</a>` : esc(p.license)}`; };
/** Main picture of a page: a tall portrait is shown whole on a blurred copy of itself. */
function figure(a, alt) {
  const p = coverPhoto(a);
  if (!a.image) return '';
  if (!p) return `<figure class="post-fig">${isLocal(a.image) || !a.image ? img(a, alt, { eager: true, size: 'post' }) : `<img src="${esc(a.image)}" alt="${esc(alt)}" width="1280" height="720" fetchpriority="high" decoding="async" referrerpolicy="no-referrer">`}${isLocal(a.image) ? `<figcaption>${T('artNote')}</figcaption>` : ''}</figure>`;
  const [w, h] = webpSize(path.join(ROOT, p.file)) || [1280, 720];
  const tall = w / h < 1.3;
  return `<figure class="post-fig real${tall ? ' tall' : ''}"${tall ? ` style="--bg:url('${ua(p.file)}')"` : ''}><div class="pic"><img src="${ua(tall ? p.file : p.wide)}"${srcset(tall ? p.file : p.wide, '(min-width:840px) 780px, 100vw')} alt="${esc(`${PL(p.name)} — ${alt}`)}" width="${tall ? w : 1280}" height="${tall ? h : 720}" fetchpriority="high" decoding="async"></div><figcaption>${credit(p)}</figcaption></figure>`;
}
const heroPreload = (a) => { if (!a.image) return ''; const p = coverPhoto(a), [w, h] = p ? webpSize(path.join(ROOT, p.file)) || [16, 9] : [16, 9]; return preloadImg(p ? (w / h < 1.3 ? p.file : p.wide) : a.image, SIZES.post); };
/** The other people of the story, inside the text. */
function weave(html, a) {
  const rest = (a.photos || []).filter((p) => p !== coverPhoto(a));
  if (!rest.length) return html;
  const parts = html.split(/(?=<h[23]>)/);
  const out = [];
  parts.forEach((part, i) => { out.push(part); if (i >= 1 && rest.length) out.push(inline(rest.shift())); });
  return out.join('') + rest.map(inline).join('');
}
const inline = (p) => { const [w, h] = webpSize(path.join(ROOT, p.file)) || [1280, 720]; return `<figure class="in-fig${w / h < 1.3 ? ' tall' : ''}"><img src="${ua(p.file)}"${srcset(p.file, '(min-width:840px) 720px, 100vw')} alt="${esc(PL(p.name))}" width="${w}" height="${h}" loading="lazy" decoding="async"><figcaption>${credit(p)}</figcaption></figure>`; };
const imgObj = (rel, p) => {
  const [w, h] = rel === 'assets/og.png' ? [1200, 630] : (webpSize(path.join(ROOT, rel)) || [1280, 720]);
  if (p) {
    const author = String(p.author || 'Wikimedia Commons').trim();
    const licName = String(p.license || 'Public domain').trim();
    const licUrl = licenseUrlOf(p, absA('terms/'));
    const acqUrl = safeUrl(p.source || '') || licUrl;
    return { '@type': 'ImageObject', url: absA(rel), contentUrl: absA(rel), width: w, height: h, caption: PL(p.name) || cfg.name, creditText: `${author} / ${licName}`, creator: { '@type': 'Person', name: author }, copyrightNotice: author, license: licUrl, acquireLicensePage: acqUrl };
  }
  return { '@type': 'ImageObject', url: absA(rel), contentUrl: absA(rel), width: w, height: h, creditText: cfg.name, creator: { '@type': 'Organization', name: cfg.name, url: absA() }, copyrightNotice: `© ${new Date().getUTCFullYear()} ${cfg.name}`, license: absA('terms/'), acquireLicensePage: absA('contact/') };
};
const ldImages = (a) => {
  const out = [], seen = new Set();
  const push = (rel, p) => { if (!rel || seen.has(rel)) return; seen.add(rel); out.push(imgObj(rel, p)); };
  const cp = coverPhoto(a);
  if (cp) { push(cp.wide, cp); push(cp.file, cp); }
  else if (isLocal(a.image)) push(a.image, null);
  for (const p of a.photos || []) if (p !== cp) push(p.file, p);
  if (!out.length) push('assets/og.png', null);
  return out;
};
const ldAbout = (a) => ((a.photos || []).some((p) => p.id) ? { about: a.photos.filter((p) => p.id).map((p) => ({ '@type': 'Person', name: PL(p.name), sameAs: `https://www.wikidata.org/wiki/${p.id}` })) } : {});
// first publication with its hour (older stories only kept the day) — normalised to full ISO-8601 UTC
const isoDate = (v) => { const s = String(v || '').trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00.000Z`; const d = new Date(s); return isNaN(d) ? BUILD : d.toISOString(); };
const pubOf = (a) => isoDate(a.published || (String(a.updated || '').startsWith(String(a.date)) ? a.updated : a.date));

const imgOf = (a) => (a.image ? (isLocal(a.image) ? ua(a.image) : a.image) : ua(`assets/covers/${a.slug}.svg`));
const absImg = (a) => (isLocal(a.image) ? absA(a.image) : absA('assets/og.png'));
const img = (a, alt, { eager = false, cls = '', size = '' } = {}) => { const [w, h] = imgSize(a); return `<img${cls ? ` class="${cls}"` : ''} src="${imgOf(a)}" alt="${esc(alt)}" width="${w}" height="${h}"${a.image ? srcset(a.image, SIZES[size] || SIZES['']) : ''} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`; };

// ---------- icons ----------
const I = {
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/></svg>',
  globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/></svg>',
  sys: '<svg viewBox="0 0 24 24" class="ic-sys" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4v16a8 8 0 0 0 0-16z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" class="ic-light" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" class="ic-dark" aria-hidden="true"><path d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"/></svg>',
  mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></svg>',
  gmail: '<svg viewBox="0 0 24 18" class="gm" aria-hidden="true"><path fill="#4285f4" d="M1.64 18h3.82V8.73L0 4.64v11.73C0 17.27.73 18 1.64 18z"/><path fill="#34a853" d="M18.55 18h3.81c.9 0 1.64-.73 1.64-1.64V4.64l-5.45 4.09z"/><path fill="#fbbc04" d="M18.55 1.64v7.09L24 4.64V2.45C24 .43 21.69-.72 20.07.5z"/><path fill="#ea4335" d="M5.45 8.73V1.64L12 6.55l6.55-4.91v7.09L12 13.64z"/><path fill="#c5221f" d="M0 2.45v2.19l5.45 4.09V1.64L3.93.5C2.31-.72 0 .43 0 2.45z"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>',
  wa: '<svg viewBox="0 0 24 24" class="fill" aria-hidden="true"><path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.47-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.18.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.42-.08-.12-.28-.2-.57-.34M12.05 21.79h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.83 9.83 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89 0-3.18-1.24-6.16-3.48-8.41"/></svg>',
  play: '<svg viewBox="0 0 24 24" class="ic-play" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg><svg viewBox="0 0 24 24" class="ic-stop" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/></svg>',
  tr: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h9M8.5 3v2M6 5c0 4 2.5 7 6 8.5M11 5c-.5 3.5-3 7-7 9"/><path d="m12 21 4.5-10 4.5 10M13.5 18h6"/></svg>',
  ext: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"/></svg>',
  news: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="14" height="16" rx="2"/><path d="M17 8h3v10a2 2 0 0 1-4 0M7 8h6M7 12h6M7 16h4"/></svg>',
  trends: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 17 6-6 4 4 8-8M15 7h6v6"/></svg>',
  sudan: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  sports: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m12 7 4 3-1.5 4.5h-5L8 10zM12 7V3M16 10l4.5-1.5M14.5 14.5l2.5 4M9.5 14.5 7 18.5M8 10 3.5 8.5"/></svg>',
  apps: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/></svg>',
  save: '<svg viewBox="0 0 24 24" class="ic-save" aria-hidden="true"><path d="M7 3h10a1 1 0 0 1 1 1v17l-6-4-6 4V4a1 1 0 0 1 1-1z"/></svg><svg viewBox="0 0 24 24" class="ic-saved fill" aria-hidden="true"><path d="M7 3h10a1 1 0 0 1 1 1v17l-6-4-6 4V4a1 1 0 0 1 1-1z"/></svg>',
  dl: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 20h14"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg>',
};

// ---------- pieces ----------
// the logo is the R; the rest of the name follows it, letter by letter
// drawn in the page with the theme's own colours (--l1 … --l4 in style.css): the light and the dark version never flash or load twice
const LOGO = `<svg width="0" height="0" class="defs" aria-hidden="true"><defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--l1)"/><stop offset="1" stop-color="var(--l2)"/></linearGradient></defs><symbol id="rl" viewBox="0 0 64 64"><rect x="1" y="1" width="62" height="62" rx="18" fill="url(#rg)" stroke="var(--l4)" stroke-width="1.5"/><path d="M1 24 30 1h15a18 18 0 0 1 18 18v3L16 63h3A18 18 0 0 1 1 45z" fill="var(--l4)" opacity=".28"/><g fill="var(--l3)"><rect x="13" y="30" width="7" height="21" rx="3.5" opacity=".55"/><rect x="23.5" y="20" width="7" height="31" rx="3.5" opacity=".82"/><path d="M34 51V13h9.5c6 0 9.5 3.4 9.5 8.6 0 3.9-2.1 6.7-5.5 7.8L54 51h-7l-5.6-20.4H41V51h-7zm7-26h2c2 0 3-1.1 3-3s-1-3-3-3h-2v6z"/></g><circle cx="16.5" cy="22" r="3.5" fill="#14b8a6"/></symbol></svg>`;
const brand = (cls = '', size = 34) => `<a class="brand${cls ? ' ' + cls : ''}" href="${u()}" aria-label="${esc(cfg.name)}" translate="no" dir="ltr"><svg class="logo spin" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><use href="#rl"/></svg><span class="wm" aria-hidden="true">ahamtallah</span></a>`;
const NAV = [['', 'home'], ['news/', 'news'], ['trends/', 'trends'], ['sudan/', 'sudan'], ['sports/', 'sports'], ...(apps.length ? [['apps/', 'apps']] : [])];
const AD_FMT = {
  article: 'style="display:block;text-align:center" data-ad-layout="in-article" data-ad-format="fluid"',
  list: 'style="display:block" data-ad-format="fluid" data-ad-layout-key="-c5+bq-5x-en+1d7"',
};
const ad = (slot) => {
  const id = ADS?.slots?.[slot] || (slot === 'articleEnd' ? ADS?.slots?.article : '');
  if (!id) return '';
  const fmt = AD_FMT[slot] || 'style="display:block" data-ad-format="auto" data-full-width-responsive="true"';
  return `<aside class="ad ad-${slot}" aria-label="${T('adLabel')}"><span class="ad-l">${T('adLabel')}</span>${PREVIEW ? '<div class="ad-demo"></div>' : `<ins class="adsbygoogle" ${fmt} data-ad-client="${esc(ADS.client)}" data-ad-slot="${esc(id)}"></ins>`}</aside>`;
};
/** Ads inside the text: after the 3rd paragraph, then every 6 paragraphs (2 at most), never next to a heading or picture. */
const adsInText = (html) => {
  if (!ADS?.slots?.article) return html;
  let n = 0, next = 3, put = 0;
  return html.replace(/<\/p>/g, (m, at) => { n++; if (n < next || put >= 2 || !/^\s*<p>/.test(html.slice(at + 4, at + 20))) return m; put++; next = n + 6; return m + ad('article'); });
};
const sh = (k, href = '', moreKey = 'more', sub = '') => `<header class="sh"><div><h2>${T(k)}</h2>${sub ? `<p>${T(sub)}</p>` : ''}</div>${href ? `<a class="more" href="${u(href)}">${T(moreKey)}<span aria-hidden="true">›</span></a>` : ''}</header>`;
const contactBtns = (big = false) => `<div class="ct${big ? ' ct-big' : ''}">${EMAIL ? `<a class="ct-gm" href="${u('contact/')}" data-mu="${esc(EMAIL.split('@')[0].split('').reverse().join(''))}" data-md="${esc(EMAIL.split('@')[1] || '')}" target="_blank" rel="noopener" aria-label="Gmail" title="${T('gmail')}">${I.gmail}${big ? `<span>${T('gmail')}</span>` : ''}</a>` : ''}${WA_URL ? `<a class="ct-wa" href="${WA_URL}" target="_blank" rel="noopener" aria-label="WhatsApp" title="WhatsApp">${I.wa}${big ? `<span>${T('waChat')}</span>` : ''}</a>` : ''}</div>`;

const saveBtn = () => `<button class="pillbtn ghost" type="button" data-save aria-pressed="false" data-off="${T('save')}" data-on="${T('savedOn')}" data-msg-on="${T('savedMsg')}" data-msg-off="${T('unsavedMsg')}">${I.save}<span class="lbl">${T('save')}</span></button>`;
const byline = () => `<a class="author-link" href="${u('editorial/')}" rel="author"><span class="author-av" aria-hidden="true">R</span>${T('newsroom')}</a>`;
/** "Updated" is shown only when the story really changed after publication (more than an hour later). */
const updatedNote = (pub, mod) => (new Date(mod) - new Date(pub) > 3600e3 ? `<span>${T('updated')} ${time(mod)}</span>` : '');

/** One look for every story: picture (when there is a real one), headline, then section and time. */
const tile = ({ href, pic, title, text = '', cat, at: when, atr = '', size = '', extra = '' }) => `<article class="card ${size}${pic ? '' : ' nopic'}${extra ? ` ${extra}` : ''}" data-cat="${esc(cat || 'tech')}" style="--h:${catOf(cat)[3]}"><a href="${href}">${pic ? `<div class="card-img">${pic}${size !== 'mini' ? `<span class="chip sm">${catT(cat)}</span>` : ''}</div>` : ''}<div class="card-b"><h3${atr}>${esc(title)}</h3>${size === 'mini' || !text ? '' : `<p${atr}>${esc(text)}</p>`}<div class="meta"><b>${catT(cat)}</b>${time(when)}</div></div></a></article>`;
const card = (a, size = '') => {
  const x = loc(a);
  return tile({ href: u(`articles/${a.slug}/`), pic: a.image && size !== 'txt' ? img(a, x.title, { eager: size === 'lead', size }) : '', title: x.title, text: clip(summaryOf(x), size === 'lead' ? 240 : 130), cat: a.category || 'tech', at: pubOf(a), atr: at(x), size });
};
const taCard = (ta, size = '') => { const x = ta.title?.[L] && ta.body?.[L] ? L : 'ar'; return tile({ href: u(`trends/${ta.slug}/`), pic: ta.image && size !== 'txt' ? img(ta, ta.title[x], { eager: size === 'wide', size }) : '', title: ta.title[x], text: clip(ta.description?.[x] || PL(ta.why), size === 'wide' ? 220 : 130), cat: ta.category, at: ta.date, atr: x === L ? '' : ' lang="ar" dir="rtl" data-at', size, extra: 'trend-item' }); };
const flags = (t) => (t.countries || []).map((c) => `<span class="flag" title="${countryT(c)}">${FLAG[c] || c}</span>`).join('');
const trendCard = (t, i, full = false) => {
  const raw = trendArt.get(String(t.term).toLowerCase());
  const ta = raw && trendOut(raw) && raw.title?.[L] && raw.body?.[L] ? raw : null;
  const num = String(i + 1).padStart(2, '0');
  return `<li class="trend" data-cat="${esc(t.category || 'world')}" style="--h:${catOf(t.category)[3]}">
${ta && isLocal(ta.image) ? `<a class="trend-pic" href="${u(`trends/${ta.slug}/`)}" tabindex="-1" aria-hidden="true">${img(ta, '')}<span class="trend-rank">#${num}</span></a>` : ''}<div class="trend-body"><div class="trend-top">${ta && isLocal(ta.image) ? '' : `<span class="trend-n">${num}</span>`}<h3 dir="auto">${ta ? `<a href="${u(`trends/${ta.slug}/`)}">${esc(ta.title[L])}</a>` : esc(t.term)}</h3><span class="chip sm">${catT(t.category)}</span></div>
<p class="trend-why">${TL(t.why)}</p>${full && t.summary ? `<p class="trend-sum">${TL(t.summary)}</p>` : ''}
<div class="trend-f"><span class="flags">${flags(t)}</span>${ta ? `<a class="trend-read" href="${u(`trends/${ta.slug}/`)}">${T('readFull')}<span aria-hidden="true">›</span></a>` : t.news ? `<a class="trend-src" href="${esc(t.news)}" target="_blank" rel="noopener nofollow">${T('source')}${I.ext}</a>` : ''}</div></div></li>`;
};
const wire = (items, { filter = false } = {}) => `<ol class="wire"${filter ? ' id="wireList"' : ''}>${items.map((n) => `<li class="wire-i" data-lang="${esc(n.lang)}"><div><span class="src">${esc(n.source)} ${time(n.date)}</span><a href="${esc(n.link)}" target="_blank" rel="noopener nofollow" lang="${esc(n.lang)}" dir="auto" data-at>${esc(n.title)}</a></div></li>`).join('')}</ol>`;
/** Animated headline ticker built strictly from our own indexed top stories and trends. */
function tickerBar() {
  const tops = [
    ...readyArticles.filter((a) => indexable(a, L)).slice(0, 8).map((a) => ({ t: loc(a).title, href: u(`articles/${a.slug}/`), c: a.category || 'tech' })),
    ...searchTrends.filter((ta) => ta.title?.[L] && ta.body?.[L]).slice(0, 6).map((ta) => ({ t: ta.title[L], href: u(`trends/${ta.slug}/`), c: ta.category || 'world' })),
  ];
  if (tops.length < 3) return '';
  const row = tops.map((x) => `<a href="${x.href}" style="--h:${catOf(x.c)[3]}"><b class="tk-dot" aria-hidden="true"></b><span>${esc(clip(x.t, 92))}</span></a>`).join('<i class="tk-sep" aria-hidden="true"></i>');
  return `<div class="ticker-wrap"><div class="wrap"><div class="ticker" role="region" aria-label="${T('now')}"><a class="ticker-l" href="${u('news/')}"><span class="tk-live" aria-hidden="true"></span>${T('now')}</a><div class="ticker-track"><div class="ticker-move">${row}<i class="tk-sep" aria-hidden="true"></i><span class="tk-dup" aria-hidden="true">${row}</span><i class="tk-sep" aria-hidden="true"></i></div></div></div></div></div>`;
}
/** Sudan and sports have their own section: /news/sudan/ and /news/sports/ were the same page twice. */
const OWN = new Set(['sudan', 'sports']);
const catPath = (c) => (OWN.has(c) ? `${c}/` : `news/${c}/`);
const catChips = (list, { links = false, cur = '' } = {}) => {
  const cats = [...new Set(list.map((a) => a.category || 'tech'))];
  if (cats.length < 2) return '';
  return `<div class="chips" role="toolbar"${links ? '' : ' data-catfilter'}>${links ? '' : `<button aria-pressed="true" data-c="">${T('allCats')}</button>`}${cats.map((c) => links ? `<a href="${u(catPath(c))}" style="--h:${catOf(c)[3]}"${c === cur ? ' aria-current="page"' : ''}>${catT(c)}</a>` : `<button aria-pressed="false" data-c="${c}" style="--h:${catOf(c)[3]}">${catT(c)}</button>`).join('')}</div>`;
};
function appIcon(a, size = 64) {
  if (a.icon) return `<img class="ic" src="${ua(a.icon)}" width="${size}" height="${size}" alt="" loading="lazy">`;
  return `<span class="ic mono" style="--h:${(a.name.charCodeAt(0) * 47) % 360}">${esc(a.name[0])}</span>`;
}
const appTile = (a) => `<a class="app" href="${u(`apps/${a.slug}/`)}">${appIcon(a)}<b>${esc(a.name)}</b><small>${TL(a.short)}</small></a>`;
const appsEmpty = () => `<div class="apps-empty"><svg viewBox="0 0 120 120" aria-hidden="true"><rect x="34" y="12" width="52" height="96" rx="12"/><circle cx="60" cy="94" r="4"/><path d="M48 44h24M48 56h16"/></svg><div><h3>${T('appsSoon')}</h3><p>${T('appsSoonSub')}</p></div></div>`;

// ---------- layout ----------
// Search Console code(s): the bare code, the whole <meta> tag pasted as is, or several of them
const VERIFY_G = [].concat(cfg.googleVerification || []).flatMap((v) => { const m = [...String(v).matchAll(/content=["']([^"']+)["']/g)].map((x) => x[1]); return m.length ? m : [String(v).trim().replace(/^google-site-verification\s*[=:]\s*/i, '')]; }).filter((v) => /^[\w-]{10,100}$/.test(v));
// When AdSense is active, never restrict script/frame/connect/form sources so Auto Ads, SafeFrames and CMP work with zero obstacles.
const BOOT_INLINE = fs.readFileSync(path.join(ROOT, 'assets', 'boot.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\s*\n\s*/g, ' ').trim();
const BOOT_HASH = crypto.createHash('sha256').update(BOOT_INLINE).digest('base64');
const CSP = ADS
  ? "object-src 'none'; base-uri 'self'; upgrade-insecure-requests"
  : [
    "default-src 'self'",
    `script-src 'self' 'inline-speculation-rules' 'sha256-${BOOT_HASH}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "font-src 'self'",
    `connect-src 'self' https://clients5.google.com https://api.mymemory.translated.net https://abacus.jasoncameron.dev${COMMUNITY ? ' ' + new URL(COMMUNITY.url).origin : ''}`,
    "frame-src 'none'",
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", 'upgrade-insecure-requests',
  ].join('; ');
const CSS_SRC = ['assets/fonts.css', 'assets/style.css'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');   // one file, one request
const VER = { 'assets/style.css': hash(CSS_SRC, 10) };
const asset = (p) => `${ua(p)}?v=${VER[p] ||= hash(fs.readFileSync(path.join(ROOT, p)), 10)}`;
const minify = (h) => h.replace(/>\s*\n\s*</g, '><').replace(/\n{2,}/g, '\n');
const pages = [];   // {path, lang, lastmod, alts, image}
/** Date of a list page = its newest story. '' when unknown: the sitemap then gives no date (search engines stop trusting dates that change at every build). */
const newestOf = (dates) => dates.filter(Boolean).map((d) => isoDate(d)).filter((d) => !isNaN(new Date(d))).sort().at(-1) || '';
const newestStory = (list) => newestOf(list.map((a) => a.updated || pubOf(a)));

function page({ path: p, title, description, body, type = 'website', jsonld = [], noindex = false, inSitemap = !noindex, active = '', cls = '', image = '', alts = CORE, canonical = '', lastmod = '', extraHead = '', ads = !noindex, pl = '' }) {
  const PG = pl || L;   // language of the page itself (an extra language keeps the English menus)
  // long headlines keep their full width in search results; short ones carry the site's name
  const fullTitle = title ? (title.length > 52 ? title : `${title} | ${cfg.name}`) : `${S.homeTitle[LI]} | ${cfg.name}`;
  const desc = clip(String(description || (typeof cfg.tagline === 'string' ? cfg.tagline : cfg.tagline?.[L] || '')), 200);
  const can = canonical || abs(p, PG);
  const altList = noindex ? [] : alts;
  const theme = `<div class="themes" role="radiogroup" aria-label="${T('theme')}">${[['system', 'sys', 'themeSys'], ['light', 'light', 'themeLight'], ['dark', 'dark', 'themeDark']].map(([v, ic, k]) => `<button role="radio" data-theme-set="${v}">${I[ic]}<span>${T(k)}</span></button>`).join('')}</div>`;
  const coreHref = (l) => (p.endsWith('.html') ? u('', l) : p === 'articles/' ? u('news/', l) : alts.length && !alts.includes(l) ? u('', l) : u(p, l));
  const coreLinks = `<div class="langs3">${CORE.map((l) => `<a href="${coreHref(l)}" hreflang="${l}" lang="${l}" data-core="${l}"${l === L ? ' aria-current="true"' : ''}>${NAME[l]}</a>`).join('')}</div>`;
  const ogImg = image || absA('assets/og.png');
  const ogRel = ogImg.startsWith(BASE_URL + '/') ? ogImg.slice(BASE_URL.length + 1) : '';
  const [ogW, ogH] = ogRel && !/og\.png$/.test(ogRel) ? (webpSize(path.join(ROOT, ogRel)) || [1280, 720]) : [1200, 630];
  const ogLocale = LOCALE[PG] || LOCALE[L] || 'ar_AR';
  const html = `<!doctype html>
<html lang="${PG}" dir="${RTL.has(PG) ? 'rtl' : 'ltr'}" data-theme="system">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="color-scheme" content="light dark">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="${noindex ? 'noindex,follow' : 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1'}">
<link rel="canonical" href="${can}">
${altList.map((l) => `<link rel="alternate" hreflang="${l}" href="${abs(p, l)}">`).join('')}${altList.includes('ar') ? `<link rel="alternate" hreflang="x-default" href="${abs(p, 'ar')}">` : ''}
<meta property="og:type" content="${type}"><meta property="og:title" content="${esc(title || cfg.name)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${can}"><meta property="og:site_name" content="${esc(cfg.name)}"><meta property="og:locale" content="${ogLocale}">${CORE.filter((l) => l !== PG).map((l) => `<meta property="og:locale:alternate" content="${LOCALE[l]}">`).join('')}
<meta property="og:image" content="${esc(ogImg)}">${!/og\.png$/.test(ogImg) ? '<meta property="og:image:type" content="image/webp">' : '<meta property="og:image:type" content="image/png">'}<meta property="og:image:width" content="${ogW}"><meta property="og:image:height" content="${ogH}"><meta property="og:image:alt" content="${esc(title || cfg.name)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title || cfg.name)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${esc(ogImg)}"><meta name="twitter:image:alt" content="${esc(title || cfg.name)}">
${extraHead}
${L === 'ar' ? `<link rel="preload" href="${ua('assets/fonts/Cairo-arabic.woff2')}" as="font" type="font/woff2" crossorigin>` : `<link rel="preload" href="${ua('assets/fonts/Cairo-latin.woff2')}" as="font" type="font/woff2" crossorigin>`}${ADS?.client && ads ? `
<link rel="preconnect" href="https://pagead2.googlesyndication.com" crossorigin>
<link rel="dns-prefetch" href="https://googleads.g.doubleclick.net">` : ''}
<link rel="stylesheet" href="${asset('assets/style.css')}">
<script>${BOOT_INLINE}</script>${ADS?.client && ads ? `
<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(ADS.client)}" crossorigin="anonymous" data-adsense></script>` : ''}
<script type="speculationrules">{"prefetch":[{"where":{"and":[{"href_matches":"${BASE}*"},{"not":{"href_matches":"${BASE}*.json"}},{"not":{"href_matches":"${BASE}*search*"}}]},"eagerness":"moderate"}]}</script>
${VERIFY_G.map((v) => `<meta name="google-site-verification" content="${esc(v)}">`).join('')}${cfg.bingVerification ? `<meta name="msvalidate.01" content="${esc(cfg.bingVerification)}">` : ''}${ADS ? `<meta name="google-adsense-account" content="${esc(ADS.client)}">` : ''}
<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<link rel="icon" href="${BASE}favicon.ico" sizes="48x48">
<link rel="icon" href="${ua('assets/logo.svg')}" type="image/svg+xml">
<link rel="icon" href="${ua('assets/icon-192.png')}" type="image/png" sizes="192x192">
<link rel="icon" href="${ua('assets/icon-96.png')}" type="image/png" sizes="96x96">
<link rel="apple-touch-icon" href="${ua('assets/icon-180.png')}">
<link rel="manifest" href="${ua('manifest.webmanifest')}">
<link rel="alternate" type="application/rss+xml" title="${esc(cfg.name)}" href="${u('feed.xml')}">
${[].concat(jsonld).filter(Boolean).map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('')}
</head>
<body class="${cls}" data-base="${BASE}" data-pfx="${PFX[L]}"${cfg.domain ? ` data-host="${esc(cfg.domain)}"` : ''}${ADS?.client && ads ? ` data-ads="${esc(ADS.client)}"` : ''}${COMMUNITY ? ` data-cu="${esc(COMMUNITY.url)}" data-ck="${esc(COMMUNITY.anonKey)}"` : ''}>
${LOGO}<a class="skip" href="#main">${T('home')}</a>
<header class="bar"><div class="bar-in">
  ${brand()}
  <nav class="nav" aria-label="${T('menu')}">${NAV.map(([h, k]) => `<a href="${u(h)}"${active === k ? ' aria-current="page"' : ''}>${T(k)}</a>`).join('')}</nav>
  <div class="tools">
    <a class="tool bar-search" href="${u('search/')}" rel="nofollow" aria-label="${T('search')}"${active === 'search' ? ' aria-current="page"' : ''}>${I.search}</a>
    <button class="tool lang-btn" popovertarget="langSheet" aria-label="${T('lang')}">${I.globe}<span class="lang-cur" translate="no">${L === 'ar' ? 'ع' : L.toUpperCase()}</span></button>
    <button class="tool theme-btn" id="themeBtn" aria-label="${T('theme')}">${I.light}${I.dark}</button>
  </div>
</div></header>
${p.endsWith('.html') ? '' : tickerBar()}
<div class="mt-bar" id="mtBar" hidden><span>${I.tr} ${T('translatedTo')} <b class="mt-name"></b></span><button class="linkish" data-mt-off>${T('showOriginal')}</button></div>
<main id="main">
${ads ? body : body.replace(/<aside class="ad [\s\S]*?<\/aside>/g, '')}
</main>
<footer class="foot"><div class="wrap foot-in">
  <div class="foot-brand">
    ${brand('foot-logo', 44)}
    <p>${TL(cfg.tagline)}</p>
    ${contactBtns()}
  </div>
  <nav class="foot-nav" aria-label="${T('sections')}"><h3>${T('sections')}</h3>${NAV.map(([h, k]) => `<a href="${u(h)}">${T(k)}</a>`).join('')}<a href="${u('archive/')}">${T('archives')}</a></nav>
  <nav class="foot-nav" aria-label="${T('site')}"><h3>${T('site')}</h3>${['about', 'contact', 'editorial', 'privacy', 'terms'].map((k) => `<a href="${u(`${k}/`)}">${T(k)}</a>`).join('')}<button type="button" class="foot-btn" data-cookie-open>${T('cookieSettings')}</button></nav>
  <p class="foot-meta">© ${new Date().getUTCFullYear()} ${esc(cfg.name)} · ${T('updated')} ${time(BUILD)}</p>
</div></footer>
<div class="drawer" id="drawer" popover>
  <div class="drawer-h">${brand()}<button class="tool" popovertarget="drawer" popovertargetaction="hide" aria-label="${T('close')}">${I.x}</button></div>
  <nav class="drawer-nav">${NAV.map(([h, k]) => `<a href="${u(h)}"${active === k ? ' aria-current="page"' : ''}>${I[k]}<span>${T(k)}</span></a>`).join('')}<a href="${u('search/')}" rel="nofollow">${I.search}<span>${T('search')}</span></a><a href="${u('archive/')}">${I.news}<span>${T('archives')}</span></a></nav>
  <section class="drawer-sec"><h3>${T('sections')}</h3><nav class="chips drawer-cats" aria-label="${T('sections')}">${['world', 'tech', 'business', 'health', 'culture', 'science'].filter((c) => readyArticles.filter((a) => a.category === c && indexable(a, L)).length >= 3).map((c) => `<a href="${u(`news/${c}/`)}">${catT(c)}</a>`).join('')}</nav></section>
  <button type="button" class="install-btn" id="installBtn" hidden>${I.dl}<span>${T('install')}</span></button>
  <section class="drawer-sec" id="savedSec" hidden><h3>${T('savedList')}</h3><ul class="saved-list" id="savedList"></ul></section>
  <section class="drawer-sec"><h3>${T('siteLangs')}</h3>${coreLinks}<button class="pillbtn ghost wide" popovertarget="langSheet">${I.globe}<span>${T('moreLangs')}</span></button></section>
  <section class="drawer-sec"><h3>${T('theme')}</h3>${theme}</section>
  <section class="drawer-sec drawer-foot">${contactBtns()}<p>${['about', 'contact', 'editorial', 'privacy', 'terms'].map((k) => `<a href="${u(`${k}/`)}">${T(k)}</a>`).join('')}<button type="button" class="foot-btn" data-cookie-open>${T('cookieSettings')}</button></p></section>
</div>
<div class="sheet" id="langSheet" popover>
  <div class="sheet-h"><h2>${T('lang')}</h2><button class="tool" popovertarget="langSheet" popovertargetaction="hide" aria-label="${T('close')}">${I.x}</button></div>
  <div class="sheet-b">
    <h3>${T('siteLangs')}</h3>${coreLinks}
    <h3>${T('moreLangs')}</h3>
    <label class="find">${I.search}<input type="search" id="langFind" autocomplete="off" placeholder="${T('findLang')}" aria-label="${T('findLang')}"></label>
    <div class="lang-grid" translate="no"></div>
    <p class="tr-status" aria-live="polite" data-wait="${T('translating')}" data-fail="${T('trFailed')}"></p>
  </div>
</div>
<nav class="bnav" aria-label="${T('menu')}">${[['', 'home', 'home'], ['news/', 'news', 'news'], ['trends/', 'trends', 'trends'], ['search/', 'search', 'search']].map(([h, k, ic]) => `<a class="bnav-i" href="${u(h)}"${k === 'search' ? ' rel="nofollow"' : ''}${active === k ? ' aria-current="page"' : ''}><span class="bnav-ic">${I[ic]}</span><span>${T(k)}</span></a>`).join('')}<button type="button" class="bnav-i" popovertarget="drawer"><span class="bnav-ic">${I.menu}</span><span>${T('more')}</span></button></nav>
<div class="dock" role="group" aria-label="${T('toTop')}">${cls === 'reading' ? `<button class="dock-b" data-fs="-1" aria-label="${T('textSmaller')}">A−</button><button class="dock-b" data-fs="1" aria-label="${T('textBigger')}">A+</button>` : ''}<button class="dock-b top" data-top aria-label="${T('toTop')}"><svg class="ring" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17"/><circle class="ring-v" cx="20" cy="20" r="17" pathLength="100"/></svg>${I.up}</button></div>
<div class="toast" id="toast" role="status" aria-live="polite">${T('copied')}</div>
<section class="cookie" id="cookie" role="dialog" aria-labelledby="ckT" hidden>
  <h2 id="ckT">${T('cookieTitle')}</h2>
  <p>${T('cookieText')} <a href="${u('privacy/')}">${T('cookieMore')}</a></p>
  <div class="ck-opts" hidden>
    <div class="ck-o"><span><b>${T('ckNeed')}</b><small>${T('ckNeedD')}</small></span><em>${T('ckAlways')}</em></div>
    <label class="ck-o"><span><b>${T('ckAds')}</b><small>${T('ckAdsD')}</small></span><input type="checkbox" role="switch" data-ck-opt="ads"></label>
    <label class="ck-o"><span><b>${T('ckStats')}</b><small>${T('ckStatsD')}</small></span><input type="checkbox" role="switch" data-ck-opt="stats"></label>
  </div>
  <div class="cookie-b"><button class="btn" data-consent="all">${T('cookieAccept')}</button><button class="btn" data-consent="none">${T('cookieRefuse')}</button><button class="btn ghost" data-consent="custom">${T('cookieCustom')}</button><button class="btn" data-consent="save" hidden>${T('cookieSave')}</button></div>
</section>
<script src="${asset('assets/app.js')}" defer></script>
</body>
</html>`;
  const rel = PFX[PG] + p;
  write(rel.endsWith('/') || rel === '' ? path.join(rel, 'index.html') : rel, minify(html));
  if (inSitemap && !noindex && !p.endsWith('.html')) pages.push({ p, lang: PG, lastmod, alts, image, title: title || cfg.name });
}
function write(rel, content) {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
}
function copyDir(src, dst, keep = () => true) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (!keep(s)) continue;
    if (e.isDirectory()) copyDir(s, d, keep); else fs.copyFileSync(s, d);
  }
}

// ---------- structured data ----------
const ORG = { '@type': 'NewsMediaOrganization', '@id': absA('#org'), name: cfg.name, url: absA(), logo: { '@type': 'ImageObject', url: absA('assets/icon-512.png'), width: 512, height: 512 }, masthead: absA('about/'), publishingPrinciples: absA('editorial/'), correctionsPolicy: absA('editorial/'), ...(EMAIL || WA_URL ? { contactPoint: [{ '@type': 'ContactPoint', contactType: 'customer support', url: absA('contact/'), availableLanguage: ['ar', 'en', 'fr'] }] } : {}) };
const crumbs = (items) => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url })) });
const itemList = (list) => ({ '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: list.slice(0, 20).map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: abs(`articles/${a.slug}/`) })) });

// ---------- build ----------
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), (f) => f !== path.join(ROOT, 'assets', 'photos'));
// only the photos a page really shows go online (every page of an old or merged story leaves with its pictures)
{
  fs.mkdirSync(path.join(OUT, 'assets', 'photos'), { recursive: true });
  const shown = new Set([...articles, ...trendArts].flatMap((a) => [a.image, a.archive?.file, a.archive?.wide, ...(a.photos || []).flatMap((p) => [p.file, p.wide])]).filter((f) => /^assets\/photos\//.test(f || '')));
  for (const f of shown) if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
  // trends older than a week keep their photos in the phone size (GitHub Pages holds 1000 MB in all)
  const files = (l) => l.flatMap((x) => [x.image, x.archive?.file, x.archive?.wide, ...(x.photos || []).flatMap((p) => [p.file, p.wide])]);
  const old = (x) => Date.now() - new Date(x.date) > 7 * 864e5, full = new Set(files([...articles, ...trendArts.filter((x) => !old(x))]));
  for (const f of new Set(files(trendArts.filter(old)))) if (shown.has(f) && !full.has(f)) { const sm = small(f); if (sm) fs.copyFileSync(path.join(OUT, sm), path.join(OUT, f)); }
}
copyDir(path.join(ROOT, 'public'), OUT);
const css = CSS_SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '').replace(/\s*([{};,>])\s*/g, '$1');
write('assets/style.css', css);

// people who appear in at least two stories get their own page (internal links + searches for their name)
const people = new Map();
for (const [kind, list] of [['a', articles], ['t', trendArts]]) for (const x of list) for (const p of (x.photos || []).filter((v) => v.id)) {
  const t = people.get(p.id) || { id: p.id, name: p.name, photo: p, items: [] };
  t.items.push({ kind, x, at: String(pubOf(x)) });
  people.set(p.id, t);
}
for (const [id, t] of people) {
  if (t.items.length < 2) { people.delete(id); continue; }
  t.slug = `${slugify(t.name.en) || id.toLowerCase()}`;
  const good = t.items.filter((it) => (it.kind === 'a' ? openArticle(it.x) : trendOut(it.x)));
  t.full = good.length >= 4;   // a page of its own in search from 4 complete stories
  if (good.length) t.items = good;
  t.items.sort((a, b) => b.at.localeCompare(a.at));
}
const topicItemOk = ({ kind, x }, l = L) => (kind === 'a' ? indexable(x, l) : Boolean(x.title?.[l] && x.body?.[l]));
const topicChips = (a) => { const l = (a.photos || []).map((p) => people.get(p.id)).filter((t) => t?.full && t.items.some((it) => topicItemOk(it, L))); return l.length ? `<nav class="chips topic-chips" aria-label="${T('moreOn')}"><b>${T('moreOn')}:</b>${l.map((t) => `<a href="${u(`topics/${t.slug}/`)}">${esc(PL(t.name))}</a>`).join('')}</nav>` : ''; };

const isMain = (a) => !['sudan', 'sports'].includes(a.category);
const trendTerms = explained.slice(0, 6);

function buildLang() {
  const langArticles = readyArticles.filter((a) => indexable(a, L));
  const langTrends = readyTrends.filter((ta) => Boolean(ta.title?.[L] && ta.body?.[L]));
  // the opening story: recent, of general interest, with a photo of its own subject
  const goodPic = (a) => a.image && !a.archive?.related;
  const lead = langArticles.slice(0, 12).find((a) => isMain(a) && goodPic(a)) || langArticles.find((a) => goodPic(a)) || langArticles[0];
  const rest = langArticles.filter((a) => a !== lead);
  const secStories = (k) => langArticles.filter((a) => a.category === k);
  // newest first: real newsroom stories + only fresh trend articles (< 72h) so old trends never crowd the top
  const freshTrends = langTrends.filter((ta) => trendOut(ta) && Date.now() - new Date(ta.date).getTime() < 72 * 3600e3);
  const newest = [...rest.map((a) => ({ id: u(`articles/${a.slug}/`), at: +new Date(pubOf(a)) || 0, x: a, main: true, card: (z) => card(a, z) })), ...freshTrends.map((ta) => ({ id: u(`trends/${ta.slug}/`), at: +new Date(ta.date) || 0, x: ta, card: (z) => taCard(ta, z) }))].sort((a, b) => b.at - a.at);

  /** the closest stories readable in this language */
  const relatedTo = (id) => { const l = (closest.get(id) || []).filter((e) => (e.main ? indexable(e.x, L) : e.x.title?.[L] && e.x.body?.[L])).slice(0, 6).map((e) => (e.main ? card(e.x) : taCard(e.x))); return l.length ? l : langArticles.slice(0, 3).map((a) => card(a)); };

  const langPeople = [...people.values()].filter((t) => t.full && t.items.some((it) => topicItemOk(it, L))).sort((a, b) => b.items[0].at.localeCompare(a.items[0].at));

  // HOME
  const leadPreload = lead && lead.image ? preloadImg(lead.image, SIZES.lead) : '';
  // every story once on the page: front, then the big pictures, then the sections, then what is left
  const shown = new Set([lead && u(`articles/${lead.slug}/`)]);
  const take = (n, ok = () => true) => { const l = newest.filter((x) => !shown.has(x.id) && ok(x)).slice(0, n); l.forEach((x) => shown.add(x.id)); return l; };
  const minis = take(5), texts = take(4), mag = take(5, (x) => goodPic(x.x));
  const secRow = (k) => {
    const own = take(4, (x) => x.main && (x.x.category || 'tech') === k), st = own.length >= 3 ? own : [...own, ...newest.filter((x) => x.main && x.x.category === k && !own.includes(x)).slice(0, 4 - own.length)];
    if (st.length < 2) return '';
    const f = st.find((x) => x.x.image) || st[0];
    return `<section class="sec" style="--h:${catOf(k)[3]}"><header class="sh"><h2>${catT(k)}</h2><a class="more" href="${u(catPath(k))}">${T('more')}<span aria-hidden="true">›</span></a></header><div class="sec-in">${f.card('feat')}<div class="sec-l">${st.filter((x) => x !== f).map((x) => x.card('txt')).join('')}</div></div></section>`;
  };
  const secs = ['world', 'tech', 'sudan', 'business', 'sports', 'health', 'science', 'culture'].filter((k) => langArticles.filter((a) => (a.category || 'tech') === k).length >= 3).map(secRow).join('');
  const after = take(6);
  const strongCats = langArticles.filter((a) => langArticles.filter((b) => (b.category || 'tech') === (a.category || 'tech')).length >= 3);
  page({
    path: '', active: 'home', cls: 'home', lastmod: newestStory([...langArticles, ...langTrends.filter(trendOut)]), description: S.homeDesc[LI], image: lead ? absImg(lead) : '', extraHead: leadPreload,
    jsonld: [{ '@context': 'https://schema.org', '@graph': [ORG, { '@type': 'WebSite', '@id': absA('#site'), name: cfg.name, url: abs(), inLanguage: L, publisher: { '@id': absA('#org') } }] }, itemList(langArticles)],
    body: `<div class="wrap">
  <h1 class="vh">${esc(cfg.name)} — ${TL(cfg.tagline)}</h1>
  <div class="dateline"><time datetime="${BUILD.slice(0, 10)}">${esc(new Intl.DateTimeFormat(L === 'ar' ? 'ar-u-nu-latn' : L, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(BUILD)))}</time><span>${TL(cfg.tagline)}</span></div>
  ${catChips(strongCats, { links: true })}
  ${lead ? `<section class="front">${card(lead, 'lead')}<div class="front-t">${texts.map((n) => n.card('txt')).join('')}</div><div class="front-m">${minis.map((n) => n.card('mini')).join('')}</div></section>` : ''}
  ${ad('home')}
  ${mag.length >= 3 ? `<section class="block mag">${sh('bigReads')}<div class="mag-g">${mag.map((n, i) => n.card(i ? 'mag' : 'magxl')).join('')}</div></section>` : ''}
  ${trendTerms.length ? `<section class="block">${sh('trendsTitle', 'trends/', 'allTrends')}<ol class="trends">${trendTerms.map((t, i) => trendCard(t, i)).join('')}</ol></section>` : ''}
  ${langPeople.length ? `<section class="block">${sh('topics')}<div class="people">${langPeople.slice(0, 12).map((t) => `<a class="person" href="${u(`topics/${t.slug}/`)}"><img src="${ua(small(t.photo.wide, 320) || t.photo.wide)}" alt="${esc(PL(t.name))}" width="320" height="180" loading="lazy" decoding="async"><b>${esc(PL(t.name))}</b></a>`).join('')}</div></section>` : ''}
  ${secs ? `<div class="secs">${secs}</div>` : ''}
  ${after.length ? `<section class="block">${sh('latest', 'news/', 'allNews')}<div class="grid g3">${after.map((n) => n.card('')).join('')}</div></section>` : ''}
  ${apps.length ? `<section class="block">${sh('apps', 'apps/')}<div class="apps">${apps.slice(0, 8).map(appTile).join('')}</div></section>` : ''}
</div>`,
  });

  // NEWS: 24 stories a page, every page a real address
  const PER = 24, nPages = Math.max(1, Math.ceil(langArticles.length / PER)), pageAt = (n) => (n <= 1 ? 'news/' : `news/page/${n}/`);
  const pagesIn = Object.fromEntries(CORE.map((l) => [l, Math.ceil(readyArticles.filter((a) => indexable(a, l)).length / PER)]));
  for (let n = 1; n <= nPages; n++) {
    const list = langArticles.slice((n - 1) * PER, n * PER);
    page({
      path: pageAt(n), lastmod: newestStory(list), title: `${S.news[LI]}: ${S.latest[LI]}${n > 1 ? ` (${S.pageN[LI]} ${n})` : ''}`, active: 'news', description: n > 1 ? `${S.latest[LI]}: ${list.slice(0, 3).map((a) => loc(a).title).join(' | ')}` : S.newsDesc[LI], noindex: n > 1, alts: CORE.filter((l) => n <= pagesIn[l]),
      jsonld: [itemList(list), crumbs([[S.home[LI], abs()], [S.news[LI], abs('news/')]])],
      body: `<div class="wrap"><header class="ph"><h1>${T('news')}${n > 1 ? ` <small>${T('pageN')} ${n}</small>` : ''}</h1></header>
${catChips(strongCats, { links: true })}
<div class="grid g3" id="cards">${list.map((a) => card(a)).join('')}</div>
${nPages > 1 ? `<nav class="pager" aria-label="${T('pageN')}">${n > 1 ? `<a class="btn ghost" rel="prev" href="${u(pageAt(n - 1))}">${T('newer')}</a>` : ''}<span>${n} / ${nPages}</span>${n < nPages ? `<a class="btn ghost" rel="next" href="${u(pageAt(n + 1))}">${T('older')}</a>` : ''}</nav>` : ''}
${ad('list')}</div>`,
    });
  }
  for (const c of [...new Set(langArticles.map((a) => a.category || 'tech'))]) {
    if (OWN.has(c)) continue;
    const list = langArticles.filter((a) => (a.category || 'tech') === c);
    if (list.length < 3) continue;
    page({
      path: `news/${c}/`, noindex: false, lastmod: newestStory(list), title: `${catOf(c)[LI]} — ${S.news[LI]}`, active: 'news', description: `${S.latest[LI]}, ${catOf(c)[LI]}: ${list.slice(0, 3).map((a) => loc(a).title).join(' | ')}`, image: absImg(list[0]),
      jsonld: [itemList(list), crumbs([[S.home[LI], abs()], [S.news[LI], abs('news/')], [catOf(c)[LI], abs(`news/${c}/`)]])],
      body: `<div class="wrap"><header class="ph"><nav class="crumbs" aria-label="breadcrumb"><a href="${u()}">${T('home')}</a><span aria-hidden="true">›</span><a href="${u('news/')}">${T('news')}</a></nav><h1>${catT(c)}</h1></header>${catChips(strongCats, { links: true, cur: c })}<div class="grid g3" id="cards">${list.slice(0, 48).map((a) => card(a)).join('')}</div>${list.length > 48 ? `<p><a class="more" href="${u('archive/')}">${T('archives')}<span aria-hidden="true">›</span></a></p>` : ''}${ad('list')}</div>`,
    });
  }
  // ARCHIVE: every post ever published, month by month — one crawlable page that links directly to all strong stories
  {
    const all = [
      ...langArticles.map((a) => ({ t: loc(a).title, d: a.date, u: `articles/${a.slug}/`, c: a.category || 'tech' })),
      ...langTrends.filter(trendOut).map((ta) => ({ t: ta.title[L], d: ta.date, u: `trends/${ta.slug}/`, c: ta.category || 'world' })),
    ].filter((x) => x.t && !isNaN(new Date(x.d))).sort((a, b) => String(b.d).localeCompare(String(a.d)));
    const name = (k, o) => new Intl.DateTimeFormat(L === 'ar' ? 'ar-u-nu-latn' : L, { ...o, timeZone: 'UTC' }).format(new Date(`${k}T12:00:00Z`));
    const mName = (k) => name(k, { month: 'long', year: 'numeric' });
    const months = new Map();
    for (const x of all) { const m = new Date(x.d).toISOString().slice(0, 7); if (!months.has(m)) months.set(m, []); months.get(m).push(x); }
    const li = (x) => `<li><a href="${u(x.u)}">${esc(x.t)}</a> <span>${catT(x.c)}</span></li>`;
    page({
      path: 'archive/', title: S.archives[LI], description: `${S.archivesSub[LI]}: ${all.length} ${S.posts[LI]}. ${S.homeDesc[LI]}`, active: 'news', ads: false, lastmod: all[0]?.d || BUILD,
      jsonld: [crumbs([[S.home[LI], abs()], [S.archives[LI], abs('archive/')]])],
      body: `<div class="wrap narrow"><header class="ph"><h1>${T('archives')}</h1><p>${T('archivesSub')}, ${all.length} ${T('posts')}</p></header>
${[...months.entries()].map(([m, list]) => `<section class="arch"><h2>${esc(mName(`${m}-15`))}</h2><ol>${list.map(li).join('')}</ol></section>`).join('')}</div>`,
    });
  }
  for (const t of people.values()) {
    if (!t.full) continue;
    const items = t.items.filter((it) => topicItemOk(it, L));
    if (!items.length) continue;
    const altsTopic = CORE.filter((l) => t.items.some((it) => topicItemOk(it, l)));
    const n = PL(t.name), ttl = `${n} — ${S.latest[LI]}`;
    page({
      path: `topics/${t.slug}/`, title: ttl, description: `${S.topicSub[LI]} ${n}: ${items.slice(0, 3).map(({ kind, x }) => (kind === 'a' ? loc(x).title : x.title[L])).join(' · ')}`, active: 'news', image: absA(t.photo.wide), lastmod: items[0].at, alts: altsTopic, noindex: false,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: ttl, url: abs(`topics/${t.slug}/`), inLanguage: L, about: { '@type': 'Person', name: n, image: imgObj(t.photo.file, t.photo), sameAs: `https://www.wikidata.org/wiki/${t.id}` } }, crumbs([[S.home[LI], abs()], [S.news[LI], abs('news/')], [n, abs(`topics/${t.slug}/`)]])],
      body: `<div class="wrap"><header class="ph topic-h"><img src="${ua(t.photo.wide)}"${srcset(t.photo.wide, '160px')} alt="${esc(n)}" width="160" height="90"><div><nav class="crumbs" aria-label="breadcrumb"><a href="${u()}">${T('home')}</a><span aria-hidden="true">›</span><a href="${u('news/')}">${T('news')}</a></nav><h1>${esc(n)}</h1><p class="fine">${T('photo')}: ${credit(t.photo)}</p></div></header>
<div class="grid g3">${items.map(({ kind, x }) => (kind === 'a' ? card(x) : taCard(x))).join('')}</div>${ad('list')}</div>`,
    });
  }

  for (const a of articles) for (const XL of [L]) {
    const PLX = '';
    const ok = indexable(a, L);
    if (!ok) continue;
    const x = loc(a, XL);
    const related = relatedTo(`articles/${a.slug}/`);
    const altsA = CORE.filter((l) => indexable(a, l));
    const cat = a.category || 'tech';
    const hasCatPage = langArticles.filter((b) => (b.category || 'tech') === cat).length >= 3;
    const catHref = hasCatPage ? u(catPath(cat)) : u('news/');
    const catAbs = hasCatPage ? abs(catPath(cat)) : abs('news/');
    const body = md(x.body);
    const bodyAd = adsInText(weave(body, a));
    const ready = trLangs(a.slug);
    const artUrl = abs(`articles/${a.slug}/`, XL);
    const modIso = isoDate(a.updated || a.date);
    const artPreload = heroPreload(a);
    page({
      path: `articles/${a.slug}/`, title: x.title, description: summaryOf(x), type: 'article', active: 'news', cls: 'reading', image: absImg(a),
      noindex: Boolean(PLX) || !openArticle(a), alts: altsA.filter((l) => CORE.includes(l)), lastmod: modIso, pl: PLX,
      extraHead: `${artPreload}<meta property="article:published_time" content="${esc(pubOf(a))}"><meta property="article:modified_time" content="${esc(modIso)}"><meta property="article:section" content="${catT(a.category)}">${(a.tags || []).slice(0, 6).map((t) => `<meta property="article:tag" content="${esc(t)}">`).join('')}`,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'NewsArticle', headline: clip(x.title, 110), description: summaryOf(x), url: artUrl, image: ldImages(a), ...ldAbout(a), thumbnailUrl: absImg(a), speakable: { '@type': 'SpeakableSpecification', cssSelector: ['.post-title', '.post-lead'] }, wordCount: String(x.body).split(/\s+/).length, datePublished: pubOf(a), dateModified: modIso, inLanguage: x.lang, articleSection: catOf(a.category)[LI], keywords: (a.tags || []).join(', '), author: { '@type': 'Organization', name: cfg.name, url: absA('about/') }, publisher: ORG, mainEntityOfPage: { '@type': 'WebPage', '@id': artUrl }, isAccessibleForFree: true, citation: (a.sources || []).map((s) => s.url) },
        crumbs([[S.home[LI], abs()], [S.news[LI], abs('news/')], ...(hasCatPage ? [[catOf(cat)[LI], catAbs]] : []), [x.title, artUrl]])],
      body: `<div class="progress" aria-hidden="true"></div>
<article class="post" data-slug="${esc(a.slug)}" data-ready="${esc(ready.join(','))}" data-tr-base="${ua(`articles/${a.slug}/t/`)}" data-src="${x.lang}" style="--h:${catOf(a.category)[3]}">
  <div class="wrap post-wrap">
    <nav class="crumbs" aria-label="breadcrumb"><a href="${u()}">${T('home')}</a><span aria-hidden="true">›</span><a href="${u('news/')}">${T('news')}</a>${hasCatPage ? `<span aria-hidden="true">›</span><a href="${catHref}">${catT(cat)}</a>` : ''}</nav>
    <header class="post-head">
      <h1 class="post-title"${at(x)}>${esc(x.title)}</h1>
      <p class="post-lead"${at(x)}>${esc(summaryOf(x))}</p>
      ${alsoIn(altsA, `articles/${a.slug}/`, XL)}
      <div class="post-meta">${byline()}${time(pubOf(a))}${updatedNote(pubOf(a), modIso)}<span>${minutes(x.body)} ${T('minRead')}</span>${(a.sources || []).length ? `<span>${a.sources.length} ${T('sourcesN')}</span>` : ''}</div>
      <div class="post-act"><button class="pillbtn ghost" data-listen data-play="${T('listen')}" data-stop="${T('pause')}">${I.play}<span class="lbl">${T('listen')}</span></button>${saveBtn()}<button class="pillbtn ghost" data-share>${I.share}<span>${T('share')}</span></button><button class="pillbtn ghost" popovertarget="langSheet">${I.tr}<span>${T('translate')}</span></button></div>
    </header>
    ${figure(a, x.title)}
    <div class="post-body">
      ${x.ok ? '' : `<p class="at-note">${I.tr} ${T('autoTr')}</p>`}
      ${(x.key_points || []).length ? `<section class="kp-box"><h2>${T('keyPoints')}</h2><ul class="kp"${at(x)}>${x.key_points.map((k) => `<li>${esc(k)}</li>`).join('')}</ul></section>` : ''}
      <div class="prose"${at(x)}>${bodyAd}</div>
      ${topicChips(a)}
      ${ad('articleEnd')}
      ${COMMUNITY ? `<section class="rate" data-slug="${esc(a.slug)}" data-thanks="${T('rateThanks')}"><h2>${T('rateTitle')}</h2><div class="stars" role="radiogroup" aria-label="${T('rateTitle')}">${[1, 2, 3, 4, 5].map((n) => `<button role="radio" aria-checked="false" data-star="${n}" aria-label="${n}/5">${I.star}</button>`).join('')}</div><p class="rate-sum"><b class="rate-avg">–</b> <span class="rate-n">0</span> ${T('ratings')}</p></section>` : ''}
      ${(a.sources || []).length ? `<section class="sources"><h2>${T('sources')}</h2><ol>${a.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(s.title || host(s.url))}</a><small>${esc(s.publisher || host(s.url))}</small></li>`).join('')}</ol></section>` : ''}
    </div>
  </div>
</article>
${COMMUNITY ? `<div class="wrap post-wrap"><section class="comments" id="comments" data-slug="${esc(a.slug)}" data-empty="${T('noComments')}" data-sent="${T('sent')}" data-fail="${T('sendFail')}"><h2>${T('comments')} <span class="c-n"></span></h2>
<form class="c-form"><input name="name" maxlength="40" required autocomplete="nickname" placeholder="${T('yourName')}" aria-label="${T('yourName')}"><textarea name="body" maxlength="1500" minlength="2" required rows="3" placeholder="${T('yourComment')}" aria-label="${T('yourComment')}"></textarea><input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true"><div class="c-row"><small>${T('commentRules')}</small><button class="btn" type="submit">${T('send')}</button></div><p class="c-status" aria-live="polite"></p></form>
<ol class="c-list"></ol></section></div>` : ''}
${related.length ? `<div class="wrap"><section class="block">${sh('readAlso', 'news/', 'allNews')}<div class="grid g3">${related.join('')}</div></section></div>` : ''}`,
    });
  }

  for (const [k, newsKey] of [['sudan', 'sudanNews'], ['sports', 'sportsNews']]) {
    const st = secStories(k);
    page({
      path: `${k}/`, noindex: st.length < 3, lastmod: newestStory(st), title: S[newsKey][LI], active: k, description: S[`${k}Desc`][LI], image: st[0] ? absImg(st[0]) : '',
      jsonld: [crumbs([[S.home[LI], abs()], [S[k][LI], abs(`${k}/`)]])],
      body: `<div class="wrap"><header class="ph"><h1>${T(k)}</h1></header>
${st.length ? `<div class="grid g3">${st.map((a, i) => card(a, i === 0 ? 'wide' : '')).join('')}</div>` : ''}
${st.length < 3 && (sections[k] || []).length ? `<section class="block">${sh(newsKey)}<div class="panel">${wire((sections[k] || []).slice(0, 25))}</div></section>` : ''}${ad('list')}</div>`,
    });
  }

  {
    const featuredTrends = langTrends.filter(trendOut);
    const trendCats = [...new Set([...featuredTrends.map((ta) => ta.category || 'world'), ...explained.map((t) => t.category || 'world')])];
    const filterBar = trendCats.length > 1
      ? `<div class="chips trend-filters" role="toolbar" data-trend-filter><button type="button" aria-pressed="true" data-cat="">${T('allCats')}</button>${trendCats.map((c) => `<button type="button" aria-pressed="false" data-cat="${esc(c)}" style="--h:${catOf(c)[3]}">${catT(c)}</button>`).join('')}</div>`
      : '';
    const leadTrend = featuredTrends.slice(0, 8).find((ta) => ta.image && !ta.archive?.related) || featuredTrends.find((ta) => ta.image) || featuredTrends[0];
    const restTrends = featuredTrends.filter((ta) => ta !== leadTrend);
    page({
      path: 'trends/', title: S.trendsTitle[LI], active: 'trends', cls: 'trends-page', noindex: !searchTrends.length, ads: TREND_ADS, image: leadTrend ? absImg(leadTrend) : '', extraHead: leadTrend?.image ? preloadImg(leadTrend.image, SIZES.wide) : '', lastmod: newestOf([...searchTrends.map((a) => a.updated || a.date), explained.length && explainedRaw.updated]), description: S.trendsSub[LI],
      jsonld: [crumbs([[S.home[LI], abs()], [S.trends[LI], abs('trends/')]])],
      body: `<div class="wrap"><header class="ph trends-ph"><div class="trends-ph-top"><span class="trends-badge"><span class="tk-live" aria-hidden="true"></span>${T('now')}</span>${explainedRaw.updated ? `<span class="trends-up">${T('updated')} ${time(explainedRaw.updated)}</span>` : ''}</div><h1>${T('trendsTitle')}</h1><p>${T('trendsSub')}</p>${filterBar}</header>
${featuredTrends.length ? `<section class="trends-sec">${sh('latestTrends')}${leadTrend ? `<div class="trends-lead">${taCard(leadTrend, 'wide')}</div>` : ''}${restTrends.length ? `<div class="grid g3 trends-grid">${restTrends.map((ta) => taCard(ta)).join('')}</div>` : ''}</section>` : ''}
${ad('list')}
${explained.length ? `<section class="block trends-sec">${sh('trendsTitle', '', '', 'trendsSub')}<ol class="trends full">${explained.map((t, i) => trendCard(t, i, true)).join('')}</ol></section>` : ''}</div>`,
    });
  }

  for (const ta of trendArts) for (const XL of [L]) {
    if (!trendOut(ta)) continue;
    const has = (l) => Boolean(ta.body?.[l] && ta.title?.[l]);
    const PLX = '';
    const ok = has(XL);
    if (!ok) continue;
    const strong = trendOut(ta), adsHere = strong && TREND_ADS;
    const x = XL;
    const altsT = CORE.filter(has);
    const ttl = ta.title[x], desc = ta.description?.[x] || PL(ta.summary) || PL(ta.why);
    const atr = '';
    const kp = ta.key_points?.[x] || [];
    const others = relatedTo(`trends/${ta.slug}/`);
    const taUrl = abs(`trends/${ta.slug}/`, XL);
    const taPubIso = isoDate(ta.date);
    const taModIso = isoDate(ta.updated || ta.date);
    const taPreload = heroPreload(ta);
    page({
      path: `trends/${ta.slug}/`, title: ttl, description: desc, type: 'article', active: 'trends', cls: 'reading', image: absImg(ta),
      noindex: !strong, ads: adsHere, alts: altsT.filter((l) => CORE.includes(l)), lastmod: taModIso, pl: PLX,
      extraHead: `${taPreload}<meta property="article:published_time" content="${esc(taPubIso)}"><meta property="article:modified_time" content="${esc(taModIso)}"><meta property="article:section" content="${catT(ta.category)}">`,
      jsonld: [{ '@context': 'https://schema.org', '@type': 'NewsArticle', headline: clip(ttl, 110), description: desc, url: taUrl, image: ldImages(ta), ...ldAbout(ta), thumbnailUrl: absImg(ta), speakable: { '@type': 'SpeakableSpecification', cssSelector: ['.post-title', '.post-lead'] }, wordCount: String(ta.body[x] || '').split(/\s+/).length, datePublished: taPubIso, dateModified: taModIso, inLanguage: x, articleSection: catOf(ta.category)[LI], keywords: ta.term, author: { '@type': 'Organization', name: cfg.name, url: absA('about/') }, publisher: ORG, mainEntityOfPage: { '@type': 'WebPage', '@id': taUrl }, isAccessibleForFree: true, citation: (ta.sources || []).map((s) => s.url) },
        crumbs([[S.home[LI], abs()], [S.trends[LI], abs('trends/')], [ttl, taUrl]])],
      body: `<div class="progress" aria-hidden="true"></div>
<article class="post" data-src="${x}" style="--h:${catOf(ta.category)[3]}">
  <div class="wrap post-wrap">
    <nav class="crumbs" aria-label="breadcrumb"><a href="${u()}">${T('home')}</a><span aria-hidden="true">›</span><a href="${u('trends/')}">${T('trends')}</a></nav>
    <header class="post-head">
      <h1 class="post-title"${atr}>${esc(ttl)}</h1>
      <p class="post-lead"${atr}>${esc(desc)}</p>
      ${alsoIn(altsT, `trends/${ta.slug}/`, XL)}
      <div class="post-meta">${byline()}${time(taPubIso)}${updatedNote(taPubIso, taModIso)}<span>${minutes(ta.body[x])} ${T('minRead')}</span><span>${T('trendingIn')} <span class="flags inline">${flags(ta)}</span></span></div>
      <div class="post-act"><button class="pillbtn ghost" data-listen data-play="${T('listen')}" data-stop="${T('pause')}">${I.play}<span class="lbl">${T('listen')}</span></button>${saveBtn()}<button class="pillbtn ghost" data-share>${I.share}<span>${T('share')}</span></button><button class="pillbtn ghost" popovertarget="langSheet">${I.tr}<span>${T('translate')}</span></button></div>
    </header>
    ${figure(ta, ttl)}
    <div class="post-body">
      ${ok ? '' : `<p class="at-note">${I.tr} ${T('autoTr')}</p>`}
      ${kp.length ? `<section class="kp-box"><h2>${T('keyPoints')}</h2><ul class="kp"${atr}>${kp.map((k) => `<li>${esc(k)}</li>`).join('')}</ul></section>` : ''}
      <div class="prose"${atr}>${adsHere ? adsInText(weave(md(ta.body[x]), ta)) : weave(md(ta.body[x]), ta)}</div>
      ${topicChips(ta)}
      ${adsHere ? ad('articleEnd') : ''}
      ${(ta.sources || []).length ? `<section class="sources"><h2>${T('sources')}</h2><ol>${ta.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener nofollow" dir="auto">${esc(s.title || host(s.url))}</a><small>${esc(s.publisher || host(s.url))}</small></li>`).join('')}</ol></section>` : ''}
    </div>
  </div>
</article>
${others.length ? `<div class="wrap"><section class="block">${sh('readAlso', 'trends/', 'allTrends')}<div class="grid g3">${others.join('')}</div></section></div>` : ''}`,
    });
  }

  if (apps.length) {   // no empty "coming soon" page
  const techFallback = langArticles.filter((a) => (a.category || 'tech') === 'tech').slice(0, 6);
  const appsFallback = techFallback.length ? techFallback : langArticles.slice(0, 6);
  page({
    path: 'apps/', title: S.apps[LI], active: 'apps', description: S.appsSoonSub[LI], noindex: !apps.length, ads: apps.length > 0,
    body: `<div class="wrap"><header class="ph"><h1>${T('apps')}</h1></header>${apps.length ? `<div class="apps">${apps.map(appTile).join('')}</div>` : `${appsEmpty()}${appsFallback.length ? `<section class="block">${sh('latest', 'news/', 'allNews')}<div class="grid g3">${appsFallback.map((a) => card(a)).join('')}</div></section>` : ''}`}</div>`,
  });
  }
  for (const a of apps) {
    page({
      path: `apps/${a.slug}/`, title: a.name, description: PL(a.short), active: 'apps', type: 'product',
      jsonld: [{ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: a.name, operatingSystem: 'Android', applicationCategory: a.category || 'UtilitiesApplication', softwareVersion: a.version, description: typeof a.short === 'string' ? a.short : a.short?.[L] || a.short?.ar, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, ...(a.icon ? { image: absA(a.icon) } : {}) }],
      body: `<div class="wrap narrow"><div class="panel app-page">
  <header class="app-h">${appIcon(a, 112)}<div><h1>${esc(a.name)}</h1><p>${TL(a.short)}</p><small>${T('version')} ${esc(a.version || '')}</small></div></header>
  <div class="actions">${a.play ? `<a class="btn" href="${esc(a.play)}" target="_blank" rel="noopener">${T('getPlay')}</a>` : ''}${a.apk ? `<a class="btn${a.play ? ' ghost' : ''}" href="${esc(a.apk)}" rel="nofollow">${T('download')}</a>` : ''}${a.privacy ? `<a class="btn ghost" href="${ua(`apps/${a.slug}/privacy-policy.html`)}">${T('appPrivacy')}</a>` : ''}</div>
  ${a.apk ? `<p class="fine">${T('safeDl')}</p>` : ''}
  <div class="prose">${md(typeof a.description === 'string' ? a.description : a.description?.[L] || a.description?.ar || '')}</div></div></div>`,
    });
  }

  page({
    path: 'search/', title: S.search[LI], active: 'search', description: S.searchPh[LI], noindex: true,
    body: `<div class="wrap narrow"><header class="ph"><h1>${T('search')}</h1></header><form class="search" role="search" action="${u('search/')}">${I.search}<input type="search" name="q" id="q" autocomplete="off" enterkeyhint="search" placeholder="${T('searchPh')}" aria-label="${T('search')}"></form><ol class="results" id="results" data-empty="${T('noResults')}" data-k-app="${T('apps')}" data-k-article="${T('news')}" data-k-news="${T('source')}"></ol></div>`,
  });
  write(`${PFX[L]}search.json`, JSON.stringify([
    ...apps.map((a) => ({ t: a.name, d: clip(PL(a.short), 110), u: u(`apps/${a.slug}/`), k: 'app' })),
    ...langArticles.map((a) => { const x = loc(a); return { t: x.title, d: clip(summaryOf(x), 110), u: u(`articles/${a.slug}/`), k: 'article', a: String(a.date || '').slice(0, 10), w: [catOf(a.category || 'tech')[LI], ...(a.tags || [])].join(' ').slice(0, 180) }; }),
    ...langTrends.filter(trendOut).map((ta) => ({ t: ta.title[L], d: clip(ta.description?.[L] || ta.term, 110), u: u(`trends/${ta.slug}/`), k: 'article', a: String(ta.date || '').slice(0, 10), w: [ta.term, catOf(ta.category || 'world')[LI]].join(' ').slice(0, 180) })),
    ...explained.map((t) => ({ t: t.term, d: clip(t.why?.[L] || t.why?.ar || '', 110), u: u('trends/'), k: 'news' })),
    ...(news.items || []).slice(0, 60).map((n) => ({ t: n.title, d: n.source, u: n.link, k: 'news' })),
  ]));

  // static pages
  const pagesPath = path.join(ROOT, 'content', 'pages.json');
  const pagesSrc = readJson(pagesPath, {});
  for (const [slug, pg] of Object.entries(pagesSrc)) {
    const fill = (s) => String(s).replaceAll('{{name}}', cfg.name).replaceAll('{{repo}}', cfg.repo).replaceAll('{{emailAddr}}', EMAIL ? `[${EMAIL}](mailto:${EMAIL})` : `[${S.contact[LI]}](${u('contact/')})`).replaceAll('{{email}}', `[${S.contact[LI]}](${u('contact/')})`).replaceAll('{{domain}}', cfg.domain || host(BASE_URL)).replaceAll('{{date}}', pg.updated || BUILD.slice(0, 10));
    const txt = md(fill(pg[L] || pg.ar || '')) + (COMMUNITY && pg[`community_${L}`] ? md(fill(pg[`community_${L}`])) : '') + (ADS && pg[`ads_${L}`] ? md(fill(pg[`ads_${L}`])) : '');
    const title = pg.title?.[L] || pg.title?.ar || slug;
    page({
      path: `${slug}/`, title, description: pg.description?.[L] || (typeof pg.description === 'string' ? pg.description : '') || title, lastmod: pg.updated || '', ads: false,   // no ads on contact / legal pages (AdSense policy)
      jsonld: [crumbs([[S.home[LI], abs()], [title, abs(`${slug}/`)]]), ...(slug === 'contact' ? [{ '@context': 'https://schema.org', '@type': 'ContactPage', name: title, url: abs('contact/'), mainEntity: ORG }] : slug === 'about' ? [{ '@context': 'https://schema.org', '@type': 'AboutPage', name: title, url: abs('about/'), mainEntity: ORG }] : [])],
      body: `<div class="wrap narrow"><header class="ph"><h1>${esc(title)}</h1></header><div class="panel">${slug === 'about' ? `<p class="about-sig">${brand('big', 64)}</p>` : ''}${slug === 'contact' ? contactBtns(true) : ''}<div class="prose">${txt}</div></div></div>`,
    });
  }

  write(`${PFX[L]}feed.xml`, `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>${esc(cfg.name)}</title><link>${abs()}</link><atom:link href="${abs('feed.xml')}" rel="self" type="application/rss+xml"/><atom:link href="https://pubsubhubbub.appspot.com/" rel="hub"/><description>${TL(cfg.tagline)}</description><language>${L}</language><lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${[...readyArticles.filter((a) => indexable(a, L)).map((a) => { const x = loc(a); return { p: `articles/${a.slug}/`, t: x.title, d: summaryOf(x), at: pubOf(a), c: a.category, i: absImg(a) }; }), ...searchTrends.filter((a) => a.title?.[L] && a.body?.[L]).map((a) => ({ p: `trends/${a.slug}/`, t: a.title[L], d: a.description?.[L] || '', at: a.date, c: a.category, i: absImg(a) }))].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 50).map((a) => `<item><title>${esc(a.t)}</title><link>${abs(a.p)}</link><guid>${abs(a.p)}</guid><pubDate>${new Date(a.at).toUTCString()}</pubDate><category>${catT(a.c)}</category><description>${esc(a.d)}</description><media:content url="${a.i}" medium="image"/></item>`).join('\n')}
</channel></rss>`);
}

for (const [i, l] of CORE.entries()) { L = l; LI = i; buildLang(); }
L = 'ar'; LI = 0;

// prepared translations of each article (used when a reader picks one of these languages)
for (const a of articles) {
  for (const l of trLangs(a.slug)) {
    const t = readJson(path.join(TR_DIR, a.slug, `${l}.json`), null);
    if (t?.body) write(`articles/${a.slug}/t/${l}.json`, JSON.stringify({ lang: l, dir: RTL.has(l) ? 'rtl' : 'ltr', title: t.title, description: t.summary || t.description, key_points: t.key_points || [], html: md(t.body) }));
  }
}

// 404 (GitHub Pages serves /404.html for every missing address)
page({ path: '404.html', title: '404', noindex: true, body: `<div class="wrap narrow lost panel"><p class="lost-n" aria-hidden="true">404</p>${CORE.map((l, i) => `<p lang="${l}" dir="${l === 'ar' ? 'rtl' : 'ltr'}">${esc(S.notFound[i])} <a href="${u('', l)}">${esc(S.backHome[i])}</a></p>`).join('')}</div>` });

// shown by the service worker when there is no connection and the page was never opened
page({ path: 'offline.html', title: S.offline[0], noindex: true, ads: false, body: `<div class="wrap narrow lost panel"><h1>${esc(S.offline[0])}</h1>${CORE.map((l, i) => `<p lang="${l}" dir="${l === 'ar' ? 'rtl' : 'ltr'}"><b>${esc(S.offline[i])}</b> — <a href="${u('', l)}">${esc(S.retry[i])}</a></p>`).join('')}</div>` });

// ---------- moved pages ----------
// GitHub Pages has no server redirects: a removed address with a strong matching-topic page keeps a tiny page
// that leads at once to its replacement (canonical + instant refresh). Unmatched deleted pages stay 404/Gone.
const moved = readJson(path.join(DATA, 'moved.json'), {});
for (const [from, to] of twinOf) if (!moved[from]) moved[from] = { to, langs: [...CORE] };
for (const [from, to] of [['articles/', 'news/'], ...[...OWN].map((k) => [`news/${k}/`, `${k}/`])]) moved[from] = { to, langs: [...CORE] };   // doubles of another page
const exists = (rel) => fs.existsSync(path.join(OUT, rel, 'index.html'));
const stubs = [];
const stub = (rel, to) => {
  if (exists(rel) || rel === to) return;
  const href = `${BASE_URL}/${to}`, i = Math.max(0, CORE.indexOf(rel.slice(0, 2)));
  stubs.push([rel, `<!doctype html><html lang="${CORE[i]}" dir="${i ? 'ltr' : 'rtl'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${cfg.name}</title><link rel="canonical" href="${href}"><meta http-equiv="refresh" content="0;url=${href}"></head><body><p>${esc(S.movedTo[i])} <a href="${href}">${esc(S.goThere[i])}</a></p></body></html>`]);
};
const finalOf = (to, hop = 0) => (moved[to] && !exists(to) && hop < 5 ? finalOf(moved[to].to, hop + 1) : to);
for (const [from, m] of Object.entries(moved)) for (const l of new Set([...CORE, ...(m.langs || [])])) {
  const pfx = PFX[l] ?? `${l}/`, home = CORE.includes(l) ? pfx : PFX.en, to = finalOf(m.to);
  const dest = [pfx + to, home + to, to].find((x) => x && exists(x));
  if (dest) stub(pfx + from, dest);
}
// a story that is missing in one of our languages: that address leads to the English or Arabic version instead of a 404
for (const [dir, list] of [['articles', articles], ['trends', trendArts]]) for (const a of list) for (const l of CORE) {
  const p = `${dir}/${a.slug}/`, to = ['en', 'fr', 'ar'].map((x) => PFX[x] + p).find(exists);
  if (to && !stubs.some(([rel]) => rel === PFX[l] + p)) stub(PFX[l] + p, to);   // what data/moved.json says wins
}
for (const [rel, h] of stubs) write(path.join(rel, 'index.html'), h);

// ---------- sitemaps, robots, indexing ----------
const xmlEsc = (s) => esc(s);
const url = (pg) => abs(pg.p, pg.lang);
const uniquePages = [...new Map(pages.map((pg) => [url(pg), pg])).values()];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${uniquePages.map((pg) => `<url><loc>${xmlEsc(url(pg))}</loc>${pg.lastmod && !isNaN(new Date(pg.lastmod)) ? `<lastmod>${xmlEsc(new Date(pg.lastmod).toISOString())}</lastmod>` : ''}${pg.alts.length > 1 ? pg.alts.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${xmlEsc(abs(pg.p, l))}"/>`).join('') + (pg.alts.includes('ar') ? `<xhtml:link rel="alternate" hreflang="x-default" href="${xmlEsc(abs(pg.p, 'ar'))}"/>` : '') : ''}${pg.image && /^(articles|trends|topics)\/./.test(pg.p) && !/og\.png$/.test(pg.image) ? `<image:image><image:loc>${xmlEsc(pg.image)}</image:loc><image:title>${xmlEsc(clip(pg.title || cfg.name, 140))}</image:title></image:image>` : ''}</url>`).join('\n')}
</urlset>`);
// Google News Sitemap: strictly fresh (<48h), original newsroom articles first, deduplicated by URL, capped for quality
const seenNewsUrl = new Set();
const fresh = [
  ...readyArticles.flatMap((a) => [...CORE].filter((l) => indexable(a, l)).map((l) => ({ p: `articles/${a.slug}/`, l, at: pubOf(a), t: loc(a, l).title, prio: 1 }))),
  ...searchTrends.flatMap((a) => [...CORE].filter((l) => a.title?.[l] && a.body?.[l]).map((l) => ({ p: `trends/${a.slug}/`, l, at: isoDate(a.date), t: a.title[l], prio: 2 }))),
].filter((a) => Date.now() - new Date(a.at) < 2 * 864e5)
  .sort((a, b) => a.prio - b.prio || new Date(b.at) - new Date(a.at))
  .filter((a) => { const locUrl = abs(a.p, a.l); if (seenNewsUrl.has(locUrl)) return false; seenNewsUrl.add(locUrl); return true; })
  .slice(0, 250);
write('news-sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${fresh.map((a) => `<url><loc>${xmlEsc(abs(a.p, a.l))}</loc><news:news><news:publication><news:name>${xmlEsc(cfg.name)}</news:name><news:language>${a.l}</news:language></news:publication><news:publication_date>${new Date(a.at).toISOString()}</news:publication_date><news:title>${xmlEsc(a.t)}</news:title></news:news></url>`).join('\n')}
</urlset>`);
// nothing is blocked: the search page says "noindex" itself, which search engines can only read when they may open it
write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${absA('sitemap.xml')}\nSitemap: ${absA('news-sitemap.xml')}\n`);
write(`${INDEXNOW_KEY}.txt`, INDEXNOW_KEY);
// IndexNow: only what changed (new / updated stories in the last 4 hours) + the pages that change on every refresh
const LIVE = new Set(['', 'news/', 'trends/', 'sudan/', 'sports/']);
const changed = pages.filter((pg) => LIVE.has(pg.p) || Date.now() - new Date(pg.lastmod) < 4 * 3600e3);
write('indexnow.json', JSON.stringify({ host: new URL(BASE_URL).host, key: INDEXNOW_KEY, keyLocation: absA(`${INDEXNOW_KEY}.txt`), urlList: changed.map(url) }));
write('llms.txt', `# ${cfg.name}\n\n> ${cfg.tagline.en}. Original news analysis in Arabic, English and French, each story checked against several named sources.\n\n## Sections\n${[['News', 'news/'], ['Trending', 'trends/'], ['Sudan', 'sudan/'], ['Sports', 'sports/'], ['Editorial policy', 'editorial/']].map(([n, p]) => `- [${n}](${abs(p, 'en')})`).join('\n')}\n\n## Latest stories\n${readyArticles.filter((a) => indexable(a, 'en')).slice(0, 30).map((a) => `- [${loc(a, 'en').title}](${abs(`articles/${a.slug}/`, 'en')})`).join('\n')}\n`);
if (ADS?.client) write('ads.txt', `google.com, ${ADS.client.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);
write('manifest.webmanifest', JSON.stringify({ id: ua(), name: cfg.name, short_name: cfg.name, description: typeof cfg.tagline === 'string' ? cfg.tagline : cfg.tagline?.ar, start_url: ua(), scope: ua(), display: 'standalone', display_override: ['standalone', 'minimal-ui'], background_color: '#000000', theme_color: '#000000', lang: 'ar', dir: 'rtl', categories: ['news'],
  icons: [{ src: ua('assets/logo.svg'), sizes: 'any', type: 'image/svg+xml', purpose: 'any' }, { src: ua('assets/icon-192.png'), sizes: '192x192', type: 'image/png' }, { src: ua('assets/icon-512.png'), sizes: '512x512', type: 'image/png' }, { src: ua('assets/icon-maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
  shortcuts: [['الأخبار', 'news/'], ['الرائج', 'trends/'], ['بحث', 'search/']].map(([name, p]) => ({ name, url: ua(p), icons: [{ src: ua('assets/icon-192.png'), sizes: '192x192', type: 'image/png' }] })) }));
write('sw.js', fs.readFileSync(path.join(ROOT, 'scripts', 'sw.js'), 'utf8').replace('__V__', hash(BUILD, 8)).replaceAll('__BASE__', BASE));
if (cfg.domain) write('CNAME', cfg.domain + '\n');
fs.copyFileSync(path.join(ROOT, 'assets', 'favicon.ico'), path.join(OUT, 'favicon.ico'));   // search engines look for /favicon.ico first
write('.nojekyll', '');
const outMB = (function size(d) { return fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0); })(OUT) / 1048576;
if (outMB > 800) console.log(`::warning::The site weighs ${Math.round(outMB)} MB; GitHub Pages stops at 1000 MB. Lower trendKeepDays in config.json.`);
console.log(`Built ${BASE_URL} (${Math.round(outMB)} MB, ${stubs.length} moved pages, ${twinOf.size} merged stories): ${articles.length} stories × ${CORE.length} languages, ${pages.length} indexable pages, ${explained.length} trends, ${(news.items || []).length} headlines, ${apps.length} apps.`);
