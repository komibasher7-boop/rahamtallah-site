// A draft that comes back too short is completed from its own sources, section by section, before it is judged.
// The quality gate is not lowered: what is still short, repeats itself or brings a figure no source gives is refused.
import { READY_WORDS } from './lib.mjs';

export const wordsOf = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

const latin = (s) => String(s || '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/٫/g, '.').replace(/٬/g, ',');
/** Every way a figure of the text can be read: 1,500 → 1500 and 1.500; 15,7 → 15.7 */
function figures(text) {
  const out = [];
  for (const [raw] of latin(text).matchAll(/\d+(?:[.,\u00a0\u202f ]\d{3})*(?:[.,]\d+)?/g)) {
    const forms = new Set([raw.replace(/[.,\s]/g, ''), raw.replace(/[,\s]/g, ''), raw.replace(/[.\s]/g, '').replace(',', '.')]);
    out.push([raw, new Set([...forms].map((f) => String(Number(f))).filter((f) => f !== 'NaN'))]);
  }
  return out;
}
/** Figures of a text that none of the sources gives (small counts and the current years are ordinary words). */
export function unsupportedFigures(text, sourceTexts, now = new Date()) {
  const known = new Set(), year = now.getUTCFullYear();
  for (const s of sourceTexts) for (const [raw, forms] of figures(s)) { for (const f of forms) known.add(f); for (const p of raw.split(/[^\d]+/)) if (p) known.add(String(Number(p))); }
  const bad = figures(String(text || '').replace(/https?:\/\/\S+/g, ' ')).filter(([, forms]) => {
    const all = [...forms];
    return !all.some((f) => known.has(f) || (/^\d+$/.test(f) && (Number(f) <= 12 || Math.abs(Number(f) - year) <= 1)));
  });
  return [...new Set(bad.map(([raw]) => raw.trim()))];
}
/** Share of a text's 6-word runs that appear more than once: padding shows here. */
export function repetition(text) {
  const w = String(text || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean), seen = new Set();
  let twice = 0, n = 0;
  for (let i = 0; i + 6 <= w.length; i++) { const k = w.slice(i, i + 6).join(' '); n++; if (seen.has(k)) twice++; else seen.add(k); }
  return n ? twice / n : 0;
}

const prompt = (draft, sources, missing, goal) => `You are a senior Arabic editor at RAHAMTALLAH. The draft below is only ${wordsOf(draft.body)} words long: too thin to be useful. Write the full article again, in depth.
Rules:
- Use ONLY facts that appear in the sources below. Before writing, look for the facts the draft left out: figures, dates, names, positions of each side, background, consequences, next steps.
- 5 or 6 sections. Each section: a clear heading and 2 or 3 paragraphs, 120 to 170 Arabic words per section. The whole article: at least ${goal} words.
- Original wording in clear Modern Standard Arabic, with faultless grammar and spelling (read it again before answering); never translate or copy a sentence. No filler, no repeated idea, no general remarks that would fit any article.
- Name at least 3 of the publishers inside the prose ("بحسب ...", "وفقاً لـ ...", "أشار تقرير ...").
- If the sources do not hold enough facts for that length, do not pad and do not guess: return {"enough": false}.
${missing.length ? `- These figures of the previous version are in none of the sources, remove or correct them: ${missing.join(' ; ')}\n` : ''}
SOURCES:
${sources.map((s, i) => `[${i + 1}] ${s.publisher}${s.date ? ` (${s.date})` : ''} — ${s.title}\n${s.text || ''}`).join('\n\n')}

DRAFT:
TITLE: ${draft.title}
${draft.body}

Return JSON: {"enough": true, "sections":[{"heading":"...","paragraphs":["...","..."]}]}`;

/**
 * Returns { body, rounds, reason }. body is the best version found; reason is '' when it can go to the quality gate.
 * ask(prompt) → parsed JSON. A draft that is already long enough only has its figures checked.
 */
export async function deepen(draft, sources, ask, { min = READY_WORDS, goal = 650, rounds = 2, log = () => {} } = {}) {
  const facts = sources.map((s) => `${s.title}\n${s.date || ''}\n${s.text || ''}`);
  const state = (b) => ({ body: b, words: wordsOf(b), missing: unsupportedFigures(b, facts), loops: repetition(b) });
  const good = (v) => v.words >= min && !v.missing.length && v.loops < 0.04;
  let best = state(String(draft.body || '').trim()), n = 0, enough = true;
  while (n < rounds && !good(best)) {
    n++;
    let out;
    try { out = await ask(prompt({ ...draft, body: best.body }, sources, best.missing, goal)); }
    catch (e) { log(`  · deepening ${n}: ${e.message}`); break; }
    if (out?.enough === false) { enough = false; log('  · the sources do not hold enough facts for a full article'); break; }
    const body = (Array.isArray(out?.sections) ? out.sections : []).filter((s) => s?.heading && Array.isArray(s.paragraphs))
      .map((s) => `## ${String(s.heading).replace(/^#+\s*/, '').trim()}\n\n${s.paragraphs.map((p) => String(p).trim()).filter(Boolean).join('\n\n')}`).join('\n\n');
    const next = state(body);
    log(`  ↻ deepened from its sources: ${best.words} → ${next.words} words${next.missing.length ? `, figures to verify: ${next.missing.slice(0, 5).join(' ; ')}` : ''}`);
    if (good(next) || (!good(best) && next.words > best.words * 0.9)) best = next;
  }
  const reason = best.words < min ? `article too short (${best.words} words, needs ${min})${enough ? '' : ', the sources hold too few facts'}`
    : best.missing.length ? `figures found in no source (${best.missing.slice(0, 5).join(' ; ')})`
      : best.loops >= 0.04 ? `repeats itself (${Math.round(best.loops * 100)}%)` : '';
  return { body: best.body, rounds: n, reason };
}
