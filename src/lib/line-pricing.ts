/**
 * السعر الفعلي للوحدة.
 *
 * المشكلة التي يعالجها هذا الملف حقيقية ورأيناها في فواتير أفال: النموذج
 * ينسخ **سعر القائمة** في خانة سعر الوحدة، وينسخ **الإجمالي بعد الخصم** في
 * خانة الإجمالي. فتصير الفاتورة تقول: عشر وحدات، سعر الوحدة ١٤٠، والإجمالي
 * ٨٨٥٫٥٠. والسعر الذي دفعناه فعلاً ٨٨٫٥٥ لا ١٤٠.
 *
 * وأثر الخطأ ليس تجميلياً: تحليل الأسعار كان يقول «ارتفع من ٧٧ إلى ١٤٠»
 * وهو لم يرتفع أصلاً.
 *
 * والعكس يقع أيضاً: زاكوباك تكتب سعر الوحدة صافياً والإجمالي شاملاً الضريبة،
 * فيبدو الإجمالي أكبر من حاصل الضرب بنسبة الضريبة تماماً.
 *
 * القاعدة: ما دفعناه فعلاً هو الحقيقة، وسعر القائمة يُحفظ للمقارنة لا للتحليل.
 */
import { VAT_PERCENT, grossOfNetExact, netInsideGross } from "./vat";
import { latinDigits } from "./digits";
import { parseRiyals } from "./money";

export type PricingBasis =
  /** الضرب يستقيم — لا خصم ولا التباس */
  | "CONSISTENT"
  /** الإجمالي أقل من حاصل الضرب: خصم */
  | "DISCOUNTED"
  /** الإجمالي = حاصل الضرب × (١ + الضريبة) */
  | "TOTAL_INCLUDES_VAT"
  /** لم يُقرأ إلا أحدهما */
  | "DERIVED"
  /** تعارض لا يُفسَّر بخصم ولا بضريبة */
  | "INCONSISTENT"
  /** الكمّيّةُ لم تُقرأ — فلا سعرَ وحدةٍ يُبنى عليه، والكمّيّةُ «غير معروفة» لا ١ */
  | "QTY_UNREAD"
  /** قُرئ عددُ الحبّات في الكرتون مكانَ الكمّيّة، فالكمّيّةُ من المجموع ÷ سعر الحبّة (`packQuantity`) */
  | "PACK_QTY";

export interface LinePricingInput {
  quantity: number;
  /** سعر الوحدة كما قرأه النموذج — قد يكون سعر القائمة */
  unitPriceMinor: number | null;
  /** إجمالي السطر كما قرأه النموذج */
  lineTotalMinor: number | null;
}

export interface LinePricing {
  /** ما دفعناه فعلاً للوحدة — عليه وحده يقوم تتبّع الأسعار */
  effectiveUnitMinor: number;
  /** إجمالي السطر صافياً قبل الضريبة */
  netTotalMinor: number;
  /** سعر القائمة إن خالف الفعلي */
  listUnitMinor: number | null;
  discountMinor: number;
  basis: PricingBasis;
}

/** هامش تسامح نسبي — التقريب في الفواتير يعطي فروقاً بالهللات. */
const REL = 0.01;

function near(a: number, b: number, rel = REL): boolean {
  if (b === 0) return a === 0;
  return Math.abs(a - b) / Math.abs(b) <= rel;
}

/**
 * كمّيّةُ السطر كما كُتبت — نصّاً عشريّاً بثلاث خاناتٍ على الأكثر، أو `null`.
 *
 * كانت `Number(x.replace(/[^\d.]/g, "")) || 1`: «٣» تُمحى فتصير ١، و«12 × 500»
 * تصير 12500، و«0» تصير ١. والكمّيّةُ غيرُ المقروءة ليست واحداً — تُخزَّن
 * «غير معروفة» فيقول الجردُ ذلك بدل أن يحسب كيساً واحداً.
 */
export function parseLineQuantity(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  let s = latinDigits(raw)
    .replace(/٫/g, ".")
    .replace(/٬/g, "");
  /* «2,5» فاصلةٌ عشريّة، و«1,200» فاصلُ آلاف */
  s = /^\s*\d+,\d{1,2}\s*$/.test(s) ? s.replace(",", ".") : s.replace(/(\d),(?=\d{3}\b)/g, "$1");
  const numbers = s.match(/-?\d+(?:\.\d+)?/g) ?? [];
  if (numbers.length !== 1) return null;
  const n = Number(numbers[0]);
  if (!Number.isFinite(n) || n <= 0 || n >= 10_000_000) return null;
  const fixed = (Math.round(n * 1000) / 1000).toFixed(3);
  return fixed.replace(/\.?0+$/, "") || null;
}

export function resolveLinePricing(input: LinePricingInput): LinePricing | null {
  const qty = input.quantity > 0 ? input.quantity : 1;
  const unit = input.unitPriceMinor;
  const total = input.lineTotalMinor;

  // السطر بلا سعر ولا مبلغ لا يُسجَّل — صفرٌ مخترع يفسد كل متوسط بعده
  if (unit === null && total === null) return null;

  if (unit !== null && total === null) {
    const net = Math.round(unit * qty);
    return {
      effectiveUnitMinor: unit, netTotalMinor: net,
      listUnitMinor: null, discountMinor: 0, basis: "DERIVED",
    };
  }

  if (unit === null && total !== null) {
    return {
      effectiveUnitMinor: Math.round(total / qty), netTotalMinor: total,
      listUnitMinor: null, discountMinor: 0, basis: "DERIVED",
    };
  }

  const expected = unit! * qty;

  if (near(total!, expected)) {
    return {
      effectiveUnitMinor: unit!, netTotalMinor: total!,
      listUnitMinor: null, discountMinor: 0, basis: "CONSISTENT",
    };
  }

  // الإجمالي شامل الضريبة وسعر الوحدة صافٍ — الصافي هو الصحيح
  if (near(total!, grossOfNetExact(expected))) {
    return {
      effectiveUnitMinor: unit!, netTotalMinor: Math.round(expected),
      listUnitMinor: null, discountMinor: 0, basis: "TOTAL_INCLUDES_VAT",
    };
  }

  if (total! < expected) {
    // خصم: ما دفعناه هو الإجمالي، وسعر القائمة يُحفظ للمقارنة
    return {
      effectiveUnitMinor: Math.round(total! / qty),
      netTotalMinor: total!,
      listUnitMinor: unit!,
      discountMinor: Math.round(expected - total!),
      basis: "DISCOUNTED",
    };
  }

  /*
   * الإجمالي أكبر من حاصل الضرب بما لا تفسّره الضريبة.
   * الأرجح أنّ الكمية أو السعر قُرئ خطأً. نأخذ الإجمالي — فهو ما دُفع —
   * ونسم السطر بأنّه متعارض كي يُراجَع لا كي يُبتلَع.
   */
  return {
    effectiveUnitMinor: Math.round(total! / qty),
    netTotalMinor: total!,
    listUnitMinor: unit!,
    discountMinor: 0,
    basis: "INCONSISTENT",
  };
}

/* ─────────────────── تسوية البنود بصافي الفاتورة ─────────────────── */

/**
 * المرساة: صافي الفاتورة نفسه.
 *
 * سطر الفاتورة وحده لا يكفي للحكم: قد يكون إجماليه صافياً وقد يكون شاملاً
 * الضريبة، والرقمان كلاهما «معقول» في معزل. لكن مجموع البنود يجب أن يساوي
 * صافي الفاتورة — فإن ساواه مضروباً في ١٫١٥ فالبنود شاملة الضريبة كلّها.
 *
 * وهذا ليس فرضاً نظرياً: في فواتير أفال جاءت النسبة إمّا ١٫٠٠٠٠ أو ١٫١٥٠٠
 * بالضبط ولا شيء بينهما، فأنتج الخلط «ارتفاع أسعار ١٥٪» في ثلاثة أصناف
 * وهي لم ترتفع هللةً واحدة.
 */
export interface LineToReconcile {
  effectiveUnitMinor: number;
  netTotalMinor: number;
  listUnitMinor: number | null;
  discountMinor: number;
  basis: PricingBasis;
}

export type InvoiceLinesVerdict = "NET" | "WAS_VAT_INCLUSIVE" | "UNVERIFIED";

export interface ReconciledLines<T extends LineToReconcile> {
  lines: T[];
  verdict: InvoiceLinesVerdict;
}

export function reconcileInvoiceLines<T extends LineToReconcile>(
  lines: readonly T[],
  subtotalMinor: number | null | undefined,
): ReconciledLines<T> {
  if (lines.length === 0) return { lines: [], verdict: "UNVERIFIED" };

  // بلا صافٍ معلوم لا مرساة — تُترك كما هي ولا يُدّعى تحقّق لم يقع
  if (!subtotalMinor || subtotalMinor <= 0) {
    return { lines: [...lines], verdict: "UNVERIFIED" };
  }

  const sum = lines.reduce((s, l) => s + l.netTotalMinor, 0);

  if (near(sum, subtotalMinor)) return { lines: [...lines], verdict: "NET" };

  if (near(sum, grossOfNetExact(subtotalMinor))) {
    /*
      القسمة بأعدادٍ صحيحة (×١٠٠ ÷ ١١٥) ثمّ يُردّ فرقُ التقريب إلى أكبر
      بند — فيجمع الصافي إلى الصافي بالهللة. وكان كلّ بندٍ يُقرَّب وحده
      بعددٍ عشريّ فيفترق المجموع عن الصافي بهللات.
    */
    const shrink = netInsideGross;
    const scaled = lines.map((l) => ({
      ...l,
      effectiveUnitMinor: shrink(l.effectiveUnitMinor),
      netTotalMinor: shrink(l.netTotalMinor),
      listUnitMinor: l.listUnitMinor === null ? null : shrink(l.listUnitMinor),
      discountMinor: shrink(l.discountMinor),
      basis: l.basis === "CONSISTENT" ? ("TOTAL_INCLUDES_VAT" as PricingBasis) : l.basis,
    }));
    const drift = subtotalMinor - scaled.reduce((s, l) => s + l.netTotalMinor, 0);
    if (drift !== 0 && Math.abs(drift) <= scaled.length) {
      let largest = 0;
      for (let k = 1; k < scaled.length; k++) {
        if (scaled[k].netTotalMinor > scaled[largest].netTotalMinor) largest = k;
      }
      scaled[largest] = { ...scaled[largest], netTotalMinor: scaled[largest].netTotalMinor + drift };
    }
    return { verdict: "WAS_VAT_INCLUSIVE", lines: scaled };
  }

  return { lines: [...lines], verdict: "UNVERIFIED" };
}

/* ─────────────────── بنودٌ طُبعت قبل خصم الفاتورة ─────────────────── */

/** فرقُ التقريب المقبول بين مجموع البنود ومرساتها: هللةٌ لكلّ بند وهللة. */
export const linesSlack = (count: number): number => Math.max(2, count + 1);

/**
 * نصيبُ كلّ بندٍ من خصمٍ لم يُطرح من مجاميع البنود — ومجموعُ الأنصبة الخصمُ بالهللة.
 *
 * «مود القهوة» تطبع عمودَ المجموع **قبل** الخصم: ٨ × ٥١٫٣٠ = ٤١٠٫٤٠ وخصمُها ١٠٢٫٦٠، فقُيّد الكيسُ
 * بـ٥١٫٣٠ وقد دُفع فيه ٣٨٫٤٨ (ثماني فواتير، ٣٠١٫٧١ ريالاً). فإن طُبع خصمُ كلّ سطرٍ وبلغ مجموعُه
 * الخصمَ أُخذ كما طُبع، وإلّا وُزّع بنسبة البنود — كما توزّعه ضريبةُ أسطرها.
 */
export function discountShares(nets: readonly number[], printed: readonly number[], owedMinor: number): number[] {
  const largestOf = (xs: readonly number[]) => xs.reduce((best, x, i) => (x > xs[best] ? i : best), 0);
  const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
  const asPrinted = printed.length === nets.length && printed.every((p, i) => p >= 0 && p <= Math.max(0, nets[i]));
  const shares = asPrinted && Math.abs(sum(printed) - owedMinor) <= linesSlack(nets.length)
    ? [...printed]
    : (() => {
      const base = sum(nets.filter((n) => n > 0));
      return nets.map((n) => (n > 0 && base > 0 ? Math.floor((owedMinor * n) / base) : 0));
    })();
  if (shares.length > 0) shares[largestOf(nets)] += owedMinor - sum(shares);
  return shares;
}

/* ─────────────────── الكرتونُ والحبّة ─────────────────── */

/**
 * أرقامُ خانة سعر الوحدة. رقمٌ واحد سعرٌ واحد؛ و«54.60 / 9.10» سعران — للكرتون وللحبّة —
 * يُقبلان إن كان الأكبرُ مضاعفاً صحيحاً للأصغر (حبّاتُ الكرتون). وما سوى ذلك لا يُقرأ.
 */
/**
 * سعرُ الوحدة قد يُطبع بثلاث خاناتٍ («286.957» = 330 ÷ 1.15) — ليس مبلغاً يُدفَع فيُقرَّب
 * إلى الهللة. كان `parseRiyals` يردّه فيُبنى البندُ من مجموعه **الشامل للضريبة** وجيرانُه
 * صافون: بنودٌ بأساسين في فاتورةٍ واحدة (مختبرات القهوة، ديسمبر ٢٠٢٦).
 */
function parseUnitPrice(raw: string): number | null {
  const strict = parseRiyals(raw);
  if (strict !== null) return strict;
  const three = latinDigits(raw).replace(/٫/g, ".").trim().match(/^(\d{1,7})\.(\d{3})$/);
  return three ? Math.round(Number(three[1] + three[2]) / 10) : null;
}

export function unitPriceCandidates(raw: string | null | undefined): number[] {
  if (!raw || !raw.trim()) return [];
  const one = parseUnitPrice(raw);
  if (one !== null) return [one];
  const parts = latinDigits(raw).replace(/٫/g, ".").match(/\d[\d,٬]*(?:\.\d{1,3})?/g) ?? [];
  if (parts.length !== 2) return [];
  const prices = parts.map((p) => parseUnitPrice(p));
  if (prices.some((p) => p === null || p <= 0)) return [];
  const [hi, lo] = (prices as number[]).sort((a, b) => b - a);
  return hi % lo === 0 && hi / lo >= 2 ? [hi, lo] : [];
}

/** كم حبّةً بسعر `price` يساويها المجموع — صافياً أو شاملاً الضريبة — بهللتين؟ `null` إن لم يكن عدداً صحيحاً. */
function wholeUnits(totalMinor: number, priceMinor: number, grossOnly = false): number | null {
  if (priceMinor <= 0 || totalMinor <= 0) return null;
  const net = Math.round(totalMinor / priceMinor);
  if (!grossOnly && net >= 1 && Math.abs(net * priceMinor - totalMinor) <= 2) return net;
  /* ‎|n×السعر×(١٠٠+الضريبة) − المجموع×١٠٠| ≤ ٢٠٠ — بلا عددٍ عشريّ */
  const grossFactor = 100 + VAT_PERCENT;
  const gross = Math.round((totalMinor * 100) / (priceMinor * grossFactor));
  if (gross >= 1 && Math.abs(gross * priceMinor * grossFactor - totalMinor * 100) <= 200) return gross;
  return null;
}

/**
 * الكمّيّةُ الحقيقيّة حين قُرئ عددُ حبّات الكرتون مكانها.
 *
 * فاتورةُ نادك تطبع للبند «حبّات الكرتون: 6» و«54.60 / 9.10» (الكرتون/الحبّة) والمجموعَ
 * شاملاً الضريبة — فيقرأ النموذجُ الكمّيّةَ ٦ في كلّ فاتورة (٢٥ من ٢٥ حتّى ٢٦ نوفمبر ٢٠٢٦)
 * وقد اشترينا ١٤ أو ١٥ حبّة، فيصير سعرُ الحبّة ٢١٫٢٣ ويُقال «ارتفع ١٣٣٪». والتوجيهُ في
 * الموجِّه لم يكفِ. فإن لم يستقم الضربُ بالكمّيّة المقروءة، وكان المجموعُ عدداً صحيحاً من
 * الحبّات بسعر حبّةٍ ثابتٍ بالدليل، فذاك العددُ هو الكمّيّة. وسعرُ الحبّة يثبت بأحد:
 *
 *   1. سعران في الخانة، الأكبرُ مضاعفٌ للأصغر («54.60 / 9.10») — الأصغرُ للحبّة.
 *   2. المجموعُ أكبرُ من الكمّيّة × السعر بما لا تفسّره الضريبة — فالسعرُ للحبّة والكمّيّةُ خطأ.
 *   3. السعرُ ÷ الكمّيّة عددٌ صحيح بالهللات (كرتونٌ ÷ حبّاته)، وهو السعرُ المعتاد للصنف عند
 *      مورّده — أو بلا معتادٍ يُعرف: الضربُ يزيد المجموعَ ضعفاً ونصفاً فأكثر (لا خصمَ بهذا القدر؛
 *      وخصمُ ١٠٪ على عشرةٍ بمئة لا يصير «٩٠ حبّة بعشرة»).
 *   4. السعرُ هو المعتادُ للحبّة، والضربُ يزيد المجموعَ ضعفاً ونصفاً فأكثر، والمجموعُ حبّاتٌ
 *      بضريبتها بالضبط («6 × 9.10 = 10.47») — لا خصمٌ يصادف ×١٫١٥.
 *   5. لا سعرَ مقروءاً، والمجموعُ عددٌ صحيح بالسعر المعتاد للصنف.
 *
 * `usualMinor` السعرُ المعتاد للصنف عند مورّده (`usualPrices`) — `null` إن لم يُعرف.
 */
export function packQuantity(
  quantity: number,
  candidates: readonly number[],
  totalMinor: number | null,
  usualMinor: number | null,
  /** الفاتورةُ طبعت خصمَها صفراً — فنقصُ البند عن حاصل الضرب ليس خصماً */
  noDiscount = false,
  /** كلُّ سعر وحدةٍ قُيِّد به الصنف — المقسومُ الذي قُيِّد به من قبل قراءةٌ صحيحة لا خصم */
  seenMinor: readonly number[] = [],
): { quantity: number; unitMinor: number } | null {
  if (totalMinor === null || totalMinor <= 0) return null;
  const tryPrice = (p: number, sameQtyOk = false, grossOnly = false) => {
    const n = wholeUnits(totalMinor, p, grossOnly);
    return n !== null && (sameQtyOk || n !== quantity) ? { quantity: n, unitMinor: p } : null;
  };
  /* الضربُ بالكمّيّة المقروءة يزيد المجموعَ ضعفاً ونصفاً فأكثر — لا خصمَ بهذا القدر */
  const farAbove = (unit: number) => unit * quantity * 2 >= totalMinor * 3;
  const isUsual = (p: number) => usualMinor !== null && Math.abs(p - usualMinor) * 100 <= usualMinor;
  const fits = (unit: number) => {
    const r = resolveLinePricing({ quantity, unitPriceMinor: unit, lineTotalMinor: totalMinor });
    return r !== null && (r.basis === "CONSISTENT" || r.basis === "TOTAL_INCLUDES_VAT");
  };

  if (candidates.length === 2) {
    if (candidates.some(fits)) return null;
    return tryPrice(candidates[1]) ?? tryPrice(candidates[0]);
  }
  if (candidates.length === 1) {
    const u = candidates[0];
    if (fits(u)) return null;
    const expected = u * quantity;
    if (totalMinor * 100 > expected * (100 + VAT_PERCENT) + 100 * quantity) {
      const r = tryPrice(u);
      if (r) return r;
    }
    /*
      الفاتورةُ تطبع «الخصم 0.00» والمجموعُ عددٌ صحيح من سعر الوحدة: لا خصمَ في البند يفسّر نقصَه،
      فالكمّيّةُ المقروءة رقمٌ من اسم الصنف. زاكوباك ٣٩٣٩: «كاسات عصير 12 1000» قُرئت «1000 × 170 = 170»
      و«أكياس نفايات مقاس 30 10كيلو» «10 × 47 = 141» — فقيّدنا خصماً ٩٩٫٩٪ وسعرَ كأسٍ ١٧ هللة.
      وقبل «الحبّة» أدناه: بلا سعرٍ معتاد كانت تقسم ٤٧ على ١٠ فتحفظ ثلاثين بـ٤٫٧٠ (F13).
    */
    /*
      والسعرُ المعتاد إن عُرف يحكم أيَّ القراءتين يصدّق: «6 × 78.26 = 78.26» عند مختبرات القهوة ستُّ عبواتٍ
      والسعرُ للكرتون، ومعتادُها ١٣٫٠٤ للعبوة — فلا يصير كرتوناً واحداً.
    */
    const nearerUsual = usualMinor === null || Math.abs(u - usualMinor) < Math.abs(totalMinor / quantity - usualMinor);
    /*
      ولا إن كان المقسومُ نفسُه سعراً قُيِّد به الصنف: «6 × 78.26 = 78.26» عند مختبرات القهوة ستُّ عبواتٍ
      بـ١٣٫٠٤ — وقد اشتُريت «3 × 13.91» — والصنفُ يُباع بالعبوة وبالكرتون، فتحسم الأخرى المعتادَ كرتوناً.
    */
    const pieceSeen = seenMinor.some((p) => Math.abs(p * quantity - totalMinor) * 10 <= totalMinor);
    if (noDiscount && totalMinor < u * quantity && nearerUsual && !pieceSeen) {
      const r = tryPrice(u);
      if (r) return r;
    }
    if (quantity >= 2 && u % quantity === 0) {
      const piece = u / quantity;
      const vouched = usualMinor !== null ? isUsual(piece) : farAbove(u);
      if (vouched) {
        const r = tryPrice(piece);
        if (r) return r;
      }
    }
    /*
      سعرُ الحبّة المعتاد نفسُه والمجموعُ حبّاتٌ بضريبتها بالضبط: «6 × 9.10 = 10.47» حبّةٌ واحدة.
      بالشامل وحده: «4 × 100 = 200» عند غاناش خصمُ نصفٍ حقيقيّ لا «حبّتان»، والخصمُ لا يقع على ×١٫١٥.
    */
    if (isUsual(u) && farAbove(u)) {
      const r = tryPrice(u, false, true);
      if (r) return r;
    }
    return null;
  }
  /* لا سعرَ مقروءاً: المعتادُ يُعطي الكمّيّة — أو يحسم أنّ المجموعَ شاملٌ الضريبة بالكمّيّة نفسها */
  return usualMinor !== null ? tryPrice(usualMinor, true) : null;
}

/* ─────────────────── من القراءة إلى البنود ─────────────────── */

/**
 * السعرُ المعتاد للصنف عند مورّده بوصفه كما قُرئ، و`seen` كلُّ سعرٍ قُيِّد به (`usualUnitLookup`).
 * دالّةٌ مجرّدة تكفي حيث لا تاريخ.
 */
export type UsualOf = ((description: string) => number | null) & { seen?: (description: string) => readonly number[] };

export interface ReadLine {
  description?: string;
  quantity?: string;
  unitPrice?: string;
  lineTotal?: string;
  /** خصمُ السطر المطبوع بالمبلغ (`line-solver.ts`) — به يستقيم الضربُ فلا تُظنّ الكمّيّةُ خطأ */
  lineDiscount?: string;
  /** صحّحه إنسانٌ في المراجعة: كمّيّتُه ومجموعُه كما كتبهما، ولا يُبدَّلان بالسعر المعتاد */
  byHand?: boolean;
}

/** بنودٌ مجموعُها الصافي + الخصمُ المطبوع: يُطرح من كلٍّ نصيبُه، وسعرُ القائمة يُحفظ. وما سوى ذلك يمرّ كما هو. */
function afterInvoiceDiscount<T extends LinePricing & { quantity: number }>(
  lines: readonly T[], printed: readonly number[], subtotalMinor: number | null | undefined, discountMinor: number | null,
): T[] {
  const off = Math.abs(discountMinor ?? 0);
  if (off === 0 || !subtotalMinor || subtotalMinor <= 0 || lines.length === 0) return [...lines];
  const owed = lines.reduce((s, l) => s + l.netTotalMinor, 0) - subtotalMinor;
  const slack = linesSlack(lines.length);
  if (owed <= slack || Math.abs(owed - off) > slack) return [...lines];
  const shares = discountShares(lines.map((l) => l.netTotalMinor), printed, owed);
  return lines.map((l, i) => {
    if (shares[i] === 0) return l;
    const net = l.netTotalMinor - shares[i];
    return {
      ...l,
      netTotalMinor: net,
      effectiveUnitMinor: Math.round(net / l.quantity),
      listUnitMinor: l.listUnitMinor ?? l.effectiveUnitMinor,
      discountMinor: l.discountMinor + shares[i],
      basis: l.basis === "QTY_UNREAD" ? l.basis : ("DISCOUNTED" as const),
    };
  });
}

/**
 * بنودُ قراءةٍ كما تُقيَّد: سعرُ الوحدة الفعليّ لكلّ بند، مسوّىً بصافي الفاتورة.
 * بابٌ واحد يقرؤه القيدُ (`replaceLines`) وبطاقةُ المراجعة — فلا تقارن البطاقةُ سعرَ
 * القائمة أو السعرَ الشامل للضريبة بما قُيِّد صافياً بعد الخصم.
 */
export function resolveReadLines(
  lines: readonly ReadLine[],
  subtotalMinor: number | null | undefined,
  /** السعرُ المعتاد للصنف عند مورّده بوصفه كما قُرئ — لتصحيح كمّيّة الكرتون (`packQuantity`) */
  usualOf: UsualOf = () => null,
  /** خصمُ الفاتورة كما طُبع — `0` يعني أنّ لا خصمَ في بنودها؛ `null` لم يُقرأ فلا يُستدلّ به */
  printedDiscountMinor: number | null = null,
) {
  const resolved: (LinePricing & { description: string; quantity: number; qtyText: string | null })[] = [];
  const printedOffs: number[] = [];
  for (const l of lines) {
    const description = l.description?.trim();
    if (!description) continue;
    let qtyText = parseLineQuantity(l.quantity);
    let quantity = qtyText === null ? 1 : Number(qtyText);
    const candidates = unitPriceCandidates(l.unitPrice);
    const lineTotalMinor = parseRiyals(l.lineTotal ?? "");
    /* سعران في الخانة: ما يستقيم ضربُه بالكمّيّة المقروءة هو سعرُ الوحدة */
    let unitPriceMinor = candidates.length === 1 ? candidates[0]
      : candidates.find((c) => {
        const b = resolveLinePricing({ quantity, unitPriceMinor: c, lineTotalMinor })?.basis;
        return b === "CONSISTENT" || b === "TOTAL_INCLUDES_VAT";
      }) ?? null;
    /* الكرتونُ مكانَ الحبّة: الكمّيّةُ من المجموع ÷ سعر الحبّة، والسببُ يُحفظ */
    const printedOff = parseRiyals(l.lineDiscount ?? "") ?? 0;
    const settledByDiscount = printedOff > 0 && unitPriceMinor !== null && lineTotalMinor !== null
      && Math.abs(unitPriceMinor * quantity - printedOff - lineTotalMinor) <= Math.max(2, quantity / 2 + 1);
    const pack = qtyText === null || settledByDiscount || l.byHand ? null : packQuantity(quantity, candidates, lineTotalMinor, usualOf(description), printedDiscountMinor === 0, usualOf.seen?.(description) ?? []);
    if (pack) {
      quantity = pack.quantity;
      qtyText = String(pack.quantity);
      unitPriceMinor = pack.unitMinor;
    }
    // السطر بلا سعر ولا مبلغ لا يُسجَّل — صفرٌ مخترع يفسد كل متوسط بعده
    const resolvedLine = resolveLinePricing({ quantity, unitPriceMinor, lineTotalMinor });
    const priced = resolvedLine && pack && pack.quantity !== Number(parseLineQuantity(l.quantity))
      ? { ...resolvedLine, basis: "PACK_QTY" as const }
      : resolvedLine;
    if (!priced) continue;
    /* بلا كمّيّةٍ لا يُعرف أيّ الرقمين سعرُ الوحدة — فلا يدخل تتبّعَ الأسعار */
    const pricing = qtyText === null ? { ...priced, basis: "QTY_UNREAD" as const } : priced;
    resolved.push({ ...pricing, description, quantity, qtyText });
    printedOffs.push(pricing.discountMinor > 0 ? 0 : printedOff);
  }
  return reconcileInvoiceLines(afterInvoiceDiscount(resolved, printedOffs, subtotalMinor, printedDiscountMinor), subtotalMinor).lines;
}
