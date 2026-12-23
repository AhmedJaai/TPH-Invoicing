/**
 * وقائعُ فودكس لـ«يحتاج قرارك» — ما اختلف فيه مع البنك ومع الفواتير، بعد ما أسكته صاحبُه.
 *
 * تُحسَب مع كلّ صفحة (عدّادُ القشرة)، فالبطاقاتُ تُقرأ لآخر `CARD_LOOKBACK_DAYS` وحدها.
 * والمشترياتُ بلا فاتورة تُسأل **لمورّدٍ مربوطٍ وحده**: غيرُ المربوط لا يُعرَف أغابت فاتورتُه
 * أم كُتب رقمُها في فودكس على غير صيغته — وسؤالٌ لا جوابَ له ضجيج.
 */
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import type { BankOverCause, UnusualScheme } from "@/lib/foodics/takings";
import { nearMisses } from "@/lib/foodics/purchase-compare";
import { loadPurchaseComparison } from "./foodics-compare.service";
import { cardGapKey, loadCardComparison } from "./foodics-takings.service";
import { loadSilenced } from "./signals.service";

/** كم يوماً إلى الوراء يُنبَّه على فرق دفعة — ما قبله في صفحته، تاريخٌ لا عمل. */
export const CARD_LOOKBACK_DAYS = 45;

export interface FoodicsAttentionFacts {
  /** دفعاتُ بنكٍ فرقُها عن بطاقات فودكس ظاهر. الموجبُ: فودكس قبض أكثر ممّا وصل. */
  cardGaps: { day: string; gapMinor: number; overCause: BankOverCause | null; unusualScheme: UnusualScheme | null }[];
  /** فاتورةٌ واحدة ومبلغان. */
  purchaseDiffers: { purchaseId: string; key: string; supplierName: string; invoiceNumber: string; gapMinor: number; foodicsMinor: number; invoiceMinor: number }[];
  /** حركةُ شراءٍ لمورّدٍ مربوطٍ بلا فاتورةٍ عندنا — و`nearInvoiceNumber` فاتورةٌ منه بمبلغها ورقمٍ آخر. */
  purchaseMissing: { purchaseId: string; key: string; supplierName: string; invoiceNumber: string | null; totalMinor: number; day: string; nearInvoiceNumber: string | null }[];
  /** فاتورةٌ عندنا لمورّدٍ يتابعه فودكس وليست فيه — وما يُرجَّح أنّه أُدخل برقمٍ آخر يُقال في `purchaseMissing` لا هنا. */
  notInFoodics: { key: string; invoiceId: string; supplierName: string; invoiceNumber: string; totalMinor: number; day: string }[];
}

export const purchaseSignalKey = (purchaseId: string) => `foodics-purchase:${purchaseId}`;
export const invoiceSignalKey = (invoiceId: string) => `foodics-purchase:inv-${invoiceId}`;
/** مورّدٌ فواتيرُه لا تدخل مخزونَ فودكس أصلاً — قرارٌ واحد يُغني عن إسكاتها واحدةً واحدة. */
export const supplierSignalKey = (supplierId: string) => `foodics-purchase:sup-${supplierId}`;

export async function loadFoodicsAttentionFacts(): Promise<FoodicsAttentionFacts> {
  const since = addDays(todayInRiyadh(), -CARD_LOOKBACK_DAYS);
  const [{ card }, comparison, cardSilenced, purchaseSilenced] = await Promise.all([
    loadCardComparison(since),
    loadPurchaseComparison(),
    loadSilenced("foodics-card"),
    loadSilenced("foodics-purchase"),
  ]);
  const near = nearMisses(comparison.onlyFoodics, comparison.onlyOurs);
  const missing = comparison.onlyFoodics.filter((p) => p.linkedSupplierId !== null && !purchaseSilenced.has(purchaseSignalKey(p.id)));
  const askedAsNear = new Set(missing.flatMap((p) => near.get(p.id)?.invoice.id ?? []));
  return {
    cardGaps: card.batches
      .filter((b) => (b.verdict === "BANK_SHORT" || b.verdict === "BANK_OVER") && !cardSilenced.has(cardGapKey(b.day)))
      .map((b) => ({ day: b.day, gapMinor: b.gapMinor, overCause: b.overCause, unusualScheme: b.unusualScheme })),
    purchaseDiffers: comparison.matched
      .filter((m) => !m.agrees && !purchaseSilenced.has(purchaseSignalKey(m.purchase.id)))
      .map((m) => ({
        purchaseId: m.purchase.id, key: purchaseSignalKey(m.purchase.id), supplierName: m.invoice.supplierName, invoiceNumber: m.invoice.invoiceNumber,
        gapMinor: m.gapMinor, foodicsMinor: m.purchase.totalMinor, invoiceMinor: m.invoice.totalMinor,
      })),
    purchaseMissing: missing.map((p) => ({
      purchaseId: p.id, key: purchaseSignalKey(p.id), supplierName: p.foodicsSupplierName ?? "مورّد بلا اسم", invoiceNumber: p.invoiceNumber,
      totalMinor: p.totalMinor, day: p.businessDate, nearInvoiceNumber: near.get(p.id)?.invoice.invoiceNumber ?? null,
    })),
    notInFoodics: comparison.onlyOurs
      .filter((i) => !askedAsNear.has(i.id) && !purchaseSilenced.has(invoiceSignalKey(i.id)) && !purchaseSilenced.has(supplierSignalKey(i.supplierId)))
      .sort((a, b) => b.day.localeCompare(a.day))
      .map((i) => ({ key: invoiceSignalKey(i.id), invoiceId: i.id, supplierName: i.supplierName, invoiceNumber: i.invoiceNumber, totalMinor: i.totalMinor, day: i.day })),
  };
}
