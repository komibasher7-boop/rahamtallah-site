// Daily AI newsroom.
// 1. Picks today's globally trending stories (Google Trends by country + tech headlines).
// 2. For each story, finds coverage from several independent publishers (Bing News + our feeds),
//    actually downloads and reads the articles, and keeps the story only if >= minSources publishers confirm it.
// 3. Gemini writes an ORIGINAL Arabic analysis from those texts only (summary, key points, full article),
//    with the sources listed; a cover illustration is generated for each story.
// 4. Explains in one sentence why each top trend is rising, from the news attached to it.
// Usage: node scripts/research-stories.mjs [--stories 3] [--force]   (GEMINI_API_KEY or GEMINI_API_KEYS=a,b,c)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, DATA, config, readJson, writeJson, listArticles, extractJson, saveArticle, today, clip, stripHtml, decode, safeUrl, hash } from './lib.mjs';

const cfg = config();
const KEYS = [...new Set([...(process.env.GEMINI_API_KEYS || '').split(','), process.env.GEMINI_API_KEY || ''].map((k) => k.trim()).filter(Boolean))];
if (!KEYS.length) { console.log('GEMINI_API_KEY missing — skipping research.'); process.exit(0); }
const args = process.argv.slice(2);
const WANT = Number(args.includes('--stories') ? args[args.indexOf('--stories') + 1] : cfg.storiesPerRun || 3);
const force = args.includes('--force');
const MODELS = cfg.geminiModels || ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite'];
const IMAGE_MODELS = cfg.imageModels || ['gemini-3.1-flash-image', 'gemini-2.5-flash-image'];
const MIN_SOURCES = cfg.minSources || 3;
const STATE = path.join(DATA, 'research-state.json');
const state = readJson(STATE, {});
const CATS = ['tech', 'world', 'business', 'science', 'culture', 'sports', 'health', 'sudan'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

if (!force && !args.includes('--illustrate') && !args.includes('--trends') && state.day === today() && (state.runs || 0) >= (cfg.researchRunsPerDay || 2)) { log('Research already done twice today.'); process.exit(0); }

// ---------- Gemini (rotates keys and models; no search tool needed) ----------
const dead = new Set();
async function gemini(prompt, opts = {}) {
  for (let round = 0; ; round++) {
    try { return await geminiOnce(prompt, opts); }
    catch (e) {
      // servers busy (503) or every key out of quota for now: wait and try again
      if (round >= 3) throw e;
      const wait = 45000 * (round + 1);
      log(`  · all models busy — retrying in ${wait / 1000}s`);
      [...dead].forEach((k) => { if (!/429/.test(k)) dead.delete(k); });
      await sleep(wait);
    }
  }
}
async function geminiOnce(prompt, { json = true, timeout = 180000 } = {}) {
  let last = new Error('no model answered');
  for (const model of MODELS) {
    for (const key of KEYS) {
      if (dead.has(`${key}|${model}`)) continue;
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: json ? { responseMimeType: 'application/json' } : {} }),
          signal: AbortSignal.timeout(timeout),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { if (r.status === 429 || r.status === 404) dead.add(`${key}|${model}`); throw new Error(`${model}: HTTP ${r.status}`); }
        const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
        return { out: json ? extractJson(text) : text, model };
      } catch (e) { last = e; log(`  · ${e.message}`); }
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
      return { title: stripHtml(decode((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '')), url: safeUrl(url), publisher: stripHtml(decode((it.match(/<News:Source>([\s\S]*?)<\/News:Source>/i) || [])[1] || '')) };
    }).filter((x) => x.url && x.title);
  } catch (e) { log(`  · bing ${mkt}: ${e.message}`); return []; }
}

// Readable text of an article page: paragraphs inside <article>/<main> when present, else all <p>.
function readable(html) {
  const h = html.replace(/<(script|style|noscript|svg|nav|footer|header|aside|form)[\s\S]*?<\/\1>/gi, ' ');
  const scope = (h.match(/<article[\s\S]*?<\/article>/i) || h.match(/<main[\s\S]*?<\/main>/i) || [h])[0];
  const paras = [...scope.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => stripHtml(decode(m[1])).replace(/\s+/g, ' ').trim()).filter((p) => p.length > 60 && !/cookie|subscribe|newsletter|all rights reserved|javascript/i.test(p));
  return paras.join('\n');
}

async function gatherSources(story) {
  const secs = readJson(path.join(DATA, 'sections.json'), {});
  const news = [...readJson(path.join(DATA, 'news.json'), { items: [] }).items, ...(secs.sudan || []), ...(secs.sports || [])];
  const words = String(story.query || story.topic).toLowerCase().split(/\s+/).filter((w) => w.length > 3);
  const local = news.filter((n) => { const t = n.title.toLowerCase(); return words.filter((w) => t.includes(w)).length >= Math.min(2, words.length); }).map((n) => ({ title: n.title, url: n.link, publisher: n.source }));
  const found = [...local, ...(await bingNews(story.query || story.topic, 'en-US')), ...(story.query_ar ? await bingNews(story.query_ar, 'ar-XA') : []), ...(story.query_fr ? await bingNews(story.query_fr, 'fr-FR') : [])];
  const seen = new Set(); const out = [];
  for (const s of found) {
    const host = hostOf(s.url);
    if (!host || seen.has(host) || BLOCK.test(host)) continue;
    seen.add(host);
    try {
      const page = await get(s.url, 12000);
      const text = readable(page.text);
      if (text.length < 700) { log(`  · ${host}: too little text`); continue; }
      out.push({ title: clip(s.title, 160), url: safeUrl(page.url) || s.url, publisher: clip(s.publisher || host, 60), text: clip(text, 3500) });
      log(`  ✓ ${host} (${text.length} chars)`);
    } catch (e) { log(`  · ${host}: ${e.message}`); }
    if (out.length >= 6) break;
  }
  return out;
}

// ---------- images ----------
async function makeImage(prompt, slug) {
  const dir = path.join(ROOT, 'assets', 'stories');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${slug}.webp`);
  const full = `${prompt}. Conceptual editorial illustration in a modern 3D glass style, symbolic objects only, cinematic lighting, vivid violet, blue and teal palette, clean composition, 16:9. Absolutely no text, no letters, no words, no logos, no faces, no people.`;
  // width/height of a PNG or JPEG buffer
  const dims = (b) => {
    if (b[0] === 0x89) return [b.readUInt32BE(16), b.readUInt32BE(20)];
    for (let i = 2; i < b.length - 9;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1], len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
    return null;
  };
  const toWebp = (buf, cropBottom = 0) => {
    const tmp = path.join(dir, `${slug}.tmp`);
    fs.writeFileSync(tmp, buf);
    try {
      const d = dims(buf);
      const crop = d && cropBottom ? ['-crop', '0', '0', String(d[0]), String(Math.floor(d[1] * (1 - cropBottom)))] : [];
      execFileSync('cwebp', ['-quiet', '-q', '80', ...crop, '-resize', '1280', '0', tmp, '-o', out]);
      fs.rmSync(tmp);
      return fs.statSync(out).size > 2000 ? `assets/stories/${slug}.webp` : '';
    } catch { fs.rmSync(tmp, { force: true }); fs.rmSync(out, { force: true }); return ''; }
  };
  for (const model of IMAGE_MODELS) for (const key of KEYS) {
    if (dead.has(`${key}|${model}`)) continue;
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ parts: [{ text: full }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9' } } }),
        signal: AbortSignal.timeout(120000),
      });
      if (!r.ok) { dead.add(`${key}|${model}`); continue; }
      const part = ((await r.json()).candidates?.[0]?.content?.parts || []).find((p) => p.inlineData);
      if (part) { const f = toWebp(Buffer.from(part.inlineData.data, 'base64')); if (f) return f; }
    } catch {}
  }
  // free fallback: Pollinations at 1280x768, cropped to 1280x720 to drop its corner mark
  try {
    const r = await fetch(`https://image.pollinations.ai/prompt/${encodeURIComponent(full.slice(0, 600))}?width=1280&height=768&nologo=true&model=flux&seed=${parseInt(hash(slug, 6), 16)}`, { signal: AbortSignal.timeout(150000) });
    if (r.ok && /image/.test(r.headers.get('content-type') || '')) { const f = toWebp(Buffer.from(await r.arrayBuffer()), 0.07); if (f) return f; }
  } catch (e) { log(`  · image: ${e.message}`); }
  return ''; // the build draws generated cover art instead
}

// --illustrate: only (re)make missing illustrations for existing stories
if (args.includes('--illustrate')) {
  for (const a of listArticles().filter((x) => args.includes('--all') || !x.image || !fs.existsSync(path.join(ROOT, x.image)))) {
    let prompt = a.image_prompt || '';
    if (!prompt) { try { prompt = (await gemini(`Write one English sentence (max 40 words) describing a symbolic editorial illustration (objects and scenery only, no people, no text) for this news story: ${a.title} — ${a.summary || a.description || ''}`, { json: false })).out.trim(); } catch { prompt = a.topic || 'abstract technology news concept'; } }
    const img = await makeImage(prompt, a.slug);
    if (img) { const f = path.join(ROOT, 'content', 'articles', `${a.slug}.json`); writeJson(f, { ...readJson(f, {}), image: img }); log(`  ✓ ${a.slug}`); }
  }
  process.exit(0);
}

// ---------- 1. pick stories + explain trends ----------
const noOpener = (x) => stripHtml(x || '').replace(/^(يتصدر|يتصدّر|تتصدر|تصدر)[^،,:]*?(بعد|مع|بسبب|لأن|إثر|عقب)\s+/u, '').replace(/^[^.]*?\b(is trending|trends|trending)\b[^.]*?\b(after|as|because|following)\s+/i, '').replace(/^[^.]*?\btendance\b[^.]*?\b(après|car|suite à)\s+/i, '').replace(/^./u, (c) => c.toUpperCase());
const news = readJson(path.join(DATA, 'news.json'), { items: [] }).items;
const trends = readJson(path.join(DATA, 'trends.json'), {});
const recent = listArticles().filter((a) => Date.now() - new Date(a.updated || a.date) < 5 * 864e5);
const allTrends = Object.entries(trends.google || {}).flatMap(([geo, l]) => l.slice(0, 12).map((t) => ({ geo, ...t })));
const trendLines = allTrends.map((t) => `${t.geo} | ${t.title} | ${t.traffic || ''} | news: ${t.newsTitle || '-'}`).join('\n');
const headlines = news.slice(0, 50).map((n) => `- [${n.source}] ${n.title}`).join('\n');

const sections = readJson(path.join(DATA, 'sections.json'), {});
const secLines = (k) => (sections[k] || []).slice(0, 30).map((n) => `- [${n.source}] ${n.title}`).join('\n') || '(none)';
const multi = new Map();
for (const t of allTrends) { const k = t.title.toLowerCase(); multi.set(k, (multi.get(k) || 0) + 1); }

if (args.includes('--trends')) { await explainTrends(); process.exit(0); }
log('1/3 Picking the day’s stories…');
const pick = (await gemini(`You are the editor-in-chief of RAHAMTALLAH, an Arabic digital magazine about technology and what the WHOLE WORLD is talking about.
A) Pick the ${WANT} most important GLOBAL stories of the last 48 hours: prefer topics trending in several countries at once (any language) and big technology stories; at least one technology story. Do not pick a story only because it is big in Arab countries.
B) Pick the single most important SUDAN story of the last 48 hours from the Sudan headlines.
C) Pick the single most important SPORTS story of the last 48 hours from the sports headlines (any sport, worldwide).
Exclude gambling/betting, adult content, hate, partisan propaganda, unverified rumours, private persons and celebrity gossip. Do not repeat these recent topics:
${recent.map((a) => `- ${a.title}`).join('\n') || '(none)'}

Google Trends worldwide (country | search | traffic | attached news):
${trendLines || '(none)'}

Tech headlines:
${headlines || '(none)'}

Sudan headlines:
${secLines('sudan')}

Sports headlines:
${secLines('sports')}

Return JSON: {"stories":[{"topic":"what happened, in English","query":"3-6 English search words","query_ar":"كلمات بحث عربية","query_fr":"mots de recherche","category":"${CATS.join('|')}"}],
"sudan":{"topic":"...","query":"...","query_ar":"...","query_fr":"..."},
"sports":{"topic":"...","query":"...","query_ar":"...","query_fr":"..."}}`)).out;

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
  const MKT = { US: 'en-US', GB: 'en-GB', IN: 'en-IN', CA: 'en-CA', AU: 'en-AU', NG: 'en-US', FR: 'fr-FR', DE: 'de-DE', ES: 'es-ES', MX: 'es-MX', IT: 'it-IT', BR: 'pt-BR', JP: 'ja-JP', KR: 'ko-KR', TR: 'tr-TR', ID: 'en-ID' };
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
  const { out } = await gemini(`Below are today's Google Trends searches from countries around the world, each with the news headline(s) Google attached to it.
Pick the 18 most newsworthy and safe ones (prefer searches trending in several countries; exclude betting, adult content, private persons and pure gossip).
For each, write a NEWS SNIPPET in Arabic, English and French: one or two factual sentences that state the news itself, the way a news ticker does — who did what, where, the result.
Use ONLY the information in the attached headlines; if the headlines are about different unrelated things, skip that trend. Do not invent details. Do NOT write about the search or the trend itself: never use words like "يتصدر", "البحث", "اهتمام", "متابعة واسعة", "trending", "searches", "interest", "tendance", "recherches".
${list.map((g, i) => `${i + 1}. "${g.term}" [${g.countries.join(',')}] — ${g.news.slice(0, 3).join(' | ')}`).join('\n')}
Each item MUST repeat the search term exactly as written between quotes above, and its snippet MUST be about that term's own headlines.
Return JSON: {"trends":[{"term":"exact search term","category":"${CATS.join('|')}","ar":"...","en":"...","fr":"..."}]}`);
  const items = (out.trends || []).map((t) => {
    const g = list.find((x) => x.term.toLowerCase() === String(t.term || '').trim().toLowerCase());
    if (!g) return null;
    return { term: clip(g.term, 80), countries: g.countries.slice(0, 8), category: CATS.includes(t.category) ? t.category : 'world', news: g.link,
      why: { ar: clip(noOpener(t.ar), 240), en: clip(noOpener(t.en), 240), fr: clip(noOpener(t.fr), 240) } };
  }).filter((t) => t && t.why.ar).slice(0, 18);
  if (items.length) { writeJson(path.join(DATA, 'trends-explained.json'), { updated: new Date().toISOString(), items }); log(`  ✓ ${items.length} trends written up`); }
}
try { await explainTrends(); } catch (e) { log(`  ✗ trends: ${e.message}`); }

// ---------- 2. research and write ----------
let written = 0;
const queue = [...(pick.stories || []).slice(0, WANT), ...(pick.sudan?.topic ? [{ ...pick.sudan, category: 'sudan' }] : []), ...(pick.sports?.topic ? [{ ...pick.sports, category: 'sports' }] : [])];
for (const [i, s] of queue.entries()) {
  log(`2/3 [${i + 1}] ${s.topic}`);
  const sources = await gatherSources(s);
  if (sources.length < MIN_SOURCES) { log(`  ✗ only ${sources.length} publishers could be read — story skipped (needs ${MIN_SOURCES})`); continue; }
  try {
    const { out: a, model } = await gemini(`You are a senior analyst at RAHAMTALLAH. Below are ${sources.length} articles from different publishers about: "${s.topic}".
Write an ORIGINAL Arabic analysis for Arab readers. Rules:
- Use ONLY facts that appear in these sources; when sources disagree, say so. Never invent numbers, quotes, names or dates.
- Do NOT translate or copy sentences: synthesise in your own words — what happened, the background, why it matters (for the Arab world when relevant), the different positions, and what to watch next.
- Neutral, clear Modern Standard Arabic; short paragraphs; ## subheadings; 800–1200 words. Name publishers inside the text where useful ("بحسب رويترز").
- In "used", list the numbers of the sources you actually relied on.

${sources.map((x, k) => `[${k + 1}] ${x.publisher} — ${x.title}\n${x.text}`).join('\n\n')}

Return JSON: {"title":"عنوان عربي واضح وقوي دون تهويل","slug":"short-english-kebab-slug","summary":"ملخص من جملتين أو ثلاث","key_points":["3-5 نقاط"],"category":"${s.category || 'world'}","tags":["..."],"body_markdown":"...","used":[1,2,3],"image_prompt":"English description of a symbolic editorial illustration for this story (no text, no real people)"}`);
    const used = (Array.isArray(a.used) ? a.used : []).map((n) => sources[n - 1]).filter(Boolean);
    const cited = used.length >= MIN_SOURCES ? used : sources;
    const saved = saveArticle({ ...a, description: a.summary, category: ['sudan', 'sports'].includes(s.category) ? s.category : (CATS.includes(a.category) ? a.category : s.category), sources: cited.map(({ title, url, publisher }) => ({ title, url, publisher })) }, { engine: `gemini:${model}`, topic: s.topic });
    const file = path.join(ROOT, 'content', 'articles', `${saved.slug}.json`);
    const full = readJson(file, {});
    log('  … illustration');
    const image = await makeImage(a.image_prompt || s.topic, saved.slug);
    Object.assign(full, {
      kind: 'story', summary: clip(stripHtml(a.summary || ''), 420),
      key_points: (a.key_points || []).map((p) => clip(stripHtml(p), 220)).filter(Boolean).slice(0, 5),
      verified: cited.length, image, image_prompt: clip(stripHtml(a.image_prompt || ''), 400),
    });
    writeJson(file, full);
    written++;
    log(`  ✓ ${full.title} — ${cited.length} sources${image ? ', illustrated' : ''}`);
  } catch (e) { log(`  ✗ ${e.message}`); }
  await sleep(2000);
}

writeJson(STATE, { day: today(), runs: (state.day === today() ? state.runs || 0 : 0) + 1, lastRun: new Date().toISOString(), lastWritten: written });
log(`3/3 Done: ${written} new stories.`);
