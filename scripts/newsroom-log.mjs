// The newsroom never stays silent: every round writes what it tried and why a story was refused (data/newsroom-log.json),
// and when nothing went online for a while the owner is told once, in Arabic, with the reasons.
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA, readJson, writeJson, listArticles } from './lib.mjs';
import { AUTO_LOG, sendTelegramNotice } from './quality.mjs';

export const RUNS = path.join(DATA, 'newsroom-log.json');
export const SILENT_HOURS = 8, REMIND_HOURS = 12;

/** The reason of a refusal in the owner's words. */
export function reasonAr(r) {
  const s = String(r || '');
  const n = (re) => (s.match(re) || [])[1];
  if (/too short|\bshort\b/.test(s)) return `النص أقصر من الحد (${n(/\((\d+) words/) || '؟'} كلمة من 450)${/too few facts/.test(s) ? ' والمصادر لا تكفي لإطالته بصدق' : ''}`;
  if (/publishers could be read|few-publishers/.test(s)) return 'أقل من 3 مصادر موثوقة يمكن قراءتها';
  if (/figures found/.test(s)) return 'أرقام لا توجد في المصادر';
  if (/repeats itself/.test(s)) return 'تكرار داخل النص';
  if (/duplicate-photo/.test(s)) return 'الصورة مستخدمة بالفعل في مقال آخر';
  if (/no-verified-photo/.test(s)) return 'لا توجد صورة حقيقية مطابقة للحدث';
  if (/stale-news|old-sources/.test(s)) return 'الخبر قديم وليس من أخبار اليوم';
  if (/duplicate|same-text/.test(s)) return 'موضوع منشور من قبل';
  if (/source-copy/.test(s)) return 'تشابه كبير مع نص المصدر';
  if (/missing:|cut:/.test(s)) return 'الترجمة الإنجليزية أو الفرنسية ناقصة';
  if (/429|quota|no model|HTTP 5|models busy/i.test(s)) return 'انتهت حصة الذكاء الاصطناعي المجانية مؤقتاً';
  if (/daily-cap/.test(s)) return 'بلغنا الحد اليومي للنشر';
  if (/autopublish-paused/.test(s)) return 'النشر التلقائي موقوف من الإعدادات';
  return `لم يجتز فحص الجودة (${s.slice(0, 80)})`;
}

/** Only a technical breakdown needs the owner; a story refused by the quality checks just stays in the log. */
export const TECHNICAL = /429|quota|no model|no text model|HTTP (401|403|5\d\d)|models busy|ENOTFOUND|ECONN|fetch failed|API key/i;

export function silenceText(hours, tries, next) {
  return `⚠️ rahamtallah.com: النشر متوقف منذ ${Math.round(hours)} ساعة بسبب عطل (${reasonAr(tries[0]?.reason)}). المحاولة القادمة خلال ${next} ساعات تقريباً.`;
}

/** tries: [{ topic, status: 'published'|'refused'|'draft', reason }] */
export async function recordRound(tries, { error = '', now = Date.now(), file = RUNS, logFile = AUTO_LOG, articles = null, send = sendTelegramNotice } = {}) {
  const log = readJson(file, {}), runs = Array.isArray(log.runs) ? log.runs : [];
  const all = error ? [...tries, { topic: 'جولة التحرير', status: 'refused', reason: error }] : tries;
  runs.push({ at: new Date(now).toISOString(), published: tries.filter((t) => t.status === 'published').length, tries: all.map((t) => ({ topic: String(t.topic).slice(0, 160), status: t.status, ...(t.reason ? { reason: String(t.reason).slice(0, 200) } : {}) })) });
  log.runs = runs.slice(-40);
  const newest = Math.max(0, ...(articles || listArticles()).filter((a) => a.ai !== false).map((a) => +new Date(a.published || a.date) || 0));
  const hours = (now - newest) / 3600e3;
  let told = false;
  const refused = log.runs.slice(-4).reverse().flatMap((r) => r.tries).filter((t) => t.status !== 'published' && TECHNICAL.test(t.reason || ''));
  if (newest && hours >= SILENT_HOURS && refused.length && now - new Date(log.toldAt || 0) >= REMIND_HOURS * 3600e3) {
    const text = silenceText(hours, refused, 3), entry = { id: `${now}-${crypto.randomBytes(2).toString('hex')}`, kind: 'newsroom-fault', at: new Date(now).toISOString(), text, sent: false };
    entry.sent = Boolean(await send(text));   // from the cloud: the phone's bot reads the log and delivers it
    const l = readJson(logFile, []);
    writeJson(logFile, [...(Array.isArray(l) ? l : []), entry].slice(-50));
    log.toldAt = entry.at; told = true;
  }
  writeJson(file, log);
  return { hours, told };
}
