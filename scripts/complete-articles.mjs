// Every article follows the same format, whoever wrote it (newsroom, phone app, assistant):
// summary + 3-5 key points + a valid category + tags. Missing pieces are written by Gemini from the article itself.
// Usage: node scripts/complete-articles.mjs [--max 8]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config, listArticles, extractJson, readJson, writeJson } from './lib.mjs';

const cfg = config();
const keys = String(process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || '').split(',').map((k) => k.trim()).filter(Boolean);
if (!keys.length) { console.log('GEMINI key missing — skipping article completion.'); process.exit(0); }
const args = process.argv.slice(2);
const MAX = Number(args.includes('--max') ? args[args.indexOf('--max') + 1] : 8);
const CATS = ['tech', 'world', 'business', 'science', 'culture', 'sports', 'health', 'sudan', 'guide'];
const models = cfg.geminiModels || ['gemini-flash-latest'];
const dead = new Set(), busy = new Set();

async function gemini(prompt) {
  let last;
  for (const model of models) {
    if (busy.has(model)) continue;
    for (const key of keys) {
      if (dead.has(`${key}|${model}`)) continue;
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
          signal: AbortSignal.timeout(60000),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (r.status === 429 || r.status === 404 || r.status === 403) dead.add(`${key}|${model}`);
          if (r.status >= 500) busy.add(model);
          throw new Error(`${model}: HTTP ${r.status}`);
        }
        return extractJson((j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''));
      } catch (e) {
        last = e;
        if (e.name === 'TimeoutError') busy.add(model);
        if (busy.has(model)) break;
      }
    }
  }
  throw last;
}

let done = 0;
for (const a of listArticles()) {
  if (done >= MAX) break;
  const needs = !a.summary || !(a.key_points || []).length || !CATS.includes(a.category) || !(a.tags || []).length;
  if (!needs) continue;
  try {
    const out = await gemini(`You are the editor of an Arabic news site. From THIS article only (no outside facts), write in Arabic:
- "summary": 2-3 sentences that summarise the whole article for a reader in a hurry (max 320 characters);
- "key_points": 3 to 5 short factual points (each max 160 characters);
- "category": one of ${CATS.join('|')};
- "tags": 3 to 6 short Arabic keywords.
Return JSON only: {"summary":"…","key_points":["…"],"category":"…","tags":["…"]}

TITLE: ${a.title}
DESCRIPTION: ${a.description || ''}
ARTICLE:
${String(a.body).slice(0, 9000)}`);
    const f = path.join(ROOT, 'content', 'articles', a.file);
    const cur = readJson(f, {});
    if (!cur.summary && out.summary) cur.summary = String(out.summary).trim().slice(0, 400);
    if (!(cur.key_points || []).length && Array.isArray(out.key_points)) cur.key_points = out.key_points.map((k) => String(k).trim()).filter(Boolean).slice(0, 5);
    if (!CATS.includes(cur.category) && CATS.includes(out.category)) cur.category = out.category;
    if (!(cur.tags || []).length && Array.isArray(out.tags)) cur.tags = out.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 6);
    writeJson(f, cur);
    done++;
    console.log(`✓ completed ${a.slug}`);
  } catch (e) { console.log(`✗ ${a.slug}: ${e.message}`); }
}
console.log(`articles completed: ${done}`);
