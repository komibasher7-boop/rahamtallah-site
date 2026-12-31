// Checks the picture of every published story against the permanent rule (scripts/news-photo.mjs):
// keeps or replaces it with a picture confirmed by sight, otherwise removes it (the story shows its title card).
// Usage: node scripts/review-photos.mjs [--minutes 60] [--slug <slug>] [--again]   (GEMINI_API_KEY or GEMINI_API_KEYS)
// Progress and results: data/photo-review.json (run again to continue where it stopped).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, ARTICLES, readJson, writeJson } from './lib.mjs';
import { sourcePhoto, everyStory, usedBy, permissionReport } from './news-photo.mjs';
import { prune } from './photos.mjs';

const args = process.argv.slice(2);
const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : '');
const LOG = path.join(DATA, 'photo-review.json');
const log = readJson(LOG, {});
const end = Date.now() + (Number(val('--minutes')) || 60) * 60000;
const files = [ARTICLES, path.join(DATA, 'trend-articles')].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)) : []));
const todo = files.map((f) => ({ f, a: readJson(f, {}), slug: path.basename(f, '.json') }))
  .filter((x) => x.a.title && (val('--slug') ? x.slug === val('--slug') : args.includes('--again') || !log[x.slug] || (x.a.image && !(x.a.photos || [])[0]?.confirmed)))
  // news first, newest first
  .sort((x, y) => Number(x.f.includes('trend-articles')) - Number(y.f.includes('trend-articles')) || String(y.a.published || y.a.date).localeCompare(String(x.a.published || x.a.date)));

let failures = 0;
async function one(item) {
  const { f, a, slug } = item;
  const before = a.image || '';
  let photo;
  try { photo = await sourcePhoto(a, { current: [...(a.photos || []), ...(a.archive ? [a.archive] : [])], say: (m) => console.log(slug, m.trim()) }); failures = 0; }
  catch (e) {   // nobody could look: nothing is changed, retry after cooldown
    console.log(`${slug} ✗ ${e.message.split('\n')[0]}`); failures++;
    item.tries = (item.tries || 0) + 1;
    if (item.tries < 3) queue.push(item);
    await new Promise((r) => setTimeout(r, 20000)); return;
  }
  const cur = readJson(f, a);
  if (photo && usedBy(photo, slug, everyStory())) photo = null;   // another worker may have just taken it
  delete cur.archive; delete cur.image_ai; delete cur.image_prompt;
  if (photo) { cur.photos = [photo]; cur.image = photo.wide; } else { delete cur.photos; cur.image = ''; }
  cur.photo_checked = new Date().toISOString();
  writeJson(f, cur);
  log[slug] = { at: cur.photo_checked, result: !photo ? 'title-card' : photo.wide === before ? 'kept' : 'replaced', ...(photo ? { picture: photo.publisher || photo.author, needs_permission: Boolean(photo.needs_permission) } : {}) };
  writeJson(LOG, Object.assign(readJson(LOG, {}), { [slug]: log[slug] }));
  console.log(`${slug} → ${log[slug].result}`);
}
const queue = [...todo];
await Promise.all(Array.from({ length: Number(val('--parallel')) || 4 }, async () => {
  for (let x; Date.now() < end && failures < 12 && (x = queue.shift());) await one(x);
}));
const count = Object.values(log).reduce((m, x) => ({ ...m, [x.result]: (m[x.result] || 0) + 1 }), {});
const left = queue.length;
if (!left) prune();
permissionReport();
console.log(JSON.stringify({ ...count, left }));
