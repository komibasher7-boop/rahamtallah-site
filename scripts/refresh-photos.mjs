// One picture, one story + diverse recent shoots:
// Gives a new, recent, distinct-shoot picture to every story whose picture is:
//   - duplicated across stories (`dup`),
//   - from the same burst/photo shoot as an earlier story (`series`, e.g. 10 shots from one state visit),
//   - missing/remote (`missing`), or
//   - old / undated (`old`, cover taken before --before, default 2023).
// Usage: node scripts/refresh-photos.mjs [--dry] [--mode all|dup|series|old|missing] [--before 2023] [--upgrade-undated] [--minutes 30] [--max 100]
//        (GEMINI_API_KEY or GEMINI_API_KEYS=a,b,c)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, ARTICLES, readJson, writeJson } from './lib.mjs';
import { photosFor, PhotoSet, prune, seriesKey } from './photos.mjs';
import { attachArchive } from './archive.mjs';

const args = process.argv.slice(2);
const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : '');
const before = Number(val('--before')) || new Date().getUTCFullYear() - 3;
const mode = val('--mode') || 'all';
const maxItems = Number(val('--max')) || 999;
const upgradeUndated = args.includes('--upgrade-undated') || mode === 'all' || mode === 'old';
const end = Date.now() + (Number(val('--minutes')) || 30) * 60000;

const files = [ARTICLES, path.join(DATA, 'trend-articles')].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)) : []));
const list = files.map((f) => ({ f, a: readJson(f, {}) })).filter((x) => x.a.title)
  .sort((x, y) => String(x.a.published || x.a.date).localeCompare(String(y.a.published || y.a.date)));

const used = new PhotoSet();
const dupTodo = [], seriesTodo = [], missingTodo = [], oldTodo = [];

for (const { f, a } of list) {
  const all = [...(a.photos || []), ...(a.archive ? [a.archive] : [])];
  const bad = new Set(all.filter((p) => p?.title && used.has(p.title)));
  const sameSeries = new Set(all.filter((p) => p?.title && !bad.has(p) && used.seriesHits(p.title) > 0));
  all.forEach((p) => { if (p?.title) used.add(p.title); });
  const cover = all.find((p) => p.wide === a.image || p.file === a.image);
  const old = cover && !bad.has(cover) && !sameSeries.has(cover) && ((cover.year && cover.year < before) || (upgradeUndated && !cover.year)) ? cover : null;
  const freshChecked = a.photo_fresh_checked && (Date.now() - new Date(a.photo_fresh_checked).getTime() < 14 * 864e5);
  const remote = /^https?:/.test(a.image || '');
  const localMissing = !a.image || (!remote && !fs.existsSync(path.join(ROOT, a.image)));
  if (bad.size) dupTodo.push({ f, bad, sameSeries, old, remote: remote || localMissing, reason: 'dup' });
  else if (remote || localMissing) missingTodo.push({ f, bad, sameSeries, old: null, remote: true, reason: 'missing' });
  else if (sameSeries.size) seriesTodo.push({ f, bad, sameSeries, old, remote: false, reason: 'series' });
  else if (old && (args.includes('--force') || !freshChecked)) oldTodo.push({ f, bad, sameSeries, old, remote: false, reason: 'old' });
}

seriesTodo.reverse();   // diversify newest / homepage stories first
oldTodo.reverse();      // upgrade newest / homepage-visible stories first
const todo = (
  mode === 'dup' ? [...dupTodo, ...missingTodo]
  : mode === 'missing' ? missingTodo
  : mode === 'series' ? seriesTodo
  : mode === 'old' ? oldTodo
  : [...dupTodo, ...missingTodo, ...seriesTodo, ...oldTodo]
).slice(0, maxItems);
console.log(`${todo.length} stories queued (${dupTodo.length} duplicate, ${missingTodo.length} missing/remote, ${seriesTodo.length} same-shoot series, ${oldTodo.length} old/undated <${before})`);

let fixedDup = 0, fixedMissing = 0, fixedSeries = 0, fixedOld = 0;

for (const { f, bad, sameSeries, old, remote, reason } of todo) {
  if (Date.now() > end) { console.log('⏱ time limit reached'); break; }
  const slug = path.basename(f, '.json'), a = readJson(f, {});
  const targets = new Set([...bad, ...sameSeries, old].filter(Boolean));
  const titles = new Set([...targets].map((p) => p.title));
  console.log(`• [${reason}] ${slug}: ${[...titles].join(' | ') || 'no/remote picture'}`);
  if (args.includes('--dry')) continue;

  const people = (a.photos || []).filter((p) => titles.has(p.title));
  const fresh = new Map();
  for (const p of people) {
    if (!p?.id && !p?.name?.en) continue;
    try {
      const [n] = await photosFor(a, [{ type: 'person', id: p.id, wiki: p.name?.en || '', what: '' }], used);
      if (n) {
        const isOldOnly = old?.title === p.title && !bad.has(p) && !sameSeries.has(p);
        const isSeriesOnly = sameSeries.has(p) && !bad.has(p);
        const newerOk = !isOldOnly || (n.year && (n.year >= before || n.year >= (old.year || 0) + 3));
        const seriesOk = !isSeriesOnly || (seriesKey(n.title) !== seriesKey(p.title));
        if (newerOk && seriesOk) fresh.set(p.title, { ...n, ...(p.team ? { team: p.team } : {}) });
      }
    } catch (e) { console.log(`    ✗ ${p.name?.en}: ${e.message.split('\n')[0]}`); }
  }

  // Exact duplicates are ALWAYS removed; same-shoot / old covers are replaced only when a genuinely distinct/newer one is found
  const drop = new Set([...bad].map((p) => p.title));
  const origArchive = a.archive;
  const origImage = a.image;
  a.photos = (a.photos || []).map((p) => fresh.get(p.title) || (drop.has(p.title) ? null : p)).filter(Boolean);
  if (a.archive && drop.has(a.archive.title)) delete a.archive;

  const coverObj = [...bad, ...sameSeries, old].find((p) => p && (p.wide === origImage || p.file === origImage));
  const coverReplaced = coverObj && fresh.has(coverObj.title);
  const coverDropped = coverObj && drop.has(coverObj.title);
  const coverGone = remote || !origImage || coverReplaced || coverDropped;
  if (coverGone) {
    const swapped = coverObj ? fresh.get(coverObj.title) : [...fresh.values()][0];
    a.image = swapped?.wide || a.photos.find((p) => (!old || p.title !== old.title) && !sameSeries.has(p))?.wide || '';
  }
  if (!a.photos.length) delete a.photos;
  writeJson(f, a);

  const keepableOldOrSeries = ((old && !bad.has(old)) || (coverObj && sameSeries.has(coverObj) && !bad.has(coverObj))) && !remote;
  const stillNeedsCover = !a.image || (old && a.image === old.wide) || (coverObj && sameSeries.has(coverObj) && a.image === coverObj.wide && !fresh.has(coverObj.title));
  if (stillNeedsCover) {
    const keepImg = keepableOldOrSeries ? origImage : '';
    const keepArch = keepableOldOrSeries ? origArchive : undefined;
    if (keepImg) writeJson(f, { ...a, image: '' });
    let ok = false;
    try { ok = await attachArchive(f, { used }); } catch (e) { console.log(`    ✗ archive: ${e.message.split('\n')[0]}`); }
    const cur = readJson(f, a);
    const newYear = cur.archive?.year || 0;
    const oldYear = old?.year || coverObj?.year || 0;
    const seriesBlocked = coverObj && sameSeries.has(coverObj) && cur.archive && used.seriesHits(cur.archive.title) > 1;
    const oldNotNewer = old && keepImg && !(newYear >= before || (newYear >= 2022 && newYear >= oldYear + 3));
    if (ok && keepImg && (oldNotNewer || seriesBlocked)) {
      cur.image = keepImg;
      if (keepArch) cur.archive = keepArch; else delete cur.archive;
      writeJson(f, cur);
      ok = false;
      console.log(`    ↩ kept existing cover (${oldYear || '?'}, candidate ${newYear || 'undated'} not better)`);
    } else if (!ok && keepImg) {
      cur.image = keepImg;
      if (keepArch) cur.archive = keepArch;
      writeJson(f, cur);
    } else if (ok && coverObj && sameSeries.has(coverObj) && cur.photos) {
      cur.photos = cur.photos.filter((p) => p.title !== coverObj.title);
      if (!cur.photos.length) delete cur.photos;
      writeJson(f, cur);
    }
  }

  const got = readJson(f, {});
  if (reason === 'old') { got.photo_fresh_checked = new Date().toISOString(); writeJson(f, got); }
  const changed = got.image !== origImage || bad.size > 0;
  if (changed) {
    if (reason === 'dup') fixedDup++;
    else if (reason === 'missing') fixedMissing++;
    else if (reason === 'series') fixedSeries++;
    else if (got.image !== origImage) fixedOld++;
  }
  console.log(`    → ${got.image || 'title-card (no duplicate)'}${got.archive?.year ? ` (${got.archive.year})` : got.photos?.[0]?.year ? ` (${got.photos[0].year})` : ''}`);
}

if (!args.includes('--dry')) prune();
console.log(`Summary: dup=${fixedDup}, missing=${fixedMissing}, series=${fixedSeries}, oldUpgraded=${fixedOld}`);
