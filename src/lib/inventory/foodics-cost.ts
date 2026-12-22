/**
 * تكلفةٌ في فودكس لم تعد ثمنَ الشراء.
 *
 * كلُّ أصناف فودكس «تكلفتُها ثابتة» (`costing_method = 1`، ٨٩ من ٨٩ في ٢٢ ديسمبر ٢٠٢٦): تُكتب باليد ولا
 * يغيّرها شراءٌ يُسجَّل فيه. كاساتُ ١٢ أونص اشتُريت بـ١٦٨٫٧٥ للكرتون وسُجّل شراؤها هناك بثمنه، وبقي فودكس
 * يصرفها بـ١٨٧٫٥٠ — ولم يقل ذلك أحد. ربحُنا يُحسب من الفواتير فلا يتأثّر؛ والذي يكذب تقاريرُ فودكس.
 *
 * ولا يُقال إلّا ما يستحقّ يداً: صنفٌ يُصرف الآن، وفرقُه ٥٪ فأكثر، وأثرُه في الشهر عشرون ريالاً فأكثر.
 */
import { unitCostSuspect } from "@/lib/finance/stock-balance";

const MIN_DRIFT_BP = 500;
const MIN_MONTHLY_MINOR = 2_000;
/** صنفٌ لم يُصرف منذ أسبوعين توقّف بيعُه — لا تُطلب تكلفتُه. */
export const RECENT_USE_DAYS = 14;
export const USE_WINDOW_DAYS = 30;

export interface FoodicsCostInput {
  productId: string;
  name: string;
  /** «كرتون» · «كيلو» — وحدةُ التخزين في فودكس. */
  packUnit: string;
  /** ما في الوحدة، بالمِلّي من وحدة الأساس. */
  packMilli: number;
  /** ما كُتب في فودكس لهذه الوحدة. */
  foodicsMinor: number;
  /** آخرُ ثمنٍ من فاتورة — بمِلّي‑الهللة لوحدة الأساس. */
  invoiceRate: number;
  /** ما صرفه فودكس في `USE_WINDOW_DAYS` بوحدة تخزينه نفسِها، جزءاً من مليون — فلا يضرّه صنفٌ تغيّرت وحدةُ صرفه. */
  usedPacksMicro: number;
  usedRecently: boolean;
}

export interface StaleFoodicsCost {
  productId: string;
  name: string;
  packUnit: string;
  foodicsMinor: number;
  invoiceMinor: number;
  /** ما تزيده تكلفةُ فودكس في الشهر عن الثمن (موجب) أو تُنقصه (سالب). */
  monthlyMinor: number;
}

export function staleFoodicsCosts(items: readonly FoodicsCostInput[]): StaleFoodicsCost[] {
  return items.flatMap((x): StaleFoodicsCost[] => {
    if (!x.usedRecently || x.packMilli <= 0 || x.foodicsMinor <= 0 || x.invoiceRate <= 0) return [];
    const invoiceMinor = Math.round((x.invoiceRate * x.packMilli) / 1_000_000);
    /* ثلاثةُ أضعافٍ فأكثر عبوةٌ كُتبت خطأً لا سعرٌ تغيّر — لها بندُها (`unit-cost-suspect`) */
    if (unitCostSuspect(invoiceMinor, x.foodicsMinor)) return [];
    const gap = x.foodicsMinor - invoiceMinor;
    const monthlyMinor = Math.round((gap * x.usedPacksMicro) / 1_000_000);
    if (Math.abs(gap) * 10_000 < x.foodicsMinor * MIN_DRIFT_BP || Math.abs(monthlyMinor) < MIN_MONTHLY_MINOR) return [];
    return [{ productId: x.productId, name: x.name, packUnit: x.packUnit, foodicsMinor: x.foodicsMinor, invoiceMinor, monthlyMinor }];
  }).sort((a, b) => Math.abs(b.monthlyMinor) - Math.abs(a.monthlyMinor));
}
