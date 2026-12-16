// Translates every article into config.translateLangs with Gemini, once per language.
// Output: content/translations/<slug>/<lang>.json  {title, description, body}
// Usage: node scripts/translate-articles.mjs [--max 24]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config, listArticles, extractJson, readJson, writeJson } from './lib.mjs';

const cfg = config();
const key = process.env.GEMINI_API_KEY;
if (!key) { console.log('GEMINI_API_KEY missing — skipping translations.'); process.exit(0); }
const args = process.argv.slice(2);
const MAX = Number(args.includes('--max') ? args[args.indexOf('--max') + 1] : 24);
const LANGS = cfg.translateLangs || [];
const NAMES = Object.fromEntries((cfg.languages || []).map((l) => [l.code, l.en]));
const DIR = path.join(ROOT, 'content', 'translations');
const models = cfg.geminiModels || ['gemini-3.5-flash', 'gemini-flash-latest'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gemini(prompt) {
  let last;
  for (const model of models) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
        signal: AbortSignal.timeout(150000),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(`${model}: HTTP ${r.status} ${(j.error?.message || '').slice(0, 120)}`);
      return extractJson((j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''));
    } catch (e) { last = e; }
  }
  throw last;
}

let done = 0, failed = 0;
// language first: every story gets English and French (full site languages) before the other languages
const ONLY = args.includes('--only') ? String(args[args.indexOf('--only') + 1] || '').split(',').filter(Boolean) : null;
const PRIORITY = ['en', 'fr', ...LANGS.filter((l) => l !== 'en' && l !== 'fr')].filter((l) => !ONLY || ONLY.includes(l));
const list = listArticles().slice(0, 40);
outer: for (const lang of PRIORITY) {
  for (const a of list) {
    if (done >= MAX) break outer;
    const file = path.join(DIR, a.slug, `${lang}.json`);
    if (fs.existsSync(file)) continue;
    const prompt = `Translate this Arabic news article into ${NAMES[lang] || lang} (${lang}).
Keep the Markdown structure exactly (## headings, lists, **bold**, links with their URLs unchanged). Keep product and brand names as they are.
Write natural, fluent ${NAMES[lang] || lang} for a general audience; do not add or remove information.
Return JSON only: {"title":"...","description":"...","summary":"...","key_points":["..."],"body_markdown":"..."}

TITLE: ${a.title}
DESCRIPTION: ${a.description}
SUMMARY: ${a.summary || a.description}
KEY POINTS (translate each, same order): ${JSON.stringify(a.key_points || [])}
BODY:
${a.body}`;
    try {
      const t = await gemini(prompt);
      const body = String(t.body_markdown || t.body || '').trim();
      if (!t.title || body.length < a.body.length * 0.35) throw new Error('translation too short');
      writeJson(file, { lang, title: String(t.title).trim(), description: String(t.description || '').trim(), summary: String(t.summary || '').trim(), key_points: (Array.isArray(t.key_points) ? t.key_points : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 8), body, translatedAt: new Date().toISOString() });
      done++;
      console.log(`✓ ${a.slug} → ${lang}`);
    } catch (e) {
      failed++;
      console.log(`✗ ${a.slug} → ${lang}: ${e.message}`);
      if (/429|quota/i.test(e.message)) break outer;
    }
    await sleep(4000);
  }
}
console.log(`translations: ${done} new, ${failed} failed`);
