import { DOCUMENT, PRODUCT, countNoun, countNounGen, DAY } from "./arabic";
/**
 * ما الذي تغيّر.
 *
 * كل ما في النظام يخصّ الماضي: فواتير وصلت وحركات مضت. ولا شيء يجيب
 * «ما الجديد منذ آخر مرّة فتحتُ فيها؟» — وهذا هو السبب الذي يجعل
 * صاحب العمل يفتح تطبيقاً كل صباح، أو لا يفتحه.
 *
 * والمقارنة تحتاج أساساً يُقاس عليه. فما لا أساس له لا يُعرض «صفر٪»
 * بل يُقال إنّه جديد — لأنّ النسبة إلى صفر ليست رقماً.
 *
 * دوالّ خالصة: تأخذ وقائع وتُرجع تغيّرات.
 */

export type ChangeDirection = "UP" | "DOWN" | "FLAT" | "NEW";

export interface Change {
  id: string;
  label: string;
  /** ما يُقارَن به — «عن الأسبوع الماضي»، «عن الشهر السابق». */
  baseline: string;
  direction: ChangeDirection;
  /** `null` حين لا أساس يُقاس عليه. */
  pct: number | null;
  currentMinor?: number;
  previousMinor?: number;
  /**
   * الرقم حين لا يكون مالاً — عددُ مستنداتٍ أو حركات.
   * وبدونه كانت بطاقتان من الأربع تخلوان من الخانة الكبيرة، فيختلف
   * تشريحُ البطاقة داخل الشبكة الواحدة.
   */
  currentCount?: number;
  /** العددُ الذي قُورن به — ليُقال الفرقُ عدداً حين يصغر الأساس (`countDelta`). */
  previousCount?: number;
  /** هل هذا التغيّر في صالحه؟ ارتفاع المشتريات ليس كارتفاع المبيعات. */
  favourable: boolean | null;
  detail: string;
  href?: string;
}

/**
 * أساسٌ أصغر من هذا يُقال الفرقُ عنه عدداً لا نسبة: «60 مستنداً عن 5» كانت
 * «▲ 1100٪» — رقمٌ مهول لا يقول شيئاً؛ و«+55» يقوله.
 */
export const SMALL_BASE_COUNT = 10;

/** الفرقُ عدداً لتغيّرٍ أساسُه عددٌ صغير — `null` حين تصلح النسبة. */
export function countDelta(c: Pick<Change, "currentCount" | "previousCount">): number | null {
  if (c.currentCount === undefined || c.previousCount === undefined) return null;
  if (c.previousCount >= SMALL_BASE_COUNT) return null;
  return c.currentCount - c.previousCount;
}

/** ما دون هذا الحدّ ضجيجٌ لا تغيّر. */
export const NOISE_PCT = 5;

export function direction(current: number, previous: number): ChangeDirection {
  if (previous === 0) return current === 0 ? "FLAT" : "NEW";
  const pct = ((current - previous) / previous) * 100;
  if (Math.abs(pct) < NOISE_PCT) return "FLAT";
  return pct > 0 ? "UP" : "DOWN";
}

export function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / previous) * 100;
}

export interface ChangeFacts {
  /** مشتريات الشهر الجاري والذي قبله، بالهللات. */
  purchasesThisMonth: number;
  purchasesPrevMonth: number;
  thisMonthLabel: string;
  prevMonthLabel: string;
  /**
   * كم يوماً مضى من الشهر الجاري — أو `null` إن كان تامّاً.
   *
   * حين يكون جارياً تُقصّ مشتريات الشهر السابق عند اليوم نفسه، وإلّا
   * قُورن ستّة أيامٍ بشهرٍ كامل فقيل «أنفقتَ أقلّ بثمانيةٍ وتسعين
   * بالمئة» في السادس من كل شهر — إنذارٌ كاذبٌ دوريّ يُفقد الثقة
   * بالصفحة كلّها.
   */
  daysElapsedInMonth: number | null;

  /** مستندات وصلت في آخر سبعة أيام، والسبعة التي قبلها. */
  documentsLast7: number;
  documentsPrev7: number;

  /** الرصيد المستحقّ الآن، وقبل ثلاثين يوماً. */
  outstandingNow: number;
  outstandingThen: number;

  /** أصناف ارتفع سعرها منذ آخر شراء، وأثرها السنويّ المقدَّر. */
  risingItems: number;
  risingAnnualMinor: number;

  /** حركات بنكية جديدة لم تُصنَّف. */
  newUnclassified: number;

  /** مشترياتُ كلّ مورّدٍ في آخر ثلاثين يوماً وفي التسعين قبلها — لكشف الإنفاق غير المعتاد. */
  spend?: readonly SupplierSpend[];
}

export interface SupplierSpend {
  slug: string;
  name: string;
  /** مجموعُ فواتيره بتاريخها في آخر ثلاثين يوماً. */
  last30Minor: number;
  /** مجموعُها في التسعين يوماً التي قبلها. */
  prev90Minor: number;
  /** في كم شهرٍ من تلك التسعين اشترينا منه — الأساسُ الذي لا يتكرّر ليس أساساً. */
  activeMonths: number;
}

/** ما دونه ليس «غير معتاد» ولو تضاعف: ألفُ ريالٍ فوق المعتاد. */
export const SPIKE_MIN_DELTA_MINOR = 100_000;

/**
 * إنفاقٌ غير معتاد عند مورّد — آخرُ ثلاثين يوماً مقابل متوسّطه الشهريّ في
 * التسعين قبلها. يُعَدّ غيرَ معتاد إن بلغ مرّةً ونصفاً من متوسّطه **و**زاد
 * ألفَ ريالٍ فأكثر، وله أساسٌ يُقاس عليه (شهران من ثلاثةٍ على الأقلّ) —
 * فالمورّدُ الذي يُشترى منه كلَّ فصلٍ مرّةً لا يُنذَر به كلَّ فصل.
 *
 * ولا يُحكم عليه (`favourable: null`): قد يكون موسماً أو فرعاً أو خطأً،
 * والخبرُ أن يُنظر فيه. والمقارنةُ بأعدادٍ صحيحة: `٢ × الأخير ≥ ٣ × المتوسّط`.
 */
export function spendSpikes(rows: readonly SupplierSpend[], limit = 2): Change[] {
  return rows
    .map((r) => ({ r, avg: Math.round(r.prev90Minor / 3) }))
    .filter(({ r, avg }) => r.activeMonths >= 2 && avg > 0
      && r.last30Minor * 2 >= avg * 3 && r.last30Minor - avg >= SPIKE_MIN_DELTA_MINOR)
    .sort((a, b) => (b.r.last30Minor - b.avg) - (a.r.last30Minor - a.avg))
    .slice(0, limit)
    .map(({ r, avg }) => ({
      id: `spend:${r.slug}`,
      label: `${r.name}: إنفاق فوق المعتاد`,
      baseline: "آخر ثلاثين يوماً مقارنةً بمتوسط الأشهر الثلاثة السابقة",
      direction: "UP" as const,
      pct: pctChange(r.last30Minor, avg),
      currentMinor: r.last30Minor,
      previousMinor: avg,
      favourable: null,
      detail: "تأكد أنه طلب حقيقي، لا خطأ ولا فاتورة مكررة",
      href: `/suppliers/${encodeURIComponent(r.slug)}`,
    }));
}

export function buildChanges(f: ChangeFacts): Change[] {
  const out: Change[] = [];

  /* ── المشتريات ── */
  {
    const dir = direction(f.purchasesThisMonth, f.purchasesPrevMonth);
    const pct = pctChange(f.purchasesThisMonth, f.purchasesPrevMonth);
    const partial = f.daysElapsedInMonth !== null;
    out.push({
      id: "purchases",
      label: "المشتريات",
      /*
        الأساس يقول ما قِيس فعلاً. والشهر الجاري يُقارَن بمثله من
        السابق — أوّل ستّة أيامٍ بأوّل ستّة — لا بشهرٍ تامّ.
      */
      baseline: partial
        ? `عن أول ${countNounGen(f.daysElapsedInMonth ?? 0, DAY)} من ${f.prevMonthLabel}`
        : `عن ${f.prevMonthLabel}`,
      direction: dir,
      pct,
      currentMinor: f.purchasesThisMonth,
      previousMinor: f.purchasesPrevMonth,
      // ارتفاع المشتريات ليس سيّئاً بذاته — قد يعني نموّاً. فلا يُحكَم عليه.
      favourable: null,
      detail:
        dir === "NEW" ? `أول مشتريات في ${f.thisMonthLabel}`
        : dir === "FLAT" ? "قريبة من الشهر السابق"
        : dir === "UP" ? "أنفقت أكثر. تأكد أنه نمو في العمل لا هدر"
        : "أنفقت أقل",
      href: "/purchases/invoices",
    });
  }

  /* ── المستندات الواردة ── */
  if (f.documentsLast7 > 0 || f.documentsPrev7 > 0) {
    const dir = direction(f.documentsLast7, f.documentsPrev7);
    out.push({
      id: "documents",
      label: "مستندات وصلت",
      baseline: "عن الأسبوع السابق",
      direction: dir,
      pct: pctChange(f.documentsLast7, f.documentsPrev7),
      currentCount: f.documentsLast7,
      previousCount: f.documentsPrev7,
      favourable: null,
      /* الرقمُ الكبير فوقه عددُ هذا الأسبوع — فالتفصيلُ يقول ما لا يقوله: الأسبوعُ الذي قبله */
      detail: `و${countNoun(f.documentsPrev7, DOCUMENT)} في الأسبوع الذي قبله`,
      href: "/documents",
    });
  }

  /* ── المستحقّ ── */
  {
    const dir = direction(f.outstandingNow, f.outstandingThen);
    out.push({
      id: "outstanding",
      /* «عليك للمورّدين» هو الاسم الوحيد لهذا المفهوم في التطبيق كلّه */
      label: "عليك للمورّدين",
      baseline: "مقارنةً بما قبل ثلاثين يوماً (تقدير من تواريخ الفواتير والدفعات)",
      direction: dir,
      pct: pctChange(f.outstandingNow, f.outstandingThen),
      currentMinor: f.outstandingNow,
      previousMinor: f.outstandingThen,
      // ارتفاع ما عليك ليس في صالحك، وانخفاضه في صالحك
      favourable: dir === "FLAT" ? null : dir === "DOWN",
      detail:
        dir === "UP" ? "زاد ما تراكم عليك على ما سدّدته"
        : dir === "DOWN" ? "سدّدت أكثر مما تراكم عليك"
        : "لم يتغيّر كثيراً",
      /* «المفتوح» لا «لم يُسدَّد»: الثاني يُسقط المسدَّدة جزئيّاً (invoice-filter.ts) */
      href: "/purchases/invoices?paid=OPEN",
    });
  }

  /* ── الأسعار ── */
  if (f.risingItems > 0) {
    out.push({
      id: "prices",
      label: "أصناف ارتفع سعرها",
      baseline: "عن آخر شراء",
      direction: "UP",
      pct: null,
      currentMinor: f.risingAnnualMinor,
      favourable: false,
      detail:
        f.risingAnnualMinor > 0
          ? `${countNoun(f.risingItems, PRODUCT)} · أثرها السنوي المقدّر`
          : `${countNoun(f.risingItems, PRODUCT)}`,
      href: "/analysis",
    });
  }

  /* ── إنفاقٌ غير معتاد عند مورّد ── */
  out.push(...spendSpikes(f.spend ?? []));

  /* ── حركات لم تُصنَّف ── */
  if (f.newUnclassified > 0) {
    out.push({
      id: "unclassified",
      label: "حركات بلا تصنيف",
      baseline: "في آخر استيراد",
      direction: "UP",
      pct: null,
      currentCount: f.newUnclassified,
      favourable: false,
      detail: "تُحسب خطأً على المورّدين حتى تصنّفها",
      href: "/bank",
    });
  }

  return out;
}

/**
 * ما يستحقّ أن يُعرَض.
 *
 * التغيّر الذي دون حدّ الضجيج ليس خبراً، وعرضه يُغرِق ما هو خبر. لكنّ
 * السكون نفسه خبرٌ حين يكون كلّ شيء ساكناً — فإن لم يبقَ شيء، قيل ذلك.
 */
export function notable(changes: readonly Change[]): Change[] {
  return changes.filter((c) => c.direction !== "FLAT");
}
