/**
 * بابُ القراءة الواحد لكلّ ملفٍّ يصل: رفعٌ، أو مزامنة، أو تصويرُ الفريق، أو إعادةُ قراءة.
 *
 * كان كلُّ مسارٍ يبني طلبَه بيده، فما زِيد لواحدٍ غاب عن غيره. وهنا تُوصَل ذاكرةُ المورّد:
 * يُعرَف البائعُ من الورقة أوّلاً (رقمُه الضريبيّ ثمّ اسمُه)، ثمّ يُستحضَر من الدفتر ما قُيِّد له.
 */
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { companyConfig } from "@/config/drive";
import { db } from "@/db";
import { documents, invoiceLines, invoices, supplierItemAliases, supplierProducts } from "@/db/schema";
import { extractDocument, type ExtractionOutcome } from "@/lib/extraction";
import { buildSupplierMemory, type SupplierHint, type SupplierMemory } from "@/lib/extraction/supplier-memory";
import { latinDigits } from "@/lib/digits";
import { matchSupplier, type SupplierRecord } from "@/lib/supplier-match";
import { STATEMENT_LINE_ORIGIN } from "./invoice.service";
import type { Conn } from "./types";
import { loadSupplierRecords } from "./upload-review.service";

/** يكفي للأصناف المتكرّرة، ولا يجرّ تاريخَ المورّد كلَّه */
const RECENT_LINES = 600;
const RECENT_NUMBERS = 12;

/** ما في الدفتر عن مورّدٍ بعينه — بلا المستند المقروء نفسِه: لا يُستشهَد للورقة بقراءتها السابقة. */
export async function loadSupplierMemory(supplierId: string, exceptDocumentId?: string, conn: Conn = db): Promise<SupplierMemory> {
  const others = and(
    eq(invoices.supplierId, supplierId),
    exceptDocumentId ? ne(invoices.documentId, exceptDocumentId) : undefined,
  );
  const [numbers, lines, items, aliases] = await Promise.all([
    conn.select({ number: invoices.invoiceNumber, at: invoices.invoiceDate })
      .from(invoices)
      .innerJoin(documents, eq(documents.id, invoices.documentId))
      /* رقمُ سطرِ الكشف كما كتبه الكشف، وقد يخالف ما على الفاتورة نفسها */
      .where(and(others, or(isNull(documents.origin), ne(documents.origin, STATEMENT_LINE_ORIGIN))))
      .orderBy(desc(invoices.invoiceDate))
      .limit(RECENT_NUMBERS),
    conn.select({
      invoiceId: invoiceLines.invoiceId, itemId: invoiceLines.supplierProductId, description: invoiceLines.description,
      unitMinor: invoiceLines.unitPriceMinor, at: invoices.invoiceDate,
    })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
      .where(and(others, isNotNull(invoiceLines.supplierProductId), sql`btrim(${invoiceLines.description}) <> ''`))
      .orderBy(desc(invoices.invoiceDate))
      .limit(RECENT_LINES),
    conn.select({ id: supplierProducts.id, name: supplierProducts.displayName, key: supplierProducts.normalizedDescription })
      .from(supplierProducts).where(eq(supplierProducts.supplierId, supplierId)),
    conn.select({ alias: supplierItemAliases.aliasNormalized, canonical: supplierItemAliases.canonicalNormalized })
      .from(supplierItemAliases).where(eq(supplierItemAliases.supplierId, supplierId)),
  ]);
  return buildSupplierMemory(
    numbers.map((n) => ({ number: n.number, day: n.at.toISOString() })),
    items.map((i) => ({ id: i.id, name: i.name, aliases: aliases.filter((a) => a.canonical === i.key).map((a) => a.alias) })),
    lines.map((l) => ({ invoiceId: l.invoiceId, itemId: l.itemId!, description: l.description, unitMinor: l.unitMinor, day: l.at.toISOString() })),
  );
}

/**
 * من البائع؟ — لاستحضار ما نعرفه وحده، لا لقيده: القيدُ حكمُ `matchSupplier` بعد القراءة.
 *
 * والمقترَحُ بالتشابه لا يُؤخَذ (قد يكون غيرَه فتُعرض أصنافُ غيره). أمّا اسمٌ مطابقٌ ورقمُه الضريبيّ
 * يخالف بخانة فخطأُ قراءةٍ من صورةٍ مصغَّرة. ومن لا رقمَ مخزَّناً له يُعرَف بما قُيِّد من فواتيره.
 */
export async function sellerOf(suppliers: SupplierRecord[], hint: SupplierHint, conn: Conn = db): Promise<string | null> {
  const match = matchSupplier(suppliers, hint);
  if (match.supplier) return match.supplier.id;
  for (const sellerVatNumber of hint.printedVatNumbers) {
    const byVat = matchSupplier(suppliers, { sellerVatNumber }).supplier;
    if (byVat) return byVat.id;
  }
  if (match.vatConflict) return match.candidates[0]?.id ?? null;

  const vats = [...new Set([hint.sellerVatNumber.replace(/\D/g, ""), ...hint.printedVatNumbers])].filter((v) => v.length === 15);
  const byVat = vats.length === 0 ? [] : await conn.selectDistinct({ id: invoices.supplierId }).from(invoices).where(inArray(invoices.sellerVat, vats)).limit(2);
  if (byVat.length === 1) return byVat[0].id;

  /*
    الاسمُ القانونيّ غيرُ الاسم الذي نعرفه («شركة المشروبات النقية للصناعة» هي أوسكا)، ورقمُه قُرئ
    ناقصاً: فيُعرف بأنّ الاسمَ نفسَه قُرئ على فواتير مورّدٍ واحدٍ قُيِّدت.
  */
  const names = [hint.supplierNameAr, hint.supplierNameEn].map((n) => n.trim()).filter((n) => n.length > 3);
  if (names.length === 0) return null;
  const printed = (key: "supplierNameAr" | "supplierNameEn") => inArray(sql`btrim(${documents.extractionJson}->>${key})`, names);
  const byName = await conn.selectDistinct({ id: invoices.supplierId }).from(invoices)
    .innerJoin(documents, eq(documents.id, invoices.documentId))
    .where(or(printed("supplierNameAr"), printed("supplierNameEn"))).limit(2);
  return byName.length === 1 ? byName[0].id : null;
}

export interface ReadDocumentInput {
  data: Buffer;
  mimeType: string;
  /** إن كانت في يد المستدعي — وإلّا حُمّلت */
  suppliers?: SupplierRecord[];
  /** المستندُ القائم حين يُعاد قراءتُه */
  documentId?: string;
}

export async function readDocument(input: ReadDocumentInput): Promise<ExtractionOutcome> {
  const suppliers = input.suppliers ?? await loadSupplierRecords();
  const read = await extractDocument({
    data: input.data,
    mimeType: input.mimeType,
    companyVat: companyConfig.vatNumber,
    companyName: companyConfig.nameAr,
    supplierNames: suppliers.map((s) => `${s.nameAr} (${s.slug})`),
    recall: async (hint: SupplierHint) => {
      const supplierId = await sellerOf(suppliers, hint);
      return supplierId ? loadSupplierMemory(supplierId, input.documentId) : null;
    },
  });
  /* سجلُّنا التجاريّ مطبوعٌ في خانة العميل، ومن لا رقمَ ضريبيّاً له يُقرأ في خانته: سبعُ فواتير هكذا */
  if (read.ok && isOurRegistration(read.value.sellerVatNumber, companyConfig.crNumber)) read.value.sellerVatNumber = "";
  return read;
}

export function isOurRegistration(sellerVat: string, ourCr: string): boolean {
  const ours = ourCr.replace(/\D/g, "");
  return ours !== "" && latinDigits(sellerVat).replace(/\D/g, "") === ours;
}
