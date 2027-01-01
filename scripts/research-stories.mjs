// Daily AI newsroom.
// 1. Picks today's globally trending stories (Google Trends by country + tech headlines).
// 2. For each story, finds coverage from several independent publishers (Bing News + our feeds),
//    actually downloads and reads the articles, and keeps the story only if >= minSources publishers confirm it.
// 3. Gemini writes an ORIGINAL Arabic analysis from those texts only (summary, key points, full article),
//    with the sources listed; each story gets a REAL photo (people: photos.mjs, places and events: archive.mjs), never an AI picture.
// 4. Explains in one sentence why each top trend is rising, from the news attached to it.
// Usage: node scripts/research-stories.mjs [--stories 3] [--force]   (GEMINI_API_KEY or GEMINI_API_KEYS=a,b,c)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SUBJECT_RULES, cleanSubjects, attachPhotos } from './photos.mjs';
import { ROOT, DATA, config, readJson, writeJson, listArticles, extractJson, saveArticle, today, clip, stripHtml, decode, safeUrl, hash, slugify, livePublish, translateNow, newsroomPause, limitOf, findDuplicateArticle, isNoiseTrendTerm, isSearchTrend, normText, textTokens, tokenJaccard, canonicalUrlKey, publishersOf, modelsFor, MIN_TREND_SOURCES, READY_WORDS, MAX_SOURCE_DAYS, SEARCH_TREND_WORDS, isFixture, pageDate } from './lib.mjs';
import { publishIssues, textIssues, evaluateQualityGate, autoPublishGate, discardWeakDraft, readGate, GATE } from './quality.mjs';
import { deepen, unsupportedFigures } from './deepen.mjs';
import { recordRound } from './newsroom-log.mjs';

const cfg = config();
const KEYS = [...new Set([...(process.env.GEMINI_API_KEYS || '').split(','), process.env.GEMINI_API_KEY || ''].map((k) => k.trim()).filter(Boolean))];
if (!KEYS.length) { console.log('GEMINI_API_KEY missing — skipping research.'); process.exit(0); }
const args = process.argv.slice(2);
const WANT = Number(args.includes('--stories') ? args[args.indexOf('--stories') + 1] : cfg.storiesPerRun || 3);
const force = args.includes('--force');
const MIN_SOURCES = cfg.minSources || 3;
const STATE = path.join(DATA, 'research-state.json');
const state = readJson(STATE, {});
const CATS = ['tech', 'world', 'business', 'science', 'culture', 'sports', 'health', 'sudan'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

// config.autoPublish: few stories, each one read by a person before search engines and lists get it (scripts/quality.mjs)
const AUTO = cfg.autoPublish || {};
const storiesLeft = () => (!AUTO.storiesPerDay || Number(AUTO.storiesPerDay) <= 0 ? Infinity : Number(AUTO.storiesPerDay) - listArticles().filter((a) => a.ai && a.kind === 'story' && String(a.published || a.date).slice(0, 10) === today()).length);
if (!force && !args.includes('--trends') && storiesLeft() <= 0) { log(`Daily limit of ${AUTO.storiesPerDay} new stories reached.`); process.exit(0); }

// The daily allowance is spread over the day: a minimum gap between two runs, so a burst just after midnight cannot use it all up.
if (!force && !args.includes('--trends')) {
  const why = newsroomPause(state, cfg);
  if (why) { log(why); process.exit(0); }
}

// ---------- Gemini (rotates keys and models; skips 429/404 keys and 503/timed-out models fast) ----------
const dead = new Set();
const busy = new Set();
async function gemini(prompt, opts = {}) {
  for (let round = 0; ; round++) {
    try { return await geminiOnce(prompt, opts); }
    catch (e) {
      // servers busy (503) or every key out of quota for now: wait and try again
      if (round >= 3) throw e;
      const wait = 25000 * (round + 1);
      log(`  · all models busy — retrying in ${wait / 1000}s`);
      [...dead].forEach((k) => { if (!/429/.test(k)) dead.delete(k); });
      busy.clear();
      await sleep(wait);
    }
  }
}
async function geminiOnce(prompt, { json = true, timeout, job = 'light' } = {}) {
  let last = new Error('no model answered');
  const reqTimeout = timeout || (job === 'write' ? 75000 : 45000);
  const real = KEYS.filter((k) => k !== 'rb27');
  // this script picks the model; on the phone the bridge's own chain comes after them
  const tries = [...(real.length ? modelsFor(job, cfg).map((m) => [m, real, true]) : []), ...(process.env.RB27_URL ? [['rb27', [KEYS[0] || 'rb27'], false]] : [])];
  for (const [model, keys, direct] of tries) {
    if (direct && busy.has(model)) continue;
    for (const key of keys) {
      if (dead.has(`${key}|${model}`)) continue;
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${direct ? model : modelsFor(job, cfg)[0]}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, ...(direct ? { 'x-direct': '1' } : {}) },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: json ? { responseMimeType: 'application/json' } : {} }),
          signal: AbortSignal.timeout(direct ? reqTimeout : 240000),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (r.status === 429 || r.status === 404 || r.status === 403) dead.add(`${key}|${model}`);
          if (direct && r.status >= 500) { busy.add(model); throw new Error(`${model}: HTTP ${r.status}`); }
          throw new Error(`${model}: HTTP ${r.status}`);
        }
        const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
        return { out: json ? extractJson(text) : text, model };
      } catch (e) {
        last = e;
        log(`  · ${e.message}`);
        if (direct && (e.name === 'TimeoutError' || busy.has(model))) { busy.add(model); break; }
      }
    }
  }
  throw last;
}

// ---------- sources ----------
const get = async (url, ms = 15000, ua = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Mobile Safari/537.36') => {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(ms), headers: { 'User-Agent': ua, 'Accept-Language': 'en,ar;q=0.8,fr;q=0.6' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return { text: await r.text(), url: r.url };
};
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^(www|m|amp)\./, ''); } catch { return ''; } };
const BLOCK = /(^|\.)(msn\.com|youtube\.com|facebook\.com|x\.com|twitter\.com|instagram\.com|tiktok\.com|reddit\.com|pinterest\.)/;

async function bingNews(q, mkt) {
  try {
    const { text } = await get(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setmkt=${mkt}&setlang=${mkt.slice(0, 2)}`, 15000, 'Mozilla/5.0');
    return [...text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
      const link = decode((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '');
      let url = link; try { url = new URL(link).searchParams.get('url') || link; } catch {}
      const rawDate = decode((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
      const parsedDate = rawDate ? new Date(rawDate) : null;
      const date = parsedDate && !isNaN(parsedDate) ? parsedDate.toISOString().slice(0, 10) : '';
      return { title: stripHtml(decode((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '')), url: safeUrl(url), publisher: stripHtml(decode((it.match(/<News:Source>([\s\S]*?)<\/News:Source>/i) || [])[1] || '')), date };
    }).filter((x) => x.url && x.title && (!x.date || Date.now() - new Date(x.date).getTime() <= MAX_SOURCE_DAYS * 864e5));
  } catch (e) { log(`  · bing ${mkt}: ${e.message}`); return []; }
}

// Readable text of an article page: paragraphs inside <article>/<main> when present, else all <p>.
function readable(html) {
  const h = html.replace(/<(script|style|noscript|svg|nav|footer|header|aside|form)[\s\S]*?<\/\1>/gi, ' ');
  const scope = (h.match(/<article[\s\S]*?<\/article>/i) || h.match(/<main[\s\S]*?<\/main>/i) || [h])[0];
  const paras = [...scope.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => stripHtml(decode(m[1])).replace(/\s+/g, ' ').trim()).filter((p) => p.length > 60 && !/cookie|subscribe|newsletter|all rights reserved|javascript/i.test(p));
  return paras.join('\n');
}

async function gatherSources(story, max = 6) {
  const secs = readJson(path.join(DATA, 'sections.json'), {});
  const news = [...readJson(path.join(DATA, 'news.json'), { items: [] }).items, ...(secs.sudan || []), ...(secs.sports || [])]
    .filter((n) => n.date && !isNaN(new Date(n.date)) && Date.now() - new Date(n.date).getTime() <= 48 * 3600e3);
  const words = String(story.query || story.topic).toLowerCase().split(/\s+/).filter((w) => w.length > 3);
  const local = !words.length ? [] : news.filter((n) => { const t = n.title.toLowerCase(); return words.filter((w) => t.includes(w)).length >= Math.min(2, words.length); }).map((n) => ({ title: n.title, url: n.link, publisher: n.source, date: String(n.date || '').slice(0, 10) }));
  const found = [...local, ...(story.mkt && story.mkt !== 'en-US' ? await bingNews(story.query || story.topic, story.mkt) : []), ...(await bingNews(story.query || story.topic, 'en-US')), ...(story.query_en ? await bingNews(story.query_en, 'en-US') : []), ...(story.query_ar ? await bingNews(story.query_ar, 'ar-XA') : []), ...(story.query_fr ? await bingNews(story.query_fr, 'fr-FR') : [])];
  const seen = new Set(); const out = [];
  for (const s of found) {
    const host = hostOf(s.url);
    if (!host || seen.has(host) || BLOCK.test(host)) continue;
    seen.add(host);
    try {
      const page = await get(s.url, 12000);
      const date = pageDate(page.text, page.url) || s.date || '';
      if (!date) { log(`  · ${host}: undated article skipped`); continue; }
      if (Date.now() - new Date(date).getTime() > MAX_SOURCE_DAYS * 864e5) { log(`  · ${host}: old article (${date})`); continue; }   // only fresh news passes
      const text = readable(page.text);
      if (text.length < 700) { log(`  · ${host}: too little text`); continue; }
      out.push({ title: clip(s.title, 160), url: safeUrl(page.url) || s.url, publisher: clip(s.publisher || host, 60), text: clip(text, 6000), date });
      log(`  ✓ ${host} (${text.length} chars, ${date})`);
    } catch (e) { log(`  · ${host}: ${e.message}`); }
    if (out.length >= max) break;
  }
  return out;
}

// ---------- 1. pick stories + explain trends ----------
// (declared up here: the trends part runs before the rest of the file is read)
const wordCount = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const trendTranslation = (l, d) => `You are a professional news translator. Translate this Arabic article into natural, complete ${l === 'fr' ? 'French' : 'English'}.
Rules: every paragraph, heading ("## "), fact, figure and attribution is kept, nothing is added, shortened or summarised; no Arabic letters in the result.
Return JSON only: {"title":"","description":"70-180 characters","key_points":[],"body":"markdown"}

${JSON.stringify(d)}`;
const RETRY_HOURS = 6;
const keyWords = (line) => String(line || '').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter((w) => w.length > 3 || /^\p{Lu}/u.test(w)).slice(0, 7).join(' ');
const MKT = { US: 'en-US', GB: 'en-GB', IN: 'en-IN', CA: 'en-CA', AU: 'en-AU', NG: 'en-US', FR: 'fr-FR', DE: 'de-DE', ES: 'es-ES', MX: 'es-MX', IT: 'it-IT', BR: 'pt-BR', JP: 'ja-JP', KR: 'ko-KR', TR: 'tr-TR', ID: 'en-ID', SA: 'ar-XA', EG: 'ar-XA', AE: 'ar-XA', MA: 'ar-XA', DZ: 'ar-XA', IQ: 'ar-XA' };
const noOpener = (x) => stripHtml(x || '').replace(/^(يتصدر|يتصدّر|تتصدر|تصدر)[^،,:]*?(بعد|مع|بسبب|لأن|إثر|عقب)\s+/u, '').replace(/^[^.]*?\b(is trending|trends|trending)\b[^.]*?\b(after|as|because|following)\s+/i, '').replace(/^[^.]*?\btendance\b[^.]*?\b(après|car|suite à)\s+/i, '').replace(/^./u, (c) => c.toUpperCase());
const news = readJson(path.join(DATA, 'news.json'), { items: [] }).items;
const trends = readJson(path.join(DATA, 'trends.json'), {});
const recent = listArticles().filter((a) => Date.now() - new Date(a.published || a.date) < 14 * 864e5);
const allTrends = Object.entries(trends.google || {}).flatMap(([geo, l]) => {
  const gAt = trends.googleFetched?.[geo] || trends.updated || '';
  if (gAt && Date.now() - new Date(gAt).getTime() > 24 * 3600e3) return [];   // never use stale trends
  return (l || []).slice(0, 12).filter((t) => !isNoiseTrendTerm(t.title)).map((t) => ({ geo, ...t }));
});
const trendLines = allTrends.map((t) => `${t.geo} | ${t.title} | ${t.traffic || ''} | news: ${t.newsTitle || '-'}`).join('\n');
const fresh48 = (arr) => (arr || []).filter((n) => n.date && !isNaN(new Date(n.date)) && Date.now() - new Date(n.date).getTime() <= 48 * 3600e3);
const headlines = fresh48(news).slice(0, 50).map((n) => `- [${n.source}] (${String(n.date).slice(0, 10)}) ${n.title}`).join('\n');

const sections = readJson(path.join(DATA, 'sections.json'), {});
const secLines = (k) => fresh48(sections[k]).slice(0, 30).map((n) => `- [${n.source}] (${String(n.date).slice(0, 10)}) ${n.title}`).join('\n') || '(none)';
const multi = new Map();
for (const t of allTrends) { const k = t.title.toLowerCase(); multi.set(k, (multi.get(k) || 0) + 1); }

if (args.includes('--trends')) { await explainTrends(); process.exit(0); }
log('1/3 Picking the day’s stories…');
const STARTED = new Date().toISOString();   // the gap runs from start to start, or every second round was skipped for a few minutes
const tries = [];   // what this round tried and why a story was refused (scripts/newsroom-log.mjs)
let pick;
try { pick = (await gemini(`You are the editor-in-chief of RAHAMTALLAH, an Arabic digital magazine about technology and what the WHOLE WORLD is talking about.
A) Pick the ${WANT} most important GLOBAL stories of the last 48 hours: prefer topics trending in several countries at once (any language) and big technology stories; at least one technology story. Do not pick a story only because it is big in Arab countries.
B) Pick the single most important SUDAN story of the last 48 hours from the Sudan headlines.
C) Pick the single most important SPORTS story of the last 48 hours from the sports headlines (any sport, worldwide).
Exclude gambling/betting, adult content, hate, partisan propaganda, unverified rumours, private persons, weather, sports standings, prayer times and celebrity gossip. NEVER repeat any of these recent topics or events (even with a different title or angle):
${recent.slice(0, 60).map((a) => `- ${a.title}${a.topic ? ` [${a.topic}]` : ''}`).join('\n') || '(none)'}

Google Trends worldwide (country | search | traffic | attached news):
${trendLines || '(none)'}

Tech headlines:
${headlines || '(none)'}

Sudan headlines:
${secLines('sudan')}

Sports headlines:
${secLines('sports')}

Return JSON: {"stories":[{"topic":"what happened, in English","query":"3-6 English search words","query_ar":"كلمات بحث عربية","query_fr":"mots de recherche","category":"${CATS.join('|')}"}],
"spare":[4 more stories of the same quality about other events, same fields, used when one above is refused],
"sudan":{"topic":"...","query":"...","query_ar":"...","query_fr":"..."},
"sports":{"topic":"...","query":"...","query_ar":"...","query_fr":"..."}}`)).out; }
catch (e) { log(`  ✗ ${e.message}`); await recordRound([], { error: e.message }); process.exit(1); }

// Trend snippets: a dedicated call, one news line per trend, written from the news attached by Google Trends.
async function explainTrends() {
  const groups = new Map();
  for (const t of allTrends) {
    const k = t.title.toLowerCase();
    const g = groups.get(k) || { term: t.title, countries: [], news: [], link: t.news || '' };
    if (!g.countries.includes(t.geo)) g.countries.push(t.geo);
    if (t.newsTitle && !g.news.includes(t.newsTitle)) g.news.push(t.newsTitle);
    groups.set(k, g);
  }
  const traffic = (t) => parseInt(String(t || '').replace(/\D/g, ''), 10) || 0;
  for (const t of allTrends) { const g = groups.get(t.title.toLowerCase()); g.traffic = (g.traffic || 0) + traffic(t.traffic); }
  const ranked = [...groups.values()].sort((a, b) => b.countries.length - a.countries.length || b.traffic - a.traffic).slice(0, 36);
  // Google often attaches no news: find it ourselves, keep a trend only when 2+ publishers report on it
  for (const g of ranked) {
    if (g.news.length >= 2) continue;
    const found = (await bingNews(g.term, MKT[g.countries[0]] || 'en-US')).slice(0, 8);
    const pubs = new Set();
    for (const f of found) { const h = hostOf(f.url); if (!h || pubs.has(h)) continue; pubs.add(h); g.news.push(`${f.title} (${f.publisher || h})`); if (!g.link) g.link = f.url; if (pubs.size >= 3) break; }
    g.pubs = pubs.size;
  }
  const list = ranked.filter((g) => g.news.length >= 2).slice(0, 28);
  log(`  · ${list.length} trends with news from 2+ publishers`);
  if (!list.length) return;
  // read the main article of each trend, so the summary can be complete (facts only from it and the headlines)
  await Promise.all(list.map(async (g) => {
    if (!g.link) return;
    try {
      const page = await get(g.link, 10000), date = pageDate(page.text, page.url);
      g.date = date;
      g.text = date && Date.now() - new Date(date).getTime() > MAX_SOURCE_DAYS * 864e5 ? '' : clip(readable(page.text), 1400);
    } catch { g.text = ''; }
  }));
  const { out } = await gemini(`Below are today's Google Trends searches from countries around the world, each with the news headline(s) Google attached to it.
Pick the 18 most newsworthy and safe ones (prefer searches trending in several countries; exclude betting, adult content, private persons and pure gossip).
For each, write in Arabic, English and French:
- a NEWS SNIPPET: one factual sentence that states the news itself, the way a news ticker does — who did what, where, the result;
- a FULL SUMMARY: 4 to 6 factual sentences that explain the whole story to someone who knows nothing about it — context, what happened, key numbers, reactions, what comes next.
Use ONLY the information in the attached headlines and article extract; if they are about different unrelated things, skip that trend. If the information is thin, keep the summary shorter rather than inventing. Do not invent details. Do NOT write about the search or the trend itself: never use words like "يتصدر", "البحث", "اهتمام", "متابعة واسعة", "trending", "searches", "interest", "tendance", "recherches".
${list.map((g, i) => `${i + 1}. "${g.term}" [${g.countries.join(',')}] — ${g.news.slice(0, 3).join(' | ')}${g.text ? `\n   Article extract: ${g.text.replace(/\s+/g, ' ')}` : ''}`).join('\n')}
Each item MUST repeat the search term exactly as written between quotes above, and its snippet MUST be about that term's own headlines.
Return JSON: {"trends":[{"term":"exact search term","category":"${CATS.join('|')}","ar":"snippet","en":"snippet","fr":"snippet","summary_ar":"full summary","summary_en":"full summary","summary_fr":"full summary"}]}`);
  const items = (out.trends || []).map((t) => {
    const g = list.find((x) => x.term.toLowerCase() === String(t.term || '').trim().toLowerCase());
    if (!g) return null;
    return { term: clip(g.term, 80), countries: g.countries.slice(0, 8), category: CATS.includes(t.category) ? t.category : 'world', news: g.link,
      why: { ar: clip(noOpener(t.ar), 240), en: clip(noOpener(t.en), 240), fr: clip(noOpener(t.fr), 240) },
      ...(t.summary_ar ? { summary: { ar: clip(stripHtml(t.summary_ar), 1200), en: clip(stripHtml(t.summary_en || ''), 1200), fr: clip(stripHtml(t.summary_fr || ''), 1200) } } : {}) };
  }).filter((t) => t && t.why.ar).slice(0, 18);
  if (items.length) { writeJson(path.join(DATA, 'trends-explained.json'), { updated: new Date().toISOString(), items }); log(`  ✓ ${items.length} trends written up`); livePublish('Trends: updated'); }
  try { await writeTrendArticles(items, list); } catch (e) { log(`  ✗ trend articles: ${e.message}`); }
}

// A complete article for every trending topic (the "Now" ticker opens it): written once per topic from real sources, kept a month.
function trendSlug(term) { return `${slugify(term) || 'trend'}-${hash(normText(term) || String(term).toLowerCase(), 4)}`; }
async function writeTrendArticles(items, groups) {
  if (AUTO.trendArticles === false) { log('  · trend articles are paused (config.autoPublish.trendArticles)'); return; }
  const TA_DIR = path.join(DATA, 'trend-articles');
  fs.mkdirSync(TA_DIR, { recursive: true });
  // nothing is deleted here: a weak or old story keeps its address and stays out of search engines (scripts/quality.mjs)
  const existingTrends = fs.readdirSync(TA_DIR).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(TA_DIR, f), null)).filter(Boolean);
  const existingArticles = listArticles().filter((a) => Date.now() - new Date(a.published || a.date) < 14 * 864e5);
  const MAX = Number(args.includes('--trend-articles') ? args[args.indexOf('--trend-articles') + 1] : cfg.trendArticlesPerRun || 8);
  const pics = new Map(allTrends.filter((t) => t.picture).map((t) => [t.title.toLowerCase(), t.picture]));
  let n = 0;
  // quality before quantity: a daily limit, then at least 3 readable publishers per article
  const perDay = limitOf(cfg.trendArticlesPerDay, 40), day = new Date().toISOString().slice(0, 10);
  const doneToday = existingTrends.filter((a) => String(a.date).startsWith(day)).length;
  if (doneToday >= perDay) { log(`  · daily limit of trend articles reached (${doneToday}/${perDay})`); return; }
  // a subject that was refused waits before it is tried again: the free allowance goes to subjects that can pass
  const TRIES = path.join(DATA, 'trend-tries.json'), tried = Object.fromEntries(Object.entries(readJson(TRIES, {})).filter(([, v]) => Date.now() - new Date(v.at) < RETRY_HOURS * 3600e3));
  const refuse = (term, reason) => { tried[normText(term) || term] = { at: new Date().toISOString(), reason: String(reason).slice(0, 160) }; writeJson(TRIES, tried); };
  for (const t of items) {
    if (isNoiseTrendTerm(t.term)) continue;
    if (isFixture(t.term)) { log(`  · one match of the day, never an article: ${t.term}`); continue; }
    if (tried[normText(t.term) || t.term]) { log(`  · refused less than ${RETRY_HOURS} h ago (${tried[normText(t.term) || t.term].reason}): ${t.term}`); continue; }
    const slug = trendSlug(t.term), file = path.join(TA_DIR, `${slug}.json`);
    if (fs.existsSync(file)) continue;   // already covered — never overwrite or bump an old trend article
    const tNorm = normText(t.term);
    const tTok = textTokens(t.term + ' ' + (t.why?.en || ''));
    const alreadyCovered = existingTrends.some((ex) => normText(ex.term) === tNorm || (tTok.size >= 2 && tokenJaccard(tTok, textTokens((ex.term || '') + ' ' + (ex.title?.en || ''))) >= 0.60))
      || existingArticles.some((ex) => findDuplicateArticle({ topic: t.term + ' ' + (t.why?.en || ''), title: t.why?.ar || '' }, [ex], { maxDays: 7 }));
    if (alreadyCovered) { log(`  · trend skipped (already covered): ${t.term}`); continue; }
    if (n >= MAX || doneToday + n >= perDay) continue;
    const g = groups.find((x) => x.term.toLowerCase() === t.term.toLowerCase()) || {};
    log(`  ✍ trend article: ${t.term}`);
    const sources = await gatherSources({ topic: t.why?.en || t.term, query: t.term, mkt: MKT[t.countries?.[0]], query_en: keyWords(t.why?.en) }, 7);
    if (g.text && g.link && !sources.some((s) => s.url === g.link)) sources.unshift({ title: t.term, url: g.link, publisher: hostOf(g.link), text: g.text, date: g.date });
    const minPubs = cfg.trendsInSearch === 'best' ? 4 : MIN_TREND_SOURCES;
    if (publishersOf({ sources }) < minPubs) { log(`    · only ${publishersOf({ sources })} publisher(s) could be read — skipped (needs ${minPubs})`); refuse(t.term, `only ${publishersOf({ sources })} publishers could be read`); continue; }
    // Cross-language duplicate guard via shared source URLs before calling Gemini
    const srcKeys = new Set(sources.map((s) => canonicalUrlKey(s.url)).filter(Boolean));
    const dupBySrc = existingTrends.find((ex) => {
      const exKeys = new Set((ex.sources || []).map((s) => canonicalUrlKey(s.url)).filter(Boolean));
      let hit = 0; for (const u of srcKeys) if (exKeys.has(u)) hit++;
      return hit >= 2;
    });
    if (dupBySrc) { log(`    · trend skipped (same sources as ${dupBySrc.slug})`); continue; }
    try {
      const { out: a } = await gemini(`You are a senior journalist at RAHAMTALLAH, a news site read in Arabic, English and French.
People in ${t.countries.join(', ')} are searching for "${t.term}" right now. News line: ${t.why?.en || ''}
Below are ${sources.length} articles from different publishers about it.
Write a COMPLETE, ORIGINAL Arabic news article that tells the whole story to a reader who knows nothing about it: what happened, the background, the key details and numbers, the people or organisations involved, reactions, what comes next and why it matters.
Rules: use ONLY facts found in these sources; when they disagree, say so; never invent numbers, quotes, names or dates; no copying of sentences; neutral tone; no words about "searches" or "trending".
650-950 Arabic words (shorter is refused), 4 "## " subheadings with 2 or 3 short paragraphs each, and explicitly attribute key facts to at least 3 named publishers inside the prose ("بحسب ...", "وفقاً لـ ...", "أشار ...").
Return JSON only:
{"category":"${CATS.join('|')}","title":"عنوان عربي واضح","description":"70-180 chars","key_points":["3-5 facts"],"body":"markdown","used_sources":[numbers of the SOURCES that are really about this topic and that you used],"photo_subjects":[]}
${SUBJECT_RULES}

${sources.map((s, i) => `SOURCE ${i + 1} — ${s.publisher}: ${s.title}\n${clip(s.text || '', 5000)}`).join('\n\n')}`, { job: 'write' });
      const write = async (p) => (await gemini(p, { job: 'write' })).out;
      if (!a.title || !a.body) throw new Error('empty draft');
      // one language per answer: three articles in one answer came back far too short, and every one was refused
      const full = await deepen({ title: a.title, body: a.body }, sources, write, { min: SEARCH_TREND_WORDS, log });
      if (full.reason) throw new Error(full.reason);
      a.title = { ar: a.title }; a.description = { ar: a.description }; a.key_points = { ar: a.key_points || [] };
      const body = { ar: full.body };
      const used = sources.filter((_, i) => (Array.isArray(a.used_sources) ? a.used_sources : []).map(Number).includes(i + 1));
      const finalSources = used.length >= minPubs ? used : sources;
      if (publishersOf({ sources: finalSources }) < minPubs) throw new Error(`fewer than ${minPubs} sources are really about this topic`);
      await Promise.all(['en', 'fr'].map(async (l) => {
        for (let i = 0; i < 2 && !body[l]; i++) {
          const x = await write(trendTranslation(l, { title: a.title.ar, description: a.description.ar, key_points: a.key_points.ar, body: body.ar }));
          if (!x?.title || !x?.body || wordCount(x.body) < 400 || textIssues(`${x.title}\n${x.body}`, l).length) { log(`    · ${l}: incomplete translation (${wordCount(x?.body)} words)`); continue; }
          a.title[l] = x.title; a.description[l] = x.description || ''; a.key_points[l] = Array.isArray(x.key_points) ? x.key_points : []; body[l] = String(x.body).trim();
        }
        if (!body[l]) throw new Error(`missing:${l}`);
      }));
      const cand = {
        slug, term: t.term, date: new Date().toISOString(), updated: new Date().toISOString(),
        category: CATS.includes(a.category) ? a.category : t.category, countries: t.countries, why: t.why, summary: t.summary,
        title: a.title, description: a.description || {}, key_points: a.key_points || {}, body,
        sources: finalSources.map((s) => ({ title: clip(s.title, 160), url: s.url, publisher: s.publisher, ...(s.date ? { date: s.date } : {}) })),
        image: '', news: t.news || '',
      };
      const sourceTexts = finalSources.map((s) => s.text || '');
      let tGate = evaluateQualityGate(cand, { sourceTexts });
      if (!tGate.passed && tGate.improvable) {
        log(`    ↻ improving trend article (${tGate.issues.join(', ')})`);
        try {
          const { out: fixed } = await gemini(`You are a senior editor at RAHAMTALLAH. Fix every quality issue in this multilingual news article.
Issues found: ${tGate.issues.join(', ')}.
Rules: use ONLY facts from the sources; 100% original prose; Arabic 650-950 words with 3-4 "## " subheadings and >=3 explicit publisher attributions ("بحسب ...", "وفقاً لـ ..."); faithful full English (>=480 words) and French (>=480 words) versions; descriptions 70-180 chars.
Return JSON: {"title":{"ar":"","en":"","fr":""},"description":{"ar":"","en":"","fr":""},"key_points":{"ar":[],"en":[],"fr":[]},"body":{"ar":"","en":"","fr":""}}

SOURCES:
${finalSources.map((s, i) => `[${i + 1}] ${s.publisher} — ${s.title}\n${clip(s.text || '', 2200)}`).join('\n\n')}

CURRENT DRAFT:
${JSON.stringify({ title: cand.title, description: cand.description, body: cand.body })}`, { job: 'write' });
          if (fixed?.body?.ar && fixed?.body?.en && fixed?.body?.fr) {
            cand.title = { ...cand.title, ...fixed.title };
            cand.description = { ...cand.description, ...fixed.description };
            if (fixed.key_points?.ar?.length) cand.key_points = { ...cand.key_points, ...fixed.key_points };
            cand.body = { ar: String(fixed.body.ar).trim(), en: String(fixed.body.en).trim(), fr: String(fixed.body.fr).trim() };
            tGate = evaluateQualityGate(cand, { sourceTexts });
          }
        } catch (e) { log(`    · trend improvement failed: ${e.message}`); }
      }
      if (!tGate.passed || !isSearchTrend(cand)) {
        throw new Error(`rejected by permanent quality gate (${tGate.issues.join(', ') || 'below search trend standard'})`);
      }
      writeJson(file, cand);
      try { await attachPhotos(file, cleanSubjects(a.photo_subjects)); } catch (e) { log(`    · photos: ${e.message}`); }
      const last = publishIssues(readJson(file, {}));
      if (last.length) { fs.rmSync(file, { force: true }); throw new Error(`not published (${last.join(', ')})`); }
      const tg = readGate(GATE);
      tg.approved ||= {};
      tg.approved[`trends/${slug}/`] = { at: today(), by: 'auto-gate', score: tGate.score, words: tGate.metrics.words, publishers: tGate.metrics.publishers };
      writeJson(GATE, tg);
      n++;
      log(`    ✓ ${slug} (${tGate.score}/100, ${tGate.metrics.words}w, ${tGate.metrics.publishers} pubs)`);
      livePublish(`Trends: ${clip(t.term, 50)}`);
    } catch (e) { log(`    ✗ ${e.message}`); if (!/HTTP \d|no model|no JSON|JSON|aborted|timeout|fetch failed/i.test(e.message)) refuse(t.term, e.message); }
  }
  log(`  ✓ ${n} new trend articles`);
}
if (!process.env.SKIP_TRENDS) { try { await explainTrends(); } catch (e) { log(`  ✗ trends: ${e.message}`); } }

// ---------- 2. research and write ----------
let written = 0;
const queue = [...(pick.stories || []).slice(0, WANT), ...(pick.sudan?.topic ? [{ ...pick.sudan, category: 'sudan' }] : []), ...(pick.sports?.topic ? [{ ...pick.sports, category: 'sports' }] : [])];
const planned = queue.length;
queue.push(...(Array.isArray(pick.spare) ? pick.spare : []).filter((x) => x?.topic).slice(0, 4));   // a refused story is replaced, the checks stay the same
for (const [i, s] of queue.entries()) {
  if (i >= planned && tries.filter((t) => t.status === 'published').length >= WANT) break;
  if (!force && storiesLeft() <= 0) { log('  · daily limit of new stories reached'); break; }
  log(`2/3 [${i + 1}] ${s.topic}`);
  const preDup = findDuplicateArticle({ topic: s.topic, query: s.query }, listArticles(), { maxDays: 10 });
  if (preDup) { tries.push({ topic: s.topic, status: 'refused', reason: 'duplicate' }); log(`  · skipped duplicate before fetching (${preDup.reason}): ${preDup.article.slug}`); continue; }
  const sources = await gatherSources(s);
  if (sources.length < MIN_SOURCES) { tries.push({ topic: s.topic, status: 'refused', reason: `only ${sources.length} publishers could be read` }); log(`  ✗ only ${sources.length} publishers could be read — story skipped (needs ${MIN_SOURCES})`); continue; }
  const srcDup = findDuplicateArticle({ topic: s.topic, sources }, listArticles(), { maxDays: 10 });
  if (srcDup) { tries.push({ topic: s.topic, status: 'refused', reason: 'duplicate' }); log(`  · skipped duplicate by sources (${srcDup.reason}): ${srcDup.article.slug}`); continue; }
  try {
    const { out: a, model } = await gemini(`You are a senior analyst at RAHAMTALLAH. Below are ${sources.length} articles from different publishers about: "${s.topic}".
Write an ORIGINAL Arabic analysis for Arab readers. Rules:
- Today is ${today()}. Every source gives its date: never present an older event as today's news; if the sources describe different events, keep only today's.
- Use ONLY facts that appear in these sources; when sources disagree, say so. Never invent numbers, quotes, names or dates.
- Do NOT translate or copy sentences: synthesise in your own words — what happened, the background, why it matters (for the Arab world when relevant), the different positions, and what to watch next.
- Neutral, clear Modern Standard Arabic; short paragraphs; 4 clear "## " subheadings; 800–1200 words (under 600 is refused: explain the background, the figures, each position and what comes next). Explicitly attribute key facts to at least 3 of the named publishers inside the prose ("بحسب رويترز", "وفقاً لـ ...", "أشار تقرير ...").
- Zero filler, zero repetitive phrasing, zero unverified claims; every paragraph must add concrete, useful value for readers.
- In "used", list the numbers of the sources you actually relied on.

${sources.map((x, k) => `[${k + 1}] ${x.publisher}${x.date ? ` (${x.date})` : ''} — ${x.title}\n${x.text}`).join('\n\n')}

Return JSON: {"title":"عنوان عربي واضح وقوي دون تهويل","slug":"short-english-kebab-slug","summary":"ملخص من جملتين أو ثلاث","key_points":["3-5 نقاط"],"category":"${s.category || 'world'}","tags":["..."],"body_markdown":"...","used":[1,2,3],"photo_subjects":[]}

${SUBJECT_RULES}`, { job: 'write' });
    const full0 = await deepen({ title: a.title, body: a.body_markdown }, sources, async (p) => (await gemini(p, { job: 'write' })).out, { min: READY_WORDS, log });
    if (full0.reason) throw new Error(full0.reason);
    const bodyMd = a.body_markdown = full0.body;
    const words = bodyMd.split(/\s+/).filter(Boolean).length;
    if (words < READY_WORDS) throw new Error(`article too short (${words} words, needs ${READY_WORDS})`);
    const headings = (bodyMd.match(/^#{2,3}\s/gm) || []).length;
    if (headings < 3) throw new Error(`article lacks structure (${headings} headings, needs 3)`);
    const defects = textIssues(`${a.title || ''}\n${a.summary || ''}\n${bodyMd}`, 'ar');
    if (defects.length) throw new Error(`article text quality issue (${defects.join(', ')})`);
    const used = (Array.isArray(a.used) ? a.used : []).map((n) => sources[n - 1]).filter(Boolean);
    const cited = used.length >= MIN_SOURCES ? used : sources;
    const saved = saveArticle({ ...a, description: a.summary, category: ['sudan', 'sports'].includes(s.category) ? s.category : (CATS.includes(a.category) ? a.category : s.category), sources: cited.map(({ title, url, publisher, date }) => ({ title, url, publisher, date })) }, { engine: `gemini:${model}`, topic: s.topic });
    const file = path.join(ROOT, 'content', 'articles', `${saved.slug}.json`);
    const full = readJson(file, {});
    // a story about people or teams shows their real photo; any other story a real archive photo
    log('  … picture');
    let real = false;
    try { real = await attachPhotos(file, cleanSubjects(a.photo_subjects)); } catch (e) { log(`  · photos: ${e.message}`); }
    Object.assign(full, readJson(file, {}));
    Object.assign(full, {
      kind: 'story', summary: clip(stripHtml(a.summary || ''), 420),
      key_points: (a.key_points || []).map((p) => clip(stripHtml(p), 220)).filter(Boolean).slice(0, 5),
      verified: cited.length,
    });
    writeJson(file, full);
        written++;
    log(`  ✓ ${full.title} — ${cited.length} sources${real ? ', real photo' : ', photo at the next check'}`);
    translateNow(full.slug);
    const sourceTexts = cited.map((x) => x.text || '');
    let gate = evaluateQualityGate(readJson(file, {}), { sourceTexts });
    if (!gate.passed && gate.improvable) {
      log(`  ↻ improving article to pass mandatory quality gate (${gate.issues.join(', ')})`);
      try {
        const curArt = readJson(file, {});
        const { out: fixed } = await gemini(`You are a senior Arabic editor at RAHAMTALLAH. Improve this article so it passes every quality check.
Defects found: ${gate.issues.join(', ')}.
Requirements:
- Keep ONLY facts present in the sources below (no invented numbers, names or dates).
- Write 100% original prose in Modern Standard Arabic (no copying phrases from sources).
- 700–1100 words, at least 4 "## " subheadings, clear title (15–120 chars), summary (>= 60 chars), 3–5 key_points, and explicitly cite at least 3 named publishers inside the prose ("بحسب ...", "وفقاً لـ ...").
Return JSON: {"title":"...","summary":"...","key_points":["..."],"body_markdown":"..."}

SOURCES:
${cited.map((x, k) => `[${k + 1}] ${x.publisher} — ${x.title}\n${clip(x.text || '', 2500)}`).join('\n\n')}

CURRENT DRAFT:
TITLE: ${curArt.title}
SUMMARY: ${curArt.summary || curArt.description}
BODY:
${curArt.body}`, { job: 'write' });
        if (fixed?.body_markdown && String(fixed.body_markdown).trim().split(/\s+/).length >= READY_WORDS && !unsupportedFigures(fixed.body_markdown, cited.map((x) => `${x.title}\n${x.date || ''}\n${x.text || ''}`)).length) {
          curArt.title = clip(stripHtml(fixed.title || curArt.title), 140);
          curArt.summary = clip(stripHtml(fixed.summary || curArt.summary || ''), 420);
          curArt.description = clip(curArt.summary, 220);
          if (Array.isArray(fixed.key_points) && fixed.key_points.length >= 3) {
            curArt.key_points = fixed.key_points.map((p) => clip(stripHtml(p), 220)).filter(Boolean).slice(0, 5);
          }
          curArt.body = String(fixed.body_markdown).trim();
          curArt.updated = new Date().toISOString();
          writeJson(file, curArt);
          translateNow(full.slug);
          gate = evaluateQualityGate(readJson(file, {}), { sourceTexts });
        }
      } catch (e) { log(`  · improvement pass failed: ${e.message}`); }
    }
    const pubRes = await autoPublishGate(readJson(file, {}), { sourceTexts });
    if (pubRes.reason === 'quality-failed') {
      discardWeakDraft(full.slug);
      tries.push({ topic: s.topic, status: 'refused', reason: pubRes.evaluation.issues.join(', ') });
      log(`  ✗ discarded weak draft (${pubRes.evaluation.issues.join(', ')})`);
      continue;
    }
    log(`  · quality gate: ${pubRes.status} (${pubRes.evaluation.score}/100${pubRes.evaluation.issues.length ? ` — ${pubRes.evaluation.issues.join(', ')}` : ''})`);
    tries.push({ topic: s.topic, status: pubRes.status === 'published' ? 'published' : 'draft', reason: pubRes.reason || '' });
    if (pubRes.status === 'published') livePublish(`Newsroom: ${clip(full.title, 50)}`);
  } catch (e) { log(`  ✗ ${e.message}`); tries.push({ topic: s.topic, status: 'refused', reason: e.message }); }
  await sleep(2000);
}

const prevRuns = state.day === today() ? state.runs || 0 : 0;
writeJson(STATE, { day: today(), runs: prevRuns + (written > 0 ? 1 : 0), lastRun: STARTED, lastWritten: written });
const online = tries.filter((t) => t.status === 'published').length;
const quiet = await recordRound(tries);
log(`3/3 Done: ${written} new stories, ${online} published${quiet.told ? ' (owner told why)' : ''}.`);
