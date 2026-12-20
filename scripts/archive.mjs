// Real archive photos for stories without a portrait: the place, the institution, the product, the kind of event.
// 1. The AI text chain turns the article into photo-archive searches, from the most specific to the broadest.
// 2. Wikimedia Commons and Openverse (Flickr, museums, agencies…) are searched: only free licences that allow
//    commercial use and cropping; drawings, maps, logos and AI pictures are refused.
// 3. Gemini LOOKS at the candidates and keeps only a photo that honestly fits; it captions what the photo really shows.
// 4. Light WebP in assets/photos/ with author, licence and link. Nothing is ever generated: no photo = tried again later.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, ARTICLES, readJson, writeJson, listArticles, hash, stripHtml, clip, safeUrl, licenseUrlOf } from './lib.mjs';
import { gemini, wiki, asArticle, FREE, webp, tag, cropWindow, usedPhotos } from './photos.mjs';

const PHOTOS = path.join(ROOT, 'assets', 'photos');
const TA_DIR = path.join(DATA, 'trend-articles');
const MAX_TRIES = 6;
const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOT_PHOTO = /\b(logo|map|locator|chart|graph|diagram|flag of|coat of arms|stamp|poster|painting|drawing|engraving|lithograph|cartoon|caricature|illustration|infographic|screenshot|render(ing|ed)?|signature|document|manuscript|book cover|3d model|concept art)\b|\.(svg|gif|tiff?|webm|pdf|djvu)$/i;
export const AI_MADE = /\bai[- ](generated|art|image|made|created)|generated (by|with|using) (an? )?(ai|artificial)|midjourney|dall[-·e ]*e\b|stable[- ]?diffusion|\bflux\.1|text[- ]to[- ]image|generative ai|\bfirefly\b.*\badobe\b/i;

/** An AI picture of the old newsroom (never a picture the owner uploaded). */
export const isAiCover = (a) => String(a.image || '').startsWith('assets/stories/') && Boolean(a.image_ai || a.image_prompt);
const missing = (a) => !a.image || (!/^https?:/.test(a.image) && !fs.existsSync(path.join(ROOT, a.image)));
export const needsPhoto = (a) => missing(a) || isAiCover(a);

/** Photo-archive searches for several articles in one request. */
export async function findQueries(list, hint = '') {
  const out = await gemini([{ text: `You are the photo editor of a news site. Only REAL archive photographs may be printed. For EACH article below give 5 short English searches (2-4 words each) for a photo archive such as Wikimedia Commons or Flickr, from the most specific to the broadest:
1-2 = the exact institution, building, city, venue, vehicle, product or event type named in the story (e.g. "Bank of Japan building", "Kigali Convention Centre", "Starlink satellites launch");
3-4 = the same place or subject more broadly (e.g. "Gedaref Sudan", "Falcon 9 launch");
5 = one simple subject that surely exists in an archive and still fits (e.g. "Tokyo skyline", "data center servers").
No dates, no abstract words, no names of private people.${hint ? `\nThe owner wants the picture to show: ${hint}` : ''}
Return JSON only: {"articles":[{"n":1,"queries":["…"]}]}

${list.map((a, i) => { const x = asArticle(a); return `ARTICLE ${i + 1}\n${x.title}\n${x.summary}\n${clip(x.body, 900)}`; }).join('\n\n')}` }]);
  return list.map((_, i) => ((out.articles || []).find((x) => Number(x.n) === i + 1)?.queries || []).map((q) => clip(stripHtml(String(q)), 60)).filter(Boolean).slice(0, 5));
}

const usable = (c) => c.w >= 1000 && c.h >= 560 && c.w / c.h >= 1.15 && c.w / c.h <= 2.6 && !NOT_PHOTO.test(c.title) && !AI_MADE.test(c.text);

async function fromCommons(q) {
  for (let i = 0; i < 3; i++) {
    const j = await (await wiki(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrnamespace: '6', gsrlimit: '20', gsrsearch: `filetype:bitmap ${q}`, prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1280' })}`)).json();
    if (j.error) { await sleep(5000 * (i + 1)); continue; }   // "search is too busy"
    return (j.query?.pages || []).sort((a, b) => a.index - b.index).map((p) => {
      const f = p.imageinfo?.[0], m = f?.extmetadata || {}, v = (k) => stripHtml(m[k]?.value || '');
      if (!f || !/^image\/(jpeg|png|webp)$/.test(f.mime) || !FREE.test(v('LicenseShortName'))) return null;
      const url = f.thumburl || f.url, desc = clip(v('ImageDescription'), 300);
      return { title: p.title.replace(/^File:/, ''), w: f.width, h: f.height, url, small: url.replace(/\/\d+px-/, '/500px-'), page: f.descriptionurl, license: v('LicenseShortName'), licenseUrl: safeUrl(m.LicenseUrl?.value), author: clip(v('Artist') || v('Credit') || 'Wikimedia Commons', 70), year: Number((v('DateTimeOriginal').match(/\b(19|20)\d{2}\b/) || [])[0]) || 0, desc, text: `${p.title} ${desc} ${v('Categories')}` };
    }).filter(Boolean);
  }
  return [];
}
let openverseOff = false;   // without an account it allows about ten searches a day: last resort only, one try, then left alone
async function fromOpenverse(q) {
  if (openverseOff) return [];
  const r = await fetch(`https://api.openverse.org/v1/images/?${new URLSearchParams({ q, license_type: 'commercial,modification', category: 'photograph', page_size: '20', mature: 'false' })}`, { headers: { 'User-Agent': 'NewsPhotoFinder/1.0 (static site generator; Node.js)' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) { openverseOff = true; say(`    · openverse: HTTP ${r.status}, not used any more in this run`); return []; }
  const j = await r.json();
  return (j.results || []).filter((r) => r.source !== 'wikimedia' && safeUrl(r.url) && r.width && r.height).map((r) => {
    const tags = (r.tags || []).map((t) => t.name).join(' ');
    const license = /^(cc0|pdm)$/.test(r.license) ? (r.license === 'pdm' ? 'Public domain' : 'CC0') : `CC ${r.license.toUpperCase()} ${r.license_version || ''}`.trim();
    return { title: clip(r.title || r.id, 160), w: r.width, h: r.height, url: r.url, small: /staticflickr/.test(r.url) ? r.url.replace(/_[a-z]\.jpg$/, '.jpg') : r.thumbnail || r.url, page: safeUrl(r.foreign_landing_url), license, licenseUrl: safeUrl(r.license_url), author: clip(stripHtml(r.creator || r.source), 70), year: 0, desc: clip(tags, 200), text: `${r.title} ${tags}` };
  });
}

/** Gemini looks at the pictures → [{photo, caption, focus}], best first; [] when none is honest enough. */
async function choose(cands, article, hint) {
  const { title, summary } = asArticle(article);
  const parts = [{ text: `You are the photo editor of a serious news site. Article: "${title}" — ${summary}${hint ? `\nThe owner wants the picture to show: ${hint}` : ''}
Below are candidate photos from free archives with the archive's own title. Choose up to 3 that could be printed as the FILE PHOTO of this article, best first. A photo qualifies only when:
- it is a real photograph (not a drawing, 3D render, AI picture, screenshot, map, collage, or a photo that is mostly text);
- it clearly fits the subject: the same institution, place, team, product, or the same kind of event in the SAME country; never another country's war, disaster, army or people presented as this one;
- when it shows an institution, building, team, company or public person, it is EXACTLY the one of the story: another ministry, bank, club, company or unrelated officials are wrong even in the same city;
- a reader would see at once why it goes with this headline;
- it does not accuse or expose a private person, a victim or a child, shows no gore, and is dignified, sharp and looks like professional news photography.
For each give a factual caption of what the PHOTO shows (from its archive title and what is visible, max 12 words, never claim it shows the news event itself) in Arabic, English and French, "fit": from 1 to 10, how well it fits this headline (be strict; below 7 is not printed, a broader search follows), and "focus": the centre of the main subject as [y, x] from 0 to 1000.
Return JSON only: {"picks":[{"photo":1,"caption":{"ar":"","en":"","fr":""},"fit":8,"focus":[500,500]}]} — "picks": [] when none qualifies.` }];
  const shots = await Promise.all(cands.map((c) => wiki(c.small, { accept: 'image/*' }).then(async (r) => ({ type: (r.headers.get('content-type') || 'image/jpeg').split(';')[0], data: Buffer.from(await r.arrayBuffer()).toString('base64') })).catch(() => null)));
  let shown = 0;
  shots.forEach((s, i) => { if (!s || !/^image\//.test(s.type)) return; shown++; parts.push({ text: `PHOTO ${i + 1}: ${cands[i].title}${cands[i].desc ? ` — ${clip(cands[i].desc, 160)}` : ''}${cands[i].year ? ` (${cands[i].year})` : ''}` }, { inlineData: { mimeType: s.type, data: s.data } }); });
  if (!shown) return [];
  return ((await gemini(parts)).picks || []).filter((p) => shots[Number(p.photo) - 1] && p.caption?.en && Number(p.fit) >= 7);
}

async function save(c, p) {
  fs.mkdirSync(PHOTOS, { recursive: true });
  const id = hash(c.page + c.title, 14), rel = `assets/photos/${id}.webp`, tmp = path.join(PHOTOS, `${id}.tmp`);
  const scale = Math.min(1, 1280 / c.w);
  let w = Math.round(c.w * scale), h = Math.round(c.h * scale);
  try {
    const buf = Buffer.from(await (await wiki(c.url, { accept: 'image/*' })).arrayBuffer());
    fs.writeFileSync(tmp, buf);
    webp(tmp, path.join(ROOT, rel), ['-resize', String(Math.max(w, 1280)), '0']);   // news pictures must be ≥ 1200 px wide
    const b = fs.readFileSync(path.join(ROOT, rel)).subarray(0, 40);   // the real size of what was saved
    [w, h] = b.toString('ascii', 12, 16) === 'VP8X' ? [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1] : [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    const [fy, fx] = (Array.isArray(p.focus) && p.focus.length === 2 ? p.focus : [500, 500]).map((n) => Math.min(1, Math.max(0, Number(n) / 1000 || 0.5)));
    const win = cropWindow(w, h, null);
    win.x = Math.round(Math.min(w - win.w, Math.max(0, fx * w - win.w / 2)));
    win.y = Math.round(Math.min(h - win.h, Math.max(0, fy * h - win.h / 2)));
    const wide = tag(id, win), png = `${tmp}.png`;
    const { execFileSync } = await import('node:child_process');
    try { execFileSync('dwebp', ['-quiet', path.join(ROOT, rel), '-o', png]); webp(png, path.join(ROOT, wide), ['-crop', String(win.x), String(win.y), String(win.w), String(win.h)]); }
    finally { fs.rmSync(png, { force: true }); }
    const t = (l) => clip(stripHtml(p.caption[l] || p.caption.en), 140);
    return { archive: true, file: rel, wide, name: { ar: t('ar'), en: t('en'), fr: t('fr') }, title: c.title, author: c.author, license: c.license, license_url: licenseUrlOf({ license: c.license, licenseUrl: c.licenseUrl, source: c.page }), source: c.page, year: c.year || undefined };
  } finally { fs.rmSync(tmp, { force: true }); }
}

/** The archive photo of one article, or null. */
export async function archiveFor(article, { queries, used = new Set(), hint = '' } = {}) {
  const qs = queries?.length ? queries : (await findQueries([article], hint))[0];
  const seen = new Set();
  for (let i = 0; i < qs.length; i += 2) {   // specific searches first, broader ones only when needed
    const lists = await Promise.all(qs.slice(i, i + 2).map((q) => fromCommons(q).catch((e) => { say(`    · ${e.message}`); return []; })));
    if (i + 2 >= qs.length && !lists.flat().filter(usable).length) lists.push(await fromOpenverse(qs[0]).catch(() => []));
    const pool = [];
    for (let k = 0; k < 12 && pool.length < 10; k++) for (const l of lists) { const c = l.filter(usable)[k]; if (c && !seen.has(c.title) && !used.has(c.title) && pool.length < 10) { seen.add(c.title); pool.push(c); } }
    if (!pool.length) continue;
    for (const p of await choose(pool, article, hint)) {
      const c = pool[Number(p.photo) - 1];
      if (used.has(c.title)) continue;   // taken by another article meanwhile
      used.add(c.title);
      try { return await save(c, p); } catch (e) { say(`    · ${c.title}: ${e.message.split('\n')[0]}`); }
    }
  }
  return null;
}

/** Finds, saves and credits the archive photo of one article file; true when it has one now. */
export async function attachArchive(file, { queries, used = usedPhotos(), hint = '' } = {}) {
  const a = readJson(file, null);
  if (!a) return false;
  const photo = await archiveFor(a, { queries, used, hint });
  const cur = readJson(file, a);
  if (photo) {
    Object.assign(cur, { archive: photo, image: photo.wide });
    delete cur.image_ai; delete cur.image_prompt; delete cur.photo_tries;
  } else cur.photo_tries = (cur.photo_tries || 0) + 1;
  writeJson(file, cur);
  return Boolean(photo);
}

/** Article files that still have no real photo, newest first. */
export function withoutPhoto() {
  return [ARTICLES, TA_DIR].filter((d) => fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)))
    .map((f) => ({ f, a: readJson(f, {}) })).filter(({ a }) => a.title && a.body && needsPhoto(a) && (a.photo_tries || 0) < MAX_TRIES)
    .sort((x, y) => String(y.a.updated || y.a.date).localeCompare(String(x.a.updated || x.a.date)));
}
