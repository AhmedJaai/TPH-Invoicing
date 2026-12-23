/**
 * مسارُ الشهر — «كم يلزم أن أبيع؟ وأين نحن من الشهر؟ وعلى كم يستقرّ؟» (أحمد، ٢٢ ديسمبر ٢٠٢٦).
 *
 * كان التطبيقُ يقول للشهر الجاري «بعد كل ما عليك −21,789»: يطرح إيجارَ الشهر كلِّه ورواتبَه كلَّها من
 * مبيعاتِ واحدٍ وعشرين يوماً. رقمٌ صحيحُ الجمع كاذبُ المعنى — يُخيف كلَّ شهرٍ حتى يومه الأخير. فهنا
 * تُقابَل مصاريفُ الشهر كلِّه بمبيعات الشهر كلِّه: ما بيع، والأيّامُ الباقية بمعتاد أيّامها.
 *
 *   ما يبقى من البيعة = صافيها (بلا ضريبة) − ما يكبر معها (المكوّنات ورسوم الشبكة)
 *   ما يلزم بيعُه     = مصاريفُ الشهر الثابتة ÷ نسبة ما يبقى
 *   مصيرُ الشهر       = ما بقي من بيعاته كلِّها − مصاريفه الثابتة
 *
 * وتحويلاتُ المالك مصروفٌ في قائمة الدخل (قرارُه)، لكنّها قرارُه هو لا تكلفةُ المقهى: فتُعرض درجةً
 * ثانيةً فوق مصاريف المقهى، لا تُخلط بها. فيُعرف أيُّ يومٍ غطّى المقهى نفسَه، وأيُّ يومٍ غطّى ما سُحب منه.
 *
 * والأيّامُ الباقية تُقدَّر بمتوسّط أيّام الأسبوع نفسها في أسابيعها الأربعة الأخيرة — لا بصفحة «التوقّع»
 * (منعزلةٌ بقراره). والمدى ليس رأياً: خطأُ الطريقة نفسِها حين طُبّقت على كلّ يومٍ من الشهرين الماضيين.
 *
 * دالّةٌ خالصة. المالُ هللاتٌ صحيحة، والمجهولُ `null`.
 */
import { addDays, daysInMonth, monthEndDay } from "@/lib/riyadh-time";

/** كم أسبوعاً يُبنى عليه معتادُ اليوم. */
export const USUAL_WEEKS = 4;
/** كم يوماً ماضياً تُجرَّب عليه الطريقةُ لمعرفة خطئها، وأدنى ما يكفي لقول مدى. */
export const TRIAL_ORIGINS = 56;
export const MIN_TRIALS = 14;

export type DailyPaid = ReadonlyMap<string, number>;

/** متوسّطُ آخر أربعة أيّامٍ من يوم الأسبوع نفسِه حتى `through` — يومُ إغلاقٍ يُتخطّى ولا يُحسب صفراً. */
export function usualOf(daily: DailyPaid, day: string, through: string): number | null {
  const found: number[] = [];
  let d = day;
  while (d > through) d = addDays(d, -7);
  for (let back = 0; back < USUAL_WEEKS + 2 && found.length < USUAL_WEEKS; back++, d = addDays(d, -7)) {
    const v = daily.get(d);
    if (v !== undefined && v > 0) found.push(v);
  }
  return found.length < 2 ? null : Math.round(found.reduce((a, b) => a + b, 0) / found.length);
}

const quantile = (sorted: readonly number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

/**
 * خطأُ الطريقة نفسِها: لكلّ يومٍ مضى، ماذا كانت تقول عن الأيّام التالية وكم كانت؟ — نقاطُ أساسٍ من
 * المقدَّر (١٠٬٠٠٠ = أصاب). أخطاءُ مجموع `horizon` يوماً لا اليوم الواحد: الأخطاءُ يمحو بعضُها بعضاً.
 */
export function trialSpread(daily: DailyPaid, through: string, horizon: number): { lowBp: number; highBp: number } | null {
  if (horizon <= 0) return null;
  const ratios: number[] = [];
  for (let i = 0; i < TRIAL_ORIGINS; i++) {
    const origin = addDays(through, -horizon - i);
    let said = 0;
    let was = 0;
    let complete = true;
    for (let k = 1; k <= horizon; k++) {
      const d = addDays(origin, k);
      const usual = usualOf(daily, d, origin);
      if (usual === null) { complete = false; break; }
      said += usual;
      was += daily.get(d) ?? 0;
    }
    if (complete && said > 0) ratios.push(Math.round((was * 10_000) / said));
  }
  if (ratios.length < MIN_TRIALS) return null;
  ratios.sort((a, b) => a - b);
  return { lowBp: quantile(ratios, 0.1), highBp: quantile(ratios, 0.9) };
}

export type CostKind = "KNOWN" | "DUE" | "ESTIMATE";

export interface CourseCost {
  id: string;
  label: string;
  amountMinor: number;
  /** مسجَّلٌ في الربح · معروفٌ ولم يُدفع بعد · تقديرٌ بمعتاده. */
  kind: CostKind;
}

export interface CourseInput {
  month: string;
  /** يومُ العمل الجاري (`lib/pulse.ts`). */
  today: string;
  /** ما دفعه الزبائن شاملاً الضريبة لكلّ يوم عمل، لكلّ التاريخ المقروء. */
  daily: DailyPaid;
  /** إيرادُ الشهر حتى الآن بلا ضريبة، من قائمة الدخل نفسها. */
  netRevenueMinor: number;
  /** ما دُفع حتى الآن شاملاً الضريبة — المقابلُ لصافي فودكس. */
  paidMinor: number;
  paidNetMinor: number;
  /** ما كبر مع البيع حتى الآن (تكلفةُ المبيعات ورسوم الشبكة) — `null` لا تكلفةَ يُوثق بها لهذا الشهر بعد. */
  variableMinor: number | null;
  /** نسبتُه المعتادة من صافي الإيراد في الأشهر المكتملة. */
  usualVariableBp: number;
  costs: readonly CourseCost[];
  /** تحويلاتُ المالك المحسوبة في الشهر حتى الآن. */
  ownerMinor: number;
}

export interface CourseDay {
  day: string;
  /** ما بيع فعلاً — `null` لم يأتِ بعد، أو مضى ولم يُقرأ (`unread`). */
  paidMinor: number | null;
  /** مضى ولم تصل مبيعاتُه. */
  unread: boolean;
  /** اليومُ لم يكتمل. */
  partial: boolean;
  /** معتادُه — للأيّام التي لم تكتمل. */
  expectedMinor: number | null;
  /** نصيبُه من مصاريف المقهى: يومُ الخميس يحمل أكثر من الأحد لأنّه يبيع أكثر. */
  needMinor: number;
  /** ونصيبُه حين تُضاف تحويلاتُ المالك. */
  needWithOwnerMinor: number;
  /** ما تراكم من «ما يبقى من البيعة» حتى نهايته — وما بعد اليوم تقديرٌ. */
  cumulativeMinor: number;
}

export interface Landing { expectedMinor: number; lowMinor: number | null; highMinor: number | null }

export interface MonthCourse {
  month: string;
  /** انتهى الشهرُ وقُرئت مبيعاتُه كلُّها — شهرٌ بقي منه يومٌ لم يُقرأ مصيرُه تقديرٌ لا حكم. */
  ended: boolean;
  /** أيّامٌ مضت ولم تصل مبيعاتُها من فودكس، أوّلُها وآخرُها — تُحسب بمعتادها ولا تُقرأ صفراً. */
  unread: { from: string; to: string; days: number } | null;
  days: CourseDay[];
  costs: readonly CourseCost[];
  /** مصاريفُ المقهى الثابتة للشهر كلِّه. */
  fixedMinor: number;
  ownerMinor: number;
  /** ما يبقى من كلّ ريالٍ بلا ضريبة بعد ما يكبر معه. */
  keepBp: number;
  /** ما بقي من بيعات الشهر حتى الآن — ومنه تُسدَّد المصاريف. */
  keptSoFarMinor: number;
  /** ما يلزم بيعُه في الشهر كلِّه شاملاً الضريبة، ومتوسّطُ اليوم. */
  needMonthMinor: number;
  needPerDayMinor: number;
  needWithOwnerMonthMinor: number;
  needWithOwnerPerDayMinor: number;
  soldMinor: number;
  /** مبيعاتُ الشهر كلِّه كما يتّجه، شاملةً الضريبة. */
  salesLanding: Landing;
  /** ربحُ المقهى قبل تحويلات المالك، وبعدها. */
  landing: Landing;
  landingAfterOwner: Landing;
  /** أوّلُ يومٍ غطّت فيه بيعاتُ الشهر مصاريفَه — وما بعد اليوم تقديرٌ (`estimated`). */
  covered: { day: string; estimated: boolean } | null;
  coveredWithOwner: { day: string; estimated: boolean } | null;
  /** كم تنزل المبيعاتُ قبل أن يخسر المقهى، بنقاط الأساس من مبيعات الشهر المتوقّعة. */
  cushionBp: number | null;
}

const share = (total: number, part: number, whole: number): number => (whole > 0 ? Math.round((total * part) / whole) : 0);

/** `null` حين لا يُعرف ما يكفي: لا مبيعات، أو لا يبقى من البيعة شيء. */
export function buildMonthCourse(i: CourseInput): MonthCourse | null {
  if (i.paidMinor <= 0 || i.paidNetMinor <= 0 || i.usualVariableBp >= 10_000) return null;
  const end = monthEndDay(i.month);
  /*
    ما بعد آخر يومٍ قُرئ وقبل اليوم لم يصل، لا «بيع فيه صفر»: وقفت المزامنةُ أسبوعاً فقال الشهرُ
    «لم تغطِّ مبيعاتُه مصاريفَه» وكلُّ يومٍ منها أحمر بصفر. ويومُ الإغلاق بين يومين مقروءين صفرٌ صحيح.
  */
  const readThrough = [...i.daily].reduce((last, [d, v]) => (v > 0 && d > last ? d : last), "");
  const isUnread = (day: string) => day > readThrough && day < i.today;
  const all = Array.from({ length: daysInMonth(i.month) }, (_, k) => addDays(`${i.month}-01`, k));
  const unreadDays = all.filter(isUnread);
  const ended = i.today > end && unreadDays.length === 0;
  const lastPast = i.today > end ? end : addDays(i.today, -1);
  const through = readThrough !== "" && readThrough < lastPast ? readThrough : lastPast;

  /* الأيّامُ الباقية: معتادُها، واليومُ ما بقي من معتاده بعد ما بيع فيه */
  let restMinor = 0;
  const plan = all.map((day) => {
    const sold = i.daily.get(day) ?? 0;
    if (day < i.today && !isUnread(day)) return { day, sold: sold as number | null, partial: false, expected: null as number | null };
    const usual = usualOf(i.daily, day, through);
    const expected = usual === null ? null : Math.max(usual, sold);
    restMinor += Math.max(0, (expected ?? 0) - (day === i.today ? sold : 0));
    return { day, sold: day === i.today ? sold : null, partial: day === i.today, expected };
  });

  const usualKeepBp = 10_000 - i.usualVariableBp;
  const variable = i.variableMinor ?? share(i.usualVariableBp, i.netRevenueMinor, 10_000);
  const keptSoFarMinor = i.netRevenueMinor - variable;
  const toNet = (paid: number) => share(i.paidNetMinor, paid, i.paidMinor);
  const keptOf = (paid: number) => share(toNet(paid), usualKeepBp, 10_000);

  const fixedMinor = i.costs.reduce((s, c) => s + c.amountMinor, 0);
  const land = (rest: number) => keptSoFarMinor + keptOf(rest) - fixedMinor;
  const horizon = plan.filter((p) => p.expected !== null).length;
  const spread = ended ? null : trialSpread(i.daily, through, Math.max(1, horizon));
  const lowRest = spread ? share(restMinor, spread.lowBp, 10_000) : null;
  const highRest = spread ? share(restMinor, spread.highBp, 10_000) : null;
  const landing: Landing = {
    expectedMinor: land(restMinor),
    lowMinor: ended ? land(0) : lowRest === null ? null : land(lowRest),
    highMinor: ended ? land(0) : highRest === null ? null : land(highRest),
  };
  const minusOwner = (v: number | null) => (v === null ? null : v - i.ownerMinor);

  /* النسبةُ الواحدة للشهر كلِّه: ما مضى بواقعه وما بقي بمعتاده — فلا يخالف «ما يلزم» «المصيرَ» بهللة */
  const netTotal = i.netRevenueMinor + toNet(restMinor);
  const keptTotal = keptSoFarMinor + keptOf(restMinor);
  if (netTotal <= 0 || keptTotal <= 0) return null;
  const soldTotal = i.paidMinor + restMinor;
  const needMonthMinor = share(soldTotal, fixedMinor, keptTotal);
  const needWithOwnerMonthMinor = share(soldTotal, fixedMinor + i.ownerMinor, keptTotal);

  /* وزنُ اليوم معتادُ يومه — يومٌ لا معتادَ له يأخذ المتوسّط */
  const usualDays = all.map((d) => usualOf(i.daily, d, through));
  const known = usualDays.filter((v): v is number => v !== null);
  const mean = known.length > 0 ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : 1;
  const weights = usualDays.map((v) => v ?? mean);
  const weightTotal = weights.reduce((a, b) => a + b, 0);

  let soldRun = 0;
  let expectedRun = 0;
  let coveredDay: MonthCourse["covered"] = null;
  let coveredOwner: MonthCourse["covered"] = null;
  const days = plan.map((p, k): CourseDay => {
    soldRun += p.sold ?? 0;
    if (p.expected !== null) expectedRun += Math.max(0, p.expected - (p.sold ?? 0));
    const cumulativeMinor = share(keptSoFarMinor, soldRun, i.paidMinor) + keptOf(expectedRun);
    const estimated = p.sold === null || p.partial;
    if (!coveredDay && cumulativeMinor >= fixedMinor) coveredDay = { day: p.day, estimated };
    if (!coveredOwner && cumulativeMinor >= fixedMinor + i.ownerMinor) coveredOwner = { day: p.day, estimated };
    return {
      day: p.day, paidMinor: p.sold, unread: isUnread(p.day), partial: p.partial, expectedMinor: p.expected,
      needMinor: share(needMonthMinor, weights[k], weightTotal),
      needWithOwnerMinor: share(needWithOwnerMonthMinor, weights[k], weightTotal),
      cumulativeMinor,
    };
  });

  return {
    month: i.month, ended,
    unread: unreadDays.length > 0 ? { from: unreadDays[0], to: unreadDays[unreadDays.length - 1], days: unreadDays.length } : null,
    days, costs: i.costs, fixedMinor, ownerMinor: i.ownerMinor,
    keepBp: share(10_000, keptTotal, netTotal),
    keptSoFarMinor,
    needMonthMinor, needPerDayMinor: Math.round(needMonthMinor / all.length),
    needWithOwnerMonthMinor, needWithOwnerPerDayMinor: Math.round(needWithOwnerMonthMinor / all.length),
    soldMinor: i.paidMinor,
    salesLanding: { expectedMinor: soldTotal, lowMinor: lowRest === null ? (ended ? soldTotal : null) : i.paidMinor + lowRest, highMinor: highRest === null ? (ended ? soldTotal : null) : i.paidMinor + highRest },
    landing,
    landingAfterOwner: { expectedMinor: landing.expectedMinor - i.ownerMinor, lowMinor: minusOwner(landing.lowMinor), highMinor: minusOwner(landing.highMinor) },
    covered: coveredDay, coveredWithOwner: coveredOwner,
    cushionBp: soldTotal > 0 ? Math.round(((soldTotal - needMonthMinor) * 10_000) / soldTotal) : null,
  };
}

/* ─────────────────────────── «ماذا لو؟» ─────────────────────────── */

export interface WhatIfBase {
  /** مبيعاتُ شهرٍ كما يمشي المقهى الآن، شاملةً الضريبة. */
  salesMinor: number;
  /** وما يدخل منها بلا ضريبة. */
  netMinor: number;
  keepBp: number;
  fixedMinor: number;
  ownerMinor: number;
  days: number;
  /** متوسّطُ الطلب شاملاً الضريبة — لترجمة الريال إلى طلبات. */
  ticketMinor: number | null;
}

export interface WhatIfChange {
  /** تغيّرُ عدد الطلبات، نقاطَ أساس. */
  ordersBp: number;
  /** تغيّرُ الأسعار كلِّها، نقاطَ أساس. */
  priceBp: number;
  /** تغيّرُ كلفة المكوّنات، نقاطَ أساس. */
  costBp: number;
  /** مصروفٌ شهريّ جديد (راتب، إعلان…) — سالبُه توفير. */
  monthlyMinor: number;
}

export interface WhatIfResult {
  profitMinor: number;
  afterOwnerMinor: number;
  deltaMinor: number;
  needPerDayMinor: number | null;
  /** طلباتٌ إضافيّة كلَّ يومٍ تعيد الربحَ كما كان — `null` لا نقصَ أو لا متوسّط. */
  ordersToRecover: number | null;
}

/** الربحُ الشهريّ لو تغيّر شيء — حسابٌ لا توقّع: من يُغيّر السعرَ يقدّر بنفسه من يخسره. */
export function whatIf(b: WhatIfBase, c: WhatIfChange): WhatIfResult {
  const scale = (v: number, bp: number) => Math.round((v * (10_000 + bp)) / 10_000);
  const variable = b.netMinor - share(b.netMinor, b.keepBp, 10_000);
  const net = scale(scale(b.netMinor, c.ordersBp), c.priceBp);
  /* كلفةُ الكوب لا تعرف سعرَه: تكبر بالعدد وبسعر المكوّن لا بسعر البيع */
  const cost = scale(scale(variable, c.ordersBp), c.costBp);
  const fixed = b.fixedMinor + c.monthlyMinor;
  const profitMinor = net - cost - fixed;
  const base = b.netMinor - variable - b.fixedMinor;
  const kept = net - cost;
  const sales = scale(scale(b.salesMinor, c.ordersBp), c.priceBp);
  const deltaMinor = profitMinor - base;
  const ticket = b.ticketMinor === null ? null : scale(b.ticketMinor, c.priceBp);
  const keptPerOrder = ticket !== null && sales > 0 ? Math.floor((ticket * kept) / sales) : null;
  return {
    profitMinor, afterOwnerMinor: profitMinor - b.ownerMinor, deltaMinor,
    needPerDayMinor: kept > 0 && b.days > 0 ? Math.round(share(sales, fixed, kept) / b.days) : null,
    ordersToRecover: deltaMinor < 0 && keptPerOrder !== null && keptPerOrder > 0 && b.days > 0
      ? Math.ceil(-deltaMinor / keptPerOrder / b.days) : null,
  };
}
