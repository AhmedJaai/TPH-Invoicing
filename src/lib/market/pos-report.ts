/**
 * تقريرُ نقاط البيع الأسبوعيّ من البنك المركزيّ السعوديّ — إنفاقُ الناس في المطاعم والمقاهي كلَّ أسبوع.
 *
 * ينشره كلَّ ثلاثاء ملفَّ PDF نصّيّاً فيه أربعةُ أسابيع، كلٌّ من الأحد إلى السبت — وهي أسابيعُ المقهى نفسُها.
 * فيُقرأ حسابيّاً (لا بنموذج)، ويُفحص بعمود التغيّر الذي طبعه البنك: صفٌّ لا يوافق مجموعُه نسبتَه المطبوعة
 * يُرفض كلُّه، ولا يُحفظ رقمٌ ظنّاً. والمبالغُ مطبوعةٌ بآلاف الريالات فتُخزَّن هللاتٍ على دقّتها تلك.
 */
import type { PdfWord } from "@/lib/bank/parsers/pdf-text";
import { addDays } from "@/lib/riyadh-time";
import { weekdayOf } from "@/lib/growth/cube";

export interface MarketFigure { minor: number; transactions: number }

export interface MarketWeek {
  /** الأحد. */
  weekStart: string;
  /** المطاعمُ والمقاهي في المملكة كلِّها. */
  cafes: MarketFigure;
  /** كلُّ ما دُفع بالبطاقات في جدّة، كلِّ الأنشطة — التقريرُ لا يقسم المدينةَ على أنشطتها. */
  city: MarketFigure;
}

export type ParsedReport = { ok: true; weeks: MarketWeek[] } | { ok: false; reason: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const RANGE = /(\d{1,2})\s*([A-Za-z]{3})[a-z]*\s*,?\s*(\d{2})\s*-\s*(\d{1,2})\s*([A-Za-z]{3})[a-z]*\s*,?\s*(\d{2})/;
/** الأسابيعُ في التقرير، والسطرُ الواحد قد تتباعد خاناتُه نقطتين. */
const WEEKS = 4;
const ROW_TOLERANCE = 6;
/** آلافُ الريالات ← هللات. */
const THOUSAND_RIYALS = 100_000;
/** النسبةُ المطبوعة بمنزلةٍ عشريّة، ومبالغُها مقرّبةٌ إلى الألف. */
const CHECK_TOLERANCE = 0.11;

function isoOf(day: string, month: string, year: string): string | null {
  const m = MONTHS.indexOf(month.toLowerCase());
  return m < 0 ? null : `20${year}-${String(m + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** عناوينُ الأسابيع في الصفحة بترتيبها — ولا يُقبل إلّا أسبوعٌ من أحدٍ إلى سبت. */
function weekStarts(words: readonly PdfWord[], page: number): string[] {
  return words.filter((w) => w.page === page).flatMap((w) => {
    const m = RANGE.exec(w.text);
    const from = m && isoOf(m[1], m[2], m[3]);
    const to = m && isoOf(m[4], m[5], m[6]);
    return from && to && weekdayOf(from) === 0 && addDays(from, 6) === to ? [{ from, x: w.x }] : [];
  }).sort((a, b) => a.x - b.x).map((w) => w.from);
}

/** أرقامُ صفٍّ باسمه: أربعةُ أزواجٍ (عددُ العمليّات، قيمتُها) ثمّ تغيّرُ الأسبوع في كلٍّ منهما. */
function rowOf(words: readonly PdfWord[], label: RegExp): { page: number; figures: MarketFigure[] } | null {
  const at = words.find((w) => label.test(w.text));
  if (!at) return null;
  const numbers = words
    .filter((w) => w.page === at.page && w.x > at.x && Math.abs(w.y - at.y) <= ROW_TOLERANCE && /^-?[\d,]+(\.\d+)?$/.test(w.text))
    .sort((a, b) => a.x - b.x)
    .map((w) => Number(w.text.replace(/,/g, "")));
  if (numbers.length !== WEEKS * 2 + 2) return null;
  const figures = Array.from({ length: WEEKS }, (_, i) => ({ transactions: numbers[i * 2], minor: numbers[i * 2 + 1] }));
  if (figures.some((f) => !Number.isInteger(f.transactions) || !Number.isInteger(f.minor) || f.transactions <= 0 || f.minor <= 0)) return null;
  /* ختمُ الصفّ: التغيّرُ المطبوع هو ما تقوله أرقامُه */
  const [last, prev] = [figures[WEEKS - 1], figures[WEEKS - 2]];
  const change = (now: number, before: number) => (now / before - 1) * 100;
  if (Math.abs(change(last.transactions, prev.transactions) - numbers[WEEKS * 2]) > CHECK_TOLERANCE) return null;
  if (Math.abs(change(last.minor, prev.minor) - numbers[WEEKS * 2 + 1]) > CHECK_TOLERANCE) return null;
  return { page: at.page, figures: figures.map((f) => ({ transactions: f.transactions * 1_000, minor: f.minor * THOUSAND_RIYALS })) };
}

export function parsePosReport(words: readonly PdfWord[]): ParsedReport {
  const cafes = rowOf(words, /^Restaurants\s*&\s*Caf/i);
  if (!cafes) return { ok: false, reason: "صف المطاعم والمقاهي لم يُقرأ" };
  const city = rowOf(words, /^Jeddah$/i);
  if (!city) return { ok: false, reason: "صف جدة لم يُقرأ" };
  const starts = weekStarts(words, cafes.page);
  const cityStarts = weekStarts(words, city.page);
  if (starts.length !== WEEKS || starts.some((s, i) => i > 0 && addDays(starts[i - 1], 7) !== s)) return { ok: false, reason: "تواريخ الأسابيع لم تُقرأ" };
  if (cityStarts.join() !== starts.join()) return { ok: false, reason: "تواريخ جدول المدن تخالف جدول الأنشطة" };
  return { ok: true, weeks: starts.map((weekStart, i) => ({ weekStart, cafes: cafes.figures[i], city: city.figures[i] })) };
}

/** صفحةُ القائمة: روابطُ التقارير (الأحدثُ أوّلاً) ورابطُ ما هو أقدم. ولا يُتبع رابطٌ خارج موقع البنك. */
export function parseReportList(html: string, pageUrl: string): { reports: string[]; olderUrl: string | null } {
  const origin = new URL(pageUrl).origin;
  const safe = (href: string) => {
    try {
      const u = new URL(href.replace(/&amp;/g, "&"), pageUrl);
      return u.origin === origin ? u.toString() : null;
    } catch { return null; }
  };
  const reports = [...html.matchAll(/href="([^"]*\/POS_EN\/[^"]*\.pdf)"/gi)].flatMap((m) => safe(m[1]) ?? []);
  const older = [...html.matchAll(/\?Paged=TRUE[^"'\\]*?(?=&quot;|["'])/gi)].map((m) => m[0]).filter((q) => !/PagedPrev/i.test(q)).at(-1);
  return { reports: [...new Set(reports)], olderUrl: older ? safe(older) : null };
}
