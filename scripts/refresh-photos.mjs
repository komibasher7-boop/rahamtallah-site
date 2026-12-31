// One picture, one story: gives a new, recent picture to every story whose picture is already printed elsewhere,
// missing/remote, or old (cover taken before --before, default 2023). The oldest story keeps a shared picture.
// Usage: node scripts/refresh-photos.mjs [--dry] [--mode all|dup|old] [--before 2023] [--minutes 30] [--max 100]
//        (GEMINI_API_KEY or GEMINI_API_KEYS=a,b,c)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, ARTICLES, readJson, writeJson } from './lib.mjs';
import { photosFor, PhotoSet, prune } from './photos.mjs';
import { attachArchive } from './archive.mjs';

const args = process.argv.slice(2);
const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : '');
const before = Number(val('--before')) || new Date().getUTCFullYear() - 3;
const mode = val('--mode') || 'all';
const maxItems = Number(val('--max')) || 999;
const end = Date.now() + (Number(val('--minutes')) || 30) * 60000;

const files = [ARTICLES, path.join(DATA, 'trend-articles')].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)) : []));
const list = files.map((f) => ({ f, a: readJson(f, {}) })).filter((x) => x.a.title)
  .sort((x, y) => String(x.a.published || x.a.date).localeCompare(String(y.a.published || y.a.date)));

const used = new PhotoSet();
const dupTodo = [], missingTodo = [], oldTodo = [];

for (const { f, a } of list) {
  const all = [...(a.photos || []), ...(a.archive ? [a.archive] : [])];
  const bad = new Set(all.filter((p) => p?.title && used.has(p.title)));
  all.forEach((p) => { if (p?.title) used.add(p.title); });
  const cover = all.find((p) => p.wide === a.image || p.file === a.image);
  const old = cover && !bad.has(cover) && cover.year && cover.year < before ? cover : null;
  const freshChecked = a.photo_fresh_checked && (Date.now() - new Date(a.photo_fresh_checked).getTime() < 14 * 864e5);
  const remote = /^https?:/.test(a.image || '');
  const localMissing = !a.image || (!remote && !fs.existsSync(path.join(ROOT, a.image)));
  if (bad.size) dupTodo.push({ f, bad, old, remote: remote || localMissing, reason: 'dup' });
  else if (remote || localMissing) missingTodo.push({ f, bad, old: null, remote: true, reason: 'missing' });
  else if (old && (args.includes('--force') || !freshChecked)) oldTodo.push({ f, bad, old, remote: false, reason: 'old' });
}

oldTodo.reverse();   // upgrade newest / homepage-visible stories first
const todo = (mode === 'dup' ? [...dupTodo, ...missingTodo] : mode === 'old' ? oldTodo : [...dupTodo, ...missingTodo, ...oldTodo]).slice(0, maxItems);
console.log(`${todo.length} stories queued (${dupTodo.length} duplicate, ${missingTodo.length} missing/remote, ${oldTodo.length} old <${before})`);

let fixedDup = 0, fixedMissing = 0, fixedOld = 0;

for (const { f, bad, old, remote, reason } of todo) {
  if (Date.now() > end) { console.log('⏱ time limit reached'); break; }
  const slug = path.basename(f, '.json'), a = readJson(f, {});
  const titles = new Set([...bad, old].filter(Boolean).map((p) => p.title));
  console.log(`• [${reason}] ${slug}: ${[...titles].join(' | ') || 'no/remote picture'}`);
  if (args.includes('--dry')) continue;

  const people = (a.photos || []).filter((p) => titles.has(p.title));
  const fresh = new Map();
  for (const p of people) {
    if (!p?.id && !p?.name?.en) continue;
    try {
      const [n] = await photosFor(a, [{ type: 'person', id: p.id, wiki: p.name?.en || '', what: '' }], used);
      if (n) {
        const isOnlyOld = old?.title === p.title && !bad.has(p);
        const newerOk = !isOnlyOld || (n.year && (n.year >= before || n.year >= (old.year || 0) + 3));
        if (newerOk) fresh.set(p.title, { ...n, ...(p.team ? { team: p.team } : {}) });
      }
    } catch (e) { console.log(`    ✗ ${p.name?.en}: ${e.message.split('\n')[0]}`); }
  }

  // Duplicate pictures are ALWAYS removed even without a portrait successor; an old cover stays until a genuinely newer one is found
  const drop = new Set([...bad].map((p) => p.title));
  const origArchive = a.archive;
  const origImage = a.image;
  a.photos = (a.photos || []).map((p) => fresh.get(p.title) || (drop.has(p.title) ? null : p)).filter(Boolean);
  if (a.archive && drop.has(a.archive.title)) delete a.archive;

  const coverObj = [...bad, old].find((p) => p && (p.wide === origImage || p.file === origImage));
  const coverGone = remote || !origImage || (coverObj && titles.has(coverObj.title));
  if (coverGone) {
    const swapped = [...fresh.values()][0];
    a.image = swapped?.wide || a.photos.find((p) => !old || p.title !== old.title)?.wide || '';
  }
  if (!a.photos.length) delete a.photos;
  writeJson(f, a);

  const stillNeedsCover = !a.image || (old && a.image === old.wide);
  if (stillNeedsCover) {
    const keepImg = (old && !bad.has(old) && !remote) ? origImage : '';
    const keepArch = (old && !bad.has(old) && !remote) ? origArchive : undefined;
    if (keepImg) writeJson(f, { ...a, image: '' });
    let ok = false;
    try { ok = await attachArchive(f, { used }); } catch (e) { console.log(`    ✗ archive: ${e.message.split('\n')[0]}`); }
    const cur = readJson(f, a);
    const newYear = cur.archive?.year || 0;
    const oldYear = old?.year || 0;
    if (ok && keepImg && old && !(newYear >= before || (newYear >= 2022 && newYear >= oldYear + 3))) {
      // Do not downgrade or replace with another old photo
      cur.image = keepImg;
      if (keepArch) cur.archive = keepArch; else delete cur.archive;
      writeJson(f, cur);
      ok = false;
      console.log(`    ↩ kept ${oldYear} cover (candidate ${newYear || 'undated'} not newer)`);
    } else if (!ok && keepImg) {
      cur.image = keepImg;
      if (keepArch) cur.archive = keepArch;
      writeJson(f, cur);
    }
  }

  const got = readJson(f, {});
  if (reason === 'old') { got.photo_fresh_checked = new Date().toISOString(); writeJson(f, got); }
  const changed = got.image !== origImage || bad.size > 0;
  if (changed) {
    if (reason === 'dup') fixedDup++;
    else if (reason === 'missing') fixedMissing++;
    else if (got.image !== origImage) fixedOld++;
  }
  console.log(`    → ${got.image || 'title-card (no duplicate)'}${got.archive?.year ? ` (${got.archive.year})` : got.photos?.[0]?.year ? ` (${got.photos[0].year})` : ''}`);
}

if (!args.includes('--dry')) prune();
console.log(`Summary: dup=${fixedDup}, missing=${fixedMissing}, oldUpgraded=${fixedOld}`);
