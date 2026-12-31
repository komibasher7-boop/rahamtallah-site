// What may be offered to search engines and ads. Zero dependencies, no AI, never writes or completes a text.
//   node scripts/quality.mjs                 summary (strong / improvable / weak) + data/quality-report.json
//   node scripts/quality.mjs --list strong   the stories of one class, one per line
//   node scripts/quality.mjs --open <id>…    a reviewed story becomes visible to search engines
//   node scripts/quality.mjs --hold <id>…    back to noindex (nothing is deleted, the page stays readable)
//   node scripts/quality.mjs --gate-check <slug>   evaluate mandatory auto-publish quality gate on one article
// data/quality.json: { "gate": "approved", "autoPublish": { "enabled": true, "maxPerDay": 5 }, "approved": { ... }, "held": { ... } }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ROOT, DATA, config, readJson, writeJson, listArticles, isReady, isWithdrawn, publishersOf, NOISE_TREND_RE, findDuplicateArticle, today, safeUrl } from './lib.mjs';
import { entries, twins } from './similar.mjs';
import { photoIssues } from './news-photo.mjs';

export const GATE = path.join(DATA, 'quality.json');
export const AUTO_LOG = path.join(DATA, 'auto-publish-log.json');
export const MIN = { words: 450, publishers: 3, headings: 3, named: 3, ratio: 0.55, descChars: 50, titleMin: 15, titleMax: 140, keyPoints: 3 };
const TR = path.join(ROOT, 'content', 'translations');
const count = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const plain = (s) => String(s || '').replace(/`[^`]*`/g, ' ').replace(/https?:\/\/\S+/g, ' ');
const OTHER = /[\u0370-\u03FF\u0400-\u04FF\u0530-\u058F\u0590-\u05FF\u0900-\u0DFF\u0E00-\u0E7F\u10A0-\u10FF\u1200-\u137F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;   // an alphabet that belongs to none of our three languages
const NAMED = /بحسب|وفق|وفقا|نقل(?:ت|ا|ه)?\s|أفاد|ذكر(?:ت)?\s|أوضح|أشار|صرّ?ح|according to|\bsaid\b|reported|selon|a déclaré|a indiqué/gi;

const ADSENSE_BLOCK_RE = /(?:كازينو\s+أونلاين|مراهنات\s+رياضية\s+مضمونة|قمار\s+بالمال|رهانات\s+مجانية|موقع\s+إباحي|محتوى\s+للبالغين\s+فقط|تحميل\s+(?:مجاني\s+)?مهكر|كراك\s+تفعيل|علاج\s+سحري\s+نهائي|ربح\s+مضمون\s+100%|online\s+casino\s+bonus|sports\s+betting\s+odds|explicit\s+porn|adult\s+cam|cracked\s+software\s+download|miracle\s+cure\s+cancer|100%\s+free\s+money|paris\s+sportifs\s+garantis)/i;
const CLICKBAIT_RE = /(?:!{3,}|\?{3,}|لن تصدق ما حدث|شاهد قبل الحذف|اضغط هنا فوراً|you won't believe|shocking secret)/i;

/** Defects of a text in one language (what a reader would call broken). */
export function textIssues(text, lang) {
  const t = plain(text), out = [];
  if (OTHER.test(t)) out.push('foreign-letters');
  if (lang === 'ar') { if (/[ء-ي][a-zA-Z]{2,}|[a-zA-Z]{2,}[ء-ي]/.test(t.replace(/(?<![ء-ي])[وفبلك]{0,2}(?:ال(?:ـ)?)?(?=[A-Za-z])/g, ' '))) out.push('mixed-words'); }
  else if (/[ء-ي]{2,}/.test(t)) out.push('arabic-left');
  if (/\b(undefined|null|lorem ipsum|as an ai|language model, i)\b/i.test(t) && /undefined|lorem|as an ai/i.test(t)) out.push('leftover');
  return out;
}

const shingles = (text, n = 6) => {
  const w = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const s = new Set();
  for (let i = 0; i + n <= w.length; i++) s.add(w.slice(i, i + n).join(' '));
  return s;
};

/** Pairs of texts that share a large part of their sentences: [[id, id, share]] (same language only). */
export function sameText(list, min = 0.3) {
  const sets = list.map((x) => [x.id, shingles(x.text)]).filter(([, s]) => s.size > 20), where = new Map(), out = [];
  sets.forEach(([, s], i) => { for (const k of s) { const l = where.get(k); if (l) l.push(i); else where.set(k, [i]); } });
  const hits = new Map();
  for (const l of where.values()) if (l.length > 1 && l.length < 40) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { const k = l[i] * 1e5 + l[j]; hits.set(k, (hits.get(k) || 0) + 1); }
  for (const [k, n] of hits) { const [a, b] = [sets[Math.floor(k / 1e5)], sets[k % 1e5]], share = n / Math.min(a[1].size, b[1].size); if (share >= min) out.push([a[0], b[0], +share.toFixed(2)]); }
  return out;
}

/** Measures copied-phrase overlap against raw source articles (returns maxRatio and shared shingle count). */
export function sourceCopyCheck(bodyText, sourceTexts = []) {
  const bodyShingles = shingles(bodyText, 5);
  if (bodyShingles.size < 10) return { copied: false, maxRatio: 0, maxHits: 0 };
  let maxRatio = 0;
  let maxHits = 0;
  for (const src of sourceTexts) {
    if (!src) continue;
    const srcShingles = shingles(src, 5);
    if (srcShingles.size < 10) continue;
    let hits = 0;
    for (const sh of bodyShingles) if (srcShingles.has(sh)) hits++;
    const ratio = hits / Math.min(bodyShingles.size, srcShingles.size);
    if (ratio > maxRatio) maxRatio = ratio;
    if (hits > maxHits) maxHits = hits;
  }
  return {
    copied: maxRatio >= 0.22 || maxHits >= 12,
    maxRatio: +maxRatio.toFixed(2),
    maxHits,
  };
}

/** Checks AdSense policy safety across title, description, summary, and body. */
export function adsensePolicyIssues(x) {
  const title = typeof x?.title === 'string' ? x.title : x?.title?.ar || '';
  const desc = typeof x?.description === 'string' ? x.description : x?.description?.ar || '';
  const sum = typeof x?.summary === 'string' ? x.summary : x?.summary?.ar || '';
  const body = typeof x?.body === 'string' ? x.body : x?.body?.ar || '';
  const all = `${title}\n${desc}\n${sum}\n${body}`;
  const out = [];
  if (ADSENSE_BLOCK_RE.test(all)) out.push('adsense-policy');
  if (CLICKBAIT_RE.test(title) || CLICKBAIT_RE.test(desc)) out.push('clickbait-title');
  return out;
}

/** The three texts of a story: { ar, en, fr } (missing ones absent). */
export function textsOf(x) {
  if (typeof x.body !== 'string') return Object.fromEntries(['ar', 'en', 'fr'].filter((l) => x.body?.[l] && x.title?.[l]).map((l) => [l, `${x.title[l]}\n${x.description?.[l] || ''}\n${x.body[l]}`]));
  const out = { ar: `${x.title}\n${x.description || ''}\n${x.body}` };
  for (const l of ['en', 'fr']) { const t = readJson(path.join(TR, x.slug, `${l}.json`), null); if (t?.title && t?.body) out[l] = `${t.title}\n${t.summary || t.description || ''}\n${t.body}`; }
  return out;
}

/** Everything that keeps one story out of search: [] = it passes. */
export function issuesOf(x, { translationsDir = TR } = {}) {
  const T = (() => {
    if (typeof x.body !== 'string') return Object.fromEntries(['ar', 'en', 'fr'].filter((l) => x.body?.[l] && x.title?.[l]).map((l) => [l, `${x.title[l]}\n${x.description?.[l] || ''}\n${x.body[l]}`]));
    const res = { ar: `${x.title}\n${x.description || ''}\n${x.body}` };
    for (const l of ['en', 'fr']) { const t = readJson(path.join(translationsDir, x.slug, `${l}.json`), null); if (t?.title && t?.body) res[l] = `${t.title}\n${t.summary || t.description || ''}\n${t.body}`; }
    return res;
  })();
  const out = [], body = typeof x.body === 'string' ? x.body : x.body?.ar || '', words = count(body);
  if (isWithdrawn(x)) out.push('old-sources');
  else if (!isReady(x)) out.push('not-complete');
  if (words < MIN.words) out.push('short');
  if (publishersOf(x) < MIN.publishers) out.push('few-publishers');
  if ((body.match(/^#{2,3}\s/gm) || []).length < MIN.headings) out.push('no-structure');
  if ((body.match(NAMED) || []).length < MIN.named) out.push('unattributed');
  if (x.term && (NOISE_TREND_RE.test(x.term) || /\bvs?\b|ضد /.test(x.term))) out.push('fixture');
  for (const [l, t] of Object.entries(T)) {
    for (const i of textIssues(t, l)) out.push(`${i}:${l}`);
    if (l !== 'ar' && count(t) < count(T.ar) * MIN.ratio) out.push(`cut:${l}`);
  }
  for (const l of ['en', 'fr']) if (!T[l]) out.push(`missing:${l}`);
  return out;
}

/** Only today's news goes out: the newest source is at most 48 h old, at least two are from the last 3 days, and none is old. */
export function freshnessIssues(x, now = Date.now()) {
  const ages = (x?.sources || []).map((s) => (now - new Date(s?.date || NaN)) / 864e5).filter((n) => Number.isFinite(n));
  return ages.some((n) => n <= 2) && ages.filter((n) => n <= 3).length >= 2 && !ages.some((n) => n > 5) ? [] : ['stale-news'];
}

/** The last checks before a story goes online by itself: fresh news, and a verified picture used nowhere else. */
export const publishIssues = (x, { stories } = {}) => [...freshnessIssues(x), ...photoIssues(x, stories)];

/**
 * Mandatory quality gate before automatic publishing:
 * 1. Originality (no copy from source texts)
 * 2. No duplication with existing site articles
 * 3. Reliable sources (>= 3 independent valid URLs + >= 3 attributions + fresh dates)
 * 4. Reader value (word count, structured headings, summary, key_points)
 * 5. Language, title, description & EN/FR translation integrity
 * 6. AdSense policy compliance
 */
export function evaluateQualityGate(x, { sourceTexts = [], existing = null, translationsDir = TR } = {}) {
  const issues = [...issuesOf(x, { translationsDir })];
  const title = String(typeof x?.title === 'string' ? x.title : x?.title?.ar || '').trim();
  const desc = String(typeof x?.description === 'string' ? x.description : x?.description?.ar || x?.summary || '').trim();
  const body = String(typeof x?.body === 'string' ? x.body : x?.body?.ar || '').trim();
  const words = count(body);
  const headings = (body.match(/^#{2,3}\s/gm) || []).length;
  const named = (body.match(NAMED) || []).length;
  const publishers = publishersOf(x);
  const validUrls = (x?.sources || []).filter((s) => safeUrl(s?.url)).length;

  if (title.length < MIN.titleMin || title.length > MIN.titleMax) issues.push('bad-title');
  if (desc.length < MIN.descChars) issues.push('short-description');
  if (validUrls < MIN.publishers) issues.push('missing-source-urls');
  if (!x?.term && (!Array.isArray(x?.key_points) || x.key_points.length < MIN.keyPoints)) issues.push('few-key-points');

  const copyRes = sourceCopyCheck(body, sourceTexts);
  if (copyRes.copied) issues.push(`source-copy:${copyRes.maxRatio}`);

  // Anti-duplicate against other site articles AND trend articles
  const others = (existing || listArticles()).filter((a) => a.slug !== x.slug);
  const taDir = path.join(DATA, 'trend-articles');
  const otherTrends = !existing && fs.existsSync(taDir)
    ? fs.readdirSync(taDir).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(taDir, f), null))
        .filter((t) => t?.slug && t.slug !== x.slug && t.body?.ar)
        .map((t) => ({ slug: t.slug, title: t.title?.ar || t.term, topic: t.term, sources: t.sources || [], date: t.date, body: t.body.ar }))
    : [];
  const allOthers = [...others, ...otherTrends];
  const dup = findDuplicateArticle({ slug: x.slug, title, topic: x.topic || x.term, sources: x.sources, date: x.date }, allOthers, { maxDays: 14 });
  if (dup) issues.push(`duplicate:${dup.article.slug}`);
  else {
    const pairs = sameText([
      { id: x.slug || 'cand', text: body },
      ...allOthers.slice(0, 160).map((a) => ({ id: a.slug, text: typeof a.body === 'string' ? a.body : a.body?.ar || '' })),
    ], 0.28);
    const hit = pairs.find(([a, b]) => a === (x.slug || 'cand') || b === (x.slug || 'cand'));
    if (hit) issues.push(`same-text:${hit[0] === (x.slug || 'cand') ? hit[1] : hit[0]}`);
  }

  for (const p of adsensePolicyIssues(x)) issues.push(p);

  const uniq = [...new Set(issues)];
  const hardBlock = uniq.some((i) => /^(adsense-policy|duplicate:|same-text:|old-sources|fixture)/.test(i));
  return {
    passed: uniq.length === 0,
    improvable: uniq.length > 0 && !hardBlock,
    score: Math.max(0, 100 - uniq.length * 15),
    issues: uniq,
    metrics: {
      words,
      publishers,
      headings,
      named,
      sourceOverlapMax: copyRes.maxRatio,
      titleLen: title.length,
      descLen: desc.length,
    },
  };
}

export const readGate = (gateFile = GATE) => ({
  gate: 'off',
  autoPublish: { enabled: false, maxPerDay: 5 },
  approved: {},
  held: {},
  ...readJson(gateFile, {}),
});
const g0 = readGate();
/** The address of a story may be offered to search engines. */
export const isOpen = (id, x) => g0.gate !== 'approved' || (Boolean(g0.approved[id]) && !issuesOf(x).length);

export async function sendTelegramNotice(text) {
  if (process.env.NO_TELEGRAM_SEND === '1') return false;
  let token = process.env.TELEGRAM_BOT_TOKEN || process.env.MONITOR_TELEGRAM_TOKEN || '';
  let chatId = process.env.TELEGRAM_CHAT_ID || process.env.MONITOR_TELEGRAM_CHAT || '';
  if (!token || !chatId) {
    const localCfg = readJson(path.join(os.homedir(), '.config', 'telegram-bot', 'config.json'), {});
    token ||= localCfg.token || '';
    chatId ||= localCfg.ownerId || '';
  }
  if (!token || !chatId) return false;
  try {
    const apiBase = process.env.TGBOT_API_BASE || process.env.TELEGRAM_API || 'https://api.telegram.org';
    const r = await fetch(`${apiBase}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Applies the mandatory quality gate for automatic publishing:
 * - If autoPublish.enabled && gate passed && today's auto-gate count < maxPerDay: approves + logs + notifies.
 * - Otherwise keeps it as draft (`held` / not approved -> noindex).
 */
export async function autoPublishGate(article, {
  sourceTexts = [],
  existing = null,
  gateFile = GATE,
  logFile = AUTO_LOG,
  translationsDir = TR,
  siteUrl = '',
} = {}) {
  const g = readGate(gateFile);
  g.approved ||= {};
  g.held ||= {};
  const id = `articles/${article.slug}/`;
  const evalRes = evaluateQualityGate(article, { sourceTexts, existing, translationsDir });
  const day = today();
  if (!g.approved[id]) {
    const last = publishIssues(article, { stories: existing || undefined });
    if (last.length) Object.assign(evalRes, { passed: false, improvable: false, issues: [...evalRes.issues, ...last], score: Math.max(0, evalRes.score - 15 * last.length) });
  }

  if (!evalRes.passed) {
    delete g.approved[id];
    g.held[id] = `auto-gate: ${evalRes.issues.join(', ')}`;
    writeJson(gateFile, g);
    return { status: 'held', reason: 'quality-failed', id, evaluation: evalRes };
  }

  if (g.gate === 'approved' && g.autoPublish?.enabled !== true) {
    return { status: 'draft', reason: 'autopublish-paused', id, evaluation: evalRes };
  }

  const cap = Number(g.autoPublish?.maxPerDay ?? 0);
  const autoToday = Object.values(g.approved).filter((v) => v && v.at === day && v.by === 'auto-gate').length;
  if (!g.approved[id] && cap > 0 && autoToday >= cap) {
    return { status: 'draft', reason: `daily-cap:${autoToday}/${cap}`, id, evaluation: evalRes };
  }

  const alreadyApproved = Boolean(g.approved[id]);
  g.approved[id] = {
    at: day,
    by: 'auto-gate',
    score: evalRes.score,
    words: evalRes.metrics.words,
    publishers: evalRes.metrics.publishers,
  };
  delete g.held[id];
  writeJson(gateFile, g);

  const cfg = config();
  const base = (siteUrl || (cfg.domain ? `https://${cfg.domain}` : cfg.baseUrl || 'https://rahamtallah.com')).replace(/\/$/, '');
  const url = `${base}/${id}`;
  // the owner asked for no message about published articles: the log keeps the trace, nothing is sent
  const entry = {
    id: `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    articleId: id,
    slug: article.slug,
    title: article.title,
    url,
    at: new Date().toISOString(),
    score: evalRes.score,
    metrics: evalRes.metrics,
  };
  if (!alreadyApproved) {
    const logs = readJson(logFile, []);
    writeJson(logFile, [...(Array.isArray(logs) ? logs : []).filter((x) => x.articleId !== id), entry].slice(-50));
  }
  return { status: 'published', id, url, evaluation: evalRes, entry };
}

export function setAutoPublish(enabled, gateFile = GATE) {
  const g = readGate(gateFile);
  g.autoPublish = { ...(g.autoPublish || { maxPerDay: 0 }), enabled: Boolean(enabled) };
  writeJson(gateFile, g);
  return g.autoPublish;
}

export function holdArticle(idOrSlug, reason = 'owner-undo', gateFile = GATE) {
  const g = readGate(gateFile);
  g.approved ||= {};
  g.held ||= {};
  let id = String(idOrSlug || '').trim();
  if (!id.endsWith('/')) id += '/';
  if (!id.startsWith('articles/') && !id.startsWith('trends/')) id = `articles/${id}`;
  const existed = Boolean(g.approved[id]);
  delete g.approved[id];
  g.held[id] = reason;
  writeJson(gateFile, g);
  return { id, existed, held: true };
}

/** Removes an unpublished weak draft so weak/noindex pages never accumulate on the site. */
export function discardWeakDraft(slug, { root = ROOT, kind = 'article', translationsDir = TR, gateFile = GATE } = {}) {
  if (!slug) return false;
  const id = `${kind === 'trend' ? 'trends' : 'articles'}/${slug}/`;
  const file = kind === 'trend'
    ? path.join(root, 'data', 'trend-articles', `${slug}.json`)
    : path.join(root, 'content', 'articles', `${slug}.json`);
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  const trSlug = path.join(translationsDir, slug);
  if (kind === 'article' && fs.existsSync(trSlug)) fs.rmSync(trSlug, { recursive: true, force: true });
  const g = readGate(gateFile);
  let changed = false;
  if (g.approved?.[id]) { delete g.approved[id]; changed = true; }
  if (g.held?.[id]) { delete g.held[id]; changed = true; }
  if (changed) writeJson(gateFile, g);
  return true;
}

/** All live stories with their class: strong (passes everything), improvable (complete but with defects or a double), weak. */
export function audit() {
  const dir = path.join(DATA, 'trend-articles');
  const arts = listArticles(), trends = (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(dir, f), null)) : []).filter((a) => a?.slug && a.body?.ar && a.title?.ar);
  const E = entries(arts, trends), twin = twins(E), all = E.filter((e) => !twin.has(e.id));
  const doubles = new Map();
  for (const [a, b, n] of sameText(all.map((e) => ({ id: e.id, text: typeof e.x.body === 'string' ? e.x.body : e.x.body.ar })))) for (const [p, q] of [[a, b], [b, a]]) if (!doubles.has(p) || doubles.get(p)[1] < n) doubles.set(p, [q, n]);
  return all.map((e) => {
    const issues = issuesOf(e.x), d = doubles.get(e.id);
    if (d) issues.push(`same-text:${d[0]}`);
    const hard = issues.some((i) => /^(old-sources|not-complete|short|few-publishers|fixture)/.test(i));
    return { id: e.id, title: typeof e.x.title === 'string' ? e.x.title : e.x.title.ar, at: new Date(e.at || 0).toISOString().slice(0, 10), words: e.words, publishers: publishersOf(e.x), class: hard ? 'weak' : issues.length ? 'improvable' : 'strong', issues, open: Boolean(g0.gate === 'approved' ? g0.approved[e.id] && !issuesOf(e.x).length : isReady(e.x)) };
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2), ids = args.filter((a) => /^(articles|trends)\/[^/]+\/$/.test(a));
  if (args.includes('--open') || args.includes('--hold')) {
    const g = readGate(), at = new Date().toISOString().slice(0, 10);
    for (const id of ids) if (args.includes('--open')) { g.approved[id] = { at, by: 'review' }; delete g.held[id]; } else { delete g.approved[id]; g.held[id] ||= 'review'; }
    writeJson(GATE, g); console.log(`${ids.length} changed, ${Object.keys(g.approved).length} open`);
  } else if (args.includes('--gate-check')) {
    const slug = args[args.indexOf('--gate-check') + 1] || '';
    const art = listArticles().find((a) => a.slug === slug);
    if (!art) { console.error(`Not found: ${slug}`); process.exit(1); }
    const res = evaluateQualityGate(art);
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.passed ? 0 : 2);
  } else {
    const all = audit(), n = (k) => all.filter((x) => x.class === k).length;
    if (args.includes('--list')) for (const x of all.filter((y) => y.class === args[args.indexOf('--list') + 1])) console.log(`${x.open ? '●' : '○'} ${x.id} ${x.words}w ${x.issues.join(',')}`);
    else {
      const kind = (p) => Object.fromEntries(['strong', 'improvable', 'weak'].map((k) => [k, all.filter((x) => x.class === k && x.id.startsWith(p)).length]));
      writeJson(path.join(DATA, 'quality-report.json'), { at: new Date().toISOString(), articles: kind('articles/'), trends: kind('trends/'), open: all.filter((x) => x.open).length, stories: all.map(({ id, class: c, issues, open }) => ({ id, class: c, ...(issues.length ? { issues } : {}), ...(open ? { open } : {}) })) });
      console.log(`strong ${n('strong')}, improvable ${n('improvable')}, weak ${n('weak')}; open to search: ${all.filter((x) => x.open).length}`, kind('articles/'), kind('trends/'));
    }
  }
}
