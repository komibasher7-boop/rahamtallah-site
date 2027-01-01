// Shared helpers — zero dependencies (Node 20+).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// ---------- rb27: every AI text request goes through the phone's site bridge ----------
// When RB27_URL is set (the bridge sets it for the scripts it runs), text requests that the scripts send to
// Gemini are answered by the bridge's own engine chain (Claude Pro → agy → free Gemini API) instead.
// Picture requests and requests that carry pictures go out unchanged.
if (process.env.RB27_URL && !globalThis.__rb27) {
  globalThis.__rb27 = true;
  const realFetch = globalThis.fetch;
  let downUntil = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (opts.headers?.['x-direct']) { const { 'x-direct': _, ...headers } = opts.headers; return realFetch(url, { ...opts, headers }); }   // the script chose this model itself
    if (Date.now() < downUntil) return realFetch(url, opts);   // bridge unreachable a moment ago: straight to the API
    if (!/generativelanguage\.googleapis\.com\/.*:generateContent/.test(u) || /image/i.test(u)) return realFetch(url, opts);
    let body; try { body = JSON.parse(opts.body || '{}'); } catch { return realFetch(url, opts); }
    const parts = (body.contents || []).flatMap((c) => c.parts || []);
    if (parts.some((p) => !('text' in p)) || /IMAGE/i.test(JSON.stringify(body.generationConfig?.responseModalities || ''))) return realFetch(url, opts);
    const prompt = parts.map((p) => p.text).join('\n\n');
    const json = /json/i.test(body.generationConfig?.responseMimeType || '');
    try {
      const r = await realFetch(`${process.env.RB27_URL.replace(/\/$/, '')}/api/ai`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Site-Token': process.env.RB27_TOKEN || '' },
        body: JSON.stringify({ prompt, json }), signal: AbortSignal.timeout(Number(process.env.RB27_TIMEOUT_MS || 600000)),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.text) throw new Error(j.error || `rb27 HTTP ${r.status}`);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: j.text }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } catch (e) {
      console.log(`  · rb27: ${String(e.message).slice(0, 120)} — direct API for 2 min`);
      downUntil = Date.now() + 120000;
      return realFetch(url, opts);
    }
  };
}

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = path.join(ROOT, 'data');
export const ARTICLES = path.join(ROOT, 'content', 'articles');
export const UA = 'Mozilla/5.0 (compatible; RahamtallahSiteBot/1.0)';

export const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
export const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
};
export const config = () => readJson(path.join(ROOT, 'config.json'), {});

/**
 * The free daily allowance of the strong models is small. It is kept for writing articles; picking topics, trend lines and
 * translations start with the light models. Whatever the order, every model stays available as a fallback.
 */
export function modelsFor(job, cfg = config()) {
  const all = cfg.geminiModels || ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite'], light = all.filter((m) => /lite/.test(m)), last = all.filter((m) => /^gemma/.test(m));
  const strong = all.filter((m) => !light.includes(m) && !last.includes(m));
  return job === 'write' ? [...strong, ...light, ...last] : [...light, ...strong, ...last];
}

export async function fetchText(url, { timeoutMs = 15000, headers = {} } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: ctrl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}
export const fetchJson = async (url, opts) => JSON.parse(await fetchText(url, opts));

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export function decode(s) {
  return String(s ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
export function stripHtml(s) {
  return decode(String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s);

/** Only http(s) URLs survive; anything else becomes ''. */
export function safeUrl(u) {
  try { const x = new URL(String(u).trim()); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; }
}

export function xmlTag(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i');
  const m = re.exec(block);
  return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
}
function attr(block, name, a) {
  const re = new RegExp(`<${name}\\s[^>]*${a}=["']([^"']+)["']`, 'i');
  const m = re.exec(block);
  return m ? decode(m[1]) : '';
}

/** Minimal RSS 2.0 + Atom parser. */
export function parseFeed(xml) {
  const items = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    let link = xmlTag(b, 'link');
    if (!link || link.startsWith('<')) link = attr(b, 'link', 'href');
    const body = decode(xmlTag(b, 'content:encoded') || xmlTag(b, 'description') || xmlTag(b, 'content'));
    const img = attr(b, 'media:content', 'url') || attr(b, 'media:thumbnail', 'url') || attr(b, 'enclosure', 'url')
      || (/<img[^>]+src=["']([^"']+)/i.exec(body) || [])[1] || '';
    items.push({
      title: stripHtml(xmlTag(b, 'title')),
      link: safeUrl(decode(link)),
      date: xmlTag(b, 'pubDate') || xmlTag(b, 'published') || xmlTag(b, 'updated') || xmlTag(b, 'dc:date'),
      summary: stripHtml(xmlTag(b, 'description') || xmlTag(b, 'summary') || xmlTag(b, 'content')),
      image: safeUrl(img),
      raw: b,
    });
  }
  return items;
}

export const hash = (s, n = 8) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, n);
export const today = () => new Date().toISOString().slice(0, 10);

/** Small, safe Markdown → HTML (headings, lists, quotes, bold, italic, code, links). */
export function md(src) {
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, url) => {
      const raw = decode(url).trim();
      if (/^(?:\.\.?\/|\/)[\w/.-]*$/.test(raw)) return `<a href="${esc(raw)}">${text}</a>`;
      if (/^mailto:[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/i.test(raw)) return `<a href="${esc(raw)}">${text}</a>`;
      const u = safeUrl(raw);
      return u ? `<a href="${esc(u)}" rel="noopener nofollow" target="_blank">${text}</a>` : text;
    });
  const out = [];
  let list = null;
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.type}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.type}>`); list = null; } };
  for (const line of String(src || '').replace(/\r/g, '').split('\n')) {
    const l = line.trim();
    let m;
    if (!l) { flushPara(); flushList(); continue; }
    if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) {
      flushPara(); flushList();
      const lvl = Math.min(4, m[1].length + 1);
      out.push(`<h${lvl}>${inline(m[2])}</h${lvl}>`);
    } else if ((m = /^[-*•]\s+(.*)$/.exec(l)) || (m = /^\d+[.)]\s+(.*)$/.exec(l))) {
      flushPara();
      const type = /^\d/.test(l) ? 'ol' : 'ul';
      if (!list || list.type !== type) { flushList(); list = { type, items: [] }; }
      list.items.push(m[1]);
    } else if ((m = /^>\s?(.*)$/.exec(l))) {
      flushPara(); flushList();
      out.push(`<blockquote>${inline(m[1])}</blockquote>`);
    } else { flushList(); para.push(l); }
  }
  flushPara(); flushList();
  return out.join('\n');
}

/** Extract the first JSON object from a model answer. */
export function extractJson(text) {
  const s = String(text || '').replace(/```(?:json)?/g, '');
  const start = s.indexOf('{');
  if (start < 0) throw new Error('no JSON in answer');
  let depth = 0, inStr = false, escp = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (escp) escp = false; else if (c === '\\') escp = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return JSON.parse(s.slice(start, i + 1));
  }
  throw new Error('unterminated JSON');
}

export function listArticles() {
  if (!fs.existsSync(ARTICLES)) return [];
  return fs.readdirSync(ARTICLES).filter((f) => f.endsWith('.json'))
    .map((f) => ({ ...readJson(path.join(ARTICLES, f), {}), file: f }))
    .filter((a) => a.title && a.body)
    .sort((a, b) => String(b.published || b.date).localeCompare(String(a.published || a.date)));
}

export function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60).replace(/^-|-$/g, '');
}

// ---------- anti-duplicate & freshness helpers ----------
const DEDUPE_STOP = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'is', 'are', 'was', 'were',
  'with', 'by', 'as', 'from', 'that', 'this', 'after', 'over', 'amid', 'new', 'its', 'has', 'have',
  'will', 'more', 'about', 'into', 'between', 'vs', 'de', 'la', 'le', 'les', 'des', 'du', 'un', 'une',
  'في', 'من', 'على', 'إلى', 'الى', 'عن', 'مع', 'بعد', 'قبل', 'بين', 'حول', 'وسط', 'خلال',
  'أكثر', 'هذا', 'هذه', 'التي', 'الذي', 'الذين', 'أن', 'ان', 'إن', 'قد', 'كان', 'كانت', 'لكن',
  'كما', 'حتى', 'ما', 'لا', 'لم', 'لن', 'هو', 'هي', 'هم', 'كل', 'بسبب', 'ضد', 'نحو', 'إثر', 'اثر', 'عقب', 'تحت', 'فوق', 'عند', 'لدى', 'منذ',
]);
export const NOISE_TREND_RE = /\b(weather|meteo|météo|clima|wetter|hava durumu|cuaca|forecast|standings|posiciones|classifica|classement|points? table|tabella|schedule|fixtures|results?|scores?|prayer times|مواقيت الصلاة|horaires? de prière|lottery|lotto|powerball|mega millions|horoscope|zodiac|tarot)\b/i;
/** Also a bare number or year ("2026"): every headline of the day matches it, so no real subject is behind it. */
export const isNoiseTrendTerm = (term) => NOISE_TREND_RE.test(String(term || '').trim()) || !/\p{L}{2,}|\p{Lo}/u.test(String(term || ''));

/** A trend article good enough for search engines and ads: at least 3 different publishers (our editorial policy) and a real text. */
export const MIN_TREND_SOURCES = 3, MIN_TREND_WORDS = 200;
const siteOf = (u) => { try { return new URL(u).hostname.replace(/^(www|m|amp)\./, ''); } catch { return ''; } };
export const publishersOf = (a) => new Set((a?.sources || []).map((s) => siteOf(s.url)).filter(Boolean)).size;
export const isStrongTrend = (a) => publishersOf(a) >= MIN_TREND_SOURCES && String(a?.body?.ar || '').trim().split(/\s+/).length >= MIN_TREND_WORDS;

// ---------- quality (what is offered to search engines, lists and ads) ----------
/** A story stands on its own from this many Arabic words; shorter ones stay readable at their address only. */
export const READY_WORDS = 450;
/** News must rest on recent coverage: an older source may describe another event with the same name. */
export const MAX_SOURCE_DAYS = 3;
const OLD_DAYS = 300;
const DATED = readJson(path.join(DATA, 'source-dates.json'), {});   // publication day of the sources used before each source kept its own "date"
/** Age in days of each dated source on the day the story came out. */
const sourceAges = (a) => (a?.sources || []).map((s) => s.date || DATED[s.url]).filter(Boolean).map((d) => (new Date(a.published || a.date) - new Date(d)) / 864e5).filter((n) => !isNaN(n));
/** Built on coverage from another year: not published (the file stays, its address leads to the section). */
export const isWithdrawn = (a) => sourceAges(a).some((n) => n > OLD_DAYS);
/** Complete, from 3 publishers or more, and mostly on fresh coverage. */
export const isReady = (a) => {
  const ages = sourceAges(a), words = String((typeof a?.body === 'string' ? a.body : a?.body?.ar) || '').trim().split(/\s+/).length;
  return words >= READY_WORDS && publishersOf(a) >= MIN_TREND_SOURCES && !isWithdrawn(a)
    && ages.filter((n) => n > 30).length < 2 && ages.filter((n) => n > 14).length < Math.max(2, ages.length / 2);
};
/** The best trend stories, the only ones offered to search engines with "trendsInSearch": "best" in config.json: longer and
 *  better sourced than our own minimum, readable in the three languages, and about more than one match of the day. */
export const SEARCH_TREND_WORDS = 500, SEARCH_TREND_SOURCES = 4;
const FIXTURE_RE = /\s(vs?\.?|x|ضد|contre)\s|\s[-–—]\s/i;
/** "A vs B": one match of the day, refused by the quality gate, so it is not written at all. */
export const isFixture = (term) => FIXTURE_RE.test(String(term || ''));
export const isSearchTrend = (a) => {
  const n = (l) => String(a?.body?.[l] || '').trim().split(/\s+/).length;
  return isReady(a) && n('ar') >= SEARCH_TREND_WORDS && ['en', 'fr'].every((l) => a.title?.[l] && n(l) >= 400)
    && publishersOf(a) >= SEARCH_TREND_SOURCES && !FIXTURE_RE.test(String(a.term || ''));
};
/** Publication day written in a page (or in its address), '' when unknown. */
export function pageDate(html, url = '') {
  const h = String(html).slice(0, 900000);
  const m = h.match(/"datePublished"\s*:\s*"([^"]+)"/) || h.match(/(?:article:published_time|datePublished|pubdate|publish-date|parsely-pub-date)"?[^>]{0,40}content="([^"]+)"/i) || h.match(/content="([^"]+)"[^>]{0,40}(?:article:published_time|datePublished)/i);
  const x = String(url).match(/\/(20\d\d)[/-](\d{1,2})(?:[/-](\d{1,2}))?(?:\/|-|$)/);
  const d = new Date(m ? m[1] : x && +x[2] < 13 ? `${x[1]}-${x[2].padStart(2, '0')}-${(x[3] || '28').padStart(2, '0')}T00:00:00Z` : NaN);
  return isNaN(d) || d.getUTCFullYear() < 2005 ? '' : d.toISOString().slice(0, 10);
}

/** Remembers the address of a removed page: the site then sends visitors and search engines to `to` instead of a 404. */
export function rememberMoved(from, to, langs = SITE_LANGS) {
  const f = path.join(DATA, 'moved.json'), all = readJson(f, {});
  all[from] = { to, langs: [...new Set(langs)], at: today() };
  writeJson(f, all);
}

export function normText(s) {
  return String(s || '').toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}
export function textTokens(s) {
  return new Set(normText(s).split(' ').filter((w) => w.length >= 2 && !DEDUPE_STOP.has(w)));
}
export function tokenJaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
export function canonicalUrlKey(u) {
  try {
    const x = new URL(String(u || '').trim());
    return x.hostname.replace(/^(www|m|amp)\./, '').toLowerCase() + x.pathname.replace(/\/+$/, '').toLowerCase();
  } catch { return ''; }
}
export const slugBaseOf = (s) => String(s || '').replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-[0-9a-f]{4}$/, '');

/** Returns the existing article that duplicates `candidate`, or null if genuinely new. */
export function findDuplicateArticle(candidate, existing = listArticles(), { maxDays = 10 } = {}) {
  const candSlugBase = slugBaseOf(candidate.slug || '');
  const candTitleTok = textTokens(candidate.title || '');
  const candTopicTok = textTokens(candidate.topic || candidate.query || '');
  const candUrls = new Set((candidate.sources || []).map((s) => canonicalUrlKey(typeof s === 'string' ? s : s?.url)).filter(Boolean));
  const candTime = new Date(candidate.published || candidate.date || Date.now()).getTime();
  for (const ex of existing) {
    const exTime = new Date(ex.published || ex.date || 0).getTime();
    if (maxDays > 0 && exTime && Math.abs(candTime - exTime) > maxDays * 864e5) continue;
    const exSlugBase = slugBaseOf(ex.slug || '');
    if (candSlugBase && exSlugBase && candSlugBase === exSlugBase) return { article: ex, reason: 'same-slug' };
    const exUrls = new Set((ex.sources || []).map((s) => canonicalUrlKey(typeof s === 'string' ? s : s?.url)).filter(Boolean));
    let urlOverlap = 0;
    for (const u of candUrls) if (exUrls.has(u)) urlOverlap++;
    if (urlOverlap >= 2) return { article: ex, reason: `shared-sources:${urlOverlap}` };
    const exTitleTok = textTokens(ex.title || '');
    const tSim = tokenJaccard(candTitleTok, exTitleTok);
    if (tSim >= 0.55) return { article: ex, reason: `similar-title:${tSim.toFixed(2)}` };
    const exTopicTok = textTokens(ex.topic || '');
    const tpSim = (candTopicTok.size && exTopicTok.size) ? tokenJaccard(candTopicTok, exTopicTok) : 0;
    if (tpSim >= 0.62) return { article: ex, reason: `similar-topic:${tpSim.toFixed(2)}` };
    if (urlOverlap >= 1 && (tSim >= 0.28 || tpSim >= 0.35)) return { article: ex, reason: `source+topic:${tSim.toFixed(2)}/${tpSim.toFixed(2)}` };
  }
  return null;
}

/** Validate + normalise an article answer from any AI engine and save it (refuses duplicates). */
export function saveArticle(a, { engine = 'ai', topic = '', allowDuplicate = false } = {}) {
  const date = today();
  const title = String(a.title || '').trim();
  const body = String(a.body_markdown || a.body || '').trim();
  if (title.length < 8 || body.length < 600) throw new Error('article too short');
  const sources = (Array.isArray(a.sources) ? a.sources : [])
    .map((s) => ({ title: clip(stripHtml(s.title || s.url || ''), 120), url: safeUrl(s.url), ...(s.publisher ? { publisher: clip(stripHtml(s.publisher), 60) } : {}), ...(s.date ? { date: s.date } : {}) }))
    .filter((s) => s.url).slice(0, 12);
  const rawSlug = slugify(a.slug) || hash(title, 6);
  if (!allowDuplicate) {
    const dup = findDuplicateArticle({ slug: rawSlug, title, topic, sources, date });
    if (dup) throw new Error(`duplicate article skipped (${dup.reason}): ${dup.article.slug}`);
  }
  let slug = `${date}-${rawSlug}`;
  if (fs.existsSync(path.join(ARTICLES, `${slug}.json`))) {
    if (!allowDuplicate) throw new Error(`article slug already exists: ${slug}`);
    slug += `-${hash(title + Date.now(), 4)}`;
  }
  const nowIso = new Date().toISOString();
  const article = {
    slug, date, published: nowIso, updated: nowIso, title: clip(title, 140),
    description: clip(stripHtml(a.description || ''), 220),
    tags: (Array.isArray(a.tags) ? a.tags : []).map((t) => clip(stripHtml(t), 30)).filter(Boolean).slice(0, 6),
    category: ['apps', 'tech', 'trends', 'guide', 'world', 'business', 'science', 'culture', 'sports', 'health', 'sudan'].includes(a.category) ? a.category : 'tech',
    body, sources, ai: true, engine, topic,
  };
  writeJson(path.join(ARTICLES, `${slug}.json`), article);
  return article;
}

export const ARTICLE_RULES = `
أنت محرر تقني عربي محترف لموقع RAHAMTALLAH (تطبيقات + أخبار التقنية + المواضيع الرائجة).
اكتب مقالاً أصلياً بالعربية الفصحى المبسطة، تحليلياً ومفيداً للقارئ، بين 700 و1100 كلمة.
قواعد صارمة:
- لا تنسخ نصوص المصادر؛ لخّص وحلّل بأسلوبك واشرح لماذا يهم الخبر القارئ العربي.
- لا تخترع أرقاماً أو تصريحات أو تواريخ. إن لم تكن متأكداً فلا تذكرها.
- استشهد فقط بروابط حقيقية (من القائمة المعطاة أو من بحثك) في حقل sources (3 مصادر مستقلة على الأقل)، واذكر اسم 3 مصادر صراحة داخل النص (مثل: «بحسب رويترز» أو «وفقاً لـ ...»).
- 3 إلى 4 عناوين فرعية بصيغة ## ، فقرات قصيرة، وقائمة نقاط واضحة، وخاتمة عملية «ماذا يعني لك؟».
- بدون حشو أو مبالغة تسويقية أو عناوين مضللة، وبدون محتوى للبالغين أو قمار أو كراهية أو سياسة حزبية.
أعد JSON فقط بهذا الشكل بدون أي نص قبله أو بعده:
{"title":"...","slug":"short-english-kebab-slug","description":"وصف من 150 حرفاً","summary":"ملخص من جملتين أو ثلاث","key_points":["3-5 نقاط مركزة"],"category":"tech|world|business|science|culture|sports|health|sudan","tags":["..."],"body_markdown":"...","sources":[{"title":"...","publisher":"...","url":"https://..."}],"photo_subjects":[]}
`.trim();

export function articlePrompt({ news = [], trends = {}, topic = '', recent = [] }) {
  const n = news.slice(0, 25).map((x, i) => `${i + 1}. [${x.source}] ${x.title} — ${x.link}`).join('\n');
  const t = Object.entries(trends.google || {}).map(([g, list]) => `${g}: ${list.slice(0, 8).map((x) => x.title).join('، ')}`).join('\n');
  const r = recent.slice(0, 15).map((a) => `- ${a.title}`).join('\n');
  return `${ARTICLE_RULES}

${topic ? `الموضوع المطلوب: ${topic}` : 'اختر أهم موضوع تقني اليوم (أو موضوعاً رائجاً له زاوية تقنية) من القوائم أدناه، يهم القارئ العربي.'}

أحدث أخبار التقنية:
${n || '(لا يوجد)'}

الرائج اليوم في محركات البحث:
${t || '(لا يوجد)'}

مقالات نُشرت مؤخراً (لا تكرر نفس الموضوع):
${r || '(لا يوجد)'}`;
}

// ---------- live publishing ----------
// In the CI with LIVE_PUBLISH=1: every finished story is committed, pushed and the fast "Publish" workflow
// is started at once, so a story goes online ~2 minutes after it is written instead of at the end of the run.
let lastLive = 0;
/** Puts a story that was just written into the language of its country (and the site's languages) before it goes online. */
export function translateNow(slug) {
  try { execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'translate-articles.mjs'), '--slug', slug, '--max', '5'], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], timeout: 240_000 }); }
  catch (e) { console.log(`  · translation later: ${String(e.message).slice(0, 100)}`); }
}
export function livePublish(message = 'Site: new story live') {
  if (process.env.RB27_LIVE) { console.log(`⚡LIVE ${message}`); return true; }   // the phone's bridge reads this line and publishes
  if (!process.env.LIVE_PUBLISH || !process.env.GITHUB_ACTIONS) return false;
  if (Date.now() - lastLive < Number(process.env.LIVE_GAP_MS || 45000)) return false;
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, stdio: 'pipe' }).toString();
  try {
    fs.mkdirSync(path.join(ROOT, 'assets', 'photos'), { recursive: true });
    const stage = ['data', 'content', 'assets/stories', 'assets/photos'].filter((p) => fs.existsSync(path.join(ROOT, p)) || git('ls-files', '--', p).trim());
    if (!stage.length) return false;
    git('add', '-A', '--', ...stage);
    try { git('diff', '--cached', '--quiet'); return false; } catch { /* something to commit */ }
    git('-c', 'user.name=site-bot', '-c', 'user.email=site-bot@users.noreply.github.com', 'commit', '-q', '-m', `${message} [skip ci]`);
    for (let i = 0; i < 3; i++) {
      try { git('pull', '-q', '--rebase', '-X', 'ours'); git('push', '-q'); break; } catch (e) { if (i === 2) throw e; }
    }
    execFileSync('gh', ['workflow', 'run', 'publish.yml', '--ref', 'main'], { cwd: ROOT, stdio: 'pipe' });
    lastLive = Date.now();
    console.log('  ⚡ live: pushed and publishing now');
    return true;
  } catch (e) { console.log(`  · live publish skipped: ${String(e.stderr || e.message).slice(0, 160)}`); return false; }
}

/** Resolves a canonical HTTPS license URL for any photo metadata (never empty when license metadata is present). */
export function licenseUrlOf(p, fallback = '') {
  const raw = safeUrl(p?.license_url || p?.licenseUrl || '');
  if (raw) return raw.replace(/^http:\/\/creativecommons\.org\//i, 'https://creativecommons.org/');
  const lic = String(p?.license || '').trim();
  if (/public\s*domain|\bpdm?\b/i.test(lic)) return 'https://creativecommons.org/publicdomain/mark/1.0/';
  if (/\bcc0\b/i.test(lic)) return 'https://creativecommons.org/publicdomain/zero/1.0/';
  let m;
  if ((m = /cc[\s-]*by[\s-]*sa[\s-]*(\d+\.\d+)/i.exec(lic))) return `https://creativecommons.org/licenses/by-sa/${m[1]}/`;
  if ((m = /cc[\s-]*by[\s-]*(\d+\.\d+)/i.exec(lic))) return `https://creativecommons.org/licenses/by/${m[1]}/`;
  if (/gfdl|gnu\s+free\s+documentation/i.test(lic)) return 'https://www.gnu.org/licenses/fdl-1.3.html';
  return safeUrl(p?.source || '') || fallback;
}

// ---------- language of each story ----------
// A story is published in the language of the people it is about: the language of the countries where it
// trends (Arab countries → Arabic, Brazil → Portuguese, Mexico/Spain → Spanish…) or, when there is no trend
// country, the language of the sources it quotes. Arabic, English and French stay the site's own languages;
// audienceLangs() returns only the extra language(s) to publish (usually one, often none).
const GEO_LANG = {
  SA: 'ar', EG: 'ar', AE: 'ar', MA: 'ar', DZ: 'ar', IQ: 'ar', JO: 'ar', KW: 'ar', QA: 'ar', BH: 'ar', OM: 'ar', LB: 'ar', TN: 'ar', LY: 'ar', SD: 'ar', SY: 'ar', YE: 'ar', PS: 'ar',
  US: 'en', GB: 'en', CA: 'en', AU: 'en', NG: 'en', IE: 'en', NZ: 'en', ZA: 'en', PH: 'en', SG: 'en', KE: 'en', GH: 'en', FR: 'fr', SN: 'fr', CI: 'fr',
  BR: 'pt', PT: 'pt', MX: 'es', ES: 'es', AR: 'es', CO: 'es', CL: 'es', PE: 'es', DE: 'de', AT: 'de', CH: 'de', IT: 'it', TR: 'tr', ID: 'id', IN: 'hi', PK: 'ur',
  JP: 'ja', KR: 'ko', RU: 'ru', CN: 'zh', TW: 'zh', NL: 'nl', BE: 'nl', PL: 'pl', TZ: 'sw', IR: 'fa', MY: 'ms', BD: 'bn', ET: 'am', SO: 'so',
};
const TLD_LANG = { sa: 'ar', eg: 'ar', ae: 'ar', ma: 'ar', dz: 'ar', iq: 'ar', sd: 'ar', de: 'de', at: 'de', es: 'es', mx: 'es', ar: 'es', co: 'es', it: 'it', br: 'pt', pt: 'pt', tr: 'tr', id: 'id', in: 'hi', pk: 'ur', jp: 'ja', kr: 'ko', ru: 'ru', cn: 'zh', nl: 'nl', pl: 'pl', ir: 'fa', my: 'ms', bd: 'bn', fr: 'fr', uk: 'en' };
export const SITE_LANGS = ['ar', 'en', 'fr'];
export const langOfCountry = (c) => GEO_LANG[String(c || '').toUpperCase()] || '';
/** languages of the people concerned, most concerned first (may include ar/en/fr) */
export function homeLangs(a) {
  const n = new Map();
  const add = (l, w) => { if (l) n.set(l, (n.get(l) || 0) + w); };
  for (const c of a.countries || []) add(langOfCountry(c), 3);
  if (!n.size) for (const s of a.sources || []) { try { add(TLD_LANG[new URL(s.url).hostname.split('.').pop()], 1); } catch {} }
  const fromSources = !(a.countries || []).length;
  return [...n.entries()].filter(([, w]) => !fromSources || w >= 2).sort((x, y) => y[1] - x[1]).map(([l]) => l);   // sources: at least two from that country
}
export function audienceLangs(a, max = 2) {
  const known = new Set((config().languages || []).map((l) => l.code));
  return homeLangs(a).filter((l) => known.has(l) && !SITE_LANGS.includes(l)).slice(0, max);
}

// ---------- newsroom rhythm ----------
/** A daily limit from config.json: 0 (or less) means no limit, nothing means the usual one. */
export const limitOf = (v, usual) => (v == null || v === '' ? usual : Number(v) > 0 ? Number(v) : Infinity);
/** '' when the newsroom may research new stories now, else the reason to wait. */
export function newsroomPause(state, cfg, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const perDay = limitOf(cfg.researchRunsPerDay, 6), gapH = cfg.researchGapHours || 2.5;
  if (state.day === day && (state.runs || 0) >= perDay) return `Research already done ${perDay} times today.`;
  const since = (now - new Date(state.lastRun || 0)) / 3600e3;
  if (since >= 0 && since < gapH - 0.1) return `Last research ${since.toFixed(1)} h ago (every ${gapH} h).`;
  return '';
}
