import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { photoKey, seriesKey, PhotoSet, usedPhotos } from './photos.mjs';

test('crops and copies of one shot are the same picture', () => {
  const s = new PhotoSet(['Official Presidential Portrait of President Donald J. Trump (2025) (3x4).jpg']);
  assert.ok(s.has('Official Presidential Portrait of President Donald J. Trump (2025).jpg'));
  assert.ok(s.has('Official Presidential Portrait of President Donald J. Trump (2025) (cropped).jpg'));
  assert.equal(photoKey('LeBron James (51959977144) (cropped2).jpg'), photoKey('LeBron James (51959977144).jpg'));
  assert.notEqual(photoKey('Erling Braut Haaland Norway.jpg'), photoKey('Erling Haaland 2025.jpg'));
  assert.notEqual(photoKey('Kim Jong-un 2019.jpg'), photoKey('Kim Jong-un 2023.jpg'));
});

test('burst shots from the same shoot share a series key while different years stay distinct', () => {
  assert.equal(
    seriesKey("Donald Trump's state visit to Manila, Philippines on November 18, 2026 08.jpg"),
    seriesKey("Donald Trump's state visit to Manila, Philippines on November 18, 2026 02.jpg"),
  );
  assert.equal(
    seriesKey('Norway Italy - June 2025 B 33 - Gianluigi Donnarumma (close-up).jpg'),
    seriesKey('Norway Italy - June 2025 B 33 (Donnarumma).jpg'),
  );
  assert.equal(
    seriesKey('P20250530DT-0007 President Donald Trump participates in a press conference with departing DOGE adviser Elon Musk.jpg'),
    seriesKey('P20250530MR-0804 President Donald Trump participates in a press conference with departing DOGE adviser Elon Musk.jpg'),
  );
  assert.notEqual(seriesKey('Kim Jong-un 2019.jpg'), seriesKey('Kim Jong-un 2023.jpg'));
  const ps = new PhotoSet(["Donald Trump's state visit to Manila, Philippines on November 18, 2026 08.jpg"]);
  assert.equal(ps.seriesHits("Donald Trump's state visit to Manila, Philippines on November 18, 2026 04.jpg"), 1);
  assert.equal(ps.has("Donald Trump's state visit to Manila, Philippines on November 18, 2026 04.jpg"), false);
});

test('every picture on the site belongs to one story', () => {
  assert.ok(usedPhotos() instanceof PhotoSet);
  const root = path.resolve(import.meta.dirname, '..');
  const seenImg = new Map();
  const seenTitle = new PhotoSet();
  for (const dir of ['content/articles', 'data/trend-articles']) {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs).filter((x) => x.endsWith('.json'))) {
      const a = JSON.parse(fs.readFileSync(path.join(abs, f), 'utf8'));
      const img = String(a.image || '').trim();
      if (img) {
        assert.equal(seenImg.has(img), false, `duplicate cover image ${img} in ${f} and ${seenImg.get(img)}`);
        seenImg.set(img, f);
      }
      for (const p of [...(a.photos || []), ...(a.archive ? [a.archive] : [])]) {
        if (!p?.title) continue;
        assert.equal(seenTitle.has(p.title), false, `duplicate photo title ${p.title} in ${f}`);
        seenTitle.add(p.title);
      }
    }
  }
});
