// What may be offered to search engines and ads. Zero dependencies, no AI, never writes or completes a text.
//   node scripts/quality.mjs                 summary (strong / improvable / weak) + data/quality-report.json
//   node scripts/quality.mjs --list strong   the stories of one class, one per line
//   node scripts/quality.mjs --open <id>…    a reviewed story becomes visible to search engines
//   node scripts/quality.mjs --hold <id>…    back to noindex (nothing is deleted, the page stays readable)
// data/quality.json: { "gate": "approved", "approved": { "articles/<slug>/": { at, by } }, "held": { "<id>": "why" } }
//   gate "approved": a story is noindex until it passes this check AND is approved; "off": as before (isReady only).
//   by "auto-check": opened when the gate was set up, on the automatic check only (nobody read them all); later ones are
//   approved by the owner (/site approve in Telegram, see scripts/site-monitor.mjs) or with --open.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, DATA, readJson, writeJson, listArticles, isReady, isWithdrawn, publishersOf, NOISE_TREND_RE } from './lib.mjs';
import { entries, twins } from './similar.mjs';

export const GATE = path.join(DATA, 'quality.json');
export const MIN = { words: 450, publishers: 3, headings: 3, named: 3, ratio: 0.55 };
const TR = path.join(ROOT, 'content', 'translations');
const count = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const plain = (s) => String(s || '').replace(/`[^`]*`/g, ' ').replace(/https?:\/\/\S+/g, ' ');
const OTHER = /[\u0370-\u03FF\u0400-\u04FF\u0530-\u058F\u0590-\u05FF\u0900-\u0DFF\u0E00-\u0E7F\u10A0-\u10FF\u1200-\u137F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;   // an alphabet that belongs to none of our three languages
const NAMED = /بحسب|وفق|وفقا|نقل(?:ت|ا|ه)?\s|أفاد|ذكر(?:ت)?\s|أوضح|أشار|صرّ?ح|according to|\bsaid\b|reported|selon|a déclaré|a indiqué/gi;

/** Defects of a text in one language (what a reader would call broken). */
export function textIssues(text, lang) {
  const t = plain(text), out = [];
  if (OTHER.test(t)) out.push('foreign-letters');
  if (lang === 'ar') { if (/[ء-ي][a-zA-Z]{2,}|[a-zA-Z]{2,}[ء-ي]/.test(t.replace(/(?<![ء-ي])[وفبلك]{0,2}(?:ال(?:ـ)?)?(?=[A-Za-z])/g, ' '))) out.push('mixed-words'); }
  else if (/[ء-ي]{2,}/.test(t)) out.push('arabic-left');
  if (/\b(undefined|null|lorem ipsum|as an ai|language model, i)\b/i.test(t) && /undefined|lorem|as an ai/i.test(t)) out.push('leftover');
  return out;
}
const shingles = (text, n = 6) => { const w = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean), s = new Set(); for (let i = 0; i + n <= w.length; i++) s.add(w.slice(i, i + n).join(' ')); return s; };
/** Pairs of texts that share a large part of their sentences: [[id, id, share]] (same language only). */
export function sameText(list, min = 0.3) {
  const sets = list.map((x) => [x.id, shingles(x.text)]).filter(([, s]) => s.size > 20), where = new Map(), out = [];
  sets.forEach(([, s], i) => { for (const k of s) { const l = where.get(k); if (l) l.push(i); else where.set(k, [i]); } });
  const hits = new Map();
  for (const l of where.values()) if (l.length > 1 && l.length < 40) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { const k = l[i] * 1e5 + l[j]; hits.set(k, (hits.get(k) || 0) + 1); }
  for (const [k, n] of hits) { const [a, b] = [sets[Math.floor(k / 1e5)], sets[k % 1e5]], share = n / Math.min(a[1].size, b[1].size); if (share >= min) out.push([a[0], b[0], +share.toFixed(2)]); }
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
export function issuesOf(x) {
  const out = [], T = textsOf(x), body = typeof x.body === 'string' ? x.body : x.body?.ar || '', words = count(body);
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

export const readGate = () => ({ gate: 'off', approved: {}, held: {}, ...readJson(GATE, {}) });
const g0 = readGate();
/** The address of a story may be offered to search engines. */
export const isOpen = (id, x) => g0.gate !== 'approved' || (Boolean(g0.approved[id]) && !issuesOf(x).length);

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
