/**
 * العبوةُ يومَ الفاتورة — `supplier_pack_history` فوق `supplier_products` (`lib/inventory/pack-change.ts`).
 *
 * كلُّ من يحسب كمّيّةً من بندِ فاتورة يضمّ `PACK_THEN` ويقرأ `PACK_NOW`: العبوةُ القديمة لما قبل يومها، وعبوةُ
 * الصنف لما بعده. والأسماءُ في الاستعلام: `i` الفاتورة و`sp` صنفُ المورّد.
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { supplierPackHistory, supplierProducts } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { packFromCounts, packTotal, type Pack } from "@/lib/inventory/pack-change";
import { decimalToMilli, milliToDecimal } from "@/lib/inventory/units";
import { itemIdentity } from "@/lib/price-watch";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { isStoredUnit, storedUnitLabel, type StoredUnit } from "@/lib/unit-conversion";
import { INVOICE_DAY } from "./non-stock.service";
import type { Conn } from "./types";

/** العبوةُ القديمة السارية يومَ الفاتورة، إن كان بعد ذلك اليوم تغيّر. */
export const PACK_THEN = sql`left join lateral (
  select h.pack_size, h.content_unit, h.content_quantity from supplier_pack_history h
   where h.supplier_product_id = sp.id and h.until_day > ${INVOICE_DAY}::date
   order by h.until_day limit 1) pk on true`;

/** أعمدةُ العبوة بأسمائها المعهودة: القديمةُ إن وُجدت، وإلّا الحاليّة. */
export const PACK_NOW = sql`coalesce(pk.pack_size, sp.pack_size) as pack_size,
  coalesce(pk.content_unit, sp.content_unit) as content_unit, coalesce(pk.content_quantity, sp.content_quantity) as content_quantity`;

/** كم وحدةً قديمة في الحاليّة — `1` لما لم يتغيّر. يُضرب به السعرُ وتُقسم عليه الكمّيّة. */
export const PACK_SCALE: SQL = sql`coalesce(case when pk.content_unit = sp.content_unit
  then sp.pack_size * sp.content_quantity / (pk.pack_size * pk.content_quantity) end, 1)`;

export interface PackChange { id: string; untilDay: string; packSize: string; contentQuantity: string }

export interface PackSpec {
  supplierProductId: string;
  packSize: string;
  contentQuantity: string;
  contentUnit: StoredUnit;
  /** ما كانت عليه قبل، الأحدثُ أوّلاً. */
  changes: PackChange[];
  /** كم كان في الوحدة القديمة بشهادة الجرد — نصٌّ بوحدة المحتوى، و`null` لا يقول. */
  countsSay: string | null;
}

const plain = (text: string) => (text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text);
export const packKey = (supplierId: string, normalized: string) => `${supplierId}::${normalized}`;

/**
 * عبواتُ أصنافٍ بأعيانها — لسؤال «تغيّر حجمُ العبوة؟» بجانب السعر الذي ارتفع. و`lost` النقصُ على الرفّ منذ
 * البداية لكلّ صنف مخزون (`stock-balance.service.ts`)؛ وصنفٌ يشتريه من أكثر من مورّدٍ لا يُقدَّر له: لا يُعرف
 * أيُّهما نقصت عبوتُه.
 */
export async function loadPackSpecs(
  items: readonly { supplierId: string; normalized: string; sinceDay: string }[],
  lost: ReadonlyMap<string, number>,
  conn: Conn = db,
): Promise<Map<string, PackSpec>> {
  if (items.length === 0) return new Map();
  const since = new Map(items.map((i) => [packKey(i.supplierId, i.normalized), i.sinceDay]));
  const rows = (await conn.execute<{
    id: string; supplier_id: string; normalized: string; pack_size: string; content_quantity: string; content_unit: string;
    product_id: string | null; sellers: number;
  }>(sql`
    select sp.id, sp.supplier_id, sp.normalized_description as normalized, sp.pack_size::text, sp.content_quantity::text, sp.content_unit::text,
           sp.product_id, (select count(distinct x.id)::int from supplier_products x join invoice_lines l on l.supplier_product_id = x.id where x.product_id = sp.product_id) as sellers
      from supplier_products sp
     where sp.pack_size is not null and sp.content_quantity is not null and sp.content_unit is not null
       and (sp.supplier_id, sp.normalized_description) in (${sql.join(items.map((i) => sql`(${i.supplierId}, ${i.normalized})`), sql`, `)})
  `)).rows;
  if (rows.length === 0) return new Map();
  const ids = sql.join(rows.map((r) => sql`${r.id}`), sql`, `);
  const [changes, lines] = await Promise.all([
    conn.execute<{ id: string; sp: string; until_day: string; pack_size: string; content_quantity: string }>(sql`
      select id, supplier_product_id as sp, until_day::text, pack_size::text, content_quantity::text
        from supplier_pack_history where supplier_product_id in (${ids}) order by until_day desc`),
    conn.execute<{ sp: string; day: string; qty: string | null }>(sql`
      select l.supplier_product_id as sp, ${INVOICE_DAY} as day, l.qty::text as qty
        from invoice_lines l join invoices i on i.id = l.invoice_id where l.supplier_product_id in (${ids})`),
  ]);
  return new Map(rows.flatMap((r): [string, PackSpec][] => {
    if (!isStoredUnit(r.content_unit)) return [];
    const key = packKey(r.supplier_id, r.normalized);
    const mine = changes.rows.filter((c) => c.sp === r.id);
    const now: Pack = { packSizeMilli: decimalToMilli(r.pack_size) ?? 0, contentMilli: decimalToMilli(r.content_quantity) ?? 0 };
    const old = lines.rows.filter((l) => l.sp === r.id && l.day < since.get(key)!).reduce((s, l) => s + (decimalToMilli(l.qty) ?? 0), 0);
    const lostMilli = r.product_id && r.sellers === 1 && mine.length === 0 ? lost.get(r.product_id) ?? 0 : 0;
    const each = packFromCounts(packTotal(now), lostMilli, old);
    return [[key, {
      supplierProductId: r.id, packSize: plain(r.pack_size), contentQuantity: plain(r.content_quantity), contentUnit: r.content_unit,
      changes: mine.map((c) => ({ id: c.id, untilDay: c.until_day, packSize: plain(c.pack_size), contentQuantity: plain(c.content_quantity) })),
      countsSay: each === null ? null : String(Math.round(each / 1000)),
    }]];
  }));
}

/** البنودُ التي اشتُريت بعبوةٍ تغيّرت بعدها — سعرُها وكمّيّتُها كما تكون بالعبوة الحاليّة. */
export async function loadRepackedLines(conn: Conn = db): Promise<Map<string, { unitMinor: number; quantity: number | null }>> {
  const rows = await conn.execute<{ id: string; unit: number; qty: string | null }>(sql`
    select l.id, round(l.unit_price_minor * ${PACK_SCALE})::int as unit, round(l.qty / ${PACK_SCALE}, 3)::text as qty
      from invoice_lines l join invoices i on i.id = l.invoice_id
      join supplier_products sp on sp.id = l.supplier_product_id
      ${PACK_THEN}
     where pk.pack_size is not null`);
  return new Map(rows.rows.map((r) => [r.id, { unitMinor: Number(r.unit), quantity: r.qty === null ? null : Number(r.qty) }]));
}

export interface PackChangeRow { supplierProductId: string; name: string; supplierName: string; untilDay: string; before: string; now: string; contentUnit: StoredUnit }

/** كلُّ عبوةٍ حُفظ تغيّرُها — لتُرى ويُتراجَع عنها ولو خرج صنفُها من جدول الأسعار. */
export async function loadPackChanges(conn: Conn = db): Promise<PackChangeRow[]> {
  const rows = await conn.execute<{ id: string; name: string; supplier: string; until_day: string; ps: string; cq: string; now_ps: string; now_cq: string; unit: string }>(sql`
    select distinct on (h.until_day, sp.supplier_id, coalesce(sp.product_id, sp.id)) sp.id, sp.display_name as name, su.name_ar as supplier, h.until_day::text,
           h.pack_size::text as ps, h.content_quantity::text as cq, sp.pack_size::text as now_ps, sp.content_quantity::text as now_cq, h.content_unit::text as unit
      from supplier_pack_history h join supplier_products sp on sp.id = h.supplier_product_id join suppliers su on su.id = sp.supplier_id
     order by h.until_day desc, sp.supplier_id, coalesce(sp.product_id, sp.id), sp.id`);
  const text = (packs: string, content: string) => (plain(packs) === "1" ? plain(content) : `${plain(packs)} × ${plain(content)}`);
  return rows.rows.flatMap((r) => (isStoredUnit(r.unit) ? [{
    supplierProductId: r.id, name: r.name, supplierName: r.supplier, untilDay: r.until_day, before: text(r.ps, r.cq), now: text(r.now_ps, r.now_cq), contentUnit: r.unit,
  }] : []));
}

export class PackChangeRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackChangeRefused";
  }
}

interface PackText { packSize: string; contentQuantity: string }

/** «٣٠٠» و«0.5» كما كُتبت ← كما تُحفظ. وما لا يُقرأ أو يلتبس («5,200») يُرفض ولا يُخمَّن. */
function readPack(p: PackText): PackText {
  const [packs, content] = [decimalToMilli(p.packSize) ?? 0, decimalToMilli(p.contentQuantity) ?? 0];
  if (packs <= 0 || content <= 0) throw new PackChangeRefused("اكتب في كل خانة رقماً أكبر من صفر");
  return { packSize: milliToDecimal(packs), contentQuantity: milliToDecimal(content) };
}

/**
 * «كان فيها ٣٠٠ حتى يوم كذا، والآن ٥٠٠» — على كلّ صيغ اسم الصنف عند مورّده (`itemIdentity`). والمتصفّحُ يرسل
 * الأعدادَ واليومَ وحدها؛ والوحدةُ وحدةُ العبوة الحاليّة. ومرّتان على اليوم نفسه تصحيحٌ لا سطران.
 */
export async function savePackChange(
  asked: { supplierProductId: string; untilDay: string; before: PackText; now: PackText },
  actorId: string,
  conn: Conn = db,
): Promise<{ name: string; lines: number }> {
  const input = { ...asked, before: readPack(asked.before), now: readPack(asked.now) };
  if (input.untilDay > todayInRiyadh()) throw new PackChangeRefused("تاريخ التغيّر لم يأت بعد");
  const total = (p: PackText) => packTotal({ packSizeMilli: decimalToMilli(p.packSize)!, contentMilli: decimalToMilli(p.contentQuantity)! });
  if (total(input.before) === total(input.now)) throw new PackChangeRefused("العدد قبل وبعد واحد، فلم تتغيّر العبوة");

  return conn.transaction(async (t) => {
    const [target] = await t.select({ supplierId: supplierProducts.supplierId, normalized: supplierProducts.normalizedDescription, name: supplierProducts.displayName,
      productId: supplierProducts.productId, unit: supplierProducts.contentUnit, packSize: supplierProducts.packSize, contentQuantity: supplierProducts.contentQuantity })
      .from(supplierProducts).where(eq(supplierProducts.id, input.supplierProductId)).limit(1);
    if (!target) throw new PackChangeRefused("صنف المورّد غير موجود. حدّث الصفحة");
    if (!target.unit || !isStoredUnit(target.unit)) throw new PackChangeRefused("اربط الصنف بالمخزون أولاً، واكتب ما في وحدته الآن");

    const names = (await t.execute<{ normalized: string; invoice_id: string }>(sql`
      select normalized_description as normalized, invoice_id from invoice_lines where supplier_id = ${target.supplierId} and normalized_description <> ''`)).rows
      .map((r) => ({ normalized: r.normalized, invoiceId: r.invoice_id }));
    const same = itemIdentity(names);
    const root = same.get(target.normalized) ?? target.normalized;
    const variants = [...new Set([target.normalized, ...[...same].filter(([, r]) => r === root).map(([n]) => n)])];
    const all = await t.select({ id: supplierProducts.id, productId: supplierProducts.productId, unit: supplierProducts.contentUnit })
      .from(supplierProducts)
      .where(and(eq(supplierProducts.supplierId, target.supplierId), inArray(supplierProducts.normalizedDescription, variants)))
      .for("update");
    /* صيغةٌ رُبطت بصنفٍ آخر أو بوحدةٍ أخرى ليست هذا الصنف */
    const ids = all.filter((r) => r.id === input.supplierProductId || (r.productId === target.productId && r.unit === target.unit)).map((r) => r.id);

    const [{ n }] = (await t.execute<{ n: number }>(sql`
      select count(*)::int as n from invoice_lines l join invoices i on i.id = l.invoice_id
       where l.supplier_product_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) and ${INVOICE_DAY} < ${input.untilDay}`)).rows;
    if (Number(n) === 0) throw new PackChangeRefused("لا فاتورة لهذا الصنف قبل هذا اليوم، فلا شيء يُصحَّح");

    const unit = target.unit;
    await t.insert(supplierPackHistory).values(ids.map((id) => ({
      supplierProductId: id, untilDay: input.untilDay, packSize: input.before.packSize, contentUnit: unit, contentQuantity: input.before.contentQuantity, createdById: actorId,
    }))).onConflictDoUpdate({
      target: [supplierPackHistory.supplierProductId, supplierPackHistory.untilDay],
      set: { packSize: sql`excluded.pack_size`, contentUnit: sql`excluded.content_unit`, contentQuantity: sql`excluded.content_quantity`, createdById: actorId },
    });
    await t.update(supplierProducts).set({ packSize: input.now.packSize, contentQuantity: input.now.contentQuantity })
      .where(inArray(supplierProducts.id, ids));

    const text = (p: PackText) => `${plain(p.packSize)} × ${plain(p.contentQuantity)} ${storedUnitLabel(unit)}`;
    await recordAudit({
      actorId, action: "PACK_CHANGED", entityType: "supplier_product", entityId: input.supplierProductId,
      before: { "في الوحدة": target.packSize && target.contentQuantity ? text({ packSize: target.packSize, contentQuantity: target.contentQuantity }) : null },
      after: { الصنف: target.name, "كان فيها": text(input.before), "حتى يوم": input.untilDay, "وفيها الآن": text(input.now), "بنود أُعيد حسابها": Number(n) },
    }, t);
    return { name: target.name, lines: Number(n) };
  });
}

/** تراجُع: لم تتغيّر العبوة — تُقرأ كلُّ الفواتير بالعبوة الحاليّة كما كانت. */
export async function undoPackChange(input: { supplierProductId: string; untilDay: string }, actorId: string, conn: Conn = db): Promise<{ name: string }> {
  return conn.transaction(async (t) => {
    const [target] = await t.select({ supplierId: supplierProducts.supplierId, productId: supplierProducts.productId, name: supplierProducts.displayName })
      .from(supplierProducts).where(eq(supplierProducts.id, input.supplierProductId)).limit(1);
    if (!target) throw new PackChangeRefused("صنف المورّد غير موجود. حدّث الصفحة");
    const [own] = await t.select({ packSize: supplierPackHistory.packSize, contentQuantity: supplierPackHistory.contentQuantity }).from(supplierPackHistory)
      .where(and(eq(supplierPackHistory.supplierProductId, input.supplierProductId), eq(supplierPackHistory.untilDay, input.untilDay))).limit(1);
    if (!own) throw new PackChangeRefused("تُراجع عنه من قبل. حدّث الصفحة");
    /* والصيغُ الأخرى للاسم كُتب لها السطرُ نفسه، فيُمحى معه */
    await t.execute(sql`
      delete from supplier_pack_history h using supplier_products sp
       where sp.id = h.supplier_product_id and h.until_day = ${input.untilDay} and h.pack_size = ${own.packSize} and h.content_quantity = ${own.contentQuantity}
         and (sp.id = ${input.supplierProductId} or (sp.supplier_id = ${target.supplierId} and sp.product_id = ${target.productId}))`);
    await recordAudit({
      actorId, action: "PACK_CHANGED", entityType: "supplier_product", entityId: input.supplierProductId,
      before: { "كان فيها": `${plain(own.packSize)} × ${plain(own.contentQuantity)}`, "حتى يوم": input.untilDay },
      after: { الصنف: target.name, القرار: "لم تتغيّر العبوة" },
    }, t);
    return { name: target.name };
  });
}
