// The permanent picture rule of the site: a story is printed only with a picture that shows ITS event or ITS people.
// 1. The main picture of the story's own sources (og:image), looked at by the vision model together with the caption.
// 2. A picture is never a logo, a generic or old file photo, a shocking picture, or one already used by another story.
// 3. Without a confirmed picture there is none (title card) and the story is not published automatically.
// Source pictures are credited under the picture; those that may need permission are listed in data/photo-permissions.json.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, DATA, ARTICLES, readJson, writeJson, listArticles, stripHtml, clip, safeUrl, hash, pageDate } from './lib.mjs';
import { gemini, webp, cropWindow, faceBox, tag } from './photos.mjs';

const PHOTOS = path.join(ROOT, 'assets', 'photos');
const TA_DIR = path.join(DATA, 'trend-articles');
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Mobile Safari/537.36';
const TMP = path.join(ROOT, '.cache', 'photo-tmp');   // never inside assets/: a cut run must not leave files in the repository
const REFUSED = path.join(DATA, 'photo-refused.json');   // pictures already refused for a story are not shown to the editor again
const MAX_CANDIDATES = 6;
const MAX_UPLOAD_AGE = 45 * 864e5;   // a file uploaded long before the story is an archive picture

const unescape = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const meta = (html, key) => {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const t = tags.find((x) => new RegExp(`(?:property|name)=["']${key}["']`, 'i').test(x));
  return unescape((t?.match(/content="([^"]*)"/i) || t?.match(/content='([^']*)'/i) || [])[1] || '');
};

/** A site's logo, placeholder or default share card is not a picture of the news. */
export const isSiteArt = (url) => /(?:^|[\/_.-])(logo[\w-]*|placeholder|default[\w-]*|favicon|avatar|icon|sprite|og[-_]?image[-_]?default|social[-_]?share|fallback|no[-_]?image)(?:[\/_.-]|$)|\.(svg|gif)(\?|$)/i.test(decodeURIComponent(safeDecode(url)));
function safeDecode(u) { const s = String(u || ''); try { decodeURIComponent(s); return s; } catch { return s.replace(/%/g, ''); } }

/** True when the address shows that the file was uploaded long before the story. */
export function isOldUpload(url, storyDate) {
  const m = String(url).match(/\/(20\d\d)\/(0[1-9]|1[0-2])\//);
  if (!m) return false;
  const endOfMonth = Date.UTC(Number(m[1]), Number(m[2]), 1);
  return new Date(storyDate || Date.now()) - endOfMonth > MAX_UPLOAD_AGE;
}

/** 64-bit difference hash: the same shot re-cut or re-compressed stays close. */
export function dhash(file) {
  // own names per process: the phone's rounds and a review may look at the same picture together
  const base = path.join((fs.mkdirSync(TMP, { recursive: true }), TMP), `h-${process.pid}-${hash(file, 10)}`), small = `${base}.webp`, pgm = `${base}.pgm`;
  try {
    execFileSync('cwebp', ['-quiet', '-resize', '9', '8', file, '-o', small], { stdio: 'pipe' });
    execFileSync('dwebp', ['-quiet', '-pgm', small, '-o', pgm], { stdio: 'pipe' });
    const buf = fs.readFileSync(pgm);
    const head = buf.subarray(0, 32).toString('latin1').match(/^P5\s+(\d+)\s+\d+\s+255\s/);
    if (!head) return '';
    const width = Number(head[1]), data = buf.subarray(head[0].length);
    let bits = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += data[y * width + x] > data[y * width + x + 1] ? '1' : '0';
    return BigInt(`0b${bits}`).toString(16).padStart(16, '0');
  } catch { return ''; } finally { fs.rmSync(small, { force: true }); fs.rmSync(pgm, { force: true }); }
}
export const sameShot = (a, b) => {
  if (!a || !b) return false;
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`), n = 0;
  for (; x; x >>= 1n) n += Number(x & 1n);
  return n <= 6;
};

const picturesOf = (x) => [...(x.photos || []), ...(x.archive ? [x.archive] : [])];
export const everyStory = () => [...listArticles(), ...(fs.existsSync(TA_DIR) ? fs.readdirSync(TA_DIR).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(TA_DIR, f), null)).filter(Boolean) : [])];
// kept on disk: file names never change content, so a picture is measured once and not at every start
const HASHES = path.join(ROOT, '.cache', 'photo-hash.json');
const hashes = new Map(Object.entries(readJson(HASHES, {})));
let fresh = 0;
process.on('exit', () => { if (fresh) try { fs.mkdirSync(path.dirname(HASHES), { recursive: true }); writeJson(HASHES, { ...readJson(HASHES, {}), ...Object.fromEntries([...hashes].filter(([, v]) => v)) }); } catch {} });
const hashOf = (p) => {
  if (p.dhash) return p.dhash;
  const file = path.join(ROOT, p.file || '');
  if (!hashes.has(file)) fresh++, hashes.set(file, p.file && fs.existsSync(file) ? dhash(file) : '');
  return hashes.get(file);
};

/** The other story that already prints this picture, or ''. */
export function usedBy(photo, slug, stories = everyStory()) {
  const mine = hashOf(photo);
  for (const x of stories) {
    if (!x || x.slug === slug) continue;
    for (const p of picturesOf(x)) {
      if ((photo.file && p.file === photo.file) || (photo.source_image_url && p.source_image_url === photo.source_image_url) || (photo.title && p.title === photo.title) || sameShot(mine, hashOf(p))) return x.slug;
    }
  }
  return '';
}

/** What keeps a story's picture from being published: [] = verified, shown and used nowhere else. */
export function photoIssues(x, stories) {
  const p = (x.photos || []).find((v) => v.wide === x.image || v.file === x.image);
  if (!p || !p.verified_by) return ['no-verified-photo'];
  const other = usedBy(p, x.slug, stories);
  return other ? [`duplicate-photo:${other}`] : [];
}

const get = async (url, accept, ms = 15000) => {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(ms), headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en,ar;q=0.8,fr;q=0.6' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
};

/** Main picture of one source page with everything the page says about it. */
export async function sourcePicture(source) {
  const url = safeUrl(source?.url);
  if (!url) return null;
  const res = await get(url, 'text/html');
  const html = (await res.text()).slice(0, 900000);
  let image = meta(html, 'og:image') || meta(html, 'twitter:image');
  if (!image) return null;
  try { image = new URL(image, res.url).href; } catch { return null; }
  const file = image.split('/').pop().split('?')[0].replace(/-\d+x\d+(?=\.)/, '').replace(/\.\w+$/, '');
  const figures = html.match(/<figure[\s\S]*?<\/figure>/gi) || [];
  const fig = figures.find((f) => file && f.includes(file)) || figures[0] || '';
  const text = (s) => clip(stripHtml(unescape(s || '')).replace(/\s+/g, ' ').trim(), 300);
  return {
    image, page: url, publisher: clip(source.publisher || new URL(url).hostname, 60),
    title: text(meta(html, 'og:title') || source.title),
    caption: text((fig.match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i) || [])[1]),
    alt: text(meta(html, 'og:image:alt') || (fig.match(/<img[^>]*\balt="([^"]*)"/i) || [])[1]),
    date: source.date || pageDate(html, url) || '',
  };
}

const sizeOf = (file) => {
  const m = execFileSync('webpinfo', [file]).toString().match(/(?:Canvas size:?\s*(\d+)\s*x\s*(\d+))|(?:Width:\s*(\d+)[\s\S]*?Height:\s*(\d+))/);
  return m ? [Number(m[1] || m[3]), Number(m[2] || m[4])] : [0, 0];
};

/** Downloads a candidate as WebP (1280 wide at most); null when it is too small to be a news picture. */
async function download(c, dir, n) {
  const r = await get(c.image, 'image/jpeg,image/png,image/webp', 20000);
  const raw = path.join(dir, `${n}.raw`), full = path.join(dir, `${n}.webp`);
  const bytes = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(raw, bytes);
  execFileSync('cwebp', ['-quiet', '-q', '90', raw, '-o', full]);
  const [w, h] = sizeOf(full);
  if (w < 600 || h < 315 || w / h > 2.4 || w / h < 0.55) return null;
  if (w > 1280) execFileSync('cwebp', ['-quiet', '-q', '82', '-resize', '1280', '0', raw, '-o', full]);
  const [width, height] = w > 1280 ? sizeOf(full) : [w, h];
  return { ...c, file: full, w: width, h: height, sha: hash(bytes.toString('base64'), 14), dhash: dhash(full) };
}

/** The photo editor: looks at the candidates and keeps one only when it surely belongs to this story. */
async function choose(article, list) {
  const title = typeof article.title === 'string' ? article.title : article.title?.en || article.title?.ar || '';
  const summary = typeof article.summary === 'string' ? article.summary : article.summary?.en || article.description?.en || '';
  const body = typeof article.body === 'string' ? article.body : article.body?.en || article.body?.ar || '';
  const parts = [{ text: `You are the strict photo editor of a news site. STORY (dated ${String(article.date || '').slice(0, 10)}):\n${title}\n${summary || article.topic || ''}\n${clip(body, 1500)}\n\nBelow are candidate pictures taken from the pages of this story's own sources, each with the page title, caption and alt text found there.\nRefuse any picture that carries a visible watermark, name or logo of a publisher or photo agency printed over it. A picture is acceptable ONLY if it shows the specific event of this story, or the specific person, product or place that is its MAIN subject (identity established by the caption or page text, or unmistakable in the picture itself).\nREJECT: a publisher's logo or branded share card; a generic, stock, illustrative or symbolic picture (flags, buildings, skylines, microphones, hands, gavels, money, random smoke or soldiers); a picture of another person or another event; a file picture of an earlier event; a person only quoted or mentioned in passing; AI-made or collage art; blood, bodies, wounded people or other shocking content. A small publisher watermark on a real photograph is fine. When in doubt, reject.\nPrefer the picture whose caption names the event or person. Return JSON only: {"pick":0,"reason":"short","shows":"who/what and how you know","face_box":null,"caption":{"ar":"","en":"","fr":""}} where pick is the candidate number or 0, caption says exactly what the accepted picture shows (no claim the sources do not support) and face_box is [ymin,xmin,ymax,xmax] 0-1000 of the main face or null.` }];
  for (const [i, c] of list.entries()) {
    const thumb = `${c.file}.v.webp`;
    let imgBuf;
    try {
      execFileSync('cwebp', ['-quiet', '-q', '65', '-resize', '512', '0', c.file, '-o', thumb]);
      imgBuf = fs.readFileSync(thumb);
    } catch { imgBuf = fs.readFileSync(c.file); } finally { fs.rmSync(thumb, { force: true }); }
    parts.push({ text: `CANDIDATE ${i + 1} — ${c.publisher}${c.date ? ` (${String(c.date).slice(0, 10)})` : ''}\npage title: ${c.title}\ncaption: ${c.caption || '-'}\nalt: ${c.alt || '-'}\nfile: ${clip(safeDecode(c.image).split('/').pop(), 100)}` }, { inlineData: { mimeType: 'image/webp', data: imgBuf.toString('base64') } });
  }
  return gemini(parts);
}

/** A publisher's mark printed over the picture: asked alone, because inside a longer question it gets overlooked. */
export async function printedMark(data, ask = gemini) {
  const out = await ask([{ text: 'Look only at this picture. Is a name, wordmark, logo or watermark of a newspaper, news site, TV channel or photo agency printed ON TOP of the photograph (an overlay added after it was taken, usually in a corner or along an edge)? Things that are physically in the scene (microphone flags, signs, banners, clothing) do not count. Check all four corners. Answer JSON only: {"overlay": true or false, "what": "the text or logo seen"}' }, { inlineData: { mimeType: 'image/webp', data: data.toString('base64') } }]);
  if (typeof out?.overlay !== 'boolean') throw new Error('watermark check: no answer');
  return out.overlay ? clip(String(out.what || 'logo'), 80) : '';
}

/**
 * Second, independent look at the chosen picture alone. The first look compares candidates and can settle for the
 * least bad one; this one only answers whether this picture may be printed with this story.
 */
export async function confirmPicture(article, c) {
  const t = (v) => (typeof v === 'string' ? v : v?.en || v?.ar || '');
  const thumb = path.join((fs.mkdirSync(TMP, { recursive: true }), TMP), `confirm-${process.pid}-${hash(`${c.file}${Math.random()}`, 8)}.webp`);
  let data;
  try { execFileSync('cwebp', ['-quiet', '-q', '70', '-resize', '640', '0', c.file, '-o', thumb]); data = fs.readFileSync(thumb); } finally { fs.rmSync(thumb, { force: true }); }
  const mark = await printedMark(data);
  if (mark) return { ok: false, kind: 'watermark', reason: `watermark: ${mark}` };
  const out = await gemini([{ text: `A news site wants to print the picture below with this story (dated ${String(article.date || '').slice(0, 10)}).\nHEADLINE: ${t(article.title)}\nSUMMARY: ${clip(t(article.summary) || t(article.description), 500)}\n\nIf a watermark, name or logo of a publisher or photo agency is printed over the picture, the answer is no.\n\nWHAT IS KNOWN ABOUT THE PICTURE\nfrom: ${c.publisher || c.author || '-'}${c.date || c.year ? ` (${c.date || c.year})` : ''}\npage title: ${c.title || '-'}\ncaption: ${c.caption || '-'}\nalt: ${c.alt || '-'}\n\nDescribe it, then classify it as ONE of:\n"event" = a real photograph of this very event;\n"subject" = a real photograph of the specific named person, team, product, company site or place that the HEADLINE is about, recognisable or named by the caption;\n"generic" = stock, symbolic or illustrative picture (chips, charts, screens, code, coins, viruses, gavels, flags, hands, crowds, a building or street that is not the subject), or a logo or share card;\n"other" = another person, place or event;\n"old" = the caption, a date or the content shows an earlier event or a clearly outdated picture;\n"art" = drawing, render, AI-made, collage, mostly text;\n"shocking" = blood, bodies, wounded or grieving people in distress.\nA page title that repeats the headline does NOT prove what the picture shows. When unsure between two, choose the worse one.\nReturn JSON only: {"shows":"","class":"","reason":""}` }, { inlineData: { mimeType: 'image/webp', data: data.toString('base64') } }]);
  return { ok: ['event', 'subject'].includes(out?.class), kind: String(out?.class || 'unknown'), reason: clip(`${out?.class}: ${out?.reason || out?.shows || ''}`, 200) };
}

/** Additional reliable sources covering the exact same event when the article's own sources had no usable photo. */
async function extraEventSources(article) {
  const q = clip(String(article.topic || article.term || (typeof article.title === 'string' ? article.title : article.title?.en || article.title?.ar) || '').replace(/["'«»]/g, ' ').trim(), 100);
  if (q.length < 8) return [];
  const hasAr = /[\u0600-\u06ff]/.test(q);
  const mkt = hasAr ? 'ar-XA' : 'en-US';
  try {
    const r = await get(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setmkt=${mkt}&setlang=${mkt.slice(0, 2)}`, 'application/rss+xml,text/xml', 12000);
    const xml = await r.text();
    const storyMs = new Date(article.published || article.date || Date.now()).getTime();
    const existingHosts = new Set((article.sources || []).map((s) => { try { return new URL(s.url).hostname.replace(/^www\./, ''); } catch { return ''; } }));
    const out = [];
    for (const [, it] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const rawLink = unescape((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '');
      let url = rawLink; try { url = new URL(rawLink).searchParams.get('url') || rawLink; } catch {}
      url = safeUrl(url);
      if (!url) continue;
      let host = ''; try { host = new URL(url).hostname.replace(/^(www|m|amp)\./, ''); } catch {}
      if (!host || existingHosts.has(host) || /(^|\.)(msn\.com|youtube\.com|facebook\.com|x\.com|twitter\.com|instagram\.com|tiktok\.com|reddit\.com|pinterest\.)/.test(host)) continue;
      const pubRaw = unescape((it.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
      const pubMs = pubRaw ? new Date(pubRaw).getTime() : NaN;
      if (Number.isFinite(pubMs) && Math.abs(storyMs - pubMs) > 5 * 864e5) continue;
      existingHosts.add(host);
      out.push({
        url,
        title: clip(stripHtml(unescape((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '')), 160),
        publisher: clip(stripHtml(unescape((it.match(/<News:Source>([\s\S]*?)<\/News:Source>/i) || [])[1] || '')) || host, 60),
        date: Number.isFinite(pubMs) ? new Date(pubMs).toISOString().slice(0, 10) : '',
      });
      if (out.length >= 4) break;
    }
    return out;
  } catch { return []; }
}

/** Saves a chosen source picture (whole + 16:9 cut) and returns its record. */
export function photoRecord(c, out, confirmed = {}) {
  const rel = `assets/photos/${c.sha}.webp`, win = cropWindow(c.w, c.h, faceBox(out.face_box)), wide = tag(c.sha, win);
  fs.copyFileSync(c.file, path.join(ROOT, rel));
  webp(c.file, path.join(ROOT, wide), ['-crop', String(win.x), String(win.y), String(win.w), String(win.h)]);
  return {
    file: rel, wide, name: { ar: clip(out.caption.ar, 220), en: clip(out.caption.en, 220), fr: clip(out.caption.fr || out.caption.en, 220) },
    title: `source:${c.sha}`, author: c.publisher, publisher: c.publisher, license: `© ${c.publisher}`, license_url: c.page,
    source: c.page, source_image_url: c.image, source_caption: c.caption || c.alt || undefined, dhash: c.dhash,
    source_photo: true, needs_permission: true, verified_by: 'vision+source', ...confirmed,
  };
}

/** A verified photo record from the story's sources (or other reliable sources covering the same event), or null. */
export async function sourcePhoto(article, { stories = everyStory(), look = choose, confirm = confirmPicture, say = console.log, current = [], allowExtraSources = true } = {}) {
  const tmp = fs.mkdtempSync(path.join((fs.mkdirSync(PHOTOS, { recursive: true }), fs.mkdirSync(TMP, { recursive: true }), TMP), 'tmp-'));
  const refused = new Set(readJson(REFUSED, {})[article.slug] || []);
  const refuse = (items) => {
    const l = items.filter((x) => !x.keep).map((x) => hash(x.image, 12));
    if (!l.length || !article.slug) return;
    const all = readJson(REFUSED, {});
    all[article.slug] = [...new Set([...(all[article.slug] || []), ...l])].slice(-40);
    writeJson(REFUSED, all);
  };
  try {
    const collect = async (sources, seen, list) => {
      const found = await Promise.all(sources.map((s) => sourcePicture(s).catch(() => null)));
      for (const c of found) {
        if (list.length >= MAX_CANDIDATES) break;
        if (!c || seen.has(c.image) || refused.has(hash(c.image, 12)) || isSiteArt(new URL(c.image).pathname) || isOldUpload(c.image, article.date)) continue;
        seen.add(c.image);
        const d = await download(c, tmp, list.length).catch(() => null);
        if (!d || list.some((x) => sameShot(x.dhash, d.dhash))) continue;
        const other = usedBy({ source_image_url: d.image, dhash: d.dhash }, article.slug, stories);
        if (other) { say(`    · ${d.publisher}: picture already used by ${other}`); continue; }
        list.push(d);
      }
    };
    const seen = new Set(), list = [];
    await collect((article.sources || []).slice(0, 10), seen, list);
    // Priority 2: other reliable news sources covering the same event when own sources yielded too few candidates
    if (allowExtraSources && list.length < 2) {
      const extra = await extraEventSources(article);
      if (extra.length) await collect(extra, seen, list);
    }
    // pictures the story already shows (recent ones only) compete with the sources' own, under the same rules
    for (const p of current) {
      const file = path.join(ROOT, p.file || '');
      if (!p.file || !fs.existsSync(file) || p.related || !(p.source_photo || p.year >= new Date().getUTCFullYear() - 1) || usedBy(p, article.slug, stories)) continue;
      const [w, h] = sizeOf(file), same = list.findIndex((x) => sameShot(x.dhash, hashOf(p)));
      if (same >= 0) list.splice(same, 1);
      list.push({ keep: p, file, w, h, publisher: p.publisher || 'picture now on the page', title: p.title, caption: p.name?.en || '', alt: p.source_caption || '', image: p.source_image_url || p.file, date: p.year || '', dhash: hashOf(p) });
    }
    if (!list.length) { say('    · no usable picture'); return null; }
    let out, c, sure;
    for (;;) {
      if (!list.length) return null;
      out = await look(article, list);
      c = list[Number(out?.pick) - 1];
      if (!c || (!c.keep && (!out.caption?.ar || !out.caption?.en))) { say(`    · source pictures refused: ${clip(out?.reason || 'no match', 160)}`); refuse(list); return null; }
      sure = await confirm(article, c);
      if (sure.ok) break;
      say(`    · ${c.publisher}: refused at the second look — ${sure.reason}`);
      refuse([c]); list.splice(list.indexOf(c), 1);
    }
    const confirmed = { kind: sure.kind, confirmed: new Date().toISOString().slice(0, 10) };
    if (c.keep) return { ...c.keep, dhash: c.dhash, verified_by: c.keep.verified_by || 'vision+review', ...confirmed };
    return photoRecord(c, out, confirmed);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/** The list of pictures that may need the owner's permission from their publisher. */
export function permissionReport(stories = everyStory()) {
  const items = stories.flatMap((x) => (x.photos || []).filter((p) => p.needs_permission).map((p) => ({ story: x.slug, publisher: p.publisher || p.author, page: p.source, image: p.source_image_url })));
  writeJson(path.join(DATA, 'photo-permissions.json'), { updated: new Date().toISOString(), note: 'Pictures taken from news sources: credited, but the publisher may require permission.', items });
  return items;
}
