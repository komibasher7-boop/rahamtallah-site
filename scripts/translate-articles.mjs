// Translates every story: English and French first (site languages), then the languages of its audience
// (audienceLangs: countries where it trends, its sources, its kind). Trend articles too.
// Output: content/translations/<slug>/<lang>.json, and title/description/key_points/body[lang] inside data/trend-articles/<slug>.json
// Usage: node scripts/translate-articles.mjs [--max 24]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, config, listArticles, extractJson, readJson, writeJson, audienceLangs, modelsFor } from './lib.mjs';
import { textIssues } from './quality.mjs';

const cfg = config();
const KEYS = [...new Set([...(process.env.GEMINI_API_KEYS || '').split(','), process.env.GEMINI_API_KEY || ''].map((k) => k.trim()).filter(Boolean))];
if (!KEYS.length && process.env.RB27_URL) KEYS.push('rb27');
if (!KEYS.length) { console.log('GEMINI_API_KEY missing — skipping translations.'); process.exit(0); }
const args = process.argv.slice(2);
const MAX = Number(args.includes('--max') ? args[args.indexOf('--max') + 1] : 24);
const LANGS = cfg.translateLangs || [];
const NAMES = Object.fromEntries((cfg.languages || []).map((l) => [l.code, l.en]));
const DIR = path.join(ROOT, 'content', 'translations');
const real = KEYS.filter((k) => k !== 'rb27'), models = [...(real.length ? modelsFor('light', cfg) : []), ...(process.env.RB27_URL ? ['rb27'] : [])];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dead = new Set(), busy = new Set();

async function gemini(prompt) {
  let last = new Error('no model available');
  for (const model of models) {
    const direct = model !== 'rb27';   // on the phone the bridge's own chain comes last
    if (direct && busy.has(model)) continue;
    for (const key of direct ? real : [KEYS[0]]) {
      if (dead.has(`${key}|${model}`)) continue;
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${direct ? model : modelsFor('light', cfg)[0]}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, ...(direct ? { 'x-direct': '1' } : {}) },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
          signal: AbortSignal.timeout(direct ? 60000 : 180000),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (r.status === 429 || r.status === 404 || r.status === 403) dead.add(`${key}|${model}`);
          if (direct && r.status >= 500) { busy.add(model); throw new Error(`${model}: HTTP ${r.status}`); }
          throw new Error(`${model}: HTTP ${r.status} ${(j.error?.message || '').slice(0, 120)}`);
        }
        return extractJson((j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''));
      } catch (e) {
        last = e;
        if (direct && (e.name === 'TimeoutError' || busy.has(model))) { busy.add(model); break; }
      }
    }
  }
  throw last;
}

let done = 0, failed = 0;
const ONLY = args.includes('--only') ? String(args[args.indexOf('--only') + 1] || '').split(',').filter(Boolean) : null;
const want = (l) => (!ONLY || ONLY.includes(l)) && (cfg.autoPublish?.extraTranslations !== false || ['ar', 'en', 'fr'].includes(l));   // other languages: paused, those pages are never in search
const list = listArticles().slice(0, 40);
const TA = path.join(DATA, 'trend-articles');
const trends = (fs.existsSync(TA) ? fs.readdirSync(TA).filter((f) => f.endsWith('.json')).map((f) => ({ file: path.join(TA, f), ...readJson(path.join(TA, f), {}) })) : [])
  .filter((t) => t.slug && t.body?.ar).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30);
const tasks = [];
for (const lang of ['en', 'fr']) if (want(lang)) for (const a of list) tasks.push({ kind: 'a', a, lang });
for (const a of list) for (const lang of audienceLangs(a)) if (want(lang)) tasks.push({ kind: 'a', a, lang });
for (const t of trends) for (const lang of audienceLangs(t)) if (want(lang)) tasks.push({ kind: 't', t, lang });

const SLUG = args.includes('--slug') ? args[args.indexOf('--slug') + 1] : '';   // only this story
if (args.includes('--trends-only') || SLUG) tasks.splice(0, tasks.length, ...tasks.filter((t) => (SLUG ? (t.a || t.t).slug === SLUG : t.kind === 't')));

for (const task of tasks) {
  if (done >= MAX) break;
  const { lang } = task, name = NAMES[lang] || lang;
  let src, file;
  if (task.kind === 'a') {
    file = path.join(DIR, task.a.slug, `${lang}.json`);
    if (fs.existsSync(file)) continue;
    const a = task.a;
    src = { from: 'Arabic', title: a.title, description: a.description, summary: a.summary || a.description, key_points: a.key_points || [], body: a.body };
  } else {
    const t = readJson(task.t.file, {});
    if (t.body?.[lang]) continue;
    const s0 = t.body?.en ? 'en' : 'ar';
    src = { from: s0 === 'en' ? 'English' : 'Arabic', title: t.title?.[s0], description: t.description?.[s0] || '', summary: t.description?.[s0] || '', key_points: t.key_points?.[s0] || [], body: t.body[s0] };
  }
  const prompt = `Translate this ${src.from} news article into ${name} (${lang}).
Keep the Markdown structure exactly (## headings, lists, **bold**, links with their URLs unchanged). Keep product and brand names as they are.
Write natural, fluent ${name} for a general audience of that language; do not add or remove information.
Return JSON only: {"title":"...","description":"...","summary":"...","key_points":["..."],"body_markdown":"..."}

TITLE: ${src.title}
DESCRIPTION: ${src.description}
SUMMARY: ${src.summary}
KEY POINTS (translate each, same order): ${JSON.stringify(src.key_points)}
BODY:
${src.body}`;
  try {
    const t = await gemini(prompt);
    const body = String(t.body_markdown || t.body || '').trim();
    if (!t.title || body.length < String(src.body).length * 0.35) throw new Error('translation too short');
    const defects = textIssues(`${t.title}\n${t.description || ''}\n${body}`, lang);
    if (defects.length) throw new Error(`translation quality issue (${defects.join(', ')})`);
    const kp = (Array.isArray(t.key_points) ? t.key_points : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 8);
    if (task.kind === 'a') {
      writeJson(file, { lang, title: String(t.title).trim(), description: String(t.description || '').trim(), summary: String(t.summary || '').trim(), key_points: kp, body, translatedAt: new Date().toISOString() });
      console.log(`✓ ${task.a.slug} → ${lang}`);
    } else {
      const cur = readJson(task.t.file, {});
      for (const [k, v] of [['title', String(t.title).trim()], ['description', String(t.description || '').trim()], ['key_points', kp], ['body', body]]) cur[k] = { ...(cur[k] || {}), [lang]: v };
      writeJson(task.t.file, cur);
      console.log(`✓ trend ${cur.slug} → ${lang}`);
    }
    done++;
  } catch (e) {
    failed++;
    console.log(`✗ ${task.kind === 'a' ? task.a.slug : task.t.slug} → ${lang}: ${e.message}`);
    if (/429|quota/i.test(e.message)) break;
  }
  await sleep(process.env.RB27_URL ? 500 : 4000);
}
console.log(`translations: ${done} new, ${failed} failed`);
