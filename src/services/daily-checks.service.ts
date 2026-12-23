/**
 * فحوصُ الصباح (`daily_checks`) — ما يجده التشغيلُ اليوميّ صفّاً لكلّ فحص، تقرؤه «يحتاج قرارك».
 *
 * فحصٌ يسأل مزوّداً خارجيّاً أو يعيد حسابَ كلّ شهرٍ مقفل لا يجري مع كلّ صفحة: الشريطُ يعدّ
 * البنودَ في كلّ رسم. فيجري مرّةً في الصباح (`/api/cron/daily`)، ويُقرأ آخرُ ما وجده.
 */
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { dailyChecks } from "@/db/schema";
import { balanceIsLow, type AiBalance } from "@/lib/ai/balance";
import { fetchDeepseekBalance } from "@/lib/ai/deepseek";
import type { BalanceItem } from "@/lib/finance/stock-balance";
import type { StaleFoodicsCost } from "@/lib/inventory/foodics-cost";
import { findPastEmpty, type PastEmpty } from "@/lib/inventory/past-empty";
import { BEYOND_FRESH_DAYS, BEYOND_NOTICE_MINOR } from "@/lib/inventory/real-use";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { STORED_UNITS } from "@/lib/unit-conversion";
import type { Conn } from "./types";

export type DailyCheckKind = "SEAL_DRIFT" | "AI_BALANCE" | "UNIT_COST" | "COUNT_JUMP" | "ABSENT";

export async function recordDailyCheck(kind: DailyCheckKind, payload: unknown, conn: Conn = db): Promise<void> {
  await conn.insert(dailyChecks).values({ kind, payload, checkedAt: new Date() });
}

export async function latestDailyCheck(kind: DailyCheckKind, conn: Conn = db): Promise<{ payload: unknown; checkedAt: Date } | null> {
  const [row] = await conn.select({ payload: dailyChecks.payload, checkedAt: dailyChecks.checkedAt })
    .from(dailyChecks).where(eq(dailyChecks.kind, kind))
    .orderBy(desc(dailyChecks.checkedAt)).limit(1);
  return row ?? null;
}

/** يسأل المزوّدَ عن رصيده ويحفظ الجواب — والمجهولُ يُحفظ مجهولاً بسببه. */
export async function checkAiBalance(fetchBalance: () => Promise<AiBalance> = fetchDeepseekBalance, conn: Conn = db): Promise<AiBalance> {
  const balance = await fetchBalance();
  await recordDailyCheck("AI_BALANCE", balance, conn);
  return balance;
}

/** فحصٌ أقدم من يومين لا يُنذر — لا يُقال «ينفد» عن رصيدٍ لم يُسأل عنه منذ أيّام. */
const AI_CHECK_FRESH_MS = 48 * 60 * 60_000;

export interface LowAiBalance {
  cents: number;
  currency: string;
  available: boolean;
  checkedAt: Date;
}

const get = (o: unknown, k: string): unknown => (typeof o === "object" && o !== null ? Reflect.get(o, k) : undefined);

/** ما حفظه الفحص ← رصيد. وما لا يُقرأ «غير معروف». */
export function readAiBalance(payload: unknown): AiBalance {
  const cents = get(payload, "cents");
  const currency = get(payload, "currency");
  if (get(payload, "known") === true && typeof cents === "number" && Number.isSafeInteger(cents) && typeof currency === "string") {
    return { known: true, cents, currency, available: get(payload, "available") !== false };
  }
  const reason = get(payload, "reason");
  return { known: false, reason: typeof reason === "string" ? reason : "غير معروف" };
}

/** آخرُ رصيدٍ مفحوص إن قلّ عن حدّه وكان الفحصُ حديثاً — وإلّا `null`. */
export async function loadLowAiBalance(now: Date = new Date(), conn: Conn = db): Promise<LowAiBalance | null> {
  const last = await latestDailyCheck("AI_BALANCE", conn);
  if (!last || now.getTime() - last.checkedAt.getTime() > AI_CHECK_FRESH_MS) return null;
  const b = readAiBalance(last.payload);
  if (!b.known || !balanceIsLow(b)) return null;
  return { cents: b.cents, currency: b.currency, available: b.available, checkedAt: last.checkedAt };
}

/* ── سعرُ وحدةٍ لا يُصدَّق (108) ── */

export interface UnitCostFinding { productId: string; name: string; invoiceRate: number; catalogRate: number }

/**
 * يحسب أصنافَ السعر المشكوك ويحفظها — يجري صباحاً لأنّه يقرأ بنودَ الفواتير كلَّها. ومعها في الصفّ نفسِه
 * ما قدُمت تكلفتُه في فودكس (`stale`): السؤالُ واحد — أيوافق فودكس فواتيرَنا؟
 */
export async function checkUnitCosts(conn: Conn = db): Promise<UnitCostFinding[]> {
  const { loadStaleFoodicsCosts, loadSuspectUnitCosts } = await import("./stock-balance.service");
  const [suspects, stale] = [await loadSuspectUnitCosts(conn), await loadStaleFoodicsCosts(undefined, conn)];
  const found = suspects.map((x) => ({ productId: x.productId, name: x.name, invoiceRate: x.invoiceRate, catalogRate: x.catalogRate }));
  await recordDailyCheck("UNIT_COST", { findings: found, stale }, conn);
  return found;
}

/** آخرُ ما وجده الفحص إن كان حديثاً — وفحصٌ أقدم من يومين لا يُنذر. */
export async function loadUnitCostFindings(now: Date = new Date(), conn: Conn = db): Promise<{ findings: UnitCostFinding[]; checkedAt: Date } | null> {
  const last = await latestDailyCheck("UNIT_COST", conn);
  if (!last || now.getTime() - last.checkedAt.getTime() > AI_CHECK_FRESH_MS) return null;
  const raw = get(last.payload, "findings");
  const findings = Array.isArray(raw)
    ? raw.filter((f): f is UnitCostFinding => typeof get(f, "productId") === "string" && typeof get(f, "name") === "string"
      && typeof get(f, "invoiceRate") === "number" && typeof get(f, "catalogRate") === "number")
    : [];
  return findings.length > 0 ? { findings, checkedAt: last.checkedAt } : null;
}

/** أصنافٌ تكلفتُها في فودكس غيرُ آخر فاتورة — من الفحص نفسِه، وفحصٌ أقدم من يومين لا يُنذر. */
export async function loadStaleCostFindings(now: Date = new Date(), conn: Conn = db): Promise<StaleFoodicsCost[]> {
  const last = await latestDailyCheck("UNIT_COST", conn);
  if (!last || now.getTime() - last.checkedAt.getTime() > AI_CHECK_FRESH_MS) return [];
  const raw = get(last.payload, "stale");
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is StaleFoodicsCost =>
    ["productId", "name", "packUnit"].every((k) => typeof get(f, k) === "string")
    && ["foodicsMinor", "invoiceMinor", "monthlyMinor"].every((k) => typeof get(f, k) === "number"));
}

/* ── عدٌّ لا يُصدَّق (128) ── */

export interface CountJumpFinding {
  productId: string; name: string; baseUnit: string;
  /** العدُّ المشكوك ويومُه، وما يقوله دفترُ الصنف في ذلك اليوم تقريباً (آخرُ عدٍّ يُصدَّق). */
  day: string; countedMilli: number; lastDay: string; lastMilli: number;
}

/**
 * أصنافٌ **آخرُ عدٍّ لها** قفز عن دفترها بلا شراء. وما عُدّ بعده صواباً لا يُسأل عنه: لم يعد في
 * رقمٍ واحد. يجري صباحاً وبعد كلّ مزامنةٍ لفودكس، فيزول السؤالُ في ساعته إن صُحّح هناك.
 */
export async function checkCountJumps(conn: Conn = db): Promise<CountJumpFinding[]> {
  const { loadStockBalance } = await import("./stock-balance.service");
  const { items } = await loadStockBalance(null, {}, conn);
  const found = items.flatMap((x): CountJumpFinding[] => (x.distrusted && x.count && x.distrusted.day > x.count.day
    ? [{ productId: x.productId, name: x.name, baseUnit: x.baseUnit, day: x.distrusted.day, countedMilli: x.distrusted.milli, lastDay: x.count.day, lastMilli: x.count.milli }]
    : []));
  await recordDailyCheck("COUNT_JUMP", { findings: found, beyond: beyondUsual(items, todayInRiyadh()), pastEmpty: await pastEmpty(items, conn) }, conn);
  return found;
}

/** ما بيع ورفُّه فارغٌ في الحساب — وآخرُ شرائه لما وُجد وحده: استعلامٌ لا يُدفع كلَّ ساعةٍ عن لا شيء. */
async function pastEmpty(items: readonly BalanceItem[], conn: Conn): Promise<PastEmpty[]> {
  const found = findPastEmpty(items);
  if (found.length === 0) return [];
  const { loadPurchaseHabits } = await import("./order-list.service");
  return findPastEmpty(items, await loadPurchaseHabits(new Map(found.map((x) => [x.productId, x.baseUnit] as const)), conn));
}

const pastEmptySchema = z.array(z.object({
  productId: z.string(), name: z.string(), baseUnit: z.enum(STORED_UNITS), countDay: z.string(), countedMilli: z.number(), beyondMilli: z.number(), days: z.number(),
  last: z.object({ day: z.string(), supplierName: z.string(), rhythmDays: z.number().nullable() }).nullable(),
}));

/** من فحص العدّ نفسِه — وفحصٌ أقدم من يومين لا يُسأل منه. */
export async function loadPastEmpty(now: Date = new Date(), conn: Conn = db): Promise<PastEmpty[]> {
  const last = await latestDailyCheck("COUNT_JUMP", conn);
  if (!last || now.getTime() - last.checkedAt.getTime() > AI_CHECK_FRESH_MS) return [];
  const read = pastEmptySchema.safeParse(get(last.payload, "pastEmpty"));
  return read.success ? read.data : [];
}

export async function loadCountJumps(now: Date = new Date(), conn: Conn = db): Promise<CountJumpFinding[]> {
  const last = await latestDailyCheck("COUNT_JUMP", conn);
  if (!last || now.getTime() - last.checkedAt.getTime() > AI_CHECK_FRESH_MS) return [];
  const raw = get(last.payload, "findings");
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is CountJumpFinding =>
    ["productId", "name", "baseUnit", "day", "lastDay"].every((k) => typeof get(f, k) === "string")
    && ["countedMilli", "lastMilli"].every((k) => typeof get(f, k) === "number"));
}

/** صنفٌ خرج منه في جرده الأخير أكثرُ ممّا يخرج عادةً لمثل ما بيع (`lib/inventory/real-use.ts`). */
export interface BeyondUsualFinding {
  productId: string; name: string; baseUnit: string;
  from: string; to: string; counts: number;
  leftMilli: number; usualMilli: number; beyondMilli: number; beyondMinor: number;
}

/** ما يستحقّ السؤال: زيادةٌ لها ثمن، في جردٍ قريب، وعدُّه مُصدَّق — والأغلى أوّلاً. */
export function beyondUsual(items: readonly Pick<BalanceItem, "productId" | "name" | "baseUnit" | "lastCount" | "distrusted">[], today: string): BeyondUsualFinding[] {
  return items.flatMap((x): BeyondUsualFinding[] => {
    const l = x.lastCount;
    if (!l || l.beyondMinor === null || l.beyondMinor < BEYOND_NOTICE_MINOR || l.to < addDays(today, -BEYOND_FRESH_DAYS) || x.distrusted?.day === l.to) return [];
    return [{
      productId: x.productId, name: x.name, baseUnit: x.baseUnit, from: l.from, to: l.to, counts: l.counts,
      leftMilli: l.leftMilli, usualMilli: l.usualMilli, beyondMilli: l.beyondMilli, beyondMinor: l.beyondMinor,
    }];
  }).sort((a, b) => b.beyondMinor - a.beyondMinor);
}

/** من فحص العدّ نفسِه: الجردُ واحدٌ وقراءتُه واحدة. */
export async function loadBeyondUsual(now: Date = new Date(), conn: Conn = db): Promise<BeyondUsualFinding[]> {
  const last = await latestDailyCheck("COUNT_JUMP", conn);
  if (!last || now.getTime() - last.checkedAt.getTime() > AI_CHECK_FRESH_MS) return [];
  const raw = get(last.payload, "beyond");
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is BeyondUsualFinding =>
    ["productId", "name", "baseUnit", "from", "to"].every((k) => typeof get(f, k) === "string")
    && ["counts", "leftMilli", "usualMilli", "beyondMilli", "beyondMinor"].every((k) => typeof get(f, k) === "number"));
}
