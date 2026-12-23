/**
 * المشترى والمباع والمتوقَّع متبقّياً — **بلا اشتراط جرد**.
 *
 * قالها أحمد (١٢ أكتوبر ٢٠٢٦): «المفترض يحسب لي كامل المشترى والمباع بغضّ النظر عن الجرد
 * ويحسب كم ضايع منها؛ لو كان في جرد هذي نقطة إضافيّة جيّدة». فالأصل:
 *
 *   **المتوقَّع متبقّياً = كلُّ ما اشتُري منذ البداية − كلُّ ما بِيع منه − الهدر المسجَّل**
 *
 * والجردُ — إن وُجد — يقول كم ضاع: **الضائع = المتوقَّع يومَ العدّ − المعدود**. بلا عدٍّ يبقى
 * «المتوقَّع» ولا يُقال «ضاع» شيء: قد يكون على الرفّ.
 *
 * والمشترى يُحسَب **من المصدرين معاً** — فواتيرِنا المربوطة وما أُدخل في فودكس — ويُؤخَذ
 * أكملُهما عند كلّ تاريخ (أحمد، ١٢ أكتوبر ٢٠٢٦: «حساب المشترى من فودكس والفواتير ويشوف
 * إيش اللي أدقّ»). الشراءُ يسقط من سجلٍّ ولا يُخترَع فيه: فاتورةٌ لم تُربَط، أو بضاعةٌ لم
 * تُدخَل في فودكس — فالأكملُ هو الأدقّ. والمقارنةُ **تراكميّة**: فاتورةٌ بتاريخ ٣٠ يونيو
 * أُدخلت في فودكس ٢ يوليو لا تُحسَب مرّتين. والرقمان يُعرَضان معاً ويُقال أيُّهما اعتُمد.
 */
import type { StoredUnit } from "@/lib/unit-conversion";
import { daysBetween } from "@/lib/riyadh-time";
import { varianceCostMinor } from "@/lib/inventory/purchases";
import { realMilli, type LastCount, type RealUse } from "@/lib/inventory/real-use";
import { SUSPECT_FLOOR_MINOR, SUSPECT_GAP_MULTIPLE } from "./stock-flow";

export type PurchaseSource = "INVOICES" | "FOODICS" | "SAME";

export const PURCHASE_SOURCE_LABEL: Record<PurchaseSource, string> = {
  INVOICES: "الفواتير أكمل",
  FOODICS: "فودكس أكمل",
  SAME: "المصدران متفقان",
};

/** دون هذا الفرق (بنقاط الأساس) يُعدّ المصدران متّفقَين. */
export const SOURCES_AGREE_BP = 200;

/** كمّيّاتُ مدًى واحد بالمِلّي المعياريّ. */
export interface RangeFigures {
  /** فواتيرُنا المربوطة — `null` غير معروفة (لم يُربَط، أو بندٌ بلا كمّيّة). */
  invoicesMilli: number | null;
  invoicesMinor: number;
  /** ما أُدخل في فودكس — `null` لا عبوةَ معروفة للصنف. */
  foodicsMilli: number | null;
  foodicsMinor: number;
  /** المباعُ منه بحسب الوصفات — `null` لا وصفةَ تصل إليه. */
  soldMilli: number | null;
  staffMilli: number;
  wasteMilli: number;
}

export interface BalanceItemInput {
  productId: string;
  name: string;
  baseUnit: StoredUnit;
  rateMilliMinor: number | null;
  /** المدّةُ المعروضة، ومنذ البداية حتى عشيّتها (`null` لكلّ الوقت)، وحتى آخرها، وحتى يوم العدّ. */
  period: RangeFigures;
  before: RangeFigures | null;
  toDate: RangeFigures;
  /** ما زادته الوصفاتُ القديمة على كمّيّاتها اليوم منذ البداية (`withTodaysQuantities`). */
  recipeFixMilli?: number;
  /**
   * ما سجّله فودكس مصروفاً منه في وقته حتى آخر المدّة — شاهدٌ لا يُحسب به ربح. وصفةٌ كُتبت في أكتوبر
   * تُطبَّق على مايو فتقول ١٠٩ كيلو من بنٍّ لم يدخل المقهى إلّا في سبتمبر، وفودكس يقول ٣٧. `null` لا يُعرف.
   */
  recordedMilli?: number | null;
  toCount: RangeFigures | null;
  count: { day: string; milli: number; source: "OURS" | "FOODICS" } | null;
  /** عدٌّ أحدثُ منه لا يُصدَّق (قفز عن دفتر الصنف بلا شراء) — استُبعد ويُسمّى. */
  distrusted?: { day: string; milli: number } | null;
  /** آخرُ `COVER_WINDOW_DAYS` يوماً حتى آخر المدّة — معدّلُ الصرف اليوميّ. `null` لا يُحسب. */
  recent?: RangeFigures | null;
  /** آخرُ `DORMANT_DAYS` منها — صنفٌ لم يُصرف منه شيءٌ فيها تُرك، ومتوسّطُ الشهر لا يُحييه. */
  lately?: RangeFigures | null;
  /** عادةُ الصرف من الجرود، وما بيع بكمّيّات الوصفة اليوم في النافذة وبعد العدّ (`real-use.ts`). */
  use?: { steps: number; learned: RealUse | null; last: LastCount | null; recentMilli: number; sinceCountMilli: number };
  /** كم يوماً من النافذة كان الصنفُ يُصرف فيها (`coverWindowDays`) — الغائبُ: النافذةُ كلُّها. */
  recentDays?: number;
}

/** نافذةُ معدّل الصرف: أربعةُ أسابيع — تحمل أيّامَ الأسبوع كلَّها مرّاتٍ متساوية. */
export const COVER_WINDOW_DAYS = 28;
/** صنفٌ بيع يومين لا يُقاس معدّلُه بهما: أسبوعٌ على الأقلّ. */
const NEW_ITEM_MIN_DAYS = 7;

/**
 * على كم يومٍ يُقسم صرفُ النافذة: كلُّها، إلّا صنفاً بدأ صرفُه فيها — بنٌّ دخل قبل أسبوعٍ وقُسم على ثمانيةٍ
 * وعشرين بدا يكفي ٢٦٥ يوماً وهو ربعُها. `firstUse` أوّلُ يومٍ صُرف فيه قطّ.
 */
export function coverWindowDays(firstUse: string | null, to: string): number {
  if (firstUse === null) return COVER_WINDOW_DAYS;
  return Math.min(COVER_WINDOW_DAYS, Math.max(NEW_ITEM_MIN_DAYS, daysBetween(firstUse, to) + 1));
}
/** أسبوعان بلا صرفٍ من صنفٍ كان يُصرف: استُبدل غيرُه به (بنٌّ انتهى موسمُه) — لا يُطلب من جديد. */
export const DORMANT_DAYS = 14;
/** يُنبَّه على ما يكفي أقلَّ من هذا — أسبوعٌ يكفي لطلب البنّ ووصوله. */
export const COVER_WARN_DAYS = 7;

export type BalanceNote =
  /** لا شراءَ معروفاً له من أيّ مصدر. */
  | "NO_PURCHASES"
  | "NO_RECIPE"
  /** بِيع منه أكثر ممّا اشتُري — شراءٌ لم يُسجَّل. */
  | "SOLD_MORE_THAN_BOUGHT"
  /** بيع منه ولم يُسجَّل له شراءٌ قطّ، لا في الفواتير ولا في فودكس. */
  | "NEVER_BOUGHT"
  /** بدا كذلك بوصفةٍ صُحّحت بعده، أو طُبّقت على ما قبلها — لا شراءَ ينقص. */
  | "OLD_RECIPE"
  /** الضائعُ فوق عشرة أضعاف ما بِيع — عدٌّ أو كمّيّةُ شراءٍ أُدخلت خطأً. */
  | "SUSPECT_ENTRY"
  /** كمّيّةُ أحد المصدرين لا يصدّقها العدُّ ويصدّق الآخر (`unbelievableSource`) — فحُسب بالآخر. */
  | "FOODICS_NOT_BELIEVED" | "INVOICES_NOT_BELIEVED";

export const BALANCE_NOTE_LABEL: Record<BalanceNote, string> = {
  NO_PURCHASES: "لا شراء مسجّل لهذا الصنف، لا في الفواتير المربوطة ولا في فودكس",
  NO_RECIPE: "لا وصفة تستخدم هذا الصنف، فالمباع منه غير معروف",
  SOLD_MORE_THAN_BOUGHT: "المباع منه أكثر من المشتريات المسجّلة، فهناك مشتريات لم تُسجَّل",
  NEVER_BOUGHT: "يُباع ولم يُسجَّل له شراء قط، لا في الفواتير ولا في فودكس",
  OLD_RECIPE: "بدا المباع أكثر من المشترى لأن الوصفة تُحسب على أيام لم يُصرف فيها هذا القدر، ولا فاتورة تنقصه",
  SUSPECT_ENTRY: "رقم مشكوك فيه: ربما جرد أو كمية شراء أُدخلت خطأً",
  FOODICS_NOT_BELIEVED: "كمية الشراء في فودكس لا يصدّقها آخر جرد، فحُسب بالفواتير وحدها. صحّح الكمية في فودكس",
  INVOICES_NOT_BELIEVED: "كمية الشراء في الفواتير لا يصدّقها آخر جرد، فحُسب بفودكس وحده. راجع حجم العبوة في بنود الفواتير",
};

export interface BalanceItem {
  productId: string;
  name: string;
  baseUnit: StoredUnit;
  /** أيُّ المصدرين أكمل منذ البداية — `null` لا شراءَ معروفاً من أيّهما. */
  source: PurchaseSource | null;
  /** ما يقوله كلُّ مصدرٍ منذ البداية — يُعرَضان معاً. `null` غير معروف. */
  invoicesToDateMilli: number | null;
  foodicsToDateMilli: number | null;
  purchasedMilli: number | null;
  purchasedMinor: number | null;
  soldMilli: number | null;
  soldMinor: number | null;
  staffMilli: number;
  wasteMilli: number;
  /** المتوقَّع متبقّياً في آخر المدّة — `null` إن جُهل المشترى أو المباع. */
  expectedMilli: number | null;
  expectedMinor: number | null;
  /** ما بِيع فوق المشترى بكمّيّات الوصفة اليوم (موجب) — صفرٌ لا نقص. وهو ما يُسأل عن فاتورته. */
  shortMilli: number;
  shortMinor: number | null;
  count: BalanceItemInput["count"];
  distrusted: { day: string; milli: number } | null;
  /** المتوقَّع يومَ العدّ ناقصاً المعدود. موجبٌ ضاع، سالبٌ وُجد أكثر ممّا سُجّل شراؤه. */
  lostMilli: number | null;
  lostMinor: number | null;
  notes: BalanceNote[];
  /**
   * كم يكفي — من آخر عدٍّ لا من «كلّ ما اشتُري»: المعدودُ + ما اشتُري بعده − ما صُرف بعده
   * (`onShelfMilli`)، مقسوماً على صرف اليوم في آخر أربعة أسابيع. `null` بلا عدٍّ أو بلا صرفٍ معروف.
   * تقديرٌ يُسمّى تقديراً — ويُبنى على العدّ لأنّ المشترى منذ البداية ناقصٌ في أصنافٍ كثيرة.
   * والصرفُ ما يخرج فعلاً إن عُرفت عادتُه من الجرود، وإلّا ما تقوله الوصفات.
   *
   * `beyondMilli` ما صُرف **فوق** كلّ ما كان على الرفّ: دفترٌ نزل تحت الصفر. كان يُقصّ عند الصفر فيُقال
   * «نفد أو يكاد» عن صنفٍ يُباع كلَّ يوم (`soldPastEmpty`).
   */
  cover: { onShelfMilli: number; onShelfMinor: number | null; dailyUseMilli: number; daysLeft: number | null; beyondMilli: number } | null;
  /** عادةُ الصرف: كم يخرج فعلاً مقابل الوصفة، وفرقُ آخر أربعة أسابيع — `null` لم تُعرف بعد. */
  realUse: (RealUse & { recipeMilli: number; realMilli: number; extraMinor: number | null }) | null;
  /** كم مدّةً بين جردين قيست للصنف في شهرين ونصف — دون `MIN_USE_COUNTS` «لم يكتمل قياسه». */
  useCounts: number;
  /** آخرُ جردٍ مقابل العادة قبله — `null` لا عادةَ تُقاس عليها. */
  lastCount: (LastCount & { beyondMinor: number | null }) | null;
}

/**
 * صنفٌ بِيع منه فوق كلّ ما كان على رفّه بصرف ثلاثة أيّامٍ فأكثر: **الرفُّ لا يُباع منه وهو فارغ**، فالتقديرُ هو
 * الخطأ لا الرفّ — شراءٌ لم يُسجَّل أو عدٌّ ناقص. قيس على ٨٥ يوماً: ١٥٣ من ٢٤٦ مرّةً قيل فيها «نفد أو يكاد»
 * كان الصنفُ يُباع بعدها، والأسئلةُ بهذا الحدّ تسعة. ودونه فرقُ جرعةٍ أو يومُ توصيل.
 */
export const PAST_EMPTY_DAYS = 3;
export function soldPastEmpty(cover: Pick<NonNullable<BalanceItem["cover"]>, "dailyUseMilli" | "beyondMilli"> | null): boolean {
  return cover !== null && cover.dailyUseMilli > 0 && cover.beyondMilli >= cover.dailyUseMilli * PAST_EMPTY_DAYS;
}

/**
 * ما قد ينفد: يكفي أقلَّ من `days` يوماً، الأقربُ نفاداً أوّلاً — القاعدةُ الواحدة لتنبيه
 * «قد ينفد خلال أسبوع» في المشترى والمباع ولقائمة الطلب. وما لا صرفَ معروفاً له
 * (`daysLeft` فارغ) ليس «ينفد»: لا يُعرَف متى. وكذلك ما كذّب البيعُ تقديرَه: يُعدّ أوّلاً.
 */
export function runningOut<T extends { cover: Pick<NonNullable<BalanceItem["cover"]>, "daysLeft" | "dailyUseMilli" | "beyondMilli"> | null }>(items: readonly T[], days: number = COVER_WARN_DAYS): T[] {
  return items
    .filter((x) => x.cover !== null && x.cover.daysLeft !== null && x.cover.daysLeft < days && !soldPastEmpty(x.cover))
    .sort((a, b) => a.cover!.daysLeft! - b.cover!.daysLeft!);
}

/** ما يكفي أكثرَ من شهرين: مالٌ نائمٌ على الرفّ، ولا يُطلب منه الآن. */
export const LONG_COVER_DAYS = 60;
/** دون هذا على الرفّ لا يُذكر — علبةُ شاي تكفي سنةً لا تشغل أحداً. */
export const LONG_COVER_MIN_MINOR = 200_00;

export interface LongCover {
  productId: string;
  name: string;
  baseUnit: StoredUnit;
  daysLeft: number;
  onShelfMilli: number;
  /** ثمنُ ما على الرفّ، وما زاد منه على شهرين. */
  onShelfMinor: number;
  beyondMinor: number;
}

/** ما يكفي طويلاً، الأكثرُ مالاً بعد الشهرين أوّلاً. وما لا سعرَ له أو لا صرفَ لا يدخل: لا يُعرف كم يكفي ولا بكم. */
export function longCover(items: readonly Pick<BalanceItem, "productId" | "name" | "baseUnit" | "cover">[], minMinor = LONG_COVER_MIN_MINOR): LongCover[] {
  return items.flatMap((x): LongCover[] => {
    const c = x.cover;
    if (!c || c.daysLeft === null || c.daysLeft < LONG_COVER_DAYS || c.onShelfMinor === null || c.onShelfMinor < minMinor) return [];
    const beyondMilli = c.onShelfMilli - c.dailyUseMilli * LONG_COVER_DAYS;
    return [{
      productId: x.productId, name: x.name, baseUnit: x.baseUnit, daysLeft: c.daysLeft, onShelfMilli: c.onShelfMilli,
      onShelfMinor: c.onShelfMinor, beyondMinor: Math.round((c.onShelfMinor * beyondMilli) / c.onShelfMilli),
    }];
  }).sort((a, b) => b.beyondMinor - a.beyondMinor);
}

/** ما على الرفّ الآن بتقديره: ما عُرف له كم يكفي، الأقربُ نفاداً أوّلاً. وما لا صرفَ له لا يُرتَّب بأيّامٍ لا تُعرف. */
export function shelfNow<T extends Pick<BalanceItem, "cover" | "name">>(items: readonly T[]): T[] {
  return items
    .filter((x) => x.cover !== null && x.cover.daysLeft !== null)
    .sort((a, b) => a.cover!.daysLeft! - b.cover!.daysLeft! || a.name.localeCompare(b.name, "ar"));
}

/** الأكملُ من المصدرين حتى تاريخ: كمّيّتُه وقيمتُه. `null` لا يُعرَف من أيّهما. */
function best(r: RangeFigures): { milli: number; minor: number } | null {
  const ours = r.invoicesMilli === null ? null : { milli: r.invoicesMilli, minor: r.invoicesMinor };
  const theirs = r.foodicsMilli === null ? null : { milli: r.foodicsMilli, minor: r.foodicsMinor };
  if (ours === null) return theirs;
  if (theirs === null) return ours;
  return theirs.milli > ours.milli ? theirs : ours;
}

/** أيُّ المصدرين أكمل منذ البداية؟ — للعرض بجانب الرقمين. */
export function chooseSource(toDate: RangeFigures): PurchaseSource | null {
  const { invoicesMilli: ours, foodicsMilli: theirs } = toDate;
  if (ours === null && theirs === null) return null;
  if (ours === null) return "FOODICS";
  if (theirs === null) return "INVOICES";
  const large = Math.max(ours, theirs);
  if (large === 0 || Math.abs(ours - theirs) * 10_000 <= large * SOURCES_AGREE_BP) return "SAME";
  return theirs > ours ? "FOODICS" : "INVOICES";
}

/** المصدران متباعدان بهذا فأكثر: خطأُ إدخالٍ لا فاتورةٌ سقطت من أحدهما. */
export const SOURCES_APART_RATIO = 5;

/** أيفوق الضائعُ عشرةَ أضعاف ما بِيع وبألف ريالٍ فأكثر؟ */
const beyondBelief = (lostMilli: number, lostMinor: number | null, soldMilli: number) =>
  lostMinor !== null && Math.abs(lostMinor) >= SUSPECT_FLOOR_MINOR && Math.abs(lostMilli) > Math.max(0, soldMilli) * SUSPECT_GAP_MULTIPLE;

/**
 * «الأكملُ هو الأدقّ» إلّا رقماً كُتب خطأً: كاساتُ ١٢ أونص ٥٣٬٠٠٠ في فودكس و٥٬٠٠٠ في الفاتورة، والمعدودُ ٦٩٠ —
 * فزاد «المتوقَّع بقاؤه» ٨٬٥٢٣ ريالاً لا وجودَ لها. لا يُستبعد مصدرٌ إلّا والعدُّ يكذّبه ويصدّق الآخرَ معاً.
 */
export function unbelievableSource(toCount: RangeFigures | null, countMilli: number | null, cost: (milli: number) => number | null): "FOODICS" | "INVOICES" | null {
  if (toCount === null || countMilli === null || toCount.soldMilli === null) return null;
  const { invoicesMilli: ours, foodicsMilli: theirs, soldMilli, wasteMilli } = toCount;
  if (ours === null || theirs === null) return null;
  const small = Math.min(ours, theirs);
  if (small <= 0 || Math.max(ours, theirs) < small * SOURCES_APART_RATIO) return null;
  const lost = (bought: number) => bought - soldMilli - wasteMilli - countMilli;
  const wrong = (bought: number) => beyondBelief(lost(bought), cost(lost(bought)), soldMilli);
  if (!wrong(Math.max(ours, theirs)) || wrong(small) || small - soldMilli - wasteMilli < 0) return null;
  return theirs > ours ? "FOODICS" : "INVOICES";
}

const without = <R extends RangeFigures | null | undefined>(r: R, dropped: "FOODICS" | "INVOICES" | null): R =>
  !r || dropped === null ? r : dropped === "FOODICS" ? { ...r, foodicsMilli: null, foodicsMinor: 0 } : { ...r, invoicesMilli: null, invoicesMinor: 0 };

const remaining = (r: RangeFigures): number | null => {
  const b = best(r);
  return b === null || r.soldMilli === null ? null : b.milli - r.soldMilli - r.wasteMilli;
};

export function buildBalanceItem(input: BalanceItemInput): BalanceItem {
  const cost = (milli: number | null) => varianceCostMinor(milli, input.rateMilliMinor, input.baseUnit);
  const dropped = unbelievableSource(input.toCount, input.count?.milli ?? null, cost);
  const i: BalanceItemInput = dropped === null ? input : {
    ...input, period: without(input.period, dropped), before: without(input.before, dropped),
    toDate: without(input.toDate, dropped), toCount: without(input.toCount, dropped),
  };
  const source = chooseSource(i.toDate);
  /* مشترى المدّة = الأكملُ حتى آخرها − الأكملُ حتى عشيّتها: تراكميٌّ فلا يُحسَب شراءٌ مرّتين */
  const end = best(i.toDate);
  const start = i.before === null ? { milli: 0, minor: 0 } : best(i.before) ?? { milli: 0, minor: 0 };
  const period = end === null ? { milli: null, minor: null } : { milli: end.milli - start.milli, minor: end.minor - start.minor };
  const expectedMilli = remaining(i.toDate);
  const notes: BalanceNote[] = dropped === null ? [] : [dropped === "FOODICS" ? "FOODICS_NOT_BELIEVED" : "INVOICES_NOT_BELIEVED"];
  if (end === null) notes.push("NO_PURCHASES");
  if (i.toDate.soldMilli === null) notes.push("NO_RECIPE");
  /* الأقلُّ من قولين: وصفاتُنا بعد تصحيحها، وما سجّله فودكس في وقته — لا تُتَّهم فاتورةٌ بوصفةٍ متأخّرة */
  const byRecipes = expectedMilli === null ? 0 : -expectedMilli - Math.max(0, i.recipeFixMilli ?? 0);
  const recorded = i.recordedMilli ?? null;
  const byFoodics = recorded === null || end === null ? byRecipes : recorded + i.toDate.wasteMilli - end.milli;
  const shortMilli = Math.max(0, Math.min(byRecipes, byFoodics));
  if (shortMilli > 0) notes.push(end !== null && end.milli === 0 ? "NEVER_BOUGHT" : "SOLD_MORE_THAN_BOUGHT");
  else if (expectedMilli !== null && expectedMilli < 0) notes.push("OLD_RECIPE");

  let lostMilli: number | null = null;
  if (i.count !== null && i.toCount !== null) {
    const expectedAtCount = remaining(i.toCount);
    /* متوقَّعٌ سالبٌ يومَ العدّ: المشترى المسجَّل ناقص — لا يُقاس عليه ضياع */
    if (expectedAtCount !== null && expectedAtCount >= 0) lostMilli = expectedAtCount - i.count.milli;
  }
  let lostMinor = cost(lostMilli);
  const soldToCount = i.toCount?.soldMilli ?? 0;
  if (lostMilli !== null && beyondBelief(lostMilli, lostMinor, soldToCount)) {
    lostMilli = null; lostMinor = null;
    notes.push("SUSPECT_ENTRY");
  }
  /* ── كم يكفي: من آخر عدٍّ لا ضائعَ مشكوكٌ فيه ── */
  let cover: BalanceItem["cover"] = null;
  if (i.count !== null && i.toCount !== null && i.recent && i.recent.soldMilli !== null && !notes.includes("SUSPECT_ENTRY")) {
    const boughtSince = end !== null && best(i.toCount) !== null ? end.milli - best(i.toCount)!.milli : null;
    const known = i.toDate.soldMilli !== null && i.toCount.soldMilli !== null;
    const usedSince = !known ? null : i.use ? realMilli(i.use.sinceCountMilli, i.use.learned) : i.toDate.soldMilli! - i.toCount.soldMilli!;
    if (boughtSince !== null && usedSince !== null) {
      const bookMilli = i.count.milli + boughtSince - usedSince - (i.toDate.wasteMilli - i.toCount.wasteMilli);
      const onShelfMilli = Math.max(0, bookMilli);
      const dormant = i.lately?.soldMilli === 0;
      const dailyUseMilli = dormant ? 0 : Math.round((i.use ? realMilli(i.use.recentMilli, i.use.learned) : i.recent.soldMilli) / (i.recentDays ?? COVER_WINDOW_DAYS));
      cover = { onShelfMilli, onShelfMinor: cost(onShelfMilli), dailyUseMilli, daysLeft: dailyUseMilli > 0 ? Math.floor(onShelfMilli / dailyUseMilli) : null, beyondMilli: Math.max(0, -bookMilli) };
    }
  }
  const learned = i.use?.learned ?? null;
  const realRecent = i.use ? realMilli(i.use.recentMilli, learned) : 0;
  return {
    realUse: learned === null ? null : {
      ...learned, recipeMilli: i.use!.recentMilli, realMilli: realRecent, extraMinor: cost(realRecent - i.use!.recentMilli),
    },
    useCounts: i.use?.steps ?? 0,
    lastCount: i.use?.last ? { ...i.use.last, beyondMinor: cost(i.use.last.beyondMilli) } : null,
    cover, distrusted: i.distrusted ?? null,
    productId: i.productId, name: i.name, baseUnit: i.baseUnit, source,
    /* الرقمان كما سُجّلا — والمستبعَدُ منهما يُرى ليُصحَّح في مصدره */
    invoicesToDateMilli: input.toDate.invoicesMilli, foodicsToDateMilli: input.toDate.foodicsMilli,
    purchasedMilli: period.milli, purchasedMinor: period.minor,
    soldMilli: i.period.soldMilli, soldMinor: cost(i.period.soldMilli),
    staffMilli: i.period.staffMilli, wasteMilli: i.period.wasteMilli,
    expectedMilli, expectedMinor: cost(expectedMilli),
    shortMilli, shortMinor: cost(shortMilli),
    count: i.count, lostMilli, lostMinor, notes,
  };
}

export interface BalanceTotals {
  purchasedMinor: number;
  /** كم صنفاً كلُّ مصدرٍ فيه أكمل، وكم اتّفقا. */
  invoicesBetter: number;
  foodicsBetter: number;
  sourcesAgree: number;
  soldMinor: number;
  /** المتوقَّع متبقّياً (الموجب) — وما بِيع فوق المشترى على حدة. */
  expectedMinor: number;
  shortPurchasesMinor: number;
  /** الضائع (موجب) والزائد (سالب) لا يتقاصّان. `null` لا صنفَ عُدّ. */
  lostMinor: number | null;
  foundMinor: number | null;
  counted: number;
  items: number;
}

export function totalBalance(items: readonly BalanceItem[]): BalanceTotals {
  const counted = items.filter((x) => x.lostMinor !== null);
  const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);
  return {
    purchasedMinor: sum(items.map((x) => x.purchasedMinor ?? 0)),
    invoicesBetter: items.filter((x) => x.source === "INVOICES").length,
    foodicsBetter: items.filter((x) => x.source === "FOODICS").length,
    sourcesAgree: items.filter((x) => x.source === "SAME").length,
    soldMinor: sum(items.map((x) => x.soldMinor ?? 0)),
    expectedMinor: sum(items.map((x) => Math.max(0, x.expectedMinor ?? 0))),
    shortPurchasesMinor: sum(items.map((x) => x.shortMinor ?? 0)),
    lostMinor: counted.length === 0 ? null : sum(counted.map((x) => Math.max(0, x.lostMinor ?? 0))),
    foundMinor: counted.length === 0 ? null : sum(counted.map((x) => Math.min(0, x.lostMinor ?? 0))),
    counted: counted.length, items: items.length,
  };
}

/**
 * سعرُ الوحدة من الفواتير يخالف كلفةَ الكتالوج أضعافاً — مواصفةُ عبوةٍ خاطئةٌ على الأغلب.
 *
 * ماءٌ قيّدته الفواتيرُ ١١٩٬١٦٠ قارورةً بـ٦٩٠ ريالاً: نصفُ هللةٍ للقارورة والكتالوجُ ٩٦ هللة — عبوةٌ
 * كُتبت «٢٤ × ٢٤» مكان «٢٤». وتكلفةُ المبيعات في «الربح» تأخذ سعرَ الفواتير قبل الكتالوج، فخطأُ
 * العبوة يُصغّر تكلفةَ ما بِيع منه بالنسبة نفسها ويُكبر الربح. يُقال ولا يُصحَّح من نفسه: قد يكون
 * الكتالوجُ هو القديم — والتصحيحُ مواصفةُ العبوة بيد صاحب المقهى.
 */
export const UNIT_COST_SUSPECT_RATIO = 3;

export function unitCostSuspect(invoiceRate: number | null, catalogRate: number | null): boolean {
  if (invoiceRate === null || catalogRate === null || invoiceRate <= 0 || catalogRate <= 0) return false;
  const r = invoiceRate / catalogRate;
  return r > UNIT_COST_SUSPECT_RATIO || r < 1 / UNIT_COST_SUSPECT_RATIO;
}

