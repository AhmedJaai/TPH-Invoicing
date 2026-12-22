/**
 * «ما هو هذا الصنف؟» — منظّفٌ أم أداةٌ أم تجهيزٌ أم بضاعةٌ لا تُجرد: حكمُ إنسانٍ على صنف المورّد.
 *
 * يُكتب مرّةً فيسري على كلّ فاتورةٍ فيها الصنف، قبلها وبعدها: نصيبُه من صافيها يذهب إلى بابه في الربح
 * (`non-stock.service.ts`). ولا يمسّ فاتورةً ولا ضريبةً ولا سداداً، ولا شهراً مجمَّداً — ربحُه المختوم كما
 * خُتم حتى يعيد صاحبُه تجميدَه. ومن كان مربوطاً بصنف مخزونٍ يُفكّ ربطُه: لا يكون الشيءُ مخزوناً ومنظّفاً.
 */
import { eq } from "drizzle-orm";
import { products, supplierProducts } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { isItemKind, ITEM_KIND_LABEL, type ItemKind } from "@/lib/finance/item-kind";
import type { Tx } from "./types";

export class ItemKindRefused extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "ItemKindRefused";
  }
}

const labelOf = (kind: string | null) => (isItemKind(kind) ? ITEM_KIND_LABEL[kind] : null);

/** يكتب النوع أو يرفعه (`null` = كما كان قبل أن يُحكم عليه). */
export async function setItemKind(
  tx: Tx,
  input: { supplierProductId: string; kind: ItemKind | null; reason?: string | null },
  actorId: string,
): Promise<{ changed: boolean; name: string; previous: ItemKind | null }> {
  const [sp] = await tx.select({
    id: supplierProducts.id, name: supplierProducts.displayName, kind: supplierProducts.purchaseKind, productId: supplierProducts.productId,
  }).from(supplierProducts).where(eq(supplierProducts.id, input.supplierProductId)).for("update");
  if (!sp) throw new ItemKindRefused("الصنف غير موجود. حدّث الصفحة.", 404);
  const previous = isItemKind(sp.kind) ? sp.kind : null;
  if (sp.kind === input.kind && (input.kind === null || sp.productId === null)) return { changed: false, name: sp.name, previous };

  const [linked] = sp.productId === null || input.kind === null ? []
    : await tx.select({ name: products.nameAr }).from(products).where(eq(products.id, sp.productId));
  await tx.update(supplierProducts)
    .set({ purchaseKind: input.kind, ...(input.kind === null ? {} : { productId: null }), confirmedById: actorId, confirmedAt: new Date() })
    .where(eq(supplierProducts.id, sp.id));
  await recordAudit({
    actorId,
    action: "ITEM_KIND_SET",
    entityType: "supplier_product",
    entityId: sp.id,
    before: { "ما هو": labelOf(sp.kind), ...(linked ? { "كان مربوطاً بـ": linked.name, productId: sp.productId } : {}) },
    after: { "اسمه في الفاتورة": sp.name, "ما هو": labelOf(input.kind), ...(input.reason ? { السبب: input.reason } : {}) },
  }, tx);
  return { changed: true, name: sp.name, previous };
}
