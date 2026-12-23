/**
 * خدمة الفواتير: القيد والبنود وأسعارها.
 *
 * تسوية البنود بصافي الفاتورة تجري هنا لا في كل مسار على حدة، لأنّ ثلاثة
 * مسارات تُنشئ فواتير — الأرشفة والمزامنة وقراءة المحتوى — وافتراقها في
 * حساب السعر أنتج «ارتفاع أسعار ١٥٪» لم يقع.
 */
import { reconcileAndPersist } from "./statement-reconcile.service";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { documents, invoiceLines, invoices, issues, statements, supplierItemAliases, suppliers } from "@/db/schema";
import { ISSUE, ISSUE_TEXT } from "@/lib/issue-codes";
import { findStatementTwin } from "@/lib/statement-twin";
import { formatDay, isoDay, todayInRiyadh } from "@/lib/riyadh-time";
import { invoiceNumberKey } from "@/lib/invoice-twin";
import { renumbered, type NumberedPaper } from "@/lib/invoice-number";
import { normalizeItem } from "@/lib/items";
import { resolveReadLines } from "@/lib/line-pricing";
import { usualUnitLookup } from "@/lib/price-at-review";
import { loadPriceLines } from "./price-watch.service";
import { checkInvoiceTotals } from "@/lib/money";
import type { InputVatStatus, TaxStatus } from "@/lib/validation";
import type { Conn, RawLine, Tx } from "./types";
import { assertMonthsOpen } from "./month-guard";
import { followInvoice } from "./payment.service";
import { monthOf } from "@/lib/filing";
import { buildSupplierProducts } from "./product.service";
import { matchLateInvoice } from "./statement-late-match.service";
import { learnSupplierVat } from "./supplier-vat.service";

export interface CreateInvoiceInput {
  documentId: string;
  supplierId: string;
  invoiceNumber: string;
  invoiceDate: Date;
  periodMonth: string;
  /** `null` تعني «لم يُقرأ» لا «صفر» */
  subtotalMinor: number | null;
  vatMinor: number | null;
  totalMinor: number;
  /**
   * الخصمُ كما قُرئ على الفاتورة — قبل الضريبة كان أو بعدها. والخادمُ يحكم
   * (`checkInvoiceTotals`): يُكتب خصماً بعد الضريبة إن كان هو ما يفسّر الفرق وحده.
   */
  discountReadMinor?: number | null;
  /** الرسومُ بعد الضريبة كما قُرئت (توصيل · شحن) — بالحكم نفسه */
  chargesReadMinor?: number | null;
  sellerVat?: string | null;
  buyerVat?: string | null;
  taxStatus: TaxStatus;
  inputVatStatus: InputVatStatus;
  isFixedAsset: boolean;
}

/**
 * شهرُ الفاتورة المحاسبيّ: شهرُ تاريخها — لا مجلّدُ الدرايف ولا يومُ رفعها.
 *
 * كانت المزامنةُ والطابور وتسجيلُ المستند يأخذون شهرَ المجلّد: فاتورةُ أغسطس في
 * مجلّد سبتمبر تُحسَب في سبتمبر، وأغسطس ناقصٌ بها وإقفالُه لا يراها. والرفعُ
 * يشتقّه من التاريخ منذ البداية — فصار الحكمُ هنا لكلّ باب. والشهرُ المُمرَّر
 * احتياطٌ لتاريخٍ لا يُقرأ. والمقفلُ يُرفَض كما كان: ترحيلُ دَينٍ إلى شهرٍ آخر
 * قرارُ صاحبه لا الآلة.
 */
export function filingMonthFor(invoiceDate: Date, fallbackMonth: string): string {
  return Number.isNaN(invoiceDate.getTime()) ? fallbackMonth : monthOf(invoiceDate);
}

/** ما يُحفظ من الخصم والرسوم بعد الضريبة — ما فسّر الفرقَ وحده، وإلّا فراغ. */
export function postVatOf(input: Pick<CreateInvoiceInput, "subtotalMinor" | "vatMinor" | "totalMinor" | "discountReadMinor" | "chargesReadMinor">) {
  if (input.subtotalMinor === null || input.vatMinor === null) return { discountMinor: null, chargesMinor: null };
  const t = checkInvoiceTotals(input.subtotalMinor, input.vatMinor, input.totalMinor, {
    discountMinor: input.discountReadMinor, chargesMinor: input.chargesReadMinor,
  });
  return { discountMinor: t.discountMinor, chargesMinor: t.chargesMinor };
}

/** أصلُ المستند الذي لا ملفَّ له — فاتورةٌ من سطر كشف المورّد (057). */
export const STATEMENT_LINE_ORIGIN = "STATEMENT_LINE";

/**
 * وصل ملفُّ فاتورةٍ كانت مقيَّدةً من الكشف: يُنقل القيدُ إلى المستند الجديد بحقوله المقروءة
 * (الصافي والضريبة والأرقام الضريبيّة) ويُحذف المستندُ الذي لا ملفَّ له — فلا فاتورتان
 * بالرقم نفسه، ولا يضيع ما خُصّص عليها من سداد.
 */
async function adoptStatementInvoice(tx: Tx, input: CreateInvoiceInput, periodMonth: string): Promise<string | null> {
  const candidates = (await tx.execute<{ id: string; invoice_number: string; document_id: string; period_month: string; day: string; total_minor: number }>(sql`
    select i.id, i.invoice_number, i.document_id, i.period_month, to_char(i.invoice_date at time zone 'UTC', 'YYYY-MM-DD') as day, i.total_minor
      from invoices i join documents d on d.id = i.document_id
     where i.supplier_id = ${input.supplierId} and d.origin = ${STATEMENT_LINE_ORIGIN}
       and i.document_id <> ${input.documentId}
  `)).rows;
  const key = invoiceNumberKey(input.invoiceNumber);
  const paper = { date: Number.isNaN(input.invoiceDate.getTime()) ? null : isoDay(input.invoiceDate), totalMinor: input.totalMinor };
  const twin = candidates.find((c) => invoiceNumberKey(c.invoice_number) === key && !renumbered(c.invoice_number, { date: c.day, totalMinor: Number(c.total_minor) }, paper));
  if (!twin) return null;
  await assertMonthsOpen(tx, [twin.period_month]);

  await followInvoice(tx, { invoiceId: twin.id, from: new Date(`${twin.day}T00:00:00Z`), to: input.invoiceDate, periodMonth, supplierId: input.supplierId });
  await tx.update(invoices).set({
    documentId: input.documentId,
    invoiceNumber: input.invoiceNumber,
    invoiceDate: input.invoiceDate,
    periodMonth,
    subtotalMinor: input.subtotalMinor,
    vatMinor: input.vatMinor,
    totalMinor: input.totalMinor,
    ...postVatOf(input),
    sellerVat: input.sellerVat ?? null,
    buyerVat: input.buyerVat ?? null,
    taxStatus: input.taxStatus,
    inputVatStatus: input.inputVatStatus,
    isFixedAsset: input.isFixedAsset,
  }).where(eq(invoices.id, twin.id));
  await tx.delete(documents).where(and(eq(documents.id, twin.document_id), eq(documents.origin, STATEMENT_LINE_ORIGIN)));
  return twin.id;
}

export interface AwaitingFileInvoice {
  id: string;
  documentId: string;
  periodMonth: string;
  totalMinor: number;
  invoiceNumber: string;
}

/** فاتورةُ هذا المورّد بهذا الرقم المقيَّدةُ من كشفه بلا ملفّ — أو `null`. */
export async function invoiceAwaitingFile(
  conn: Conn, supplierId: string, invoiceNumber: string, paper: NumberedPaper,
): Promise<AwaitingFileInvoice | null> {
  const rows = (await conn.execute<{ id: string; invoice_number: string; document_id: string; period_month: string; day: string; total_minor: number }>(sql`
    select i.id, i.invoice_number, i.document_id, i.period_month, to_char(i.invoice_date at time zone 'UTC', 'YYYY-MM-DD') as day, i.total_minor
      from invoices i join documents d on d.id = i.document_id
     where i.supplier_id = ${supplierId} and d.origin = ${STATEMENT_LINE_ORIGIN}
  `)).rows;
  const key = invoiceNumberKey(invoiceNumber);
  const twin = rows.find((r) => invoiceNumberKey(r.invoice_number) === key && !renumbered(r.invoice_number, { date: r.day, totalMinor: Number(r.total_minor) }, paper));
  return twin
    ? { id: twin.id, documentId: twin.document_id, periodMonth: twin.period_month, totalMinor: Number(twin.total_minor), invoiceNumber: twin.invoice_number }
    : null;
}

/**
 * يربط الملفّ بفاتورةٍ من الكشف في شهرٍ مقفل — المستندُ وحده يتغيّر، ولا رقم.
 * والمستندُ الذي لا ملفَّ له يُحذف كما في التبنّي الكامل. ومؤثِّرُ 028 لا يمنعه:
 * لا يمسّ مبلغاً ولا شهراً ولا مورّداً.
 */
export async function attachFileToStatementInvoice(tx: Tx, twin: AwaitingFileInvoice, documentId: string): Promise<string> {
  await tx.update(invoices).set({ documentId }).where(eq(invoices.id, twin.id));
  await tx.delete(documents).where(and(eq(documents.id, twin.documentId), eq(documents.origin, STATEMENT_LINE_ORIGIN)));
  return twin.id;
}

/**
 * لماذا أرجعت `createInvoice` فراغاً؟ — الفاتورةُ التي سبقت إلى القيد، وبأيّ بابٍ سبقت.
 *
 * الإدراجُ `onConflictDoNothing` فيُرجع `null` بلا سبب: المستدعي لا يعرف أكان
 * التعارضُ على (المورّد، الرقم) أم على المستند، ولا أيُّ فاتورةٍ هي. فيُسأل هنا
 * ليقول المستدعي «مقيَّدةٌ برقم كذا» ويفتحها — والفشلُ يُسمَع.
 */
export async function findInvoiceConflict(
  tx: Tx,
  input: Pick<CreateInvoiceInput, "documentId" | "supplierId" | "invoiceNumber">,
): Promise<{ id: string; invoiceNumber: string; by: "NUMBER" | "DOCUMENT" } | null> {
  const [byDocument] = await tx
    .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber })
    .from(invoices).where(eq(invoices.documentId, input.documentId)).limit(1);
  if (byDocument) return { ...byDocument, by: "DOCUMENT" };
  const [byNumber] = await tx
    .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber })
    .from(invoices)
    .where(and(eq(invoices.supplierId, input.supplierId), eq(invoices.invoiceNumber, input.invoiceNumber)))
    .orderBy(desc(invoices.invoiceDate))
    .limit(1);
  return byNumber ? { ...byNumber, by: "NUMBER" } : null;
}

export async function createInvoice(tx: Tx, input: CreateInvoiceInput): Promise<string | null> {
  const periodMonth = filingMonthFor(input.invoiceDate, input.periodMonth);
  await assertMonthsOpen(tx, [periodMonth]);

  /* فاتورةٌ قُيِّدت من كشف المورّد بلا ملفّ — وهذا ملفُّها: يتبنّاها ولا يُكرّرها (057) */
  const adopted = await adoptStatementInvoice(tx, input, periodMonth);
  if (adopted) return adopted;

  const [inv] = await tx
    .insert(invoices)
    .values({
      documentId: input.documentId,
      supplierId: input.supplierId,
      invoiceNumber: input.invoiceNumber,
      invoiceDate: input.invoiceDate,
      periodMonth,
      subtotalMinor: input.subtotalMinor,
      vatMinor: input.vatMinor,
      totalMinor: input.totalMinor,
      ...postVatOf(input),
      sellerVat: input.sellerVat ?? null,
      buyerVat: input.buyerVat ?? null,
      taxStatus: input.taxStatus,
      inputVatStatus: input.inputVatStatus,
      isFixedAsset: input.isFixedAsset,
    })
    .onConflictDoNothing()
    .returning({ id: invoices.id });

  /* كشفٌ سبق الفاتورة وفيه سطرُها — يُطابَق الآن ولا ينتظر «أعِد المطابقة» */
  /* المستندُ في شهر فاتورته — لا شهرِ مجلّده ولا ما خُمّن عند رفعه */
  if (inv) await tx.update(documents).set({ periodMonth }).where(eq(documents.id, input.documentId));

  if (inv && input.sellerVat) await learnSupplierVat(tx, input.supplierId);
  if (inv) {
    await matchLateInvoice(tx, {
      id: inv.id, supplierId: input.supplierId, invoiceNumber: input.invoiceNumber,
      invoiceDate: input.invoiceDate, totalMinor: input.totalMinor, subtotalMinor: input.subtotalMinor,
    });
  }

  return inv?.id ?? null;
}

export interface ReplaceLinesInput {
  invoiceId: string;
  supplierId: string;
  invoiceDate: Date | null;
  /** صافي الفاتورة — مرساةُ تسوية البنود */
  subtotalMinor: number | null;
  /** خصمُ الفاتورة كما طُبع — صفرٌ مطبوع يعني أنّ نقصَ البند عن حاصل ضربه كمّيّةٌ خاطئة لا خصم */
  discountReadMinor?: number | null;
  lines: readonly Partial<RawLine>[];
}

/**
 * يكتب بنود الفاتورة بعد تسويتها.
 *
 * خطوتان: تسوية كل سطر على حدة (خصم داخل السطر أو ضريبة)، ثم تسوية البنود
 * كلّها بصافي فاتورتها — فالسطر وحده لا يُعرف أصافٍ هو أم شامل للضريبة،
 * ومجموع البنود مقابل الصافي يحسم الأمر بلا تخمين.
 *
 * وتُكتب البنود بديلاً عمّا قبلها، فإعادة التشغيل لا تُضاعفها.
 */
/** صيغُ أسماء أصناف المورّد المُقَرّة: الصيغة ← الأصل. */
export async function itemAliases(conn: Conn | Tx, supplierId: string | null): Promise<Map<string, string>> {
  if (!supplierId) return new Map();
  const rows = await conn
    .select({ alias: supplierItemAliases.aliasNormalized, canonical: supplierItemAliases.canonicalNormalized })
    .from(supplierItemAliases)
    .where(eq(supplierItemAliases.supplierId, supplierId));
  return new Map(rows.map((r) => [r.alias, r.canonical]));
}

export async function replaceLines(tx: Tx, input: ReplaceLinesInput): Promise<number> {
  /*
    ── البندُ يُحدَّث في مكانه، لا يُحذَف ويُعاد ──

    كان يُحذَف كلُّه ويُكتَب بمعرّفاتٍ جديدة، فالاستلامُ اليدويّ المربوط ببندٍ
    (`inventory_receipts.invoice_line_id`، ‏SET NULL) ينفكّ صامتاً مع كلّ إعادة
    قراءة — فيُحسَب البندُ الجديد والاستلامُ معاً: البضاعةُ نفسُها مرّتين. وفي
    أسبوعٍ مقفَل يرفض القيدُ الفكَّ فتفشل إعادةُ القراءة بخطأٍ عن الجرد.
    فالقديمُ يُطابَق بالجديد بوصفه المطبَّع، ويبقى معرّفُه وكلُّ ما يشير إليه.
  */
  const previous = await tx.select({
    id: invoiceLines.id, normalized: invoiceLines.normalizedDescription,
    qty: invoiceLines.qty, total: invoiceLines.lineTotalMinor,
  })
    .from(invoiceLines).where(eq(invoiceLines.invoiceId, input.invoiceId)).orderBy(invoiceLines.id);

  /* صيغةٌ أقرّها إنسانٌ أنّها صنفٌ آخر لهذا المورّد تُكتب باسمه (056) */
  const canonical = await itemAliases(tx, input.supplierId);
  /*
    السعرُ المعتاد لكلّ صنفٍ عند مورّده، من فواتيره الأخرى — به تُصحَّح كمّيّةُ الكرتون
    (`packQuantity`): نادك تُقرأ «6» حبّاتِ الكرتون مكانَ ١٥ حبّة في كلّ فاتورة.
  */
  const history = (await loadPriceLines({ supplierId: input.supplierId }, tx)).filter((l) => l.invoiceId !== input.invoiceId);
  const read = input.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, lineDiscount: l.lineDiscount, byHand: l.byHand }));
  const lines = resolveReadLines(read, input.subtotalMinor, usualUnitLookup(read, history, canonical, todayInRiyadh()), input.discountReadMinor ?? null);
  /* قراءةٌ لا بندَ مسعَّراً فيها لا تمحو بنوداً صالحة — «لم يُقرأ» ليس «لا بنود» */
  if (lines.length === 0 && previous.length > 0) return 0;

  /*
    بندان بالوصف نفسه («حليب» ×١٠ و«حليب» ×٢) لا يُقرنان بالترتيب: يُقدَّم القديمُ
    بالكمّيّة والإجماليّ نفسيهما، ثمّ بالكمّيّة، ثمّ ما بقي — وإلّا صار البندُ المربوط
    باستلامِ عشرةٍ بندَ اثنين، وحُسب الآخرُ عشرةً فوقه.
  */
  const reusable = new Map<string, typeof previous>();
  for (const p of previous) reusable.set(p.normalized, [...(reusable.get(p.normalized) ?? []), p]);
  const kept = new Set<string>();
  const sameQty = (a: string | null, b: string | null) => a !== null && b !== null && Number(a) === Number(b);
  const takeReusable = (normalized: string, qty: string | null, total: number): string | undefined => {
    const list = reusable.get(normalized);
    if (!list || list.length === 0) return undefined;
    const i = [
      list.findIndex((p) => sameQty(p.qty, qty) && p.total === total),
      list.findIndex((p) => sameQty(p.qty, qty)),
      0,
    ].find((x) => x >= 0)!;
    return list.splice(i, 1)[0].id;
  };

  const plan: { reuse: string | undefined; values: Omit<typeof invoiceLines.$inferInsert, "invoiceId"> }[] = [];
  for (const l of lines) {
    const read = normalizeItem(l.description);
    const normalizedDescription = canonical.get(read) ?? read;
    const values = {
      description: l.description,
      normalizedDescription,
      qty: l.qtyText,
      unitPriceMinor: l.effectiveUnitMinor,
      lineTotalMinor: l.netTotalMinor,
      listUnitPriceMinor: l.listUnitMinor,
      discountMinor: l.discountMinor,
      pricingBasis: l.basis,
      invoiceDate: input.invoiceDate,
      supplierId: input.supplierId,
    };
    const reuse = takeReusable(normalizedDescription, l.qtyText, l.netTotalMinor);
    if (reuse) kept.add(reuse);
    plan.push({ reuse, values });
  }

  /* الخطّةُ أوّلاً ثمّ الفحص ثمّ الكتابة — ما يُردّ لا يكتب قبل أن يُردّ */
  const gone = previous.filter((p) => !kept.has(p.id)).map((p) => p.id);
  if (gone.length > 0) {
    /*
      بندٌ ربطه صاحبُه باستلامٍ يدويّ ولم يرد في القراءة الجديدة لا يُحذف صامتاً:
      كان الربطُ ينفكّ (SET NULL) فيُحسَب الاستلامُ ثانيةً، أو تفشل القراءةُ في
      أسبوعٍ مقفَل بخطأٍ لا يُفهم. فيُردّ الاستبدالُ كلُّه ويُقال لماذا.
    */
    const [held] = (await tx.execute<{ description: string }>(sql`
      select il.description from invoice_lines il
       where il.id in (${sql.join(gone.map((g) => sql`${g}`), sql`, `)})
         and exists (select 1 from inventory_receipts r where r.invoice_line_id = il.id and r.voided_at is null)
       limit 1
    `)).rows;
    if (held) throw new InvoiceLinesRefused(
      `البند «${held.description}» مربوط بكمية استلمتها بنفسك، ولم يرد في القراءة الجديدة. فك ربطه من الجرد أولاً، أو صحّح البنود يدوياً.`,
    );
  }
  for (const { reuse, values } of plan) {
    if (reuse) await tx.update(invoiceLines).set(values).where(eq(invoiceLines.id, reuse));
    else await tx.insert(invoiceLines).values({ invoiceId: input.invoiceId, ...values });
  }
  if (gone.length > 0) await tx.delete(invoiceLines).where(inArray(invoiceLines.id, gone));

  /* كلُّ بندٍ إلى صنف مورّده — فالربطُ المؤكَّد بصنف الجرد يصل الفاتورةَ الجديدة وحده */
  if (lines.length > 0) await buildSupplierProducts(tx, input.invoiceId);

  return lines.length;
}

/** سطر كشفٍ كما قرأه النموذج — قبل أي مطابقة. */
export interface RawStatementLine {
  date: Date;
  ref: string | null;
  description: string | null;
  debitMinor: number;
  creditMinor: number;
}

export interface CreateStatementInput {
  documentId: string;
  supplierId: string;
  periodEnd: Date;
  /** `null` تعني «لم يُقرأ» لا «صفر» — والصفر الكاذب يقول إنّ المورّد لا يطالبنا */
  openingBalanceMinor: number | null;
  closingBalanceMinor: number | null;
  /** أسطر الكشف كما استُخرجت. فارغةٌ تعني «لم تُقرأ»، ولا تُختلق. */
  lines?: readonly RawStatementLine[];
}

/**
 * يقيّد كشف مورّد — بأسطره.
 *
 * كانت الأسطر تُستخرَج ثمّ تُرمى: يُحفَظ الرصيد الختاميّ وحده. فبقيت
 * `statement_lines` فارغةً في أحد عشر كشفاً، والمطابقة مستحيلةٌ لأنّ ما
 * يُطابَق غير موجود — ثمّ يُقال في البوّابة «لم يُطابَق منها واحد» كأنّ
 * التقصير من صاحب المقهى. والكشف بلا أسطره ورقةٌ برقم.
 *
 * والفترة تُشتقّ من تواريخ الأسطر حين تُقرأ، لا من شهر تاريخ الكشف:
 * كشف «أوراق الزيتون» تراكميّ (مايو–أغسطس)، فاشتقاق الشهر من آخره
 * أنتج ٣٦ فاتورة «مفقودة» كذباً.
 */
export async function createStatement(tx: Tx, input: CreateStatementInput): Promise<void> {
  const lines = input.lines ?? [];

  const start =
    lines.length > 0
      ? new Date(Math.min(...lines.map((l) => l.date.getTime())))
      : new Date(Date.UTC(input.periodEnd.getUTCFullYear(), input.periodEnd.getUTCMonth(), 1));

  const end =
    lines.length > 0
      ? new Date(Math.max(input.periodEnd.getTime(), ...lines.map((l) => l.date.getTime())))
      : input.periodEnd;

  const [row] = await tx
    .insert(statements)
    .values({
      documentId: input.documentId,
      supplierId: input.supplierId,
      periodStart: start,
      periodEnd: end,
      openingBalanceMinor: input.openingBalanceMinor,
      closingBalanceMinor: input.closingBalanceMinor,
    })
    .returning({ id: statements.id });

  if (!row) return;
  if (lines.length === 0) {
    await flagStatementTwin(tx, row.id, input.supplierId, start, end, input.closingBalanceMinor);
    return;
  }

  /*
    ويُطابَق بفواتيرنا حين يُقيَّد — لا حين يضغط أحدٌ «أعِد المطابقة».
    كان كلُّ كشفٍ يُرفع أو يأتي من الدرايف يُحفظ بأسطره «غير مطابَقة» ولا تنبيه:
    كشفُ أوراق الزيتون لسبتمبر (٣ أكتوبر ٢٠٢٦) قال صفحةُ مورّده «الفرق ٩٠» ولا شيء
    يقول إنّها فاتورةٌ ناقصة (260410) وثلاثُ فواتير بسعرٍ غير سعره.
  */
  const [sup] = await tx.select({ nameAr: suppliers.nameAr }).from(suppliers).where(eq(suppliers.id, input.supplierId)).limit(1);
  await reconcileAndPersist({
    statementId: row.id, supplierId: input.supplierId, supplierName: sup?.nameAr ?? "", documentId: input.documentId,
    lines: [...lines], openingMinor: input.openingBalanceMinor, closingMinor: input.closingBalanceMinor,
    actorId: null, persist: true, tx,
  });
  /* بعد المطابقة: هي تستبدل تنبيهات الكشف المفتوحة، فما يُكتب قبلها يُمحى */
  await flagStatementTwin(tx, row.id, input.supplierId, start, end, input.closingBalanceMinor);
}

/**
 * كشفٌ يشبه مقيَّداً للمورّد نفسه (`findStatementTwin`) — تنبيهٌ على الكشف الجديد
 * يسمّي الأقدم. **لا يُمنَع القيد ولا يُحذف شيء**: يقرّر الإنسان أيُّهما يُرفض.
 */
async function flagStatementTwin(
  tx: Tx, statementId: string, supplierId: string, start: Date, end: Date, closingBalanceMinor: number | null | undefined,
): Promise<void> {
  const others = await tx
    .select({
      id: statements.id, periodStart: statements.periodStart, periodEnd: statements.periodEnd,
      closingBalanceMinor: statements.closingBalanceMinor,
    })
    .from(statements)
    .where(eq(statements.supplierId, supplierId));
  const twin = findStatementTwin(
    others.map((o) => ({ ...o, periodStart: todayInRiyadh(o.periodStart), periodEnd: todayInRiyadh(o.periodEnd) })),
    { id: statementId, periodStart: todayInRiyadh(start), periodEnd: todayInRiyadh(end), closingBalanceMinor: closingBalanceMinor ?? null },
  );
  if (!twin) return;
  await tx.insert(issues).values({
    code: ISSUE.STATEMENT_POSSIBLE_DUPLICATE,
    severity: ISSUE_TEXT.STATEMENT_POSSIBLE_DUPLICATE.severity,
    entityType: "statement",
    entityId: statementId,
    message: `يشبه كشفاً مسجّلاً لهذا المورّد عن المدة نفسها (${formatDay(start)} – ${formatDay(end)}). إن كان الملف نفسه بصيغة أخرى فارفض أحدهما «مكرر»، وإلا فتجاهل هذا التنبيه`,
  });
}

/** استبدالُ البنود يُردّ — يُقال نصُّه لصاحبه (بندٌ مربوطٌ باستلامٍ لم يرد في القراءة). */
export class InvoiceLinesRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoiceLinesRefused";
  }
}
