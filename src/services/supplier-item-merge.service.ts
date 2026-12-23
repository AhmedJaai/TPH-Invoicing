/**
 * «هذا البند هو ذاك الصنف» — دمجُ صيغةٍ من اسم صنف المورّد بأصلها.
 *
 * النموذجُ يكتب البند الواحد بصيغ: المحمصة الغربية «كولومبي عنب» و«كولومي عنب» و«عنب»
 * في الإنتاج — فيصير كلٌّ صنفاً، يتفرّق تاريخُ سعره ويُسأل عن ربطه بالجرد مرّةً لكلّ صيغة.
 * والاسمُ ليس هويّة: لا يُدمج شيءٌ بالتشابه وحده، بل يُقرّه إنسانٌ مرّة، ثمّ:
 *
 * - تُحفظ الصيغة (`supplier_item_aliases`) فيُكتب بها كلُّ بندٍ بعدها (`replaceLines`).
 * - تُنقل بنودُها القائمة إلى الأصل (الوصفُ المطبوع كما هو، والمفتاحُ وحده يتغيّر).
 * - يرث الأصلُ ربطَ الجرد (أو نوعَه) إن لم يكن له، ويُردّ الدمجُ إن كانا مربوطين بصنفين مختلفين.
 * - يُحذف صنفُ الصيغة (فهرسٌ لا مال)، ويُكتب الدمجُ في السجلّ بالمعاملة نفسها.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { invoiceLines, products, supplierItemAliases, supplierProducts } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { normalizeItem } from "@/lib/items";
import type { Tx } from "./types";

export class ItemMergeRefused extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "ItemMergeRefused";
  }
}

export async function mergeSupplierItems(
  tx: Tx,
  input: { supplierId: string; from: string; into: string },
  actorId: string,
): Promise<{ linesMoved: number }> {
  /* الأصلُ قد يكون هو نفسُه صيغةً لغيره — فيُدمج في أصله */
  const [chain] = await tx.select({ canonical: supplierItemAliases.canonicalNormalized })
    .from(supplierItemAliases)
    .where(and(eq(supplierItemAliases.supplierId, input.supplierId), eq(supplierItemAliases.aliasNormalized, input.into)))
    .limit(1);
  const into = chain?.canonical ?? input.into;
  const from = input.from;
  if (from === into) throw new ItemMergeRefused("الصنفان هما الصنف نفسه.", 400);

  const sp = await tx
    .select({
      id: supplierProducts.id, normalized: supplierProducts.normalizedDescription, displayName: supplierProducts.displayName,
      productId: supplierProducts.productId, productName: products.nameAr,
      packSize: supplierProducts.packSize, contentUnit: supplierProducts.contentUnit, contentQuantity: supplierProducts.contentQuantity,
      confirmedById: supplierProducts.confirmedById, confirmedAt: supplierProducts.confirmedAt, purchaseKind: supplierProducts.purchaseKind,
    })
    .from(supplierProducts)
    .leftJoin(products, eq(products.id, supplierProducts.productId))
    .where(and(eq(supplierProducts.supplierId, input.supplierId), sql`${supplierProducts.normalizedDescription} in (${from}, ${into})`))
    .for("update", { of: supplierProducts });
  const fromSp = sp.find((r) => r.normalized === from);
  const intoSp = sp.find((r) => r.normalized === into);
  if (!fromSp || !intoSp) throw new ItemMergeRefused("لم يُعثر على أحد الصنفين عند هذا المورّد. حدّث الصفحة.", 404);

  if (fromSp.productId && intoSp.productId && fromSp.productId !== intoSp.productId) {
    throw new ItemMergeRefused(
      `«${fromSp.displayName}» مربوط في الجرد بـ«${fromSp.productName}»، و«${intoSp.displayName}» مربوط بـ«${intoSp.productName}». `
      + "إن كانا صنفاً واحداً فوحّد ربطهما أولاً من شاشة الجرد.",
    );
  }
  /* الأصلُ يرث ربطَ الجرد والعبوةَ إن لم يكن له — فلا يُسأل عنه ثانية */
  if (!intoSp.productId && fromSp.productId) {
    await tx.update(supplierProducts).set({
      productId: fromSp.productId, packSize: fromSp.packSize, contentUnit: fromSp.contentUnit,
      contentQuantity: fromSp.contentQuantity, confirmedById: fromSp.confirmedById, confirmedAt: fromSp.confirmedAt,
    }).where(eq(supplierProducts.id, intoSp.id));
    /* وما كان في وحدته قبل أن تتغيّر — وإلّا حُذف مع الصيغة */
    await tx.execute(sql`update supplier_pack_history set supplier_product_id = ${intoSp.id} where supplier_product_id = ${fromSp.id}`);
  } else if (!intoSp.productId && !intoSp.purchaseKind && fromSp.purchaseKind) {
    await tx.update(supplierProducts).set({ purchaseKind: fromSp.purchaseKind }).where(eq(supplierProducts.id, intoSp.id));
  }

  await tx.insert(supplierItemAliases)
    .values({ supplierId: input.supplierId, aliasNormalized: from, canonicalNormalized: into, createdById: actorId })
    .onConflictDoUpdate({
      target: [supplierItemAliases.supplierId, supplierItemAliases.aliasNormalized],
      set: { canonicalNormalized: into, createdById: actorId },
    });
  /* ما كان صيغةً للمدموج صار صيغةً للأصل — لا سلاسل */
  await tx.update(supplierItemAliases).set({ canonicalNormalized: into })
    .where(and(eq(supplierItemAliases.supplierId, input.supplierId), eq(supplierItemAliases.canonicalNormalized, from)));

  const moved = await tx.update(invoiceLines)
    .set({ normalizedDescription: into, supplierProductId: intoSp.id })
    .where(and(eq(invoiceLines.supplierId, input.supplierId), eq(invoiceLines.normalizedDescription, from)))
    .returning({ id: invoiceLines.id });
  await tx.delete(supplierProducts).where(eq(supplierProducts.id, fromSp.id));

  await recordAudit({
    actorId,
    action: "SUPPLIER_ITEM_MERGED",
    entityType: "supplier",
    entityId: input.supplierId,
    before: { الصيغة: fromSp.displayName, ربطُها: fromSp.productName ?? null },
    after: { الأصل: intoSp.displayName, ربطُه: intoSp.productName ?? fromSp.productName ?? null, البنود_المنقولة: moved.length },
  }, tx);

  return { linesMoved: moved.length };
}

/**
 * فصلُ صيغةٍ دُمجت خطأً — الدمجُ قرارٌ، وكلُّ قرارٍ يُتراجَع عنه.
 *
 * وقع (٧ أكتوبر ٢٠٢٦): أُقرّ أنّ «Crunchy Chocolate Cake L» من غاناش هي «Cheesecake Date Brulee L»،
 * فاجتمع صنفان ثمنُهما مختلف (١٣٢ و١٠٠) تحت صنفٍ واحد، ولم يكن في النظام ما يفكّهما.
 *
 * الوصفُ المطبوع لم يُمسّ عند الدمج، فبنودُ الصيغة تُعرف منه (`normalizeItem`) — لا من المفتاح الذي غُيّر.
 * فتُعاد إلى صنفٍ لها بلا ربطٍ بالجرد (الربطُ الموروث كان للأصل)، وتُحذف الصيغة فلا يُكتب بها ما يأتي بعدها،
 * ويُكتب الفصلُ في السجلّ بالمعاملة نفسها.
 */
export async function unmergeSupplierItem(
  tx: Tx,
  input: { supplierId: string; alias: string },
  actorId: string,
): Promise<{ linesMoved: number; displayName: string }> {
  const [row] = await tx.select({ id: supplierItemAliases.id, canonical: supplierItemAliases.canonicalNormalized })
    .from(supplierItemAliases)
    .where(and(eq(supplierItemAliases.supplierId, input.supplierId), eq(supplierItemAliases.aliasNormalized, input.alias)))
    .for("update");
  if (!row) throw new ItemMergeRefused("هذه الصيغة ليست مدموجة. حدّث الصفحة.", 404);

  const [canonicalSp] = await tx.select({ displayName: supplierProducts.displayName })
    .from(supplierProducts)
    .where(and(eq(supplierProducts.supplierId, input.supplierId), eq(supplierProducts.normalizedDescription, row.canonical)));

  const candidates = await tx.select({ id: invoiceLines.id, description: invoiceLines.description })
    .from(invoiceLines)
    .where(and(eq(invoiceLines.supplierId, input.supplierId), eq(invoiceLines.normalizedDescription, row.canonical)));
  const mine = candidates.filter((l) => normalizeItem(l.description) === input.alias);
  const displayName = mine[0]?.description.trim() || input.alias;

  await tx.delete(supplierItemAliases).where(eq(supplierItemAliases.id, row.id));

  if (mine.length > 0) {
    await tx.insert(supplierProducts)
      .values({ supplierId: input.supplierId, normalizedDescription: input.alias, displayName })
      .onConflictDoNothing({ target: [supplierProducts.supplierId, supplierProducts.normalizedDescription] });
    const [sp] = await tx.select({ id: supplierProducts.id }).from(supplierProducts)
      .where(and(eq(supplierProducts.supplierId, input.supplierId), eq(supplierProducts.normalizedDescription, input.alias)));
    await tx.update(invoiceLines)
      .set({ normalizedDescription: input.alias, supplierProductId: sp.id })
      .where(inArray(invoiceLines.id, mine.map((l) => l.id)));
  }

  await recordAudit({
    actorId,
    action: "SUPPLIER_ITEM_UNMERGED",
    entityType: "supplier",
    entityId: input.supplierId,
    before: { الصيغة: displayName, كانت_مدموجةً_في: canonicalSp?.displayName ?? row.canonical },
    after: { صارت_صنفاً_مستقلاً: displayName, البنود_المنقولة: mine.length },
  }, tx);

  return { linesMoved: mine.length, displayName };
}

/**
 * تصحيحُ اسم صنفٍ على ورقته — «لاتيه 02» في سبعة عشر بنداً وعلى الورقة «فلاتر 02 cafec».
 *
 * الاسمُ الخاطئ لا يقف عند الشاشة: قائمةُ أسماء المورّد تُعطى لمن يقرأ فاتورتَه القادمة
 * (`supplier-memory.ts`)، فيُعيد الخطأ. فيُكتب الاسمُ الصحيح، وإن كان للمورّد صنفٌ به دُمج فيه.
 *
 * `misread`: الاسمُ القديم لم يُطبع على ورقة — فلا يُحفظ صيغةً (وإلّا صار «كوب بلاستيك» الحقيقيّ غداً
 * بنّاً)، ويُصحَّح به وصفُ البنود نفسِها، وما كان مكتوباً يبقى في السجلّ. ولا يتغيّر مبلغٌ ولا كمّيّة.
 */
export async function renameSupplierItem(
  tx: Tx,
  input: { supplierProductId: string; name: string; misread: boolean; reason?: string | null },
  actorId: string,
): Promise<{ changed: boolean; supplierProductId: string; linesTouched: number }> {
  const name = input.name.trim();
  const key = normalizeItem(name);
  if (!key) throw new ItemMergeRefused("اكتب اسم الصنف كما هو على الورقة.", 400);
  const [sp] = await tx.select({ id: supplierProducts.id, supplierId: supplierProducts.supplierId, key: supplierProducts.normalizedDescription, name: supplierProducts.displayName })
    .from(supplierProducts).where(eq(supplierProducts.id, input.supplierProductId)).for("update");
  if (!sp) throw new ItemMergeRefused("الصنف غير موجود. حدّث الصفحة.", 404);
  if (sp.name === name && sp.key === key) return { changed: false, supplierProductId: sp.id, linesTouched: 0 };

  const lines = await tx.select({ id: invoiceLines.id, description: invoiceLines.description }).from(invoiceLines).where(eq(invoiceLines.supplierProductId, sp.id));
  /* ما يُستبدَل من الأوصاف غيرَ الاسم القديم — يبقى في السجلّ بنصّه */
  const overwritten = input.misread ? lines.filter((l) => l.description.trim() !== sp.name && l.description.trim() !== name) : [];
  const [twin] = sp.key === key ? [] : await tx.select({ id: supplierProducts.id }).from(supplierProducts)
    .where(and(eq(supplierProducts.supplierId, sp.supplierId), eq(supplierProducts.normalizedDescription, key)));
  if (twin) {
    await mergeSupplierItems(tx, { supplierId: sp.supplierId, from: sp.key, into: key }, actorId);
  } else {
    await tx.update(supplierProducts).set({ displayName: name, normalizedDescription: key }).where(eq(supplierProducts.id, sp.id));
    if (sp.key !== key) {
      await tx.update(invoiceLines).set({ normalizedDescription: key }).where(eq(invoiceLines.supplierProductId, sp.id));
      await tx.update(supplierItemAliases).set({ canonicalNormalized: key })
        .where(and(eq(supplierItemAliases.supplierId, sp.supplierId), eq(supplierItemAliases.canonicalNormalized, sp.key)));
      /* الاسمُ الصحيح كان صيغةً لغيره؟ صار أصلاً بنفسه */
      await tx.delete(supplierItemAliases).where(and(eq(supplierItemAliases.supplierId, sp.supplierId), eq(supplierItemAliases.aliasNormalized, key)));
      if (!input.misread) {
        await tx.insert(supplierItemAliases).values({ supplierId: sp.supplierId, aliasNormalized: sp.key, canonicalNormalized: key, createdById: actorId })
          .onConflictDoUpdate({ target: [supplierItemAliases.supplierId, supplierItemAliases.aliasNormalized], set: { canonicalNormalized: key, createdById: actorId } });
      }
    }
  }
  if (input.misread) {
    if (sp.key !== key) await tx.delete(supplierItemAliases).where(and(eq(supplierItemAliases.supplierId, sp.supplierId), eq(supplierItemAliases.aliasNormalized, sp.key)));
    if (lines.length > 0) await tx.update(invoiceLines).set({ description: name }).where(inArray(invoiceLines.id, lines.map((l) => l.id)));
  }
  await recordAudit({
    actorId,
    action: "SUPPLIER_ITEM_RENAMED",
    entityType: "supplier_product",
    entityId: twin?.id ?? sp.id,
    before: { الاسم: sp.name, lineIds: lines.map((l) => l.id), ...(overwritten.length > 0 ? { أوصافٌ_أخرى: overwritten.map((l) => `${l.id}: ${l.description}`) } : {}) },
    after: { الاسم: name, البنود: lines.length, ...(input.misread ? { السبب: "قُرئ خطأً، وهذا هو المكتوب على الورقة" } : {}), ...(input.reason ? { ملاحظة: input.reason } : {}) },
  }, tx);
  return { changed: true, supplierProductId: twin?.id ?? sp.id, linesTouched: lines.length };
}

/** بندٌ واحد نُسب إلى غير صنفه (اسمان قُرئا اسماً واحداً) — يُنقل إلى صنفه، ومبلغُه وكمّيّتُه كما هما. */
export async function moveInvoiceLineToItem(
  tx: Tx,
  input: { lineId: string; supplierProductId: string; reason?: string | null },
  actorId: string,
): Promise<{ changed: boolean }> {
  const [line] = await tx.select({ id: invoiceLines.id, supplierId: invoiceLines.supplierId, spId: invoiceLines.supplierProductId, description: invoiceLines.description, invoiceId: invoiceLines.invoiceId })
    .from(invoiceLines).where(eq(invoiceLines.id, input.lineId)).for("update");
  const [target] = await tx.select({ id: supplierProducts.id, supplierId: supplierProducts.supplierId, key: supplierProducts.normalizedDescription, name: supplierProducts.displayName })
    .from(supplierProducts).where(eq(supplierProducts.id, input.supplierProductId));
  if (!line || !target || line.supplierId !== target.supplierId) throw new ItemMergeRefused("البند أو الصنف غير موجود عند هذا المورّد. حدّث الصفحة.", 404);
  if (line.spId === target.id) return { changed: false };
  await tx.update(invoiceLines).set({ supplierProductId: target.id, normalizedDescription: target.key, description: target.name }).where(eq(invoiceLines.id, line.id));
  await recordAudit({
    actorId,
    action: "SUPPLIER_ITEM_RENAMED",
    entityType: "invoice",
    entityId: line.invoiceId,
    before: { البند: line.description, lineId: line.id, supplierProductId: line.spId },
    after: { البند: target.name, ...(input.reason ? { السبب: input.reason } : {}) },
  }, tx);
  return { changed: true };
}
