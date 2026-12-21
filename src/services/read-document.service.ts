/**
 * بابُ القراءة الواحد لكلّ ملفٍّ يصل: رفعٌ، أو مزامنة، أو تصويرُ الفريق، أو إعادةُ قراءة.
 *
 * كان كلُّ مسارٍ يبني طلبَه بيده، فما زِيد لواحدٍ غاب عن غيره. وهنا تُوصَل ذاكرةُ المورّد:
 * يُعرَف البائعُ من الورقة أوّلاً (رقمُه الضريبيّ ثمّ اسمُه)، ثمّ يُستحضَر من الدفتر ما قُيِّد له.
 */
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { companyConfig } from "@/config/drive";
import { db } from "@/db";
import { documents, invoiceLines, invoices } from "@/db/schema";
import { extractDocument, type ExtractionOutcome } from "@/lib/extraction";
import { buildSupplierMemory, type SupplierHint, type SupplierMemory } from "@/lib/extraction/supplier-memory";
import { matchSupplier, type SupplierRecord } from "@/lib/supplier-match";
import { STATEMENT_LINE_ORIGIN } from "./invoice.service";
import { loadSupplierRecords } from "./upload-review.service";

/** يكفي للأصناف المتكرّرة، ولا يجرّ تاريخَ المورّد كلَّه */
const RECENT_LINES = 600;
const RECENT_NUMBERS = 12;

/** ما في الدفتر عن مورّدٍ بعينه — بلا المستند المقروء نفسِه: لا يُستشهَد للورقة بقراءتها السابقة. */
export async function loadSupplierMemory(supplierId: string, exceptDocumentId?: string): Promise<SupplierMemory> {
  const others = and(
    eq(invoices.supplierId, supplierId),
    exceptDocumentId ? ne(invoices.documentId, exceptDocumentId) : undefined,
  );
  const [numbers, lines] = await Promise.all([
    db.select({ number: invoices.invoiceNumber, at: invoices.invoiceDate })
      .from(invoices)
      .innerJoin(documents, eq(documents.id, invoices.documentId))
      /* رقمُ سطرِ الكشف كما كتبه الكشف، وقد يخالف ما على الفاتورة نفسها */
      .where(and(others, or(isNull(documents.origin), ne(documents.origin, STATEMENT_LINE_ORIGIN))))
      .orderBy(desc(invoices.invoiceDate))
      .limit(RECENT_NUMBERS),
    db.select({
      invoiceId: invoiceLines.invoiceId, description: invoiceLines.description,
      normalized: invoiceLines.normalizedDescription, at: invoices.invoiceDate,
    })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
      .where(and(others, sql`btrim(${invoiceLines.description}) <> ''`))
      .orderBy(desc(invoices.invoiceDate))
      .limit(RECENT_LINES),
  ]);
  return buildSupplierMemory(
    numbers.map((n) => ({ number: n.number, day: n.at.toISOString() })),
    lines.map((l) => ({ invoiceId: l.invoiceId, description: l.description, normalized: l.normalized, day: l.at.toISOString() })),
  );
}

/**
 * من البائع؟ — لاستحضار ما نعرفه وحده، لا لقيده: القيدُ حكمُ `matchSupplier` بعد القراءة.
 *
 * والمقترَحُ بالتشابه لا يُؤخَذ (قد يكون غيرَه فتُعرض أصنافُ غيره). أمّا اسمٌ مطابقٌ ورقمُه الضريبيّ
 * يخالف بخانة فخطأُ قراءةٍ من صورةٍ مصغَّرة. ومن لا رقمَ مخزَّناً له يُعرَف بما قُيِّد من فواتيره.
 */
async function sellerOf(suppliers: SupplierRecord[], hint: SupplierHint): Promise<string | null> {
  const match = matchSupplier(suppliers, hint);
  if (match.supplier) return match.supplier.id;
  for (const sellerVatNumber of hint.printedVatNumbers) {
    const byVat = matchSupplier(suppliers, { sellerVatNumber }).supplier;
    if (byVat) return byVat.id;
  }
  if (match.vatConflict) return match.candidates[0]?.id ?? null;

  const vats = [...new Set([hint.sellerVatNumber.replace(/\D/g, ""), ...hint.printedVatNumbers])].filter((v) => v.length === 15);
  if (vats.length === 0) return null;
  const owners = await db.selectDistinct({ id: invoices.supplierId }).from(invoices).where(inArray(invoices.sellerVat, vats)).limit(2);
  return owners.length === 1 ? owners[0].id : null;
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
  return extractDocument({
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
}
