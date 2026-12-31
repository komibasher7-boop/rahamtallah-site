// The picture review without any AI quota: a person (or an assistant that can see) decides.
// 1. node scripts/review-by-eye.mjs --collect [--parallel 6] [--minutes 5]
//      for every story still to check: its candidates → .cache/by-eye/<slug>/<n>.webp + list.json (continues where it stopped)
// 2. node scripts/review-by-eye.mjs --apply decisions.json
//      {"<slug>": {"pick": 2, "kind": "event|subject", "caption": {"ar","en","fr"}, "face": [ymin,xmin,ymax,xmax]|null} or {"pick": 0, "reason": ""}}
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, ARTICLES, readJson, writeJson, hash } from './lib.mjs';
import { sourcePhoto, photoRecord, everyStory, usedBy, permissionReport } from './news-photo.mjs';

const args = process.argv.slice(2);
const val = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : '');
const OUT = path.join(ROOT, '.cache', 'by-eye'), LOG = path.join(DATA, 'photo-review.json'), REFUSED = path.join(DATA, 'photo-refused.json');
const files = Object.fromEntries([ARTICLES, path.join(DATA, 'trend-articles')].flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => [path.basename(f, '.json'), path.join(d, f)])));

if (args.includes('--collect')) {
  const end = Date.now() + (Number(val('--minutes')) || 5) * 60000, log = readJson(LOG, {}), stories = everyStory();
  const todo = Object.entries(files).filter(([s, f]) => { const a = readJson(f, {}); return a.title && !fs.existsSync(path.join(OUT, s, 'list.json')) && (!log[s] || (a.image && !(a.photos || [])[0]?.confirmed)); });
  const [part, of] = (val('--shard') || '0/1').split('/').map(Number);
  todo.splice(0, todo.length, ...todo.filter((_, i) => i % of === part));
  console.log(`${todo.length} stories to collect`);
  await Promise.all(Array.from({ length: Number(val('--parallel')) || 6 }, async () => {
    for (let x; Date.now() < end && (x = todo.shift());) {
      const [slug, f] = x, a = readJson(f, {}), dir = path.join(OUT, slug);
      let list = [];
      const look = async (_, l) => { fs.mkdirSync(dir, { recursive: true }); list = l.map((c, i) => { const file = path.join(dir, `${i + 1}.webp`); fs.copyFileSync(c.file, file); return { ...c, file }; }); throw new Error('collected'); };
      await sourcePhoto(a, { stories, look, say: () => {}, current: [...(a.photos || []), ...(a.archive ? [a.archive] : [])] }).catch((e) => { if (e.message !== 'collected') console.log(slug, e.message); });
      fs.mkdirSync(dir, { recursive: true });
      writeJson(path.join(dir, 'list.json'), { slug, title: a.title, date: a.date, summary: a.summary || a.description, list });
      console.log(`${slug}: ${list.length}`);
    }
  }));
  console.log(`left: ${todo.length}`);
} else if (args.includes('--apply')) {
  const decisions = readJson(val('--apply'), {}), at = new Date().toISOString();
  for (const [slug, d] of Object.entries(decisions)) {
    const { list = [] } = readJson(path.join(OUT, slug, 'list.json'), {}), cur = readJson(files[slug], null), c = list[d.pick - 1], before = cur?.image || '';
    if (!cur) { console.log(`${slug}: no such story`); continue; }
    if (d.pick && (!c || !['event', 'subject'].includes(d.kind) || (!c.keep && !(d.caption?.ar && d.caption?.en)))) { console.log(`${slug}: incomplete decision`); continue; }
    const confirmed = { kind: d.kind, confirmed: at.slice(0, 10) };
    let photo = !c ? null : c.keep ? { ...c.keep, dhash: c.dhash, ...(d.caption ? { name: d.caption } : {}), verified_by: 'eye+review', ...confirmed } : { ...photoRecord(c, { caption: d.caption, face_box: d.face }, confirmed), verified_by: 'eye+source' };
    const other = photo && usedBy(photo, slug, everyStory());
    if (other) { console.log(`${slug}: already used by ${other}`); photo = null; }
    const no = list.filter((x) => x !== c && !x.keep).map((x) => hash(x.image, 12)), all = readJson(REFUSED, {});
    if (no.length) { all[slug] = [...new Set([...(all[slug] || []), ...no])].slice(-40); writeJson(REFUSED, all); }
    delete cur.archive; delete cur.image_ai; delete cur.image_prompt;
    if (photo) { cur.photos = [photo]; cur.image = photo.wide; } else { delete cur.photos; cur.image = ''; }
    cur.photo_checked = at;
    writeJson(files[slug], cur);
    const result = !photo ? 'title-card' : photo.wide === before ? 'kept' : 'replaced';
    writeJson(LOG, { ...readJson(LOG, {}), [slug]: { at, result, ...(photo ? { picture: photo.publisher || photo.author, needs_permission: Boolean(photo.needs_permission) } : { reason: d.reason || (other ? `used by ${other}` : 'no matching picture') }) } });
    console.log(`${slug} → ${result}`);
  }
  permissionReport();
}
