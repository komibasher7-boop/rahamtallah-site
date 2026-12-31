// Permanent rule wrapper: checks duplicate, missing, or unverified/old photos against scripts/news-photo.mjs
// (never attaches generic/thematic archive photos or duplicates).
// Usage: node scripts/refresh-photos.mjs [--dry] [--minutes 30] [--max 100]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, ARTICLES, readJson, writeJson } from './lib.mjs';
import { sourcePhoto, everyStory, usedBy, permissionReport, photoIssues } from './news-photo.mjs';
import { prune } from './photos.mjs';

const args = process.argv.slice(2);
const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : '');
const maxItems = Number(val('--max')) || 999;
const end = Date.now() + (Number(val('--minutes')) || 30) * 60000;

const files = [ARTICLES, path.join(DATA, 'trend-articles')].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)) : []));
const stories = everyStory();
const todo = files.map((f) => ({ f, a: readJson(f, {}), slug: path.basename(f, '.json') }))
  .filter(({ a }) => a.title && (!a.image || !fs.existsSync(path.join(ROOT, a.image)) || photoIssues(a, stories).length > 0))
  .sort((x, y) => String(y.a.published || y.a.date).localeCompare(String(x.a.published || x.a.date)))
  .slice(0, maxItems);

console.log(`${todo.length} stories need verified photo check`);
let updated = 0, cleared = 0;

for (const { f, a, slug } of todo) {
  if (Date.now() > end) { console.log('⏱ time limit reached'); break; }
  const issues = photoIssues(a, everyStory());
  console.log(`• ${slug}: ${issues.join(', ') || 'missing'}`);
  if (args.includes('--dry')) continue;
  let photo = null;
  try {
    photo = await sourcePhoto(a, { current: [...(a.photos || []), ...(a.archive ? [a.archive] : [])], say: (m) => console.log(`  ${slug} ${m.trim()}`) });
  } catch (e) { console.log(`  ✗ ${e.message.split('\n')[0]}`); continue; }
  const cur = readJson(f, a);
  if (photo && usedBy(photo, slug, everyStory())) photo = null;
  delete cur.archive; delete cur.image_ai; delete cur.image_prompt;
  if (photo) { cur.photos = [photo]; cur.image = photo.wide; updated++; }
  else { delete cur.photos; cur.image = ''; cleared++; }
  cur.photo_checked = new Date().toISOString();
  writeJson(f, cur);
  console.log(`  → ${photo ? photo.wide : 'title-card'}`);
}

if (!args.includes('--dry')) { prune(); permissionReport(); }
console.log(`Summary: verified=${updated}, titleCard=${cleared}`);
