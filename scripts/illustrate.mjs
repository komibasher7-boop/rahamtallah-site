// AI cover image for an article, faithful to its exact content, saved as a light high-quality WebP.
// 1. Gemini reads the article (title, summary, key points, body) and writes a precise English scene prompt.
// 2. Image: Gemini → Cloudflare FLUX → Hugging Face FLUX → Pollinations (key) → free Pollinations (optional keys:
//    GEMINI_API_KEY(S), CF_ACCOUNT_ID + CF_API_TOKEN, HF_TOKEN, POLLINATIONS_KEY).
// 3. cwebp: always 1280 px wide (Google Discover needs ≥1200), 16:9, quality tuned to stay light (~80–200 KB).
// Usage:
//   node scripts/illustrate.mjs --slug <slug> [--force] [--hint "extra wish"] [--prompt "ready scene"]   one article
//   node scripts/illustrate.mjs --missing [--max 4]                            every article without an image
//   (GEMINI_API_KEY or GEMINI_API_KEYS=a,b,c; without keys only the free fallback is used)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROOT, config, readJson, writeJson, listArticles, extractJson, hash, stripHtml, clip } from './lib.mjs';

const cfg = config();
const KEYS = () => [...new Set([...(process.env.GEMINI_API_KEYS || '').split(','), process.env.GEMINI_API_KEY || ''].map((k) => k.trim()).filter(Boolean))];
const TEXT_MODELS = cfg.geminiModels || ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite'];
const IMAGE_MODELS = cfg.imageModels || ['gemini-3.1-flash-image', 'gemini-2.5-flash-image'];
const STORIES = path.join(ROOT, 'assets', 'stories');
const dead = new Set();
const say = (...a) => console.log(...a);

export const STYLE = 'Photorealistic high-end editorial news photograph, natural cinematic light, sharp focus, rich true-to-life colors, professional composition, 16:9 landscape. No text, no letters, no captions, no logos, no watermarks, no recognizable real person (people only as anonymous figures, from behind, silhouettes or far away).';

async function geminiText(prompt) {
  for (const model of TEXT_MODELS) for (const key of KEYS()) {
    if (dead.has(`${key}|${model}`)) continue;
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
        signal: AbortSignal.timeout(60000),
      });
      if (r.status === 404 || r.status === 400 || r.status === 403) { dead.add(`${key}|${model}`); continue; }
      if (!r.ok) continue;
      const t = ((await r.json()).candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      if (t.trim()) return t;
    } catch {}
  }
  throw new Error('no text model available');
}

/** Precise English scene prompt describing exactly what the article is about. */
export async function scenePrompt(a, hint = '') {
  const body = clip(stripHtml(String(a.body || '')).replace(/\s+/g, ' '), 3000);
  const points = (a.key_points || []).slice(0, 5).join(' | ');
  try {
    const out = extractJson(await geminiText(`You write prompts for an image generator. Read this news article and describe ONE photograph that shows EXACTLY what the article is about: the real subject, the specific place (country, city, landmark, landscape), the exact objects or technology (correct type of rocket, phone, stadium, weapon system, building, crop…), the action or event, the time of day and the mood. Be concrete and faithful; nothing generic or symbolic unless the topic is abstract. Never include readable text, logos or the face of a real, recognizable person (show people only as anonymous figures, from behind or far away).
${hint ? `The owner also asks: ${hint}\n` : ''}
Title: ${a.title}
Category: ${a.category || ''}
Summary: ${a.summary || a.description || ''}
Key points: ${points}
Article: ${body}

The FIRST sentence (max 20 words) must name the main subject and action plainly, exactly as the article is about it (e.g. "Close-up of a hand crushing a cigarette in an ashtray." / "SpaceX Starship rocket lifting off from its launch tower at dusk."); then add the place, details, light and mood. 45-80 words total.
Return JSON only: {"prompt":"one English paragraph, main subject first"}`));
    const p = String(out.prompt || '').trim();
    if (p.length > 30) return clip(p, 900);
  } catch (e) { say(`  · prompt: ${e.message}`); }
  return clip(`${hint ? hint + '. ' : ''}${a.image_prompt || a.topic || a.title}`, 900);
}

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

function toWebp(buf, out, cropBottom = 0) {
  const tmp = `${out}.tmp`;
  fs.writeFileSync(tmp, buf);
  try {
    const d = dims(buf);
    const crop = d && cropBottom ? ['-crop', '0', '0', String(d[0]), String(Math.floor(d[1] * (1 - cropBottom)))] : [];
    for (const q of ['82', '72', '62']) {   // stay light: retry with a lower quality while over 220 KB
      execFileSync('cwebp', ['-quiet', '-q', q, '-m', '6', '-sharp_yuv', ...crop, '-resize', '1280', '0', tmp, '-o', out]);
      if (fs.statSync(out).size <= 220 * 1024) break;
    }
    fs.rmSync(tmp, { force: true });
    return fs.statSync(out).size > 4000;
  } catch (e) { fs.rmSync(tmp, { force: true }); fs.rmSync(out, { force: true }); say(`  · webp: ${e.message.split('\n')[0]}`); return false; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = (k) => String(process.env[k] || '').trim();

/** Image engines in order of quality; each returns a Buffer (PNG/JPEG) or null. Keys are optional. */
const ENGINES = [
  {
    // Nano Banana through the phone's rb27 bridge (agy, included in the owner's Pro plan): best quality, ≥1344 px
    name: 'nano-banana', ready: () => Boolean(env('RB27_URL')),
    async run(full) {
      const r = await fetch(`${env('RB27_URL').replace(/\/$/, '')}/api/image`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Site-Token': env('RB27_TOKEN') },
        body: JSON.stringify({ prompt: full.slice(0, 2500) }), signal: AbortSignal.timeout(330000),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.image) { say(`  · nano-banana: ${j.error || `HTTP ${r.status}`}`); return null; }
      return Buffer.from(j.image, 'base64');
    },
  },
  {
    name: 'gemini', ready: () => KEYS().length > 0,
    async run(full) {
      for (const model of IMAGE_MODELS) for (const key of KEYS()) {
        if (dead.has(`${key}|${model}`)) continue;
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ contents: [{ parts: [{ text: full }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9' } } }),
            signal: AbortSignal.timeout(120000),
          });
          if (!r.ok) { dead.add(`${key}|${model}`); continue; }
          const part = ((await r.json()).candidates?.[0]?.content?.parts || []).find((p) => p.inlineData);
          if (part) return Buffer.from(part.inlineData.data, 'base64');
        } catch {}
      }
      say('  · gemini: no image quota on these keys');
      return null;
    },
  },
  {
    // Cloudflare Workers AI — FLUX.1 schnell, free daily allowance (CF_ACCOUNT_ID + CF_API_TOKEN)
    name: 'cloudflare', ready: () => env('CF_ACCOUNT_ID') && env('CF_API_TOKEN'),
    async run(full) {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env('CF_ACCOUNT_ID')}/ai/run/@cf/black-forest-labs/flux-1-schnell`, {
        method: 'POST', headers: { Authorization: `Bearer ${env('CF_API_TOKEN')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: full.slice(0, 2000), steps: 8 }), signal: AbortSignal.timeout(120000),
      });
      if (!r.ok) { say(`  · cloudflare: HTTP ${r.status}`); return null; }
      const j = await r.json();
      return j?.result?.image ? Buffer.from(j.result.image, 'base64') : null;
    },
  },
  {
    // Hugging Face inference — FLUX.1 schnell (HF_TOKEN)
    name: 'huggingface', ready: () => env('HF_TOKEN'),
    async run(full) {
      const r = await fetch('https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell', {
        method: 'POST', headers: { Authorization: `Bearer ${env('HF_TOKEN')}`, 'Content-Type': 'application/json', Accept: 'image/png' },
        body: JSON.stringify({ inputs: full.slice(0, 2000), parameters: { width: 1280, height: 720 } }), signal: AbortSignal.timeout(150000),
      });
      if (!r.ok || !/image/.test(r.headers.get('content-type') || '')) { say(`  · huggingface: HTTP ${r.status}`); return null; }
      return Buffer.from(await r.arrayBuffer());
    },
  },
  {
    // Pollinations with an account key (better models, no queue) — POLLINATIONS_KEY
    name: 'pollinations-key', ready: () => env('POLLINATIONS_KEY'),
    async run(full, name) {
      const u = `https://gen.pollinations.ai/image/${encodeURIComponent(full.slice(0, 1500))}?model=flux&width=1280&height=720&nologo=true&seed=${parseInt(hash(name, 6), 16)}`;
      const r = await fetch(u, { headers: { Authorization: `Bearer ${env('POLLINATIONS_KEY')}` }, signal: AbortSignal.timeout(180000) });
      if (!r.ok || !/image/.test(r.headers.get('content-type') || '')) { say(`  · pollinations: HTTP ${r.status}`); return null; }
      return Buffer.from(await r.arrayBuffer());
    },
  },
];

/** Free last resort (lower quality, shared queue, corner mark cropped away). */
async function freeImage(prompt, name) {
  const short = `${prompt.split(/(?<=\.)\s/).slice(0, 2).join(' ').slice(0, 330)}, photorealistic news photo, sharp, detailed, no text`;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(`https://image.pollinations.ai/prompt/${encodeURIComponent(short)}?width=1280&height=768&nologo=true&enhance=false&model=flux&seed=${parseInt(hash(name + attempt, 6), 16)}`, { signal: AbortSignal.timeout(180000) });
      if ([402, 429, 503].includes(r.status)) {
        const t = await r.text();
        const wait = Math.min(90, Number((t.match(/after (\d+)s/) || [])[1]) || 45) + 3;
        say(`  · free image service busy, waiting ${wait}s…`);
        await sleep(wait * 1000);
        continue;
      }
      if (r.ok && /image/.test(r.headers.get('content-type') || '')) return Buffer.from(await r.arrayBuffer());
      say(`  · free image: HTTP ${r.status}`);
      return null;
    } catch (e) { say(`  · free image: ${e.message}`); return null; }
  }
  return null;
}

/** Renders the prompt to assets/stories/<name>.webp; returns the repo path or ''. */
export async function renderImage(prompt, name) {
  fs.mkdirSync(STORIES, { recursive: true });
  const out = path.join(STORIES, `${name}.webp`);
  const full = `${prompt}\n\nStyle: ${STYLE}`;
  for (const e of ENGINES.filter((x) => x.ready())) {
    try { const buf = await e.run(full, name); if (buf && toWebp(buf, out)) { say(`  ✓ image (${e.name})`); return `assets/stories/${name}.webp`; } }
    catch (err) { say(`  · ${e.name}: ${err.message}`); }
  }
  const buf = await freeImage(prompt, name);
  if (buf && toWebp(buf, out, 0.07)) { say('  ✓ image (free service)'); return `assets/stories/${name}.webp`; }
  return '';
}

/**
 * Makes the cover of one article and saves it into the article file.
 * Returns {image, changed:[repo paths]} — image '' when every engine failed.
 */
export async function illustrate(slug, { force = false, hint = '', prompt: given = '' } = {}) {
  const file = path.join(ROOT, 'content', 'articles', `${slug}.json`);
  const a = readJson(file, null);
  if (!a || !a.title) throw new Error(`article not found: ${slug}`);
  const old = String(a.image || '');
  const hasOld = old && (/^https?:/.test(old) || fs.existsSync(path.join(ROOT, old)));
  if (hasOld && !force) return { image: old, changed: [] };
  say(`Illustrating ${slug}…`);
  const prompt = given && given.length > 30 ? clip(given, 900) : await scenePrompt(a, hint);
  // a new file name when replacing, so browsers and the CDN show the new picture at once
  const name = hasOld || fs.existsSync(path.join(STORIES, `${slug}.webp`)) ? `${slug}-${hash(prompt + Date.now(), 4)}` : slug;
  const image = await renderImage(prompt, name);
  if (!image) return { image: '', changed: [] };
  const changed = [image, `content/articles/${slug}.json`];
  if (old.startsWith('assets/stories/') && old !== image && fs.existsSync(path.join(ROOT, old))) { fs.rmSync(path.join(ROOT, old)); changed.push(old); }
  writeJson(file, { ...readJson(file, a), image, image_prompt: clip(prompt, 900), image_ai: true });
  return { image, changed };
}

// ---------- CLI ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : '');
  const changed = new Set();
  let failed = 0;
  if (val('--slug')) {
    const r = await illustrate(val('--slug'), { force: args.includes('--force'), hint: val('--hint'), prompt: val('--prompt') });
    r.changed.forEach((c) => changed.add(c)); if (!r.image) failed++;
  } else if (args.includes('--missing')) {
    const max = Number(val('--max')) || 6;
    const todo = listArticles().filter((a) => !a.image || (!/^https?:/.test(a.image) && !fs.existsSync(path.join(ROOT, a.image)))).slice(0, max);
    if (!todo.length) say('Every article already has an image.');
    for (const a of todo) { try { const r = await illustrate(a.slug.replace(/\.json$/, '') || a.file.replace(/\.json$/, ''), { force: true }); r.changed.forEach((c) => changed.add(c)); if (!r.image) failed++; } catch (e) { failed++; say(`  · ${a.slug}: ${e.message}`); } }
  } else { say('Usage: illustrate.mjs --slug <slug> [--force] [--hint "…"] | --missing [--max N]'); process.exit(2); }
  // last line = machine-readable result for the phone bridge
  console.log(`RESULT ${JSON.stringify({ changed: [...changed], failed })}`);
  process.exit(failed && !changed.size ? 1 : 0);
}
