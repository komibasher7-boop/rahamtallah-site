// Cover of an article = a verified REAL photograph of the event/subject (scripts/news-photo.mjs + scripts/photos.mjs).
// Never generic/thematic archive photos and never AI-generated pictures.
// Usage:
//   node scripts/illustrate.mjs --slug <slug> [--force]   one article
//   node scripts/illustrate.mjs --missing [--max 6] [--minutes 12]   every article without a real photo
//   (GEMINI_API_KEY or GEMINI_API_KEYS=a,b,c)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, ARTICLES, readJson } from './lib.mjs';
import { attachArchive, needsPhoto, withoutPhoto } from './archive.mjs';
import { prune } from './photos.mjs';

const args = process.argv.slice(2);
const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : '');
const rel = (f) => path.relative(ROOT, f);
const changed = new Set();
let failed = 0;

async function one(file) {
  const old = readJson(file, {}).image || '';
  console.log(`• ${path.basename(file, '.json')}`);
  let ok = false;
  try { ok = await attachArchive(file); } catch (e) { console.log(`    ✗ ${e.message.split('\n')[0]}`); }
  if (!ok) { failed++; console.log('    ✗ no verified matching photo yet'); return; }
  const a = readJson(file, {});
  const pic = (a.photos || [])[0] || a.archive;
  if (!pic) { failed++; return; }
  [rel(file), pic.file, pic.wide].filter(Boolean).forEach((c) => changed.add(c));
  if (old && !/^https?:/.test(old) && old !== a.image) changed.add(old);
  console.log(`    ✓ ${pic.name?.en || pic.title} — ${pic.author || pic.publisher} / ${pic.license}`);
}

if (val('--slug')) {
  const file = [ARTICLES, path.join(DATA, 'trend-articles')].map((d) => path.join(d, `${path.basename(val('--slug'))}.json`)).find((f) => fs.existsSync(f));
  if (!file) { console.log(`article not found: ${val('--slug')}`); process.exit(2); }
  if (args.includes('--force') || needsPhoto(readJson(file, {}))) await one(file);
} else if (args.includes('--missing')) {
  const end = Date.now() + (Number(val('--minutes')) || 12) * 60000;
  const max = args.includes('--all') ? 1000 : (Number(val('--max')) || 6);
  const todo = withoutPhoto({ articlesOnly: args.includes('--articles-only') }).slice(0, max);
  if (!todo.length) console.log('Every article has a real photo.');
  const jobs = [...todo];
  await Promise.all([1, 2].map(async () => { for (let j; Date.now() < end && (j = jobs.shift());) await one(j.f); }));
} else { console.log('Usage: illustrate.mjs --slug <slug> [--force] | --missing [--max N | --all] [--articles-only]'); process.exit(2); }

if (changed.size) prune();
// last line = machine-readable result for the phone bridge
console.log(`RESULT ${JSON.stringify({ changed: [...changed], failed })}`);
process.exit(failed && !changed.size ? 1 : 0);
