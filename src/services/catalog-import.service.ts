/**
 * استيرادُ كتالوج فودكس: الأصنافُ والعبواتُ والوصفات.
 *
 * ── الترتيبُ ليس تفصيلاً ──
 *
 * أصنافُ المخزون أوّلاً، ثمّ الأصنافُ المباعة، ثمّ الوصفات — لأنّ
 * الوصفةَ تربط طرفين لا بدّ أن يكونا موجودين. ولو عُكس لَما وجدت
 * الوصفةُ مكوّنَها فسقطت، **وسقوطُها صامتاً** أسوأ من ألّا تُستورَد:
 * يُقال «استُورد ١٤٢ سطراً» ولا أثر لها.
 *
 * ── والنطاقان لا يُخلَطان ──
 *
 * `sk-0002` منتجاً «Espresso» وصنفَ مخزونٍ «Colombia margo»، و٣٩ رمزاً
 * من ٦٠ كذلك. فالبحثُ عن صنف المخزون يقع في `foodics_item_sku` وحدَه،
 * وعن الصنف المباع في `foodics_product_sku` وحدَه. ولو جُمعا لصار
 * البنُّ هو الإسبريسو بوصفةٍ تستهلك نفسَها.
 *
 * ── والصنفُ المباع لا يُعَدّ على الرفّ ──
 *
 * ثمانيةٌ وخمسون صنفاً يُباع، ولو دخلت الجردَ لسُئل صاحبُ المقهى: «كم
 * لاتيه على الرفّ؟». فتُكتَب `is_menu_item` بلا `is_stock_item`.
 *
 * ── وما كتبه إنسانٌ لا يُكتَب فوقه ──
 *
 * نسخةُ وصفةٍ مصدرُها `HUMAN` تبقى، ويُعلَن أنّ الاستيراد تخطّاها.
 * ومن عدّل جرعةً بيده لا يُلغى عملُه لأنّ ملفّاً رُفع.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { posProducts, products } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { createId } from "@/lib/id";
import { normaliseHeader } from "@/lib/sales/columns";
import { READY_MADE } from "@/lib/inventory/ready-made";
import { MILLI } from "@/lib/inventory/units";
import type { StoredUnit } from "@/lib/unit-conversion";
import {
  CATALOG_LABEL, parseCatalogFile,
  type CatalogIssue, type CatalogKind, type MenuProductRow, type ParsedCatalog,
  type RecipeLineRow, type StockItemRow,
} from "@/lib/inventory/foodics-catalog";
import { ensureFoodicsSource } from "./sales-import.service";
import { saveRecipeVersions, type SaveVersionInput } from "./recipe.service";
import type { Conn } from "./types";

/** مصدرُ نسخة الوصفة حين يكتبها الاستيراد. */
export const CATALOG_SOURCE = "FOODICS_CATALOG";

export interface CatalogFile {
  fileName: string;
  buffer: Buffer;
}

export interface CatalogImportInput {
  files: readonly CatalogFile[];
  /**
   * اليومُ الذي تبدأ فيه نسخُ الوصفات المستورَدة.
   *
   * ويُقترَح أوّلُ الأسبوع المقبل لا اليوم: **نسخةٌ تبدأ اليوم تُغلق
   * السابقةَ أمس**، فيُحسَب نصفُ الأسبوع بوصفةٍ ونصفُه بأخرى. ومن
   * أراد أثراً رجعيّاً قال تاريخَه صراحةً.
   */
  effectiveFrom: string;
  actorId: string;
  /** معاينةٌ تقرأ ولا تكتب — تُعرَض قبل الإقرار. */
  dryRun?: boolean;
}

/** ما تحتاجه الكتابةُ من الطلب — بلا الملفّات: الكتالوجُ قد يأتي من الواجهة. */
export type CatalogWriteInput = Pick<CatalogImportInput, "effectiveFrom" | "actorId" | "dryRun">;

export interface CatalogFileResult {
  fileName: string;
  kind: CatalogKind | null;
  label: string;
  rows: number;
  issues: CatalogIssue[];
  warnings: string[];
}

/** ما وقع على صنفٍ واحد — ويُسمّى باسمه لا يُعَدّ عدّاً مجرّداً. */
export interface CatalogChange {
  sku: string;
  name: string;
  action: "CREATED" | "UPDATED" | "LINKED_BY_NAME" | "SKIPPED";
  detail?: string;
}

export interface CatalogImportResult {
  dryRun: boolean;
  files: CatalogFileResult[];
  stockItems: { created: number; updated: number; linkedByName: number };
  menuProducts: { created: number; updated: number; linkedByName: number };
  recipes: { written: number; skippedHuman: number; unchanged: number; blocked: number };
  changes: CatalogChange[];
  /** ما لم يُكتب ولماذا — لا سطرَ يُرمى صامتاً. */
  blocked: { productSku: string; name: string; reason: string }[];
  effectiveFrom: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** اسمٌ موحَّد للمقارنة — بالدالّة نفسِها التي تُطبَّع بها الترويسات. */
function nameKey(name: string): string {
  return normaliseHeader(name);
}

export async function importFoodicsCatalog(
  input: CatalogImportInput,
  conn: Conn = db,
): Promise<CatalogImportResult> {
  if (input.files.length === 0) throw new Error("لم يُرفع أي ملف");
  return importParsedCatalog(
    input.files.map((file) => ({ file: { fileName: file.fileName }, result: parseCatalogFile(file.buffer) })),
    input,
    conn,
  );
}

/**
 * يكتب كتالوجاً مقروءاً — من ملفّاته أو من واجهة فودكس (`lib/foodics/catalog.ts`).
 * مسارٌ واحد: المعاينةُ، وحمايةُ ما كتبه إنسان، ونسخُ الوصفات بتاريخها — لا تُنسَخ لبابٍ ثانٍ.
 */
export async function importParsedCatalog(
  parsed: readonly { file: { fileName: string }; result: ParsedCatalog }[],
  input: CatalogWriteInput,
  conn: Conn = db,
): Promise<CatalogImportResult> {
  if (!DATE.test(input.effectiveFrom)) throw new Error("اكتب تاريخ سريان الوصفات بصيغة YYYY-MM-DD");

  const files: CatalogFileResult[] = parsed.map(({ file, result }) => ({
    fileName: file.fileName,
    kind: result.issues.some((i) => i.reason === "عناوين الأعمدة غير مفهومة") ? null : result.kind,
    label: CATALOG_LABEL[result.kind],
    rows: result.rows,
    issues: result.issues,
    warnings: result.warnings,
  }));

  const items = parsed.flatMap((p) => p.result.items);
  const menu = parsed.flatMap((p) => p.result.products);
  const lines = parsed.flatMap((p) => p.result.recipeLines);

  const out: CatalogImportResult = {
    dryRun: input.dryRun === true,
    files,
    stockItems: { created: 0, updated: 0, linkedByName: 0 },
    menuProducts: { created: 0, updated: 0, linkedByName: 0 },
    recipes: { written: 0, skippedHuman: 0, unchanged: 0, blocked: 0 },
    changes: [],
    blocked: [],
    effectiveFrom: input.effectiveFrom,
  };

  const run = async (tx: Conn) => {
    const itemIdBySku = await upsertStockItems(items, input, out, tx);
    const menuIdBySku = await upsertMenuProducts(menu, input, out, tx);
    await writeRecipes(lines, itemIdBySku, await readyMadeUnits(items, tx), menuIdBySku, input, out, tx);
    if (input.dryRun) throw new DryRun();
  };

  if (input.dryRun) {
    try {
      await conn.transaction(async (tx) => { await run(tx); });
    } catch (e) {
      if (!(e instanceof DryRun)) throw e;
    }
    return out;
  }

  await conn.transaction(async (tx) => { await run(tx); });

  await recordAudit({
    actorId: input.actorId,
    action: "CATALOG_IMPORTED",
    entityType: "products",
    entityId: "foodics-catalog",
    after: {
      الملفّات: files.map((f) => `${f.fileName} (${f.label})`).join("، "),
      "أصناف المخزون": `${out.stockItems.created} جديدة · ${out.stockItems.updated} محدّثة`,
      "الأصناف المباعة": `${out.menuProducts.created} جديدة · ${out.menuProducts.updated} محدّثة`,
      الوصفات: `${out.recipes.written} كتبت · ${out.recipes.skippedHuman} تخطّاها الاستيراد`,
      السريان: input.effectiveFrom,
    },
  }, conn);

  return out;
}

/** تُلغي معاملةَ المعاينة — الحسابُ يجري كاملاً ولا يبقى صفّ. */
class DryRun extends Error {}

/* ────────────────────── أصنافُ المخزون ────────────────────── */

async function upsertStockItems(
  items: readonly StockItemRow[],
  input: CatalogWriteInput,
  out: CatalogImportResult,
  tx: Conn,
): Promise<Map<string, string>> {
  const bySku = new Map<string, string>();
  if (items.length === 0) return bySku;

  const existing = await tx
    .select({ id: products.id, sku: products.foodicsItemSku, nameAr: products.nameAr })
    .from(products)
    .where(inArray(products.foodicsItemSku, items.map((i) => i.itemSku)));
  const idBySku = new Map(existing.map((r) => [String(r.sku), r.id] as const));

  /*
    ── الاسمُ يربط، ولا يربط إلّا بالمساواة التامّة بعد التطبيع ──

    جدولُ الأصناف مبنيٌّ اليوم من بنود الفواتير، ففيه «بنّ» و«حليب».
    فلو أُنشئ لكلّ صنفِ كتالوجٍ صفٌّ جديد لصار للصنف الواحد صفّان:
    أحدهما تُقيَّد عليه المشتريات والآخر يُستهلَك في الوصفات — ويظهر
    فرقٌ يساوي كلَّ ما اشتُري.

    والمطابقةُ **بالمساواة لا بالتشابه** — درسُ «العنب» قائم: التشابهُ
    يخمّن، والمساواةُ بعد التطبيع خبر. وكلُّ ربطٍ بالاسم يُسمّى في
    النتيجة كي يراه الإنسان.
  */
  const orphanNames = await tx
    .select({ id: products.id, nameAr: products.nameAr })
    .from(products)
    .where(and(isNull(products.foodicsItemSku), eq(products.isStockItem, true)));
  const idByName = new Map<string, string>();
  for (const r of orphanNames) {
    const k = nameKey(r.nameAr);
    /* اسمٌ يحمله صفّان لا يدلّ على واحد — فيسقط من الربط */
    if (idByName.has(k)) idByName.set(k, "");
    else idByName.set(k, r.id);
  }

  /* يُحسَب المصيرُ في الذاكرة، ثمّ يُكتب كلُّه دفعتين: تحديثٌ واحد وإدراجٌ واحد */
  const updates = new Map<string, StockItemRow>();
  const inserts: { id: string; item: StockItemRow }[] = [];
  for (const item of items) {
    const known = idBySku.get(item.itemSku);
    if (known) {
      updates.set(known, item);
      bySku.set(item.itemSku, known);
      out.stockItems.updated++;
      out.changes.push({ sku: item.itemSku, name: item.name, action: "UPDATED" });
      continue;
    }

    const byName = idByName.get(nameKey(item.name));
    if (byName) {
      updates.set(byName, item);
      bySku.set(item.itemSku, byName);
      out.stockItems.linkedByName++;
      out.changes.push({
        sku: item.itemSku, name: item.name, action: "LINKED_BY_NAME",
        detail: "رُبط بصنف موجود بالاسم نفسه، فراجعه إن لم يكن هو المقصود",
      });
      continue;
    }

    const id = createId();
    inserts.push({ id, item });
    bySku.set(item.itemSku, id);
    out.stockItems.created++;
    out.changes.push({ sku: item.itemSku, name: item.name, action: "CREATED" });
  }

  const packUnit = (item: StockItemRow) => item.storageUnit === "" ? item.baseUnit : item.storageUnit;
  if (updates.size > 0) {
    await tx.execute(sql`
      update products as p set
             name_ar = v.name_ar, base_unit = v.base_unit::base_unit, is_stock_item = true,
             foodics_item_sku = v.sku, catalog_pack_unit = v.pack_unit,
             catalog_pack_milli = v.pack_milli::bigint, catalog_pack_cost_minor = v.pack_cost::integer,
             catalog_synced_at = now(), updated_at = now()
        from (values ${sql.join([...updates].map(([id, item]) => sql`(
               ${id}, ${item.name}, ${item.baseUnit}, ${item.itemSku}, ${packUnit(item)},
               ${item.packQuantityMilli}::text, ${item.packCostMinor}::text)`), sql`, `)})
          as v(id, name_ar, base_unit, sku, pack_unit, pack_milli, pack_cost)
       where p.id = v.id
    `);
  }
  if (inserts.length > 0) {
    const at = new Date();
    await tx.insert(products).values(inserts.map(({ id, item }) => ({
      id,
      nameAr: item.name,
      baseUnit: item.baseUnit,
      isStockItem: true,
      foodicsItemSku: item.itemSku,
      catalogPackUnit: packUnit(item),
      catalogPackMilli: item.packQuantityMilli,
      catalogPackCostMinor: item.packCostMinor,
      catalogSyncedAt: at,
      updatedAt: at,
      isMenuItem: false,
      category: "OTHER" as const,
    })));
  }

  return bySku;
}

/* ────────────────────── الأصنافُ المباعة ────────────────────── */

async function upsertMenuProducts(
  menu: readonly MenuProductRow[],
  input: CatalogWriteInput,
  out: CatalogImportResult,
  tx: Conn,
): Promise<Map<string, string>> {
  const bySku = new Map<string, string>();
  if (menu.length === 0) return bySku;

  const existing = await tx
    .select({ id: products.id, sku: products.foodicsProductSku })
    .from(products)
    .where(inArray(products.foodicsProductSku, menu.map((m) => m.productSku)));
  const idBySku = new Map(existing.map((r) => [String(r.sku), r.id] as const));

  const sourceId = await ensureFoodicsSource(tx);

  /*
    ── صنفٌ مباعٌ أُنشئ قبل الكتالوج يُتبنّى ولا يُكرَّر ──

    «Cheese Pretzel» (أكتوبر ٢٠٢٦): ظهر في ملفّ المبيعات قبل أن يُرفع الكتالوج،
    فأُنشئ له صنفٌ بلا رمز ورُبط به رمزُ نقاط البيع. ثمّ جاء الكتالوج برمزه،
    فحاول إنشاءَ صنفٍ ثانٍ بالاسم نفسه فردّه فهرسُ الفرادة — وسقطت الرفعةُ كلُّها
    بـ«سُجّل هذا من قبل».

    فيُتبنّى أوّلاً بالرمز من ربط نقاط البيع (خبرٌ من المصدر)، ثمّ بالاسم مساواةً
    بعد التطبيع — وكلاهما لصنفٍ لا رمزَ كتالوجٍ له، فلا يُنتزع صنفٌ من رمزٍ آخر.
  */
  const linked = await tx
    .select({ sku: posProducts.externalId, id: products.id })
    .from(posProducts)
    .innerJoin(products, eq(products.id, posProducts.productId))
    .where(and(
      eq(posProducts.sourceId, sourceId),
      inArray(posProducts.externalId, menu.map((m) => m.productSku)),
      isNull(products.foodicsProductSku),
    ));
  const idByPosSku = new Map(linked.map((r) => [r.sku, r.id] as const));
  const orphanMenu = await tx
    .select({ id: products.id, nameAr: products.nameAr })
    .from(products)
    .where(and(isNull(products.foodicsProductSku), eq(products.isMenuItem, true), eq(products.isActive, true)));
  const menuIdByName = new Map<string, string>();
  for (const r of orphanMenu) {
    const k = nameKey(r.nameAr);
    menuIdByName.set(k, menuIdByName.has(k) ? "" : r.id);
  }
  const adopted = new Set<string>();

  const updates = new Map<string, MenuProductRow>();
  const inserts: { id: string; item: MenuProductRow }[] = [];
  const links = new Map<string, { id: string; item: MenuProductRow }>();
  for (const item of menu) {
    const known = idBySku.get(item.productSku);
    const orphan = known ? undefined : idByPosSku.get(item.productSku) || menuIdByName.get(nameKey(item.name)) || undefined;
    let id: string;
    if (orphan && !adopted.has(orphan)) {
      adopted.add(orphan);
      updates.set(orphan, item);
      id = orphan;
      out.menuProducts.linkedByName++;
      out.changes.push({
        sku: item.productSku, name: item.name, action: "LINKED_BY_NAME",
        detail: "صنف أُنشئ من المبيعات قبل الكتالوج، فرُبط برمزه ولم يتكرر",
      });
    } else if (known) {
      updates.set(known, item);
      id = known;
      out.menuProducts.updated++;
      out.changes.push({ sku: item.productSku, name: item.name, action: "UPDATED" });
    } else {
      id = createId();
      inserts.push({ id, item });
      out.menuProducts.created++;
      out.changes.push({ sku: item.productSku, name: item.name, action: "CREATED" });
    }
    bySku.set(item.productSku, id);
    links.set(item.productSku, { id, item });
  }

  if (updates.size > 0) {
    await tx.execute(sql`
      update products as p set
             name_ar = v.name_ar, is_menu_item = true,
             /* الصنفُ المباع لا يُعَدّ على الرفّ — «كم لاتيه عندك؟» ليس سؤالَ جرد */
             is_stock_item = false, is_active = v.is_active::boolean,
             foodics_product_sku = v.sku, catalog_declared_cost_minor = v.declared::integer,
             catalog_synced_at = now(), updated_at = now()
        from (values ${sql.join([...updates].map(([id, item]) => sql`(
               ${id}, ${item.name}, ${String(item.isActive)}, ${item.productSku}, ${item.declaredCostMinor}::text)`), sql`, `)})
          as v(id, name_ar, is_active, sku, declared)
       where p.id = v.id
    `);
  }
  if (inserts.length > 0) {
    const at = new Date();
    await tx.insert(products).values(inserts.map(({ id, item }) => ({
      id,
      nameAr: item.name,
      isMenuItem: true,
      isStockItem: false,
      isActive: item.isActive,
      foodicsProductSku: item.productSku,
      catalogDeclaredCostMinor: item.declaredCostMinor,
      catalogSyncedAt: at,
      updatedAt: at,
      baseUnit: "PIECE" as const,
      category: "OTHER" as const,
    })));
  }

  /*
    ── والربطُ بنقاط البيع يقع هنا، لا في طابور الربط ──

    رمزُ الكتالوج هو رمزُ تصدير المبيعات نفسُه — فالربطُ **خبرٌ من
    المصدر لا تخمينٌ من عندنا**. ومن استورد الكتالوج ثمّ المبيعات
    لم يُسأل عن ربطِ شيء.
  */
  if (links.size > 0) {
    await tx
      .insert(posProducts)
      .values([...links.values()].map(({ id, item }) => ({
        sourceId, externalId: item.productSku, name: item.name,
        priceMinor: item.priceMinor, kind: "PRODUCT" as const, productId: id,
      })))
      .onConflictDoUpdate({
        target: [posProducts.sourceId, posProducts.externalId],
        set: {
          name: sql`excluded.name`,
          priceMinor: sql`excluded.price_minor`,
          productId: sql`excluded.product_id`,
        },
      });
  }

  return bySku;
}

/* ────────────────────────── الوصفات ────────────────────────── */

/**
 * وحدةُ صرفِ كلّ صنفٍ جاهز — من المرفوع أوّلاً، ثمّ من القاعدة.
 *
 * فمن رفع ملفّ الوصفات وحدَه (وأصنافُه مقيَّدةٌ من رفعةٍ سابقة) يجد
 * وحداتِها كما هي. والوحدةُ تُقرأ ولا تُكتب في جدول الاقتران: مصدرٌ
 * واحد لها، وهو الكتالوج.
 */
async function readyMadeUnits(
  uploaded: readonly StockItemRow[],
  tx: Conn,
): Promise<Map<string, StoredUnit>> {
  const out = new Map<string, StoredUnit>(
    uploaded.map((i) => [i.itemSku, i.baseUnit] as const),
  );

  const missing = READY_MADE.map((r) => r.itemSku).filter((sku) => !out.has(sku));
  if (missing.length === 0) return out;

  const rows = await tx
    .select({ sku: products.foodicsItemSku, baseUnit: products.baseUnit })
    .from(products)
    .where(inArray(products.foodicsItemSku, missing));
  for (const r of rows) {
    if (r.sku !== null) out.set(r.sku, r.baseUnit);
  }
  return out;
}

async function writeRecipes(
  lines: readonly RecipeLineRow[],
  itemIdBySku: ReadonlyMap<string, string>,
  itemUnitBySku: ReadonlyMap<string, StoredUnit>,
  menuIdBySku: ReadonlyMap<string, string>,
  input: CatalogWriteInput,
  out: CatalogImportResult,
  tx: Conn,
): Promise<void> {
  const byProduct = new Map<string, RecipeLineRow[]>();
  for (const l of lines) {
    const list = byProduct.get(l.productSku);
    if (list) list.push(l);
    else byProduct.set(l.productSku, [l]);
  }

  /*
    ── والجاهزُ يُضاف إلى وصفته ولو خلا منه الملفّ ──

    كتالوج فودكس يحمل لهذه الأصناف تغليفَها وحدَه، أو لا يحمل لها
    شيئاً. فيُضاف صنفُها نفسُه — قطعةً واحدة — إلى ما جاء في الملفّ،
    **ولا يُستبدَل به**: الشوكةُ والعلبةُ تُستهلكان أيضاً.

    ولا يُضاف إن كان مذكوراً أصلاً: من صحّح وصفتَه في فودكس لا
    يُضاعَف عليه مكوّنُه.
  */
  if (menuIdBySku.size > 0 || lines.length > 0) {
    for (const ready of READY_MADE) {
      const existing = byProduct.get(ready.productSku) ?? [];
      if (existing.some((l) => l.itemSku === ready.itemSku)) continue;
      byProduct.set(ready.productSku, [...existing, {
        productSku: ready.productSku,
        productName: existing[0]?.productName ?? "",
        itemSku: ready.itemSku,
        itemName: ready.itemName,
        /* الكمّيّةُ بوحدة صرف الصنف، وتُقرأ منه لا من هذا الجدول */
        quantityMilli: ready.quantity * MILLI,
        unit: itemUnitBySku.get(ready.itemSku) ?? "PIECE",
        statedCostMinor: null,
      }]);
    }
  }

  if (byProduct.size === 0) return;

  /* أيُّ الوصفات كتبها إنسان — لا يُكتَب فوقها */
  const human = await humanWrittenRecipes(tx);

  /*
    ── كلُّ ما يُسأل عنه يُقرأ مرّةً واحدة ──

    كانت كلُّ وصفةٍ تسأل القاعدةَ عن صنفها ومكوّناتها ونسختها السارية
    وآخرِ ما قُرئ من فودكس ثمّ تُكتب وحدها — اثنا عشر ذهاباً لكلّ واحدة،
    فبلغ استيرادُ خمسين وصفةً دقيقتين. فيُقرأ الكلُّ دفعةً، ويُكتب دفعة.
  */
  const menuIds = new Map(menuIdBySku);
  for (const [sku, id] of await idsBySku(
    [...byProduct.keys()].filter((sku) => !menuIds.has(sku)), products.foodicsProductSku, tx,
  )) menuIds.set(sku, id);
  const itemIds = new Map(itemIdBySku);
  for (const [sku, id] of await idsBySku(
    [...new Set([...byProduct.values()].flat().map((l) => l.itemSku))].filter((sku) => !itemIds.has(sku)),
    products.foodicsItemSku, tx,
  )) itemIds.set(sku, id);
  const known = [...new Set([...byProduct.keys()].map((sku) => menuIds.get(sku)).filter((id): id is string => !!id))];
  const active = await activeIngredients(known, tx);
  const lastRead = await lastCatalogIngredients(known.filter((id) => human.has(id)), tx);

  const toWrite: { productSku: string; name: string; input: SaveVersionInput }[] = [];
  for (const [productSku, group] of byProduct) {
    const menuId = menuIds.get(productSku);
    if (!menuId) {
      out.blocked.push({
        productSku, name: group[0].productName,
        reason: "لا صنف مباع بهذا الرمز. ارفع معه ملف الأصناف المباعة",
      });
      out.recipes.blocked++;
      continue;
    }

    const ingredients = [];
    let missing: string | null = null;
    for (const l of group) {
      const productId = itemIds.get(l.itemSku);
      if (!productId) { missing = l.itemName || l.itemSku; break; }
      ingredients.push({ productId, quantityMilli: l.quantityMilli, unit: l.unit });
    }

    /*
      الوصفةُ اليدويّة تبقى ما بقيت وصفةُ فودكس كما قرأناها آخرَ مرّة — فإن تغيّرت في فودكس بعدها
      فالأحدثُ فودكس، وتُعتمد من تاريخ القراءة. كانت تبقى أبداً: «قهوة اليوم» يدويّةٌ على الأوغندي
      وفودكس صار يصرف المارقو منذ ١٨ نوفمبر ٢٠٢٦، فصرف التطبيقُ أوغندياً لم يُستعمل (أحمد، ٢٤ نوفمبر).
      وبلا قراءةٍ سابقة لا يُعرف أتغيّرت، فلا.
    */
    let foodicsChanged = false;
    if (human.has(menuId)) {
      const last = lastRead.get(menuId);
      foodicsChanged = missing === null && last !== undefined && !sameIngredients(last, ingredients);
      if (!foodicsChanged) {
        out.recipes.skippedHuman++;
        out.changes.push({
          sku: productSku, name: group[0].productName, action: "SKIPPED",
          detail: "وصفته مكتوبة يدوياً، ولم تتغيّر في فودكس منذ آخر قراءة، فلم تُستبدل",
        });
        continue;
      }
    }
    if (missing !== null) {
      out.blocked.push({
        productSku, name: group[0].productName,
        reason: `مكوّنه «${missing}» ليس في أصناف المخزون. ارفع معه ملف أصناف المخزون`,
      });
      out.recipes.blocked++;
      continue;
    }

    /*
      ── ولا تُكتَب نسخةٌ تكرّر ما قبلها ──

      من رفع الملفّ مرّتين لا تُنشَأ له نسختان متطابقتان: النسخةُ حدثٌ
      في تاريخ الصنف، وتكرارُها يُفسد قراءةَ ذلك التاريخ. والمقارنةُ
      بالمكوّنات نفسِها لا بعددها.
    */
    if (sameIngredients(active.get(menuId) ?? [], ingredients)) {
      out.recipes.unchanged++;
      continue;
    }

    toWrite.push({
      productSku, name: group[0].productName,
      input: {
        menuProductId: menuId,
        effectiveFrom: input.effectiveFrom,
        ingredients,
        activate: true,
        actorId: input.actorId,
        source: CATALOG_SOURCE,
        note: foodicsChanged
          ? `مستوردة من كتالوج فودكس — تغيّرت فيه بعد تعديلها يدوياً، فاعتُمدت — ${group.length} مكوّناً`
          : `مستوردة من كتالوج فودكس — ${group.length} مكوّناً`,
      },
    });
  }

  const saved = await saveRecipeVersions(toWrite.map((w) => w.input), tx);
  saved.forEach((r, i) => {
    if ("error" in r) {
      out.blocked.push({ productSku: toWrite[i].productSku, name: toWrite[i].name, reason: r.error });
      out.recipes.blocked++;
    } else {
      out.recipes.written++;
    }
  });
}

/** معرّفاتُ الأصناف برموزها في نطاقٍ واحد — استعلامٌ واحد لما لم يُرفع معه. */
async function idsBySku(
  skus: readonly string[],
  column: typeof products.foodicsProductSku | typeof products.foodicsItemSku,
  tx: Conn,
): Promise<Map<string, string>> {
  if (skus.length === 0) return new Map();
  const rows = await tx
    .select({ id: products.id, sku: column }).from(products)
    .where(inArray(column, [...skus]));
  const out = new Map<string, string>();
  for (const r of rows) if (r.sku !== null && !out.has(r.sku)) out.set(r.sku, r.id);
  return out;
}

/**
 * أصنافٌ وصفتُها **القائمة الآن** كتبها إنسان — يتخطّاها الاستيراد ويُعلن ذلك.
 *
 * ── و«السارية» ليست `status = 'ACTIVE'` وحدها ──
 *
 * تفعيلُ نسخةٍ لا يُلغي حالَ سابقتها؛ يكتب لها `effective_to` وتبقى
 * `ACTIVE` بوصفها «فُعِّلت يوماً». فالشرطُ على الحال وحدَه يُرجع
 * **كلّ** نسخةٍ فُعِّلت من قبل، فيُقرأ منها أيُّها اتّفق — وهو ما
 * يجعل الحكمَ يتبع ترتيبَ الصفوف لا الحقيقة.
 *
 * والقائمةُ الآن هي المفتوحةُ الطرف: `effective_to is null`.
 */
async function humanWrittenRecipes(tx: Conn): Promise<Set<string>> {
  const rows = await tx.execute<{ product_id: string }>(sql`
    select r.product_id
      from recipe_versions v
      join recipes r on r.id = v.recipe_id
     where v.status = 'ACTIVE' and v.effective_to is null
       and coalesce(v.source, 'HUMAN') <> ${CATALOG_SOURCE}
  `);
  return new Set(rows.rows.map((r) => String(r.product_id)));
}

type IngredientRow = { product_id: string; quantity_milli: string; unit: string };

/** مكوّناتُ آخر نسخةٍ قُرئت من فودكس لكلّ صنف — وما لا قراءةَ سابقةً له يغيب. */
async function lastCatalogIngredients(menuIds: readonly string[], tx: Conn): Promise<Map<string, IngredientRow[]>> {
  if (menuIds.length === 0) return new Map();
  const rows = await tx.execute<IngredientRow & { menu_id: string }>(sql`
    with last as (
      select distinct on (r.product_id) r.product_id as menu_id, v.id
        from recipe_versions v join recipes r on r.id = v.recipe_id
       where r.product_id in (${sql.join(menuIds.map((id) => sql`${id}`), sql`, `)})
         and v.source = ${CATALOG_SOURCE}
       order by r.product_id, v.effective_from desc, v.version desc
    )
    select last.menu_id, i.product_id, i.quantity_milli, i.unit
      from last left join recipe_ingredients i on i.recipe_version_id = last.id
  `);
  return groupIngredients(rows.rows);
}

/** مكوّناتُ النسخة القائمة الآن لكلّ صنف. */
async function activeIngredients(menuIds: readonly string[], tx: Conn): Promise<Map<string, IngredientRow[]>> {
  if (menuIds.length === 0) return new Map();
  const rows = await tx.execute<IngredientRow & { menu_id: string }>(sql`
    select r.product_id as menu_id, i.product_id, i.quantity_milli, i.unit
      from recipe_versions v
      join recipes r on r.id = v.recipe_id
      join recipe_ingredients i on i.recipe_version_id = v.id
     where r.product_id in (${sql.join(menuIds.map((id) => sql`${id}`), sql`, `)})
       and v.status = 'ACTIVE' and v.effective_to is null
  `);
  return groupIngredients(rows.rows);
}

function groupIngredients(rows: readonly (IngredientRow & { menu_id: string })[]): Map<string, IngredientRow[]> {
  const out = new Map<string, IngredientRow[]>();
  for (const r of rows) {
    const menu = String(r.menu_id);
    const list = out.get(menu) ?? [];
    /* نسخةٌ قُرئت بلا مكوّنات تبقى قراءةً — قائمةً فارغة لا غياباً */
    if (r.product_id !== null) list.push(r);
    out.set(menu, list);
  }
  return out;
}

const ingredientKey = (p: string, q: number | string, u: string) => `${p}|${Number(q)}|${u}`;
/** أمكوّناتُ النسخة هي هذه بعينها؟ — بالمكوّنات نفسِها لا بعددها. */
function sameIngredients(
  rows: readonly IngredientRow[],
  ingredients: readonly { productId: string; quantityMilli: number; unit: string }[],
): boolean {
  if (rows.length !== ingredients.length) return false;
  const have = new Set(rows.map((r) => ingredientKey(String(r.product_id), r.quantity_milli, String(r.unit))));
  return ingredients.every((i) => have.has(ingredientKey(i.productId, i.quantityMilli, i.unit)));
}
