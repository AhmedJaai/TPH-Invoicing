/**
 * الخصمُ قبل الضريبة — يُنقص الوعاءَ لا الإجماليَّ وحده.
 *
 * إيصالُ «مود القهوة»: مجموعٌ ٢٠٩٫٠٠ · خصمٌ ٣١٫٣٥ · ضريبةٌ ٢٦٫٦٥ · إجماليٌّ ٢٠٤٫٣٠.
 * الجمعُ يستقيم بقراءتين: خصمٌ بعد الضريبة (٢٠٩ + ٢٦٫٦٥ − ٣١٫٣٥) أو قبلها
 * ((٢٠٩ − ٣١٫٣٥) + ٢٦٫٦٥) — والحسابُ واحد. ويفصل بينهما **الضريبةُ نفسُها**:
 * ٢٦٫٦٥ هي ١٥٪ من ١٧٧٫٦٥ لا من ٢٠٩. فالخاضعُ للضريبة ١٧٧٫٦٥، وبه تُحسب كلفةُ
 * المشتريات — وكان يُقيَّد ٢٠٩ فتُضخَّم الكلفةُ بالخصم كلِّه.
 *
 * والنموذجُ يُسأل عن «الصافي بعد الخصم» فيكتب المطبوعَ تحت «المجموع». فيُصحَّح هنا
 * حتميّاً — لا يُسأل ثانية.
 *
 * خالصة.
 */
import { checkInvoiceTotals, formatRiyals, parseRiyals, TOTAL_ROUNDING_TOLERANCE_MINOR } from "@/lib/money";
import type { ExtractionResult } from "./schema";
import { solveReading } from "./solve-reading";

/** نسبةُ ضريبة القيمة المضافة — ١٥٪ */
const VAT_PERCENT = 15;

const vatOf = (base: number) => Math.round((base * VAT_PERCENT) / 100);
const near = (a: number, b: number) => Math.abs(a - b) <= TOTAL_ROUNDING_TOLERANCE_MINOR;

export interface PreVatDiscount {
  /** المجموعُ قبل الخصم */
  grossMinor: number;
  discountMinor: number;
}

/**
 * يصحّح الوعاءَ إن كان الخصمُ قبل الضريبة وقُرئ المجموعُ قبله، ويُرجع تفصيلَه للعرض.
 * يُعاد تشغيلُه فلا يتغيّر شيء (بعد التصحيح لا يستقيم الشرطُ الأوّل ثانية).
 */
export function settlePreVatDiscount(x: ExtractionResult): { value: ExtractionResult; discount: PreVatDiscount | null } {
  const sub = parseRiyals(x.subtotalAmount ?? "");
  const vat = parseRiyals(x.vatAmount ?? "");
  const total = parseRiyals(x.totalAmount ?? "");
  const d = parseRiyals(x.discountAmount ?? "");
  if (sub === null || vat === null || total === null || d === null || d <= 0 || d >= sub) return { value: x, discount: null };

  const base = sub - d;
  /*
    قُرئ المجموعُ قبل الخصم، والخصمُ قبل الضريبة: الجمعُ بالوعاء المخصوم يستقيم، والضريبةُ
    ١٥٪ منه لا من المجموع. (وفاتورةٌ بلا ضريبة: الخصمُ يُنقص الكلفةَ أيّاً كان موضعُه.)
  */
  const preVat = near(base + vat, total) && (vat === 0 ? true : near(vat, vatOf(base)) && !near(vat, vatOf(sub)));
  if (preVat) {
    return { value: { ...x, subtotalAmount: formatRiyals(base) }, discount: { grossMinor: sub, discountMinor: d } };
  }
  /* قُرئ الوعاءُ بعد الخصم أصلاً: يُعرض ما قبله، ولا يُصحَّح شيء */
  if (vat > 0 && near(sub + vat, total) && near(vat, vatOf(sub))) {
    return { value: x, discount: { grossMinor: sub + d, discountMinor: d } };
  }
  return { value: x, discount: null };
}

/**
 * «الصافي» قُرئ من سطرٍ آخر — والبنودُ والضريبةُ والإجماليُّ تُجمع على غيره.
 *
 * «مود القهوة» 89052: الصافي المقروء ٣٨٨٫١٧ هو الإجماليُّ نفسُه، والضريبةُ ٥٠٫٦٣، وبندان
 * مجموعُهما ٤٤٣٫٤٤ بخصم ١٠٥٫٩٠. فالإجماليُّ − الضريبة = ٣٣٧٫٥٤، وله ثلاثةُ شهود: الضريبةُ
 * ١٥٪ منه، والبنودُ بعد الخصم تبلغه، والجمعُ يستقيم به. فيُشتقّ ويُعلَّم «محسوباً» — ولا يُمَسّ
 * إن غاب شاهد.
 */
export function settleMisreadNet(x: ExtractionResult): ExtractionResult {
  const sub = parseRiyals(x.subtotalAmount ?? "");
  const vat = parseRiyals(x.vatAmount ?? "");
  const total = parseRiyals(x.totalAmount ?? "");
  if (sub === null || vat === null || vat <= 0 || total === null || x.lines.length === 0) return x;
  const discount = parseRiyals(x.discountAmount ?? "");
  const charges = parseRiyals(x.chargesAmount ?? "");
  if (checkInvoiceTotals(sub, vat, total, { discountMinor: discount, chargesMinor: charges }).verdict !== "MISMATCH") return x;

  const net = total - vat;
  if (net <= 0 || !near(vat, vatOf(net))) return x;
  /* البنودُ حُسمت على الصافي الخاطئ — فتُحسم على المرشَّح قبل أن تُستشهَد */
  const candidate = solveReading({ ...x, subtotalAmount: formatRiyals(net) });
  const lines = candidate.lines.map((l) => parseRiyals(l.lineTotal));
  if (lines.some((l) => l === null)) return x;
  const sum = lines.reduce<number>((a, l) => a + l!, 0);
  return near(sum, net) || (discount && near(sum, net + Math.abs(discount))) ? candidate : x;
}
