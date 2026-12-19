// Google Discover and Top Stories show a large picture only when it is at least 1200 px wide.
// Every cover and wide news photo narrower than 1280 px is enlarged to 1280 px (same picture, 16:9 kept).
// Usage: node scripts/upsize.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { ROOT } from './lib.mjs';

const MIN = 1200, TARGET = 1280;
const dry = process.argv.includes('--dry');
function size(f) {
  const b = Buffer.alloc(40); const fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, 40, 0); fs.closeSync(fd);
  const kind = b.toString('ascii', 12, 16);
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') { const bits = b.readUInt32LE(21); return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1]; }
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  return null;
}
let n = 0, skipped = 0;
const dirs = ['assets/stories', 'assets/photos'];
for (const d of dirs) {
  const dir = path.join(ROOT, d);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.webp'))) {
    const file = path.join(dir, f), s = size(file);
    if (!s || s[0] >= MIN) continue;
    if (d === 'assets/photos' && s[0] / s[1] < 1.3) { skipped++; continue; }   // portraits are not used as the wide picture
    if (dry) { console.log(`would enlarge ${d}/${f} ${s[0]}x${s[1]}`); n++; continue; }
    const tmp = path.join(os.tmpdir(), `up-${process.pid}-${f}.png`);
    try {
      execFileSync('dwebp', ['-quiet', file, '-o', tmp]);
      execFileSync('cwebp', ['-quiet', '-q', '82', '-m', '6', '-sharp_yuv', '-resize', String(TARGET), '0', tmp, '-o', file]);
      n++;
    } catch (e) { console.log(`✗ ${f}: ${e.message.split('\n')[0]}`); }
    finally { fs.rmSync(tmp, { force: true }); }
  }
}
console.log(`upsize: ${n} picture(s) ${dry ? 'to enlarge' : 'enlarged'} to ${TARGET} px${skipped ? `, ${skipped} portrait(s) left as they are` : ''}`);
