/**
 * مقياسُ الرسم — حدودٌ مستديرة وعلاماتُ محورٍ تُقرأ (٠ · ٥٠ ألفاً · ١٠٠ ألف) لا قسمةُ أكبر رقمٍ على أربعة.
 *
 * الصفرُ داخل المدى دائماً: عمودٌ يبدأ من غير الصفر يكذب في طوله. والسالبُ (خسارةٌ، صافٍ تحت الصفر)
 * يمدّ المدى تحته فيتدلّى عمودُه من خطّ الصفر. وكلُّ الحساب بأعدادٍ صحيحة الوحدة (هللات، دقائق،
 * نقاط أساس) — والقسمةُ هنا للرسم وحده، لا يُكتب منها رقمٌ ماليّ.
 */

export interface Scale {
  /** أدنى المدى (صفرٌ أو أقلّ). */
  lo: number;
  /** أعلى المدى (صفرٌ أو أكثر). */
  hi: number;
  /** علاماتُ المحور من الأدنى إلى الأعلى، والصفرُ منها. */
  ticks: number[];
}

/** خطوةٌ «لطيفة» (١ · ٢ · ٢٫٥ · ٥ · ١٠ × قوّة عشرة) لا تقلّ عن `raw` — وصحيحةٌ حين يُطلب (دقائق). */
function niceStep(raw: number, integer: boolean): number {
  if (raw <= 0) return 1;
  if (integer && raw <= 1) return 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of integer && pow < 10 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]) {
    if (m * pow >= raw) return m * pow;
  }
  return 10 * pow;
}

/**
 * مدى القيم المعروفة — `null` مجهولٌ لا صفر، فلا يُحسب. بلا قيمةٍ معروفة واحدةٍ يُرجع مدى ٠–١.
 * `target` عددُ الفواصل المرغوب تقريباً (لا العلامات).
 */
export function niceScale(values: readonly (number | null)[], target = 4, integer = false): Scale {
  const known = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const max = Math.max(0, ...known);
  const min = Math.min(0, ...known);
  if (max === 0 && min === 0) return { lo: 0, hi: 1, ticks: [0, 1] };
  const step = niceStep((max - min) / target, integer);
  const hi = Math.ceil(max / step) * step;
  const lo = Math.floor(min / step) * step;
  const ticks: number[] = [];
  /* بالعدّ لا بالجمع المتكرّر: ‎0.1+0.2‎ لا يتراكم خطؤه في العلامة الأخيرة */
  for (let i = 0; lo + i * step <= hi + step / 1e9; i++) ticks.push(Math.round((lo + i * step) * 1e6) / 1e6);
  return { lo, hi: hi === lo ? lo + step : hi, ticks };
}

/** موضعُ القيمة من أعلى الرسم نسبةً مئويّة (٠ أعلاه، ١٠٠ أسفله). */
export function topPct(scale: Scale, v: number): number {
  return ((scale.hi - v) / (scale.hi - scale.lo)) * 100;
}

export type ChartUnit = "money" | "count" | "seconds" | "bp";

/**
 * علامةُ المحور نصّاً قصيراً: المالُ بالريال مستديراً («٥٠ ألف» حين يبلغ المحورُ عشرة آلاف)،
 * والثواني بالدقيقة، والنقاطُ الأساس نسبةً. أرقامٌ لاتينيّة كما في الواجهة كلّها.
 */
export function axisLabel(unit: ChartUnit, v: number, top: number): string {
  if (unit === "bp") return `${Math.round(v / 100)}٪`;
  if (unit === "seconds") return `${Math.round(v / 60)} د`;
  const n = unit === "money" ? v / 100 : v;
  const topN = unit === "money" ? top / 100 : top;
  if (Math.abs(topN) >= 10_000) {
    const k = n / 1000;
    const shown = Number.isInteger(k) ? String(k) : k.toFixed(1);
    return n === 0 ? "0" : `${shown} ألف`;
  }
  return Math.round(n).toLocaleString("en-US");
}
