/**
 * «السوق» — إنفاقُ الناس في المطاعم والمقاهي كلَّ أسبوع من تقرير البنك المركزيّ السعوديّ المنشور.
 *
 * قراءةٌ لصفحةٍ عامّة، ولا يخرج فيها شيءٌ عن المقهى. يصدر التقريرُ كلَّ ثلاثاء وفيه أربعةُ أسابيع، فيكفي
 * لكلّ شهرٍ تقرير. تقرؤه المهمّةُ الصباحيّة حين ينقص أسبوعٌ نُشر، وتستدرك ما قبله بعضَه كلَّ صباح حتى تكتمل
 * سنةٌ ونصف (بها يُعرف العامُ الماضي ورمضانُه). وما لم يُفهم صفُّه يُرفض ولا يُكتب.
 */
import { cache } from "react";
import { asc, sql } from "drizzle-orm";
import { db } from "@/db";
import { marketWeeks } from "@/db/schema";
import { extractPdfWords } from "@/lib/bank/parsers/pdf-text";
import { compareWithMarket, ramadanAhead, seasonAhead, type MarketCompare, type RamadanAhead, type SeasonWeek } from "@/lib/market/compare";
import { parsePosReport, parseReportList, type MarketWeek } from "@/lib/market/pos-report";
import type { Trend } from "@/lib/growth/trend";
import { addDays, daysBetween, todayInRiyadh } from "@/lib/riyadh-time";
import { loadTrendOnce } from "./growth.service";
import type { Conn } from "./types";

export const MARKET_SOURCE_URL = "https://www.sama.gov.sa/en-US/Statistics/Indices/pages/pos.aspx";
/** سنةٌ وثُلث: العامُ الماضي للأسابيع القادمة، وأربعةٌ قبله أساساً، ورمضانٌ مضى. */
const HISTORY_WEEKS = 74;
/** يُنشر الأسبوعُ يومَ الثلاثاء بعد سبته — فيُطلب من صباح الأربعاء. */
const PUBLISH_LAG_DAYS = 3;
const REPORT_BYTES_MAX = 5_000_000;
const PER_REQUEST_MS = 15_000;

export async function loadMarketWeeks(conn: Conn = db): Promise<MarketWeek[]> {
  const rows = await conn.select().from(marketWeeks).orderBy(asc(marketWeeks.weekStart));
  return rows.map((r) => ({
    weekStart: r.weekStart,
    cafes: { minor: r.cafesMinor, transactions: r.cafesTransactions },
    city: { minor: r.cityMinor, transactions: r.cityTransactions },
  }));
}

export interface MarketView { compare: MarketCompare | null; ahead: SeasonWeek[]; ramadan: RamadanAhead | null; lastWeekEnd: string }

export function marketView(trend: Trend, weeks: readonly MarketWeek[], today: string): MarketView | null {
  const last = weeks.at(-1);
  if (!last) return null;
  return { compare: compareWithMarket(trend, weeks), ahead: seasonAhead(weeks, today), ramadan: ramadanAhead(weeks, today), lastWeekEnd: addDays(last.weekStart, 6) };
}

/** المقارنةُ لكلّ من يقولها (الرئيسيّة والطابور والمستشار) مرّةً في الطلب. */
export const loadMarketOnce = cache(async (): Promise<MarketView | null> => {
  const [trend, weeks] = await Promise.all([loadTrendOnce(), loadMarketWeeks()]);
  return trend ? marketView(trend, weeks, todayInRiyadh()) : null;
});

/* ─────────────────────────── القراءة من البنك المركزيّ ─────────────────────────── */

export interface MarketSource { list: (url: string) => Promise<string>; words: (url: string) => Promise<Parameters<typeof parsePosReport>[0]> }

/* بلا اسمِ متصفّح: الموقعُ يعطي المتصفّحاتِ صفحةً تُرسم روابطُها بالجافاسكربت، وغيرَها صفحةً مكتوبةَ الروابط */
async function get(url: string): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(PER_REQUEST_MS), cache: "no-store" });
  if (!res.ok) throw new Error(`موقع البنك المركزي ردّ بـ${res.status}`);
  return res;
}

const centralBank: MarketSource = {
  list: async (url) => (await get(url)).text(),
  words: async (url) => {
    const buffer = Buffer.from(await (await get(url)).arrayBuffer());
    if (buffer.length > REPORT_BYTES_MAX) throw new Error("تقرير أكبر من المعتاد");
    return (await extractPdfWords(buffer)).words;
  },
};

/** آخرُ أسبوعٍ يُتوقَّع أنّه نُشر — الأحدُ الذي بدأه. */
export function newestPublished(today: string): string {
  const at = addDays(today, -PUBLISH_LAG_DAYS - 7);
  const weekday = new Date(`${at}T00:00:00Z`).getUTCDay();
  return addDays(at, -weekday);
}

export interface MarketSync { added: number; stillMissing: number; lastWeekEnd: string | null; problems: string[] }

/**
 * يكمل ما نقص، الأحدثُ أوّلاً، حتى `maxReports` تقريراً أو نفاد الوقت. وموضعُ الأسبوع في القائمة يُحسب
 * من أحدثها (تقريرٌ لكلّ أسبوع) ثمّ يُصحَّح بما في التقرير نفسِه — فأسبوعٌ سقط من القائمة لا يُضلّها.
 */
export async function syncMarketWeeks(
  { today = todayInRiyadh(), maxReports = 10, budgetMs = 40_000, source = centralBank, conn = db }:
  { today?: string; maxReports?: number; budgetMs?: number; source?: MarketSource; conn?: Conn } = {},
): Promise<MarketSync> {
  const startedAt = Date.now();
  const have = new Set((await loadMarketWeeks(conn)).map((w) => w.weekStart));
  const newest = newestPublished(today);
  const wanted = Array.from({ length: HISTORY_WEEKS }, (_, i) => addDays(newest, -7 * i));
  const missing = () => wanted.filter((w) => !have.has(w));
  const problems: string[] = [];
  let added = 0;
  if (missing().length === 0) return { added, stillMissing: 0, lastWeekEnd: addDays(newest, 6), problems };

  const reports: string[] = [];
  let older: string | null = MARKET_SOURCE_URL;
  const reportAt = async (i: number): Promise<string | null> => {
    while (reports.length <= i && older) {
      const page: string = older;
      const got = parseReportList(await source.list(page), page);
      if (got.reports.length === 0) { older = null; break; }
      reports.push(...got.reports);
      older = got.olderUrl;
    }
    return reports[i] ?? null;
  };

  const tried = new Set<number>();
  /** الأحدُ الأخير في أوّل تقرير القائمة — منه يُحسب موضعُ غيره. */
  let head = null as string | null;
  let shift = 0;
  const givenUp = new Set<string>();
  while (tried.size < maxReports && Date.now() - startedAt < budgetMs) {
    const target = missing().find((w) => !givenUp.has(w));
    if (!target) break;
    const guess: number = head === null ? 0 : Math.max(0, Math.floor(daysBetween(target, head) / 7) + shift);
    const index: number | undefined = [guess, guess - 1, guess - 2, guess + 1].find((i) => i >= 0 && !tried.has(i));
    if (index === undefined) { givenUp.add(target); continue; }
    tried.add(index);
    const url = await reportAt(index);
    if (!url) {
      /* قائمةٌ فارغة عطلٌ يُقال (تغيّر شكلُ الصفحة)، لا «لا جديد» */
      if (reports.length === 0) { problems.push("قائمة التقارير لم تُقرأ"); break; }
      givenUp.add(target);
      continue;
    }
    const parsed = parsePosReport(await source.words(url));
    if (!parsed.ok) { problems.push(`${parsed.reason} (${url.split("/").at(-1)})`); continue; }
    const latest = parsed.weeks.at(-1)!.weekStart;
    if (head === null) head = index === 0 ? latest : null;
    else shift = index - Math.floor(daysBetween(latest, head) / 7);
    const fresh = parsed.weeks.filter((w) => !have.has(w.weekStart));
    if (fresh.length > 0) {
      await conn.insert(marketWeeks).values(fresh.map((w) => ({
        weekStart: w.weekStart, cafesMinor: w.cafes.minor, cafesTransactions: w.cafes.transactions,
        cityMinor: w.city.minor, cityTransactions: w.city.transactions, reportUrl: url,
      }))).onConflictDoUpdate({
        target: marketWeeks.weekStart,
        set: { cafesMinor: sql`excluded.cafes_minor`, cafesTransactions: sql`excluded.cafes_transactions`, cityMinor: sql`excluded.city_minor`, cityTransactions: sql`excluded.city_transactions`, reportUrl: sql`excluded.report_url`, readAt: sql`now()` },
      });
      for (const w of fresh) have.add(w.weekStart);
      added += fresh.length;
    }
    /* لم يُنشر الأسبوعُ المنتظَر بعد — يُعاد غداً ولا يُدار حوله */
    if (index === 0 && !have.has(target) && target > latest) givenUp.add(target);
  }
  const stored = [...have].sort().at(-1);
  return { added, stillMissing: missing().length, lastWeekEnd: stored ? addDays(stored, 6) : null, problems };
}
