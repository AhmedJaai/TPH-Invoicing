/**
 * ربطُ بنود الفواتير بأصناف المخزون — كلُّ ما اشتُري يوماً، مرتَّباً بقيمته، ومعه اقتراحُه.
 *
 * تقريرُ «المشترى مقابل المباع» يحسب مشترياتِ الصنف من بنود فواتيرنا **المربوطة** به.
 * وقيس على الإنتاج (١٢ أكتوبر ٢٠٢٦): المربوطُ معروفُ العبوة ٢٪ من قيمة المشتريات في مايو
 * و٦١٪ في أكتوبر — فأوّلُ العمل رفعُ التغطية. والاقتراحُ من دليلين:
 *   ١. **فودكس**: بندُ شراءٍ للمورّد نفسه في الأيّام نفسها بالمبلغ نفسه (`link-evidence.ts`).
 *   ٢. **الاسم**: أقربُ أصناف الجرد وعبوةٌ من نصّ البند (`purchase-link.ts`) — تلميح.
 * ولا يُكتب ربطٌ إلّا بضغطة: الكتابةُ بـ`savePurchaseLink` نفسِها.
 *
 * وما ليس مخزوناً يُقال ما هو (`supplier_products.purchase_kind`، ١٢٩): منظّفاتٌ وأدواتٌ وتجهيز
 * تخرج من مقام التغطية ولا تُسأل ثانيةً، ويذهب ثمنُها إلى بابه في الربح.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { summariseEvidence, type EvidenceMatch, type LinkEvidence } from "@/lib/finance/link-evidence";
import { guessPackSpec, type PackGuess } from "@/lib/inventory/purchase-link";
import { decimalToMilli, sameUnitFamily } from "@/lib/inventory/units";
import { isItemKind, suggestItemKind, type ItemKind } from "@/lib/finance/item-kind";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { isStoredUnit } from "@/lib/unit-conversion";
import { loadItemSuggester, loadStockItemOptions, PurchaseLinkRefused, savePurchaseLink, type PurchaseLinkRow, type StockItemOption } from "./inventory-purchase-link.service";
import { IS_GOODS } from "./non-stock.service";
import type { Conn } from "./types";

/** أيّامُ السماحة بين تاريخ فاتورتنا ويوم إدخالها في فودكس، وهللاتُ السماحة في المبلغ. */
const EVIDENCE_DAYS = 3;
const EVIDENCE_AMOUNT_MINOR = 100;

export interface StockLinkRow extends PurchaseLinkRow {
  /** ما اشتُري من هذا البند كلَّ الوقت — به يُرتَّب العمل. */
  valueMinor: number;
  lastDay: string | null;
  evidence: (LinkEvidence & { productName: string }) | null;
  notStock: boolean;
  /** ما قيل إنّه هو — `null` لم يُحكم عليه. */
  kind: ItemKind | null;
  /** ما ترجّحه كلماتُ اسمه — تلميحٌ يُقدَّم زرُّه ولا يُكتب. */
  suggestedKind: ItemKind | null;
}

export interface StockLinks {
  rows: StockLinkRow[];
  options: StockItemOption[];
  /** قيمةُ ما اشتُري: الكلّ · ما يدخل الحساب · ما قيل إنّه ليس مخزوناً. */
  totalMinor: number;
  measuredMinor: number;
  notStockMinor: number;
  /** ما يُقرّ بضغطةٍ واحدة: دليلُ فودكس اتّفق على الصنف والعبوة بشاهدَين فأكثر. */
  readyCount: number;
  readyMinor: number;
}

/** شاهدان فأكثر — واحدٌ قد يكون مصادفةَ مبلغ. */
export const READY_MIN_MATCHES = 2;

/** شاهدُ فودكس: بندٌ لنا يقابله بندُ شراءٍ في فودكس بأيّامه ومبلغه — مصدرٌ واحد للدليل ولمن له دليل. */
const EVIDENCE_FROM = sql`
      from invoice_lines il
      join invoices i on i.id = il.invoice_id
      join foodics_suppliers fs on fs.supplier_id = i.supplier_id
      join foodics_purchases fp on fp.foodics_supplier_id = fs.id and fp.type = 1
       and abs(fp.business_date::date - (i.invoice_date at time zone 'Asia/Riyadh')::date) <= ${EVIDENCE_DAYS}
      join foodics_purchase_items fi on fi.purchase_id = fp.id
       and abs(fi.cost_minor - il.line_total_minor) <= ${EVIDENCE_AMOUNT_MINOR}
      join products p on p.foodics_item_sku = fi.sku and p.is_stock_item
     where il.supplier_product_id is not null and il.line_total_minor > 0`;

async function loadEvidence(conn: Conn): Promise<Map<string, LinkEvidence>> {
  const rows = await conn.execute<{ sp: string; product_id: string; base_unit: string; qty: string | null; fq: string; pack_milli: string | null }>(sql`
    select il.supplier_product_id as sp, p.id as product_id, p.base_unit::text as base_unit,
           il.qty::text as qty, fi.quantity_milli::text as fq, p.catalog_pack_milli::text as pack_milli
    ${EVIDENCE_FROM}
  `);
  const matches: EvidenceMatch[] = rows.rows.flatMap((r) => {
    if (!isStoredUnit(r.base_unit) || r.pack_milli === null) return [];
    return [{
      supplierProductId: r.sp, productId: r.product_id, baseUnit: r.base_unit,
      invoiceQtyMilli: decimalToMilli(r.qty),
      /* مِلّي‑وحدةِ‑تخزين × عبوةُ الكتالوج ÷ ألف = مِلّي وحدةِ الأساس */
      foodicsBaseMilli: Math.round((Number(r.fq) * Number(r.pack_milli)) / 1000),
    }];
  });
  return summariseEvidence(matches);
}

const plain = (d: string) => (d.includes(".") ? d.replace(/\.?0+$/, "") : d);

export async function loadStockLinks(conn: Conn = db): Promise<StockLinks> {
  const { rows: out, options } = await loadLinkRows(conn, false);
  const ready = out.filter(isReady);
  return {
    rows: out, options,
    totalMinor: out.reduce((s, r) => s + r.valueMinor, 0),
    measuredMinor: out.filter((r) => r.status === "LINKED" && !r.notStock).reduce((s, r) => s + r.valueMinor, 0),
    notStockMinor: out.filter((r) => r.notStock).reduce((s, r) => s + r.valueMinor, 0),
    readyCount: ready.length, readyMinor: ready.reduce((s, r) => s + r.valueMinor, 0),
  };
}

/**
 * الجاهزُ للإقرار وحده — لـ«يحتاج قرارك» الذي يُحسب مع كلّ صفحة. `isReady` لا يصدق إلّا على
 * صنفٍ له دليلٌ من فودكس، فلا يُجلب غيرُه: كان يُجلب كلُّ ما اشتُري يوماً (٣٤٩ صفّاً، ١٣٨ ك.ب)
 * ويُخمَّن لكلٍّ صنفُه بالاسم ليُعدّ منها ما له دليل. والصفُّ نفسُه يُبنى بالدالّة نفسها.
 */
export async function loadReadyLinks(conn: Conn = db): Promise<{ count: number; valueMinor: number }> {
  const ready = (await loadLinkRows(conn, true)).rows.filter(isReady);
  return { count: ready.length, valueMinor: ready.reduce((s, r) => s + r.valueMinor, 0) };
}

async function loadLinkRows(conn: Conn, onlyWithEvidence: boolean): Promise<{ rows: StockLinkRow[]; options: StockItemOption[] }> {
  const [options, evidence, rows] = await Promise.all([
    loadStockItemOptions(conn),
    loadEvidence(conn),
    conn.execute<{
      sp_id: string; supplier_name: string; display_name: string; kind: string | null; product_id: string | null; product_name: string | null; is_stock: boolean | null; stopped: boolean;
      pack_size: string | null; content_quantity: string | null; content_unit: string | null;
      lines: number; value: string; last_day: string | null; invoice_numbers: string[] | null; qty: string | null; qty_unknown: number;
    }>(sql`
      select sp.id as sp_id, su.name_ar as supplier_name, sp.display_name, sp.purchase_kind as kind, sp.product_id, p.name_ar as product_name, p.is_stock_item as is_stock, (p.is_stock_item and not p.is_active) is true as stopped,
             sp.pack_size::text, sp.content_quantity::text, sp.content_unit::text,
             count(il.id)::int as lines, coalesce(sum(il.line_total_minor), 0)::bigint as value,
             max(to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD')) as last_day,
             (array_agg(distinct i.invoice_number))[1:4] as invoice_numbers,
             sum(il.qty)::text as qty, count(*) filter (where il.qty is null)::int as qty_unknown
        from supplier_products sp
        join suppliers su on su.id = sp.supplier_id
        join invoice_lines il on il.supplier_product_id = sp.id
        join invoices i on i.id = il.invoice_id and ${IS_GOODS}
        left join products p on p.id = sp.product_id
       ${onlyWithEvidence ? sql`where sp.id in (select il.supplier_product_id ${EVIDENCE_FROM})` : sql.empty()}
       group by sp.id, su.name_ar, p.name_ar, p.is_stock_item, p.is_active
       order by value desc
    `),
  ]);
  const byId = new Map(options.map((o) => [o.id, o]));
  /* الجاهزُ يُحسم بدليل فودكس لا بالاسم — فلا يُهيّأ المقترِحُ له */
  const suggest = onlyWithEvidence ? null : await loadItemSuggester(options, conn);

  const out: StockLinkRow[] = rows.rows.map((r) => {
    const contentUnit = r.content_unit && isStoredUnit(r.content_unit) ? r.content_unit : null;
    const pack: PackGuess | null = r.pack_size && r.content_quantity && contentUnit
      ? { packSize: plain(r.pack_size), contentQuantity: plain(r.content_quantity), contentUnit } : null;
    const product = r.product_id ? byId.get(r.product_id) : undefined;
    const packFits = Boolean(product && pack && sameUnitFamily(pack.contentUnit, product.baseUnit));
    /* صنفٌ ليس مخزوناً (رُبط بصنفٍ خارج الجرد) أو قال صاحبُه ما هو */
    const kind = isItemKind(r.kind) ? r.kind : null;
    const notStock = kind !== null || (r.product_id !== null && r.is_stock === false);
    const ev = evidence.get(r.sp_id) ?? null;
    const evProduct = ev && !r.stopped ? byId.get(ev.productId) : undefined;
    const nameGuess = product || r.stopped ? null : suggest?.(r.display_name) ?? null;
    const textPack = guessPackSpec(r.display_name);
    const target = product ?? evProduct ?? nameGuess ?? null;
    const evidencePack: PackGuess | null = ev && ev.contentQuantity !== null ? { packSize: "1", contentQuantity: ev.contentQuantity, contentUnit: ev.baseUnit } : null;
    const status: StockLinkRow["status"] = r.stopped ? "LINKED" : !product ? "UNLINKED_PRODUCT" : !pack ? "NO_PACK_SPEC" : !packFits ? "UNIT_FAMILY_MISMATCH" : r.qty_unknown > 0 ? "MISSING_QUANTITY" : "LINKED";
    return {
      supplierProductId: r.sp_id, supplierName: r.supplier_name, displayName: r.display_name,
      productId: product?.id ?? null, productName: product?.nameAr ?? r.product_name,
      pack,
      suggestedProductId: product ? null : (evProduct ?? nameGuess)?.id ?? null,
      stopped: r.stopped,
      /* عبوةُ دليل فودكس تغلب تخمينَ النصّ؛ وتخمينُ النصّ لا يُعرَض إن خالف عائلةَ الصنف */
      guessedPack: pack ? null : evidencePack ?? (textPack && (!target || sameUnitFamily(textPack.contentUnit, target.baseUnit)) ? textPack : null),
      lines: r.lines, invoiceNumbers: r.invoice_numbers ?? [],
      qtyText: r.qty_unknown > 0 || r.qty === null ? "غير معروفة في بعضها" : plain(r.qty),
      status,
      statusLabel: status === "LINKED" ? null
        : status === "UNLINKED_PRODUCT" ? "غير مربوط بصنف مخزون"
        : status === "NO_PACK_SPEC" ? "مربوط ولم يُكتب محتوى الوحدة"
        : status === "UNIT_FAMILY_MISMATCH" ? "لا يمكن تحويل وحدة العبوة إلى وحدة الصنف"
        : "تعذّرت قراءة الكمية في بعض فواتيره",
      countedText: null,
      valueMinor: Number(r.value), lastDay: r.last_day,
      evidence: ev && evProduct ? { ...ev, productName: evProduct.nameAr } : null,
      notStock, kind, suggestedKind: product || kind || r.stopped ? null : suggestItemKind(r.display_name),
    };
  });

  return { rows: out, options };
}

/** كم يوماً يبقى البندُ «جديداً» من أوّل فاتورةٍ ظهر فيها — نحو ستّة جرودٍ أسبوعيّة. */
export const NEW_UNLINKED_DAYS = 45;

export interface NewUnlinked {
  supplierProductId: string;
  supplierName: string;
  displayName: string;
  firstDay: string;
  invoiceNumber: string;
  valueMinor: number;
}

/**
 * صنفٌ جديد من مورّدٍ نشتري منه أصنافَ جرد، ولم يُربَط ولم يُقَل ما هو.
 *
 * الصنفُ المعروف يُقرأ أحياناً بصيغةٍ أخرى («Coffee Lid… Natural» ثمّ «غطا… Black») فيصير
 * صنفَ مورّدٍ جديداً بلا ربط، وتدخل الفاتورةُ الدفترَ ولا تدخل الجرد — ولا يدري أحد حتى
 * يسأل لماذا لم تظهر الكاسات (كوب الذهب INV269017، ٢١ ديسمبر ٢٠٢٦: ٢٥٬٥٠٠ كأس و٥٬٠٠٠ غطاء).
 * استعلامٌ رخيص: يُحمَّل مع «يحتاج قرارك».
 */
export async function loadNewUnlinked(conn: Conn = db): Promise<NewUnlinked[]> {
  const since = addDays(todayInRiyadh(), -NEW_UNLINKED_DAYS);
  const rows = await conn.execute<{ sp_id: string; supplier_name: string; display_name: string; first_day: string; invoice_number: string; value: string }>(sql`
      with seen as (
        select il.supplier_product_id as sp,
               min(to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD')) as first_day,
               (array_agg(i.invoice_number order by i.invoice_date desc))[1] as invoice_number,
               coalesce(sum(il.line_total_minor), 0)::bigint as value
          from invoice_lines il
          join invoices i on i.id = il.invoice_id and ${IS_GOODS}
         where il.supplier_product_id is not null
         group by il.supplier_product_id
      )
      select sp.id as sp_id, su.name_ar as supplier_name, sp.display_name, s.first_day, s.invoice_number, s.value::text as value
        from seen s
        join supplier_products sp on sp.id = s.sp
        join suppliers su on su.id = sp.supplier_id
       where sp.product_id is null and sp.purchase_kind is null
         and s.first_day >= ${since}
         and exists (
           select 1 from supplier_products other
             join products p on p.id = other.product_id and p.is_stock_item
            where other.supplier_id = sp.supplier_id
         )
       order by s.value desc
  `);
  return rows.rows.map((r) => ({
    supplierProductId: r.sp_id, supplierName: r.supplier_name, displayName: r.display_name,
    firstDay: r.first_day, invoiceNumber: r.invoice_number, valueMinor: Number(r.value),
  }));
}

/** يُقرّ بضغطة: لم يُربَط، ودليلُ فودكس اتّفق على صنفه وعبوته بشاهدَين فأكثر. */
export function isReady(r: StockLinkRow): boolean {
  return r.status === "UNLINKED_PRODUCT" && !r.notStock && r.evidence !== null
    && r.evidence.matches >= READY_MIN_MATCHES && r.evidence.contentQuantity !== null;
}

/**
 * يُقرّ ما اختاره صاحبُه من الجاهز. الخادمُ يعيد اشتقاقَ الاقتراح الآن — لا يأخذ من
 * المتصفّح إلّا المعرّفات — وما لم يعد جاهزاً يُتخطّى ويُعدّ.
 */
export async function approveReadyLinks(ids: readonly string[], actorId: string): Promise<{ linked: number; skipped: number; valueMinor: number }> {
  const { rows } = await loadStockLinks();
  const wanted = new Set(ids);
  let linked = 0;
  let skipped = 0;
  let valueMinor = 0;
  for (const r of rows) {
    if (!wanted.has(r.supplierProductId)) continue;
    if (!isReady(r) || !r.evidence || r.evidence.contentQuantity === null) { skipped++; continue; }
    try {
      await savePurchaseLink({
        supplierProductId: r.supplierProductId, productId: r.evidence.productId,
        packSize: "1", contentQuantity: r.evidence.contentQuantity, contentUnit: r.evidence.baseUnit,
      }, actorId);
      linked++;
      valueMinor += r.valueMinor;
    } catch (e) {
      if (!(e instanceof PurchaseLinkRefused)) throw e;
      skipped++;
    }
  }
  return { linked, skipped: skipped + [...wanted].filter((id) => !rows.some((r) => r.supplierProductId === id)).length, valueMinor };
}

/** للاختبار وللتقرير: كم يصير ما يدخل الحساب لو أُقرّ الجاهزُ كلُّه. */
export function coverageAfterReady(links: StockLinks): { nowBp: number | null; afterBp: number | null } {
  const whole = links.totalMinor - links.notStockMinor;
  const bp = (part: number) => (whole > 0 ? Math.round((part * 10_000) / whole) : null);
  return { nowBp: bp(links.measuredMinor), afterBp: bp(links.measuredMinor + links.readyMinor) };
}
