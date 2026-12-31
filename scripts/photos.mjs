// Real, freely licensed photos of the people and teams an article is about (players, presidents, artists…).
// 1. Gemini names the subjects of the article (exact Wikipedia title + who they are).
// 2. Wikidata confirms the identity; for a team, it gives the team's current best-known players.
// 3. Wikimedia Commons gives photos with a free licence; Gemini looks at the candidates and picks the clearest.
// 4. Saved as light WebP in assets/photos/ with author, licence and link (always credited on the page).
// No picture is ever made by AI: without a suitable portrait, scripts/archive.mjs finds a real archive photo of the place or event.
// Usage: node scripts/photos.mjs [--max 12] [--minutes 10] [--slug <slug>] [--force] [--dry]   (GEMINI_API_KEY or GEMINI_API_KEYS=a,b,c)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sourcePhoto, confirmPicture, usedBy, permissionReport } from './news-photo.mjs';
import { ROOT, DATA, ARTICLES, config, readJson, writeJson, listArticles, extractJson, hash, stripHtml, clip, safeUrl, licenseUrlOf } from './lib.mjs';

const cfg = config();
const PHOTOS = path.join(ROOT, 'assets', 'photos');
const TA_DIR = path.join(DATA, 'trend-articles');
const KEYS = () => [...new Set([...(process.env.GEMINI_API_KEYS || '').split(','), process.env.GEMINI_API_KEY || ''].map((k) => k.trim()).filter(Boolean))];
const MODELS = cfg.geminiModels ? [...cfg.geminiModels].filter((m) => !/^gemma/i.test(m)).sort((a, b) => Number(/lite/i.test(b)) - Number(/lite/i.test(a))) : ['gemini-3.1-flash-lite-preview', 'gemini-flash-latest'];
const UA = 'NewsPhotoFinder/1.0 (static site generator; Node.js)';
const MAX_PHOTOS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(...a);
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/ø/gi, 'o').replace(/ł/gi, 'l').replace(/ı/g, 'i').toLowerCase();

/** Asked inside the newsroom prompts too, so a new article needs no extra request. */
export const SUBJECT_RULES = `"photo_subjects": up to 4 public subjects whose PHOTO a newspaper would print with this article, most central first. Each: {"type":"person|team","wiki":"exact title of its English Wikipedia article, with the disambiguation when there is one, e.g. Michael Clarke (cricketer)","what":"who it is in 3-8 English words, e.g. Slovenian basketball player"}.
- person = a public figure who is central to the story (player, coach, president, artist, executive). In a sports story put the decisive players named in the article first, then the teams.
- team = a sports club or national team (the women's team when the story is about women's football).
- NEVER someone who only reacts, comments, condemns or is quoted (a minister reacting to an attack is not the subject of the attack).
- NEVER a victim, a suspect, a minor, a private person, the author of an article, or someone only quoted in passing. Historic or dead people only when the story is about them.
- [] when the story is not about identifiable public people or teams.`;

// ---------- Gemini ----------
const dead = new Map(), busy = new Map();
let keyTurn = 0;
export async function gemini(parts) {
  const keys = KEYS();
  const start = keys.length ? (keyTurn++ % keys.length) : 0;
  const orderedKeys = [...keys.slice(start), ...keys.slice(0, start)];
  const now = Date.now();
  for (const model of MODELS) {
    if ((busy.get(model) || 0) > now) continue;
    for (const key of orderedKeys) {
      if ((dead.get(`${key}|${model}`) || 0) > now) continue;
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json' } }),
          signal: AbortSignal.timeout(45000),
        });
        if (r.status >= 500) { busy.set(model, Date.now() + 90000); break; }   // overloaded: cool down 90s
        if (!r.ok) {
          if (r.status === 429) dead.set(`${key}|${model}`, Date.now() + 65000);   // RPM limit: cool down 65s
          else if (r.status === 403 || r.status === 404) dead.set(`${key}|${model}`, Infinity);
          continue;
        }
        const t = ((await r.json()).candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
        if (t.trim()) return extractJson(t);
      } catch (e) { if (e.name === 'TimeoutError') { busy.set(model, Date.now() + 60000); break; } }
    }
  }
  throw new Error('no text model available');
}

const textOf = (v) => (typeof v === 'string' ? v : v?.en || v?.ar || '');
export const asArticle = (a) => ({ title: textOf(a.title), summary: textOf(a.summary) || textOf(a.description), body: clip(stripHtml(textOf(a.body)).replace(/\s+/g, ' '), 2200) });

/** Subjects of several articles in one request → array of arrays. */
export async function findSubjects(list) {
  const out = await gemini([{ text: `For EACH news article below, return ${SUBJECT_RULES}\nReturn JSON only: {"articles":[{"n":1,"photo_subjects":[…]}]} with one entry per article.\n\n${list.map((a, i) => { const x = asArticle(a); return `ARTICLE ${i + 1}\n${x.title}\n${x.summary}\n${x.body}`; }).join('\n\n')}` }]);
  return list.map((_, i) => cleanSubjects((out.articles || []).find((x) => Number(x.n) === i + 1)?.photo_subjects));
}
export const cleanSubjects = (l) => (Array.isArray(l) ? l : []).filter((s) => s && ['person', 'team'].includes(s.type) && s.wiki).map((s) => ({ type: s.type, wiki: clip(stripHtml(s.wiki), 120), what: clip(stripHtml(s.what || ''), 120) })).slice(0, 4);

// ---------- Wikimedia ----------
// One polite line for the data services and one for the pictures: requests leave one by one, and when the
// service asks to slow down (429) everybody waits.
const line = { data: { next: 0, gap: 900 }, file: { next: 0, gap: 250 } };
async function turn(q) { for (;;) { const now = Date.now(); if (now >= q.next) { q.next = now + q.gap; return; } await sleep(q.next - now + 5); } }
export async function wiki(url, { accept = 'application/json', timeout = 20000 } = {}) {
  const host = new URL(url).hostname, isFile = host.startsWith('upload.'), q = isFile ? line.file : line.data;
  const maxRetries = isFile ? 2 : 4, maxWait = isFile ? 8 : 20;
  for (let i = 0; ; i++) {
    await turn(q);
    let r;
    try { r = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(timeout) }); }
    catch (e) { if (i >= 2) throw new Error(`${host}: ${e.message}`); continue; }
    if (r.ok) return r;
    if (i >= maxRetries || ![429, 500, 502, 503, 504].includes(r.status)) throw new Error(`${host}: HTTP ${r.status}`);
    if (r.status === 429) q.gap = Math.min(isFile ? 1200 : 3000, q.gap * 1.25);
    q.next = Math.max(q.next, Date.now() + Math.min(maxWait, (Number(r.headers.get('retry-after')) || 3 * (i + 1)) + 1) * 1000);
  }
}
const api = async (host, params) => (await wiki(`https://${host}/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`)).json();

const entities = new Map(), titles = new Map();
async function loadEntities(ids) {
  const want = [...new Set(ids)].filter((x) => x && !entities.has(x));
  for (let i = 0; i < want.length; i += 50) {
    const got = (await api('www.wikidata.org', { action: 'wbgetentities', ids: want.slice(i, i + 50).join('|'), props: 'claims|labels|descriptions|sitelinks', languages: 'en|ar|fr|mul' })).entities || {};
    for (const id of want.slice(i, i + 50)) entities.set(id, got[id] && !('missing' in got[id]) ? shape(id, got[id]) : null);
  }
}
function shape(id, e) {
  const vals = (p) => (e.claims?.[p] || []).filter((c) => c.rank !== 'deprecated').sort((a, b) => (b.rank === 'preferred') - (a.rank === 'preferred')).map((c) => c.mainsnak?.datavalue?.value).filter(Boolean);
  const en = e.labels?.en?.value || e.labels?.mul?.value || '';
  return { id, links: Object.keys(e.sitelinks || {}).length, human: vals('P31').some((v) => v.id === 'Q5'), image: vals('P18')[0] || '', category: vals('P373')[0] || '', desc: e.descriptions?.en?.value || '', name: { en, ar: e.labels?.ar?.value || en, fr: e.labels?.fr?.value || en } };
}
const entity = async (id) => { await loadEntities([id]); return entities.get(id); };
/** Wikipedia title → Wikidata id ('' = no such page, or a list of namesakes). */
async function loadTitles(names) {
  const want = [...new Set(names)].filter((x) => !titles.has(x));
  for (let i = 0; i < want.length; i += 50) {
    const part = want.slice(i, i + 50), q = (await api('en.wikipedia.org', { action: 'query', titles: part.join('|'), redirects: '1', prop: 'pageprops', ppprop: 'wikibase_item|disambiguation', pplimit: 'max' })).query || {};
    const step = new Map([...(q.normalized || []), ...(q.redirects || [])].map((r) => [r.from, r.to]));
    const pages = new Map((q.pages || []).map((g) => [g.title, g.pageprops || {}]));
    for (const n of part) { let t = n; for (let k = 0; k < 3 && step.has(t); k++) t = step.get(t); const pp = pages.get(t) || {}; titles.set(n, 'disambiguation' in pp ? '' : pp.wikibase_item || ''); }
  }
}

const WEAK = new Set(['the', 'and', 'for', 'from', 'former', 'born', 'of', 'in', 'a', 'an', 'player', 'american', 'british', 'english', 'french', 'german', 'italian', 'spanish', 'australian', 'canadian', 'indian', 'brazilian', 'turkish', 'dutch']);
const shared = (a, b) => { const w = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((x) => x.length > 2)); const A = w(a), B = w(b); return [...A].filter((x) => B.has(x)); };

/** The Wikidata item of a subject, or null when its identity is not certain. */
async function resolve(s) {
  if (s.id) { const e = await entity(s.id); return e ? { ...e, sure: true } : null; }
  await loadTitles([s.wiki]);
  const id = titles.get(s.wiki);
  if (id) {
    const e = await entity(id);
    if (e && (s.type === 'person') === e.human) return { ...e, sure: e.links >= 30 || shared(s.what, e.desc).some((w) => !WEAK.has(w)) };   // not sure → the photo editor below must confirm it
  }
  const name = s.wiki.replace(/\s*\(.*\)$/, '');
  const hits = (await api('www.wikidata.org', { action: 'wbsearchentities', search: name, language: 'en', limit: '6' })).search || [];
  for (const h of hits) {
    if (norm(h.label) !== norm(name) && norm(h.match?.text) !== norm(name)) continue;
    if (!shared(s.what, h.description || '').some((w) => !WEAK.has(w))) continue;   // a namesake is worse than no photo
    const e = await entity(h.id);
    if (e && (s.type === 'person') === e.human) return { ...e, sure: true };
  }
  return null;
}

/** One key per picture: crops, re-uploads, close-ups and numbered copies of the same shot count as the same picture. */
export const photoKey = (t) => norm(t).replace(/\.(jpe?g|png|webp)$/, '').replace(/\((?:[^()]*\b(?:crop\w*|cropped\w*|close[- ]?up|detail|headshot|square|3x\d|4x\d|retouched|edited|portrait|\d{1,2})\b[^()]*)\)/g, '').replace(/\b(cropped\d*|crop|retouched|edited|close[- ]?up)\b/g, '').replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();
/** One key per shoot/event series so 10 burst shots from the same photo op are never picked across 10 stories. */
export const seriesKey = (t) => photoKey(t).replace(/^[a-z]{1,4}\d{6,8}[a-z]{0,4}\s+\d{2,5}\s+/i, '').replace(/\s+(?!(?:19|20)\d\d)\d{1,4}$/, '').replace(/(?:19|20)\d\d\s+[a-z]\s+\d{1,3}\b.*$/, (m) => m.slice(0, 4)).trim();
/** The pictures already on the site: a picture is printed with one story only, and shoots are diversified. */
export class PhotoSet extends Set {
  constructor(items = []) {
    super();
    this.series = new Map();
    for (const x of items) if (x) this.add(x);
  }
  has(t) { return super.has(photoKey(t)); }
  add(t) {
    const k = photoKey(t), sk = seriesKey(t);
    if (!k) return this;
    super.add(k);
    if (sk) this.series.set(sk, (this.series.get(sk) || 0) + 1);
    return this;
  }
  seriesHits(t) { const sk = seriesKey(t); return sk ? (this.series.get(sk) || 0) : 0; }
}

export const FREE = /^(cc0|cc[ -]by([ -]sa)?([ -]\d|$)|public domain|pd\b|no restrictions)/i;
const STATUE = /\b(statue|sculpt\w*|bust|bronze|monument|memorial|wax|mural|figurine|cosplay\w*|impersonator|lookalike)\b/i;
const NOT_PHOTO = /signature|autogra|logo|statue|wax|mural|graffiti|jersey|shirt|trophy|grave|plaque|poster|painting|drawing|cartoon|caricature|puppet|mugshot|mug shot|deepfake|ai[- ]generated|map|stamp|banner|protest|\.(svg|gif|tiff?|webm|pdf)$/i;

async function commons(params, n = 40) {
  const j = await api('commons.wikimedia.org', { action: 'query', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1280', ...params, ...(params.generator ? { gsrnamespace: '6', gsrlimit: String(n) } : {}) });
  return (j.query?.pages || []).map((p) => {
    const i = p.imageinfo?.[0], m = i?.extmetadata || {}, v = (k) => stripHtml(m[k]?.value || '');
    if (!i) return null;
    const origYr = Number((v('DateTimeOriginal').match(/\b(19|20)\d{2}\b/) || [])[0]) || 0;
    const titleYr = Number((p.title.match(/\b(19\d{2}|20[0-2]\d)\b/) || [])[0]) || 0;
    const year = origYr && titleYr && titleYr < origYr && origYr - titleYr >= 2 ? titleYr : (origYr || titleYr || 0);
    return { title: p.title.replace(/^File:/, ''), w: i.width, h: i.height, mime: i.mime, thumb: i.thumburl || i.url, page: i.descriptionurl, license: v('LicenseShortName'), licenseUrl: safeUrl(m.LicenseUrl?.value), author: clip(v('Artist') || v('Credit') || 'Wikimedia Commons', 70), year, text: `${p.title} ${v('ImageDescription')}` };
  }).filter(Boolean);
}

/** Usable photos of one person, best first (score from shape, age, diversity across shoots, and identity fit). */
async function photosOf(e, context, used) {
  const search = (q, n = 40, sort = 'create_timestamp_desc') => commons({ generator: 'search', gsrsearch: `filetype:bitmap ${q}`, gsrsort: sort }, n);
  const last = norm(e.name.en).split(/\s+/).filter((w) => w.length > 2).pop() || '\u0000';
  const now = new Date().getUTCFullYear(), seen = new Set(), out = [];
  const ingest = (list, main = false) => {
    for (const c of list) {
      if (seen.has(c.title) || used.has(c.title) || !/^image\/(jpeg|png|webp)$/.test(c.mime) || c.w < 800 || c.h < 500 || !FREE.test(c.license) || NOT_PHOTO.test(c.title) || STATUE.test(c.text)) continue;
      const ratio = c.w / c.h;
      if (ratio < 0.55 || ratio > 2.3 || (!main && !norm(c.title).includes(last))) continue;
      seen.add(c.title);
      const age = c.year ? now - c.year : 8;
      let score = main ? 2 : 0;
      score += ratio >= 1.2 && ratio <= 2 ? 2 : ratio >= 0.95 ? 1 : 0;
      score += age <= 1 ? 8 : age <= 2 ? 7 : age <= 3 ? 5 : age <= 5 ? 2 : age <= 7 ? 0 : -4;
      score += shared(context, c.text).some((w) => !WEAK.has(w) && !norm(e.name.en).includes(w)) ? 1 : 0;
      if (/\b(and|with|vs|y|et|und|e|con)\b/i.test(c.title)) score -= 2;
      if (/\bselfie\b/i.test(c.text)) score -= 6;
      const sh = used.seriesHits ? used.seriesHits(c.title) : 0;
      if (sh) score -= 24 + sh * 4;
      out.push({ ...c, score, main, freshSeries: sh === 0 });
    }
  };
  if (e.image) ingest(await commons({ titles: `File:${e.image}` }), true);
  ingest(await search(`haswbstatement:P180=${e.id}`, 40, 'create_timestamp_desc'), false);
  const distinctRecentSeries = () => new Set(out.filter((c) => c.year && now - c.year <= 4 && c.freshSeries).map((c) => seriesKey(c.title) || c.title)).size;
  if (distinctRecentSeries() < 4) ingest(await search(`haswbstatement:P180=${e.id}`, 40, 'relevance'), false);
  if (e.category && distinctRecentSeries() < 4) {
    ingest(await search(`incategory:"${e.category}"`, 40, 'create_timestamp_desc'), false);
    if (distinctRecentSeries() < 4) ingest(await search(`incategory:"${e.category}"`, 40, 'relevance'), false);
  }
  if (distinctRecentSeries() < 4 && e.name.en) {
    for (const yr of [now, now - 1, now - 2]) {
      if (distinctRecentSeries() >= 4) break;
      ingest(await search(`"${e.name.en}" ${yr}`, 24, 'relevance'), false);
    }
  }
  // Prefer genuinely unused shoots when available, and keep recent photos (<= 3y then <= 5y) ahead of old archive shots
  const freshPool = out.filter((c) => c.freshSeries);
  const base = freshPool.length ? freshPool : out;
  const veryRecent = base.filter((c) => c.year && now - c.year <= 3);
  const recent = veryRecent.length ? veryRecent : base.filter((c) => c.year && now - c.year <= 5);
  const chosen = (recent.length ? recent : base).sort((a, b) => b.score - a.score);
  // Keep at most 1 shot per series when multiple shoots exist so Vision picks across genuinely distinct photos
  const bySeries = new Map();
  for (const c of chosen) {
    const sk = seriesKey(c.title) || c.title;
    if (!bySeries.has(sk)) bySeries.set(sk, c);
  }
  return bySeries.size >= 2 ? [...bySeries.values()] : chosen;
}

/** Gemini looks at the candidates: which is the clearest respectful news photo, and where the face is. */
async function look(groups, article) {
  const { title, summary } = asArticle(article);
  const parts = [{ text: `You are the photo editor of a news site. Article: "${title}" — ${summary}\nPeople in the archive:\n${groups.map((g, i) => `PERSON ${i + 1}: ${g.e.name.en} — ${g.e.desc}`).join('\n')}\nIf that description shows a namesake and not the person of the article, answer 0 for this person. Below are candidate photos from a licensed archive, each with the name the archive gives to its subject. For each PERSON choose the one photo that works best in print: the named person is clearly the main subject, a real photograph (never a statue, painting, lookalike, or casual selfie when an official/press photo is available), face visible and sharp, dignified, recent, alone rather than in a group, no collage, no big text, nobody else dominating. Use 0 when none is acceptable. Also give the bounding box of that person's FACE in the chosen photo as box_2d [ymin, xmin, ymax, xmax], normalised to 0-1000; null when the face cannot be seen.\nReturn JSON only: {"picks":[{"person":1,"photo":2,"box_2d":[120,400,380,600]}]}` }];
  const shots = await Promise.all(groups.flatMap((g, gi) => g.cands.map(async (c, ci) => ({ g, gi, c, ci, r: await wiki(c.thumb.replace(/\/\d+px-/, '/500px-'), { accept: 'image/*' }).catch(() => null) }))));
  for (const { g, gi, c, ci, r } of shots) {
    if (!r) continue;
    parts.push({ text: `PERSON ${gi + 1} (${g.e.name.en}), photo ${ci + 1}${c.year ? `, ${c.year}` : ''}:` }, { inlineData: { mimeType: (r.headers.get('content-type') || 'image/jpeg').split(';')[0], data: Buffer.from(await r.arrayBuffer()).toString('base64') } });
  }
  return (await gemini(parts)).picks || [];
}

export const webp = (src, out, args) => { execFileSync('cwebp', ['-quiet', '-q', '80', '-m', '6', '-sharp_yuv', ...args, src, '-o', out]); return fs.statSync(out).size > 4000; };

/** Face box [ymin,xmin,ymax,xmax] 0-1000 → checked numbers; null when there is no face big enough for a news picture. */
export function faceBox(b) {
  if (!Array.isArray(b) || b.length !== 4) return null;
  const [y0, x0, y1, x1] = b.map(Number);
  if (![y0, x0, y1, x1].every((n) => n >= 0 && n <= 1000) || y1 - y0 < 75 || x1 <= x0) return null;
  return { y0: y0 / 1000, x0: x0 / 1000, y1: y1 / 1000, x1: x1 / 1000 };
}
/** The 16:9 window (in pixels) that keeps the whole head; without a box, the upper part of the picture. */
export function cropWindow(w, h, f) {
  const cw = Math.min(w, Math.floor(h * 16 / 9)), ch = Math.min(h, Math.floor(w * 9 / 16));
  const cx = f ? (f.x0 + f.x1) / 2 * w : w / 2, top = f ? f.y0 * h : h * 0.12, fh = f ? (f.y1 - f.y0) * h : h * 0.3;
  const head = Math.max(0, top - fh * 0.35);   // hair and a little air above the face
  const mid = top + fh / 2 - ch * 0.47;        // the face in the middle…
  const want = head < mid && top + fh * 1.05 <= head + ch ? head : mid;   // …higher when the hair fits too
  return { x: Math.round(Math.min(w - cw, Math.max(0, cx - cw / 2))), y: Math.round(Math.min(h - ch, Math.max(0, want))), w: cw, h: ch };
}
export const tag = (id, c) => `assets/photos/${id}-w${hash(Object.values(c).join(), 4)}.webp`;   // a new cut gets a new address

/** Downloads a photo → assets/photos/<id>.webp, plus a 16:9 version cut around the face for cards and sharing. */
async function save(c, e, face) {
  fs.mkdirSync(PHOTOS, { recursive: true });
  const id = hash(c.title, 14), rel = `assets/photos/${id}.webp`;
  const scale = Math.min(1, 1280 / c.w), w = Math.round(c.w * scale), h = Math.round(c.h * scale);
  const win = cropWindow(w, h, face), wide = tag(id, win), tmp = path.join(PHOTOS, `${id}.tmp`);
  try {
    fs.writeFileSync(tmp, Buffer.from(await (await wiki(c.thumb, { accept: 'image/*' })).arrayBuffer()));
    webp(tmp, path.join(ROOT, rel), c.w / c.h < 1.3 && w > 1000 ? ['-resize', '1000', '0'] : []);
    webp(tmp, path.join(ROOT, wide), ['-crop', String(win.x), String(win.y), String(win.w), String(win.h)]);
  } finally { fs.rmSync(tmp, { force: true }); }
  return { file: rel, wide, name: e.name, id: e.id, title: c.title, author: c.author, license: c.license, license_url: licenseUrlOf({ license: c.license, licenseUrl: c.licenseUrl, source: c.page }), source: c.page, year: c.year || undefined };
}

const personLocks = new Map();
function withPersonLock(key, fn) {
  const prev = personLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  personLocks.set(key, next);
  return next.finally(() => { if (personLocks.get(key) === next) personLocks.delete(key); });
}

/** True when the person is named in the headline or the summary, not only quoted somewhere in the text. */
export function isCentral(article, name) {
  const t = (v) => (typeof v === 'string' ? v : Object.values(v || {}).flat().join(' '));
  const head = norm([article.title, article.summary, article.description, article.topic, article.term, article.why].map(t).join(' '));
  return [name?.en, name?.ar, name?.fr].some((n) => {
    const words = norm(n || '').split(/\s+/).filter(Boolean);
    if (!words.length) return false;
    return head.includes(words.join(' ')) || (words.length > 1 && words.at(-1).length > 4 && head.includes(words.at(-1)));
  });
}

/** Photos for one article; [] when nobody could be shown with certainty. */
export async function photosFor(article, subjects, used = new PhotoSet()) {
  const groups = [], ids = new Set(), title = asArticle(article).title;
  const resolvedIds = [];
  const add = async (e, context) => {
    if (!e || ids.has(e.id) || groups.length >= MAX_PHOTOS) return false;
    ids.add(e.id);
    const cands = await photosOf(e, context, used);
    const own = cands.find((c) => c.main);
    if (cands.length > 4) cands.splice(own && cands.indexOf(own) > 3 ? 3 : 4, cands.length, ...(own && cands.indexOf(own) > 3 ? [own] : []));
    if (cands.length) groups.push({ e, cands });
    return cands.length > 0;
  };
  for (const s of subjects.filter((x) => x.type === 'person')) {
    const e = await resolve(s);
    if (!e) { say(`    · ${s.wiki}: identity not certain — skipped`); continue; }
    if (!isCentral(article, e.name)) { say(`    · ${e.name.en}: only mentioned in passing — no photo`); continue; }
    resolvedIds.push({ e, context: `${s.what} ${title}` });
  }
  const runSelect = async () => {
    for (const { e, context } of resolvedIds) {
      if (!await add(e, context)) say(`    · ${e.name.en}: no free photo`);
    }
    if (!groups.length) return [];
    const out = [];   // out.retry = something was only temporarily unavailable
    let picks = [];
    try { picks = await look(groups, article); } catch (err) { say(`    · photo check: ${err.message}`); out.retry = true; }
    for (const [gi, g] of groups.entries()) {
      const p = picks.find((x) => Number(x.person) === gi + 1);
      if (p && Number(p.photo) === 0) { say(`    · ${g.e.name.en}: no good photo`); continue; }
      if (!p) { say(`    · ${g.e.name.en}: not checked by sight — skipped`); continue; }
      const face = faceBox(p.box_2d);
      if (!face) { say(`    · ${g.e.name.en}: face not clear enough`); continue; }
      let c = g.cands[(Number(p.photo) || 1) - 1];
      if (c && !(c.year >= new Date().getUTCFullYear() - 1)) { say(`    · ${g.e.name.en}: only an old photo`); continue; }
      if (c && used.has(c.title)) c = g.cands.find((x) => !used.has(x.title) && (!used.seriesHits?.(x.title) || g.cands.every((y) => used.seriesHits?.(y.title)))) || null;
      if (!c) continue;
      used.add(c.title);   // claimed before the download, so that two stories never get it
      try { out.push({ ...await save(c, g.e, face), verified_by: 'vision+caption' }); }
      catch (err) { say(`    · ${g.e.name.en}: ${err.message.split('\n')[0]}`); }
    }
    return out;
  };
  const lockKey = resolvedIds.map((x) => x.e.id).sort()[0] || '';
  return lockKey ? withPersonLock(lockKey, runSelect) : runSelect();
}

export function usedPhotos() {
  const all = [...listArticles(), ...(fs.existsSync(TA_DIR) ? fs.readdirSync(TA_DIR).map((f) => readJson(path.join(TA_DIR, f), {})) : [])];
  return new PhotoSet(all.flatMap((a) => [...(a.photos || []), ...(a.archive ? [a.archive] : [])].map((p) => p.title)));
}

/** Finds and saves the photos of one article file; true when it now has a real cover. */
export async function attachPhotos(file, subjects, used = usedPhotos()) {
  const a = readJson(file, null);
  if (!a) return false;
  // the picture of the story's own sources comes first; a portrait of its main person only when there is none
  let fromSource = null;
  try { fromSource = await sourcePhoto(a); } catch (e) { say(`    · source picture: ${e.message.split('\n')[0]}`); }
  const photos = fromSource ? [fromSource] : subjects.length ? (await photosFor(a, subjects, used)) : [];
  if (!fromSource) for (let i = photos.length - 1; i >= 0; i--) {   // a portrait passes the same second look
    const p = photos[i];
    try {
      const sure = await confirmPicture(a, { ...p, file: path.join(ROOT, p.file), publisher: p.author, caption: `${p.name?.en || ''} (portrait, ${p.year || 'no date'})` });
      if (sure.ok) Object.assign(p, { kind: sure.kind, confirmed: new Date().toISOString().slice(0, 10) });
      else { say(`    · ${p.name?.en}: refused at the second look — ${sure.reason}`); photos.splice(i, 1); }
    } catch { photos.splice(i, 1); photos.retry = true; }
  }
  const cur = readJson(file, a);
  if (photos.length || !photos.retry) cur.photo_checked = new Date().toISOString();   // otherwise the next run tries again
  if (photos.length && !fromSource) for (let i = photos.length - 1; i >= 0; i--) if (usedBy(photos[i], cur.slug)) photos.splice(i, 1);
  if (photos.length) { cur.photos = photos; cur.image = photos[0].wide; delete cur.image_ai; delete cur.image_prompt; delete cur.archive; }
  writeJson(file, cur);
  if (fromSource) { try { permissionReport(); } catch {} }
  return photos.length > 0;
}

/** Deletes pictures no article uses any more. */
export function prune() {
  const young = Date.now() - 20 * 60_000;   // another run may have just saved a picture whose story is written next
  const live = new Set();
  const scan = (f) => { const a = readJson(f, {}); if (a.image) live.add(a.image); [...(a.photos || []), ...(a.archive ? [a.archive] : [])].forEach((p) => live.add(p.file).add(p.wide)); };
  for (const d of [ARTICLES, TA_DIR]) if (fs.existsSync(d)) fs.readdirSync(d).filter((f) => f.endsWith('.json')).forEach((f) => scan(path.join(d, f)));
  for (const dir of ['photos', 'stories']) {
    const abs = path.join(ROOT, 'assets', dir);
    if (fs.existsSync(abs)) for (const f of fs.readdirSync(abs)) if (f.endsWith('.webp') && !live.has(`assets/${dir}/${f}`) && fs.statSync(path.join(abs, f)).mtimeMs < young) fs.rmSync(path.join(abs, f));
  }
}

/** Checks every saved photo again and cuts it around the face; photos without a clear face are removed. */
async function recrop() {
  const files = [ARTICLES, TA_DIR].filter((d) => fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).map((f) => path.join(d, f)));
  const all = new Map();
  for (const f of files) for (const p of readJson(f, {}).photos || []) all.set(p.file, p);
  const list = [...all.values()], cut = new Map();
  for (let i = 0; i < list.length; i += 8) {
    const part = list.slice(i, i + 8);
    const parts = [{ text: 'For each photo, give the bounding box of the FACE of its main subject as box_2d [ymin, xmin, ymax, xmax], normalised to 0-1000. Use null when the face is not clearly visible, or when the photo is a crowded scene where the named person does not stand out.\nReturn JSON only: {"faces":[{"photo":1,"box_2d":[120,400,380,600]}]}' }];
    part.forEach((p, k) => parts.push({ text: `Photo ${k + 1} (${p.name.en}):` }, { inlineData: { mimeType: 'image/webp', data: fs.readFileSync(path.join(ROOT, p.file)).toString('base64') } }));
    const out = await gemini(parts);
    part.forEach((p, k) => { const x = (out.faces || []).find((v) => Number(v.photo) === k + 1); if (x) cut.set(p.file, faceBox(x.box_2d)); });
  }
  for (const [file, face] of cut) {
    if (!face) { say(`✗ ${all.get(file).name.en}: no clear face — removed`); continue; }
    const [w, h] = execFileSync('webpinfo', [path.join(ROOT, file)]).toString().match(/(?:Canvas size|Width:) (\d+)(?: x (\d+)|[\s\S]*?Height: (\d+))/).slice(1).filter(Boolean).map(Number);
    const win = cropWindow(w, h, face), wide = tag(path.basename(file, '.webp'), win);
    const png = path.join(PHOTOS, 'recrop.png.tmp');
    execFileSync('dwebp', ['-quiet', path.join(ROOT, file), '-o', png]);
    webp(png, path.join(ROOT, wide), ['-crop', String(win.x), String(win.y), String(win.w), String(win.h)]);
    fs.rmSync(png); all.get(file).newWide = wide;
    say(`✓ ${all.get(file).name.en} (${Math.round((face.y1 - face.y0) * 100)}%)`);
  }
  for (const f of files) {
    const a = readJson(f, {});
    if (!a.photos?.length) continue;
    const first = a.photos[0].wide;
    a.photos = a.photos.filter((p) => !cut.has(p.file) || cut.get(p.file)).map((p) => ({ ...p, wide: all.get(p.file).newWide || p.wide }));
    if (a.image === first || a.image?.startsWith('assets/photos/')) a.image = a.photos[0]?.wide || '';
    if (!a.photos.length) { delete a.photos; delete a.photo_checked; }
    writeJson(f, a);
  }
}

// ---------- CLI ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : '');
  if (!KEYS().length) { say('GEMINI key missing — skipping photos.'); process.exit(0); }
  const deadline = Date.now() + (Number(val('--minutes')) || 10) * 60000;
  if (args.includes('--recrop')) { await recrop(); prune(); process.exit(0); }
  const max = Number(val('--max')) || 12, only = val('--slug');
  const files = [ARTICLES, TA_DIR].filter((d) => fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)));
  const todo = files.map((f) => ({ f, a: readJson(f, {}) })).filter(({ f, a }) => a.title && a.body && (only ? path.basename(f, '.json') === only : args.includes('--force') || !a.photo_checked))
    .sort((x, y) => String(y.a.updated || y.a.date).localeCompare(String(x.a.updated || x.a.date))).slice(0, max);
  const used = usedPhotos();
  let done = 0;
  for (let i = 0; i < todo.length && Date.now() < deadline; i += 16) {
    const batch = todo.slice(i, i + 16);
    let subs;
    try { subs = await findSubjects(batch.map((x) => x.a)); } catch (e) { say(`✗ subjects: ${e.message}`); break; }
    if (!args.includes('--dry')) { try { const all = subs.flat().map((x) => x.wiki); await loadTitles(all); await loadEntities(all.map((x) => titles.get(x))); } catch (e) { say(`· ${e.message}`); } }
    // six articles at a time
    const jobs = [...batch.entries()];
    await Promise.all(Array.from({ length: 6 }, async () => { for (let job; Date.now() < deadline && (job = jobs.shift());) await one(job[1].f, subs[job[0]]); }));
  }
  async function one(f, list) {
      const slug = path.basename(f, '.json');
      say(`• ${slug}: ${list.map((s) => s.wiki).join(', ') || 'no public person or team'}`);
      if (args.includes('--dry')) return;
      try { if (await attachPhotos(f, list, used)) { done++; say(`    ✓ ${slug}: ${readJson(f, {}).photos.map((p) => `${p.name.en} (${p.year || '?'}, ${p.license})`).join(' · ')}`); } }
      catch (e) { say(`    ✗ ${slug}: ${e.message}`); }
  }
  if (!args.includes('--dry')) prune();
  say(`Photos: ${done} of ${todo.length} articles now show real people.`);
}
