/**
 * مراجعةُ قراءة بنود الفواتير على البيانات كلّها — المسجّلةِ والمؤكَّدة، الأشهرِ المفتوحة والمقفلة.
 *
 * يقرأ ولا يكتب. القاعدةُ في `lib/inventory/line-review.ts`، وهذا يجلب لها ما تحتاجه ويقول لكلّ
 * اقتراحٍ فعلَه: الدمجُ «هو نفسه» (`mergeSupplierItems`)، والكمّيّةُ بالقلم (`correctInvoiceLine`،
 * والمجموعُ لا يتغيّر)، والعبوةُ بنموذج الربط (`savePurchaseLink`). وكلُّها بضغطة صاحبه.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { findNameMisreads, findPriceContradictions, findQtySuspects, type MisreadReason, type QtyProposal, type ReviewLine, type SupplierItem } from "@/lib/inventory/line-review";
import { decimalToMilli, milliToDecimal } from "@/lib/inventory/units";
import { formatRiyalsDisplay } from "@/lib/money";
import { qtyOutlierKey, silencedKeys } from "@/lib/signal-decisions";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { isStoredUnit, storedUnitLabel, type StoredUnit } from "@/lib/unit-conversion";
import { PACK_NOW, PACK_THEN } from "./pack-history.service";
import type { Conn } from "./types";

/** صيغةُ اسمٍ لصنفٍ معروف — مفتاحُ «علمتُ، لا تُظهرها» بصنف المورّد. */
export const itemMisreadKey = (supplierProductId: string) => `item-misread:${supplierProductId.slice(0, 80)}`;

export interface NameMisreadRow {
  supplierProductId: string;
  supplierId: string;
  supplierName: string;
  /** المفتاحان المطبَّعان — طلبُ الدمج يحملهما */
  fromKey: string;
  fromName: string;
  intoKey: string;
  intoName: string;
  /** صنفُ الجرد الذي يرثه، أو `null` إن كان الأصلُ «ليس مخزوناً» */
  intoProductName: string | null;
  reason: MisreadReason;
  unitMinor: number | null;
  knownUnitMinor: number | null;
  lines: number;
  valueMinor: number;
  key: string;
}

export interface QtySuspectRow {
  lineId: string;
  invoiceId: string;
  invoiceNumber: string;
  supplierName: string;
  description: string;
  productName: string;
  month: string;
  closed: boolean;
  qtyText: string;
  unitMinor: number;
  totalMinor: number;
  ratio: number;
  usualUnitMinor: number | null;
  /** العبوةُ كما رُبطت — «1 × 250 جرام» */
  packText: string;
  proposal: (QtyProposal & { text: string }) | null;
  /** للعبوة المقترحة: ما يُرسَل إلى `/api/inventory/purchase-link` وما يُعاد به */
  packApply: { supplierProductId: string; productId: string; packSize: string; contentQuantity: string; contentUnit: StoredUnit } | null;
  packUndo: { supplierProductId: string; productId: string; packSize: string; contentQuantity: string; contentUnit: StoredUnit } | null;
  key: string;
}

/** صنفُ جردٍ عند مورّدٍ بنصف سعره عند غيره أو بضعفه — الربطُ أو العبوةُ أو السعرُ حقّاً. */
export interface PriceContradictionRow {
  supplierName: string;
  productName: string;
  /** أسماءُ أصناف المورّد المربوطة به كما في فواتيره */
  itemNames: string[];
  packText: string;
  ratio: number;
  lines: number;
  /** فاتورةٌ منها للفتح */
  invoiceId: string;
  invoiceNumber: string;
  key: string;
}

export interface LineReview {
  nameMisreads: NameMisreadRow[];
  qtySuspects: QtySuspectRow[];
  priceContradictions: PriceContradictionRow[];
}

/** «علمتُ، الربطُ صحيح» — بالمورّد والصنف. */
export const priceContradictionKey = (supplierId: string, productId: string) =>
  `qty-outlier:link:${supplierId.slice(0, 40)}:${productId.slice(0, 40)}`;

const plain = (d: string) => (d.includes(".") ? d.replace(/\.?0+$/, "") : d);
const median = (xs: readonly number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export async function loadLineReview(conn: Conn = db): Promise<LineReview> {
  const [items, lines, decisions, corrected] = await Promise.all([
    conn.execute<{
      id: string; supplier_id: string; supplier_name: string; key: string; name: string;
      kind: string | null; product_id: string | null; product_name: string | null; is_stock: boolean | null; prices: number[] | null; lines: number; value: string;
    }>(sql`
      select sp.id, sp.supplier_id, su.name_ar as supplier_name, sp.normalized_description as key, sp.display_name as name,
             sp.purchase_kind as kind, sp.product_id, p.name_ar as product_name, p.is_stock_item as is_stock,
             array_agg(il.unit_price_minor) filter (where il.qty is not null and il.unit_price_minor > 0
               and coalesce(il.pricing_basis, '') not in ('QTY_UNREAD', 'INCONSISTENT')) as prices,
             count(il.id)::int as lines, coalesce(sum(il.line_total_minor), 0)::bigint as value
        from supplier_products sp
        join suppliers su on su.id = sp.supplier_id
        join invoice_lines il on il.supplier_product_id = sp.id
        left join products p on p.id = sp.product_id
       group by sp.id, su.name_ar, p.name_ar, p.is_stock_item`),
    conn.execute<{
      id: string; invoice_id: string; invoice_number: string; supplier_id: string; supplier_name: string; month: string; closed: boolean;
      description: string; qty: string | null; unit: number; total: number; list_unit: number | null; basis: string | null;
      sp_id: string; product_id: string; product_name: string; pack_size: string; content_quantity: string; content_unit: string; base_unit: string; old_pack: boolean;
    }>(sql`
      select il.id, i.id as invoice_id, i.invoice_number, i.supplier_id, su.name_ar as supplier_name, i.period_month as month,
             exists (select 1 from month_closes mc where mc.month = i.period_month and mc.status = 'CLOSED') as closed,
             il.description, il.qty::text as qty, il.unit_price_minor as unit, il.line_total_minor as total,
             il.list_unit_price_minor as list_unit, il.pricing_basis as basis,
             sp.id as sp_id, p.id as product_id, p.name_ar as product_name,
             ${PACK_NOW}, pk.pack_size is not null as old_pack,
             p.base_unit::text as base_unit
        from invoice_lines il
        join invoices i on i.id = il.invoice_id
        join suppliers su on su.id = i.supplier_id
        join supplier_products sp on sp.id = il.supplier_product_id
        join products p on p.id = sp.product_id and p.is_stock_item
        ${PACK_THEN}
       where sp.pack_size is not null and sp.content_quantity is not null and sp.content_unit is not null`),
    conn.execute<{ key: string; decision: string }>(sql`
      select key, decision from alert_resolutions where key like 'item-misread:%' or key like 'qty-outlier:%'`),
    /* ما صحّحه إنسانٌ بالقلم لا يُسأل عنه ثانيةً */
    conn.execute<{ line_id: string }>(sql`
      select distinct a.after->>'lineId' as line_id from audit_logs a
       where a.action = 'INVOICE_LINE_CORRECTED' and a.after->>'lineId' is not null`),
  ]);
  const silenced = silencedKeys(decisions.rows, todayInRiyadh());
  const handFixed = new Set(corrected.rows.map((r) => r.line_id));

  /* ── الاسم ── */
  type Item = SupplierItem & { supplierName: string; productName: string | null; lines: number; valueMinor: number };
  const supplierItems: Item[] = items.rows.map((r) => ({
    id: r.id, supplierId: r.supplier_id, key: r.key, name: r.name,
    state: r.kind !== null || (r.product_id !== null && r.is_stock === false) ? "NOT_STOCK"
      : r.product_id !== null ? "LINKED" : "OPEN",
    unitPricesMinor: (r.prices ?? []).map(Number),
    supplierName: r.supplier_name, productName: r.product_name, lines: r.lines, valueMinor: Number(r.value),
  }));
  const nameMisreads: NameMisreadRow[] = findNameMisreads(supplierItems)
    .map((m) => ({
      supplierProductId: m.item.id, supplierId: m.item.supplierId, supplierName: m.item.supplierName,
      fromKey: m.item.key, fromName: m.item.name, intoKey: m.known.key, intoName: m.known.name,
      intoProductName: m.known.state === "LINKED" ? m.known.productName : null,
      reason: m.reason,
      unitMinor: median(m.item.unitPricesMinor), knownUnitMinor: median(m.known.unitPricesMinor),
      lines: m.item.lines, valueMinor: m.item.valueMinor, key: itemMisreadKey(m.item.id),
    }))
    .filter((m) => !silenced.has(m.key))
    .sort((a, b) => b.valueMinor - a.valueMinor);

  /* ── الكمّيّة والعبوة ── */
  type Line = ReviewLine & { row: (typeof lines.rows)[number] };
  const reviewLines: Line[] = lines.rows.flatMap((r) => {
    const packSizeMilli = decimalToMilli(r.pack_size);
    const contentMilli = decimalToMilli(r.content_quantity);
    if (!isStoredUnit(r.content_unit) || packSizeMilli === null || contentMilli === null) return [];
    return [{
      id: r.id, supplierId: r.supplier_id, supplierItemId: r.sp_id, productId: r.product_id,
      qtyMilli: decimalToMilli(r.qty), unitMinor: Number(r.unit), totalMinor: Number(r.total),
      listUnitMinor: r.list_unit === null ? null : Number(r.list_unit), pricingBasis: r.basis,
      packSizeMilli, contentMilli, contentUnit: r.content_unit, row: r,
    }];
  });
  const packText = (packSizeMilli: number, contentMilli: number, unit: StoredUnit) =>
    `${plain(milliToDecimal(packSizeMilli))} × ${plain(milliToDecimal(contentMilli))} ${storedUnitLabel(unit)}`;

  const rawSuspects = findQtySuspects(reviewLines);
  const qtySuspects: QtySuspectRow[] = rawSuspects
    .filter((s) => !handFixed.has(s.line.id) && !silenced.has(qtyOutlierKey(s.line.id)))
    .map((s) => {
      const r = s.line.row;
      const p = s.proposal;
      const current = { supplierProductId: r.sp_id, productId: r.product_id, packSize: milliToDecimal(s.line.packSizeMilli), contentQuantity: milliToDecimal(s.line.contentMilli), contentUnit: s.line.contentUnit };
      return {
        lineId: r.id, invoiceId: r.invoice_id, invoiceNumber: r.invoice_number, supplierName: r.supplier_name,
        description: r.description, productName: r.product_name, month: r.month, closed: r.closed,
        qtyText: r.qty === null ? "غير معروفة" : plain(r.qty), unitMinor: Number(r.unit), totalMinor: Number(r.total),
        ratio: Math.round(s.ratio * 100) / 100, usualUnitMinor: s.usualUnitMinor,
        packText: packText(s.line.packSizeMilli, s.line.contentMilli, s.line.contentUnit),
        proposal: p === null ? null
          : p.kind === "QTY"
            ? { ...p, text: `الأرجح ${plain(milliToDecimal(p.qtyMilli))} × ${formatRiyalsDisplay(p.unitMinor)} والمجموعُ كما هو` }
            : { ...p, text: `الأرجح أنّ الوحدة ${packText(p.packSizeMilli, p.contentMilli, p.contentUnit)} لا ${packText(s.line.packSizeMilli, s.line.contentMilli, s.line.contentUnit)}` },
        /* عبوةُ الصنف الآن غيرُ عبوة هذا البند القديم — فلا تُصحَّح به */
        packApply: p?.kind === "PACK" && !r.old_pack
          ? { ...current, packSize: milliToDecimal(p.packSizeMilli), contentQuantity: milliToDecimal(p.contentMilli), contentUnit: p.contentUnit }
          : null,
        packUndo: p?.kind === "PACK" && !r.old_pack ? current : null,
        key: qtyOutlierKey(r.id),
      };
    })
    .sort((a, b) => Number(a.closed) - Number(b.closed) || b.month.localeCompare(a.month));

  const priceContradictions: PriceContradictionRow[] = findPriceContradictions(reviewLines, new Set(rawSuspects.map((x) => x.line.id)))
    .map((c) => {
      const first = c.lines[0];
      return {
        supplierName: first.row.supplier_name, productName: first.row.product_name,
        itemNames: [...new Set(c.lines.map((l) => l.row.description))].slice(0, 3),
        packText: packText(first.packSizeMilli, first.contentMilli, first.contentUnit),
        ratio: Math.round(c.ratio * 100) / 100, lines: c.lines.length,
        invoiceId: first.row.invoice_id, invoiceNumber: first.row.invoice_number,
        key: priceContradictionKey(c.supplierId, c.productId),
      };
    })
    .filter((c) => !silenced.has(c.key));

  return { nameMisreads, qtySuspects, priceContradictions };
}
