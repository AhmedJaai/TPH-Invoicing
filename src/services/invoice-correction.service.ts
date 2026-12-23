/**
 * تصحيحُ فاتورةٍ مقيَّدة بيد الإنسان — حقولُها، وتاريخُها، ومورّدُها.
 *
 * القراءةُ الآليّة تُخطئ، والعلاجُ أن يُصحَّح ما أخطأت فيه لا أن يُرفَض المستندُ
 * الصحيح. وكان التاريخُ والمورّدُ لا يُصحَّحان أصلاً: فاتورةٌ قُرئ مورّدُها خطأً
 * لا مخرجَ لها إلّا الرفض — والرفضُ يمنعه سدادٌ خُصّص عليها.
 *
 * ── ما يُحرَس ──
 *   • حالُ الضريبة تُعاد اشتقاقها (`reviewConfirmed`) بمورّدها الجديد.
 *   • الشهرُ من التاريخ (`filingMonthFor`)، والقديمُ والجديدُ كلاهما مفتوح.
 *   • الإجماليّ لا ينزل دون ما خُصّص عليها (وقيدُ 048 خلفه).
 *   • **تغييرُ المورّد يفكّ سدادَ المورّد السابق عنها**: ذلك مالٌ دُفع لغيره.
 *     ثمّ يُخصم رصيدُ كلٍّ منهما بالسياسة الآليّة نفسها. وتتبعها بنودُها
 *     ومستندُها وأصنافُ مورّدها.
 *   • كلُّه في معاملةٍ واحدة مع سجلّ التدقيق.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { documents, invoiceLines, invoices, paymentAllocations, payments, suppliers } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { SETTLEMENT_FORWARD_DAYS } from "@/lib/allocation";
import { formatRiyalsDisplay, checkInvoiceTotals, parseRiyals, TOTAL_ROUNDING_TOLERANCE_MINOR } from "@/lib/money";
import { companyConfig } from "@/config/drive";
import { INVOICE_KIND_LABEL, invoiceKindOf, kindColumns, type InvoiceKind } from "@/lib/finance/invoice-kind";
import { assertMonthsOpen } from "./month-guard";
import { filingMonthFor } from "./invoice.service";
import { buildSupplierProducts } from "./product.service";
import { followInvoice, refreshPaymentStatus } from "./payment.service";
import { applySupplierCredit } from "./supplier-credit.service";
import { reviewConfirmed } from "@/lib/confirm";
import type { Tx } from "./types";
import { isoDay, todayInRiyadh } from "@/lib/riyadh-time";
import { parseLineQuantity, resolveLinePricing } from "@/lib/line-pricing";

export class InvoiceCorrectionRefused extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "InvoiceCorrectionRefused";
  }
}

/** غيابُ الحقل «اتركه»، و`null` «امحُه». */
export interface InvoiceCorrection {
  invoiceId: string;
  invoiceNumber?: string | null;
  sellerVat?: string | null;
  buyerVat?: string | null;
  subtotalMinor?: number | null;
  vatMinor?: number | null;
  totalMinor?: number | null;
  /** خصمٌ على الإجماليّ بعد الضريبة — يُقبل إن سدّ فرقَ الحساب وحده */
  discountMinor?: number | null;
  /** رسومٌ بعد الضريبة (توصيل · شحن) — بالحكم نفسه */
  chargesMinor?: number | null;
  /** YYYY-MM-DD */
  invoiceDate?: string;
  supplierId?: string;
}

const pick = <T>(v: T | undefined, current: T): T => (v === undefined ? current : v);
const text = (v: string | null | undefined, current: string | null) =>
  v === undefined ? current : v === null ? null : v.trim() === "" ? null : v.trim();

export async function correctInvoice(tx: Tx, input: InvoiceCorrection, actorId: string) {
  const [row] = await tx
    .select({
      id: invoices.id, documentId: invoices.documentId, documentKind: documents.kind,
      periodMonth: invoices.periodMonth, invoiceNumber: invoices.invoiceNumber,
      sellerVat: invoices.sellerVat, buyerVat: invoices.buyerVat,
      subtotalMinor: invoices.subtotalMinor, vatMinor: invoices.vatMinor, totalMinor: invoices.totalMinor,
      discountMinor: invoices.discountMinor,
      chargesMinor: invoices.chargesMinor,
      invoiceDate: invoices.invoiceDate, supplierId: invoices.supplierId,
    })
    .from(invoices)
    .leftJoin(documents, eq(documents.id, invoices.documentId))
    .where(eq(invoices.id, input.invoiceId))
    .for("update", { of: invoices })
    .limit(1);
  if (!row) throw new InvoiceCorrectionRefused("لا فاتورة بهذا المعرّف", 404);

  const date = input.invoiceDate ? new Date(`${input.invoiceDate}T00:00:00Z`) : row.invoiceDate;
  if (Number.isNaN(date.getTime())) throw new InvoiceCorrectionRefused("تعذّر فهم التاريخ", 400);
  /* التصحيحُ لا يكتب تاريخاً بعد اليوم — فاتورةُ نادك بـ«١٠ نوفمبر» في أكتوبر كانت تفتح شهراً قادماً للإقفال */
  if (input.invoiceDate && input.invoiceDate > todayInRiyadh()) {
    throw new InvoiceCorrectionRefused(`التاريخ ${input.invoiceDate} بعد اليوم. اكتب التاريخ كما على الورقة.`, 400);
  }
  const supplierId = pick(input.supplierId, row.supplierId ?? undefined) ?? null;
  const supplierChanged = supplierId !== row.supplierId;

  const next = {
    invoiceNumber: text(input.invoiceNumber, row.invoiceNumber),
    sellerVat: text(input.sellerVat, row.sellerVat),
    buyerVat: text(input.buyerVat, row.buyerVat),
    subtotalMinor: pick(input.subtotalMinor, row.subtotalMinor),
    vatMinor: pick(input.vatMinor, row.vatMinor),
    totalMinor: pick(input.totalMinor, row.totalMinor),
  };
  if (!next.invoiceNumber) {
    throw new InvoiceCorrectionRefused("رقم الفاتورة مطلوب. اكتبه من الورقة، أو «بلا رقم» إن لم يكن لها رقم.", 400);
  }
  if (next.totalMinor === null || next.totalMinor <= 0) {
    throw new InvoiceCorrectionRefused("الإجمالي مطلوب ويجب أن يكون أكبر من صفر، فالفاتورة بلا مبلغ لا معنى لها.", 400);
  }

  /*
    الخصمُ والرسومُ بعد الضريبة يُحكَم عليهما بالحساب لا بما كُتب: يُحفظ ما فسّر
    الفرقَ وحده، ويُمحى ما استقام الحسابُ بدونه. ومن كتب أحدَهما ولم يسدّ الفرقَ يُقال له.
  */
  const asked = { discountMinor: pick(input.discountMinor, row.discountMinor), chargesMinor: pick(input.chargesMinor, row.chargesMinor) };
  const typed = Boolean(input.discountMinor) || Boolean(input.chargesMinor);
  let discountMinor: number | null = null;
  let chargesMinor: number | null = null;
  if (next.subtotalMinor !== null && next.vatMinor !== null) {
    const totals = checkInvoiceTotals(next.subtotalMinor, next.vatMinor, next.totalMinor, asked);
    ({ discountMinor, chargesMinor } = totals);
    if (totals.verdict === "MISMATCH" && typed) {
      const parts = [
        asked.discountMinor ? ` − الخصم ${formatRiyalsDisplay(asked.discountMinor)}` : "",
        asked.chargesMinor ? ` + الرسوم ${formatRiyalsDisplay(asked.chargesMinor)}` : "",
      ].join("");
      throw new InvoiceCorrectionRefused(
        `الصافي ${formatRiyalsDisplay(next.subtotalMinor)} + الضريبة ${formatRiyalsDisplay(next.vatMinor)}${parts} `
        + `لا يساوي المبلغ المستحق ${formatRiyalsDisplay(next.totalMinor)}. راجع الأرقام في الورقة.`, 400);
    }
  } else if (typed) {
    throw new InvoiceCorrectionRefused("الخصم والرسوم بعد الضريبة يُحسبان على الصافي والضريبة، فاكتبهما معهما.", 400);
  }

  const [supplier] = supplierId
    ? await tx.select({ id: suppliers.id, nameAr: suppliers.nameAr, issuesInvoices: suppliers.issuesInvoices, contractOnFile: suppliers.contractOnFile })
      .from(suppliers).where(eq(suppliers.id, supplierId)).limit(1)
    : [];
  if (supplierId && !supplier) throw new InvoiceCorrectionRefused("المورّد غير موجود. حدّث الصفحة", 400);

  const periodMonth = filingMonthFor(date, row.periodMonth);
  /* الشهر المقفل لا يُكتب فيه من أيّ باب — ولا تُنقَل إليه فاتورةٌ ولا منه */
  await assertMonthsOpen(tx, [row.periodMonth, periodMonth]);

  /* سدادٌ لا يومَ له إلّا يومُ الورقة ولا مورّدَ إلّا مورّدُها يتبعها — قبل أن يُحسب سدادَ غيره فيُفكّ */
  const followed = await followInvoice(tx, { invoiceId: row.id, from: row.invoiceDate, to: date, periodMonth, supplierId });

  /* ── سدادُ المورّد السابق يُفكّ عنها ── */
  let released: { paymentId: string; amountMinor: number }[] = [];
  if (supplierChanged) {
    released = (await tx
      .select({ paymentId: paymentAllocations.paymentId, amountMinor: paymentAllocations.amountMinor })
      .from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(and(
        eq(paymentAllocations.invoiceId, row.id),
        sql`${payments.supplierId} is distinct from ${supplierId}`,
      )));
    if (released.length > 0) {
      await tx.delete(paymentAllocations).where(and(
        eq(paymentAllocations.invoiceId, row.id),
        inArray(paymentAllocations.paymentId, released.map((r) => r.paymentId)),
      ));
      for (const r of new Set(released.map((x) => x.paymentId))) await refreshPaymentStatus(tx, r);
    }
  }

  const [{ allocated }] = (await tx.execute<{ allocated: number }>(sql`
    select coalesce(sum(amount_minor), 0)::int as allocated from payment_allocations where invoice_id = ${row.id}
  `)).rows;
  if (next.totalMinor < Number(allocated)) {
    throw new InvoiceCorrectionRefused(
      `خُصّص على هذه الفاتورة ${formatRiyalsDisplay(Number(allocated))}، فلا يصح أن يقل إجماليها عنه. تراجع عن التخصيص أولاً.`,
    );
  }

  const review = reviewConfirmed(
    {
      documentKind: row.documentKind ?? "TAX_INVOICE",
      supplierId,
      invoiceNumber: next.invoiceNumber,
      invoiceDate: isoDay(date),
      subtotalMinor: next.subtotalMinor,
      vatMinor: next.vatMinor,
      totalMinor: next.totalMinor,
      discountMinor,
      chargesMinor,
      sellerVat: next.sellerVat,
      buyerVat: next.buyerVat,
    },
    {
      companyVat: companyConfig.vatNumber,
      supplierIssuesInvoices: supplier?.issuesInvoices,
      supplierContractOnFile: supplier?.contractOnFile,
    },
  );

  try {
    await tx.update(invoices).set({
      ...next,
      discountMinor,
      chargesMinor,
      invoiceNumber: next.invoiceNumber,
      totalMinor: next.totalMinor,
      invoiceDate: date,
      periodMonth,
      supplierId,
      taxStatus: review.taxStatus,
      inputVatStatus: review.inputVatStatus,
    }).where(eq(invoices.id, row.id));
  } catch (e) {
    if ((e as { code?: string }).code === "23505") {
      throw new InvoiceCorrectionRefused(`لهذا المورّد فاتورة مسجّلة بالرقم ${next.invoiceNumber}. افتحها وقارن قبل أن تسجّلها مرة أخرى.`);
    }
    throw e;
  }

  /* البنودُ والمستندُ وأصنافُ المورّد تتبع الفاتورة */
  await tx.update(invoiceLines).set({ invoiceDate: date, supplierId }).where(eq(invoiceLines.invoiceId, row.id));
  if (supplierChanged) {
    await tx.update(documents).set({ supplierId }).where(eq(documents.id, row.documentId));
    await buildSupplierProducts(tx, row.id);
  }

  /*
    شهرُ المستند يتبع شهرَ فاتورته: نادك قُرئت «٠٣-١٢» ١٢ مارس، فصُحّح تاريخُ الفاتورة وبقي
    المستندُ في مارس — في قائمة المستندات والبحث وإقفال الشهر (أربعةُ مستندات، ديسمبر ٢٠٢٦).
  */
  await tx.update(documents).set({ periodMonth }).where(eq(documents.id, row.documentId));

  const totalRose = next.totalMinor > (row.totalMinor ?? 0);
  if (supplierId && (supplierChanged || totalRose)) {
    await applySupplierCredit(tx, supplierId, { forwardDays: SETTLEMENT_FORWARD_DAYS });
  }
  if (supplierChanged && row.supplierId && released.length > 0) {
    await applySupplierCredit(tx, row.supplierId, { forwardDays: SETTLEMENT_FORWARD_DAYS });
  }

  await recordAudit({
    actorId,
    action: "INVOICE_FIELDS_CORRECTED",
    entityType: "invoice",
    entityId: row.id,
    before: {
      ...{ invoiceNumber: row.invoiceNumber, sellerVat: row.sellerVat, buyerVat: row.buyerVat },
      ...{ subtotalMinor: row.subtotalMinor, vatMinor: row.vatMinor, totalMinor: row.totalMinor },
      invoiceDate: isoDay(row.invoiceDate), periodMonth: row.periodMonth, supplierId: row.supplierId,
    },
    after: {
      ...next, invoiceDate: isoDay(date), periodMonth, supplierId,
      taxStatus: review.taxStatus, inputVatStatus: review.inputVatStatus,
      ...(released.length > 0 ? { "فكّ عنها سداد المورّد السابق": released } : {}),
      ...(followed.length > 0 ? { "تبعها سدادها": followed } : {}),
    },
  }, tx);

  return { review, releasedMinor: released.reduce((s, r) => s + r.amountMinor, 0), supplierName: supplier?.nameAr ?? null };
}

/* ───────────────────────── كمّيّةُ البند ───────────────────────── */

/**
 * تصحيحُ كمّيّة بندٍ قرأها النموذج خطأً — كوهي روستري (١٩ أكتوبر ٢٠٢٦): «٥ كيلو»
 * قُرئت «١ × ٧٢٥»، فحسب «المشترى والمباع» كيلو واحداً وقال تتبّعُ الأسعار إنّ الكيلو ٧٢٥.
 *
 * **مجموعُ البند لا يتغيّر** — هو ما دُفع، وعليه صافي الفاتورة وضريبتُها وسدادُها.
 * والكمّيّةُ تأتي نصّاً (`parseLineQuantity`)، وسعرُ الوحدة يُشتقّ هنا لا من المتصفّح:
 * المجموعُ ÷ الكمّيّة، أو سعرُ القائمة المحفوظ إن بقي يفسّر خصماً بالكمّيّة الجديدة.
 * والفراغُ «غير معروفة» لا واحد.
 */
export async function correctInvoiceLine(
  tx: Tx,
  input: { lineId: string; quantity: string | null },
  actorId: string,
) {
  const [line] = await tx
    .select({
      id: invoiceLines.id, invoiceId: invoiceLines.invoiceId, description: invoiceLines.description,
      qty: invoiceLines.qty, unitPriceMinor: invoiceLines.unitPriceMinor, lineTotalMinor: invoiceLines.lineTotalMinor,
      listUnitPriceMinor: invoiceLines.listUnitPriceMinor, discountMinor: invoiceLines.discountMinor,
      pricingBasis: invoiceLines.pricingBasis, periodMonth: invoices.periodMonth,
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .where(eq(invoiceLines.id, input.lineId))
    .for("update", { of: invoiceLines })
    .limit(1);
  if (!line) throw new InvoiceCorrectionRefused("لا بند بهذا المعرّف. حدّث الصفحة", 404);

  const typed = input.quantity?.trim() ?? "";
  const qtyText = typed === "" ? null : parseLineQuantity(typed);
  if (typed !== "" && qtyText === null) {
    throw new InvoiceCorrectionRefused("الكمية غير مفهومة. اكتبها رقماً أكبر من صفر، مثل 5 أو 2.5", 400);
  }
  await assertMonthsOpen(tx, [line.periodMonth]);

  const total = line.lineTotalMinor;
  const next = qtyText === null
    /* بلا كمّيّةٍ لا يُعرف سعرُ الوحدة — فلا يدخل تتبّعَ الأسعار (كما في `replaceLines`) */
    ? { qty: null, unitPriceMinor: total, listUnitPriceMinor: null, discountMinor: 0, pricingBasis: "QTY_UNREAD" }
    : (() => {
      const quantity = Number(qtyText);
      const derived = Math.round(total / quantity);
      /* سعرُ القائمة يبقى إن فسّر خصماً بالكمّيّة الجديدة؛ وإلّا فالسعرُ ما دُفع */
      const withList = line.listUnitPriceMinor !== null
        ? resolveLinePricing({ quantity, unitPriceMinor: line.listUnitPriceMinor, lineTotalMinor: total })
        : null;
      const p = withList && (withList.basis === "CONSISTENT" || withList.basis === "DISCOUNTED") && withList.netTotalMinor === total
        ? withList
        : resolveLinePricing({ quantity, unitPriceMinor: derived, lineTotalMinor: total })!;
      return {
        qty: qtyText, unitPriceMinor: p.effectiveUnitMinor, listUnitPriceMinor: p.listUnitMinor,
        discountMinor: p.discountMinor, pricingBasis: p.basis,
      };
    })();

  const before = {
    qty: line.qty, unitPriceMinor: line.unitPriceMinor, listUnitPriceMinor: line.listUnitPriceMinor,
    discountMinor: line.discountMinor, pricingBasis: line.pricingBasis,
  };
  const unchanged = (before.qty === null ? null : Number(before.qty)) === (next.qty === null ? null : Number(next.qty))
    && before.unitPriceMinor === next.unitPriceMinor;
  if (unchanged) return { changed: false as const, ...next, lineTotalMinor: total };

  await tx.update(invoiceLines).set(next).where(eq(invoiceLines.id, line.id));
  await recordAudit({
    actorId,
    action: "INVOICE_LINE_CORRECTED",
    entityType: "invoice",
    entityId: line.invoiceId,
    before: { بند: line.description, lineId: line.id, ...before, lineTotalMinor: total },
    after: { بند: line.description, lineId: line.id, ...next, lineTotalMinor: total },
  }, tx);
  return { changed: true as const, ...next, lineTotalMinor: total };
}

/**
 * تصحيحُ بنود فاتورةٍ معاً — الكمّيّةُ **والمجموع**. نادك (٣ ديسمبر ٢٠٢٦): «١٤ × ٩٫١٠ = ١٢٧٫٤٠»
 * و«١ × ٩٫١٠» قُرئا «٦ × ٩٫١٠ = ٥٤٫٦٠» كلٌّ منهما — والمجموعُ خطأٌ أيضاً، فتصحيحُ الكمّيّة وحدها
 * (`correctInvoiceLine`) كان يجعل الحبّة ٣٫٩٠.
 *
 * **رأسُ الفاتورة لا يتغيّر هنا** (صافيها وضريبتها وسدادُها) — البنودُ تفصيلٌ له. فالحارس: مجموعُ
 * البنود بعد التصحيح **لا يبتعد** عن صافي الفاتورة (أو إجماليّها) أكثرَ ممّا كان، إلّا بريال.
 * وتُرسل البنودُ معاً لهذا: بنداً بنداً يبتعد المجموعُ في الخطوة الأولى ويقترب في الثانية.
 * والمبالغُ نصّاً تُقرأ هنا، وسعرُ الوحدة يُشتقّ هنا لا من المتصفّح.
 */
export async function correctInvoiceLines(
  tx: Tx,
  input: { invoiceId: string; lines: { lineId: string; quantity: string | null; total: string }[] },
  actorId: string,
) {
  const [inv] = await tx
    .select({ id: invoices.id, periodMonth: invoices.periodMonth, subtotalMinor: invoices.subtotalMinor, totalMinor: invoices.totalMinor })
    .from(invoices)
    .where(eq(invoices.id, input.invoiceId))
    .for("update")
    .limit(1);
  if (!inv) throw new InvoiceCorrectionRefused("لا فاتورة بهذا المعرّف. حدّث الصفحة", 404);
  await assertMonthsOpen(tx, [inv.periodMonth]);

  const current = await tx
    .select({
      id: invoiceLines.id, description: invoiceLines.description, qty: invoiceLines.qty,
      unitPriceMinor: invoiceLines.unitPriceMinor, lineTotalMinor: invoiceLines.lineTotalMinor,
      listUnitPriceMinor: invoiceLines.listUnitPriceMinor, discountMinor: invoiceLines.discountMinor,
      pricingBasis: invoiceLines.pricingBasis,
    })
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, inv.id))
    .for("update");
  const byId = new Map(current.map((l) => [l.id, l]));

  const edits = input.lines.map((e) => {
    const line = byId.get(e.lineId);
    if (!line) throw new InvoiceCorrectionRefused("بندٌ ليس في هذه الفاتورة. حدّث الصفحة", 404);
    const total = parseRiyals(e.total);
    if (total === null || total <= 0) {
      throw new InvoiceCorrectionRefused(`مجموع «${line.description}» غير مفهوم. اكتبه بالريال قبل الضريبة، مثل 127.40`, 400);
    }
    const typed = e.quantity?.trim() ?? "";
    const qtyText = typed === "" ? null : parseLineQuantity(typed);
    if (typed !== "" && qtyText === null) {
      throw new InvoiceCorrectionRefused(`كمية «${line.description}» غير مفهومة. اكتبها رقماً أكبر من صفر`, 400);
    }
    return { line, total, qtyText };
  });
  if (new Set(edits.map((e) => e.line.id)).size !== edits.length) {
    throw new InvoiceCorrectionRefused("البند مكرّرٌ في الطلب", 400);
  }

  /*
    المجموعُ قبلُ وبعدُ، وبُعدُه عن الصافي — البنودُ تُقيَّد قبل الضريبة (`replaceLines`). والإجماليُّ
    حين لا صافي فقط: «أيّهما أقرب» مرّر بندَ نادك الأوّلَ وحده (١٨٢ أقربُ إلى ١٥٦٫٩٨ من ١٠٩٫٢٠).
  */
  const after = new Map(edits.map((e) => [e.line.id, e.total]));
  const sumBefore = current.reduce((s, l) => s + l.lineTotalMinor, 0);
  const sumAfter = current.reduce((s, l) => s + (after.get(l.id) ?? l.lineTotalMinor), 0);
  const head = inv.subtotalMinor ?? inv.totalMinor;
  if (head === null) {
    throw new InvoiceCorrectionRefused("لا صافي ولا إجماليّ للفاتورة يُقاس به مجموع البنود. صحّح رأس الفاتورة أوّلاً", 409);
  }
  const gap = (sum: number) => Math.abs(sum - head);
  if (gap(sumAfter) > Math.max(gap(sumBefore), TOTAL_ROUNDING_TOLERANCE_MINOR)) {
    throw new InvoiceCorrectionRefused(
      `مجموع البنود سيصير ${formatRiyalsDisplay(sumAfter)} و${inv.subtotalMinor !== null ? "صافي" : "إجماليّ"} الفاتورة ${formatRiyalsDisplay(head)} — `
      + `يبتعد عنه أكثر ممّا كان (${formatRiyalsDisplay(sumBefore)}). راجع المبالغ كما على الورقة`,
      409,
    );
  }

  let changed = 0;
  for (const { line, total, qtyText } of edits) {
    const next = qtyText === null
      ? { qty: null, unitPriceMinor: total, listUnitPriceMinor: null, discountMinor: 0, pricingBasis: "QTY_UNREAD", lineTotalMinor: total }
      : (() => {
        const p = resolveLinePricing({ quantity: Number(qtyText), unitPriceMinor: Math.round(total / Number(qtyText)), lineTotalMinor: total })!;
        return {
          qty: qtyText, unitPriceMinor: p.effectiveUnitMinor, listUnitPriceMinor: p.listUnitMinor,
          discountMinor: p.discountMinor, pricingBasis: p.basis, lineTotalMinor: total,
        };
      })();
    const sameQty = (line.qty === null ? null : Number(line.qty)) === (next.qty === null ? null : Number(next.qty));
    if (sameQty && line.lineTotalMinor === total) continue;

    await tx.update(invoiceLines).set(next).where(eq(invoiceLines.id, line.id));
    const before = {
      qty: line.qty, unitPriceMinor: line.unitPriceMinor, listUnitPriceMinor: line.listUnitPriceMinor,
      discountMinor: line.discountMinor, pricingBasis: line.pricingBasis, lineTotalMinor: line.lineTotalMinor,
    };
    await recordAudit({
      actorId,
      action: "INVOICE_LINE_CORRECTED",
      entityType: "invoice",
      entityId: inv.id,
      before: { بند: line.description, lineId: line.id, ...before },
      after: { بند: line.description, lineId: line.id, ...next },
    }, tx);
    changed++;
  }
  return { changed, sumBeforeMinor: sumBefore, sumAfterMinor: sumAfter };
}

/**
 * «ما هي هذه الفاتورة؟» — بضاعةٌ أو تجهيزٌ يبقى سنوات أو مصروفُ تشغيل: حكمُ إنسان يُكتب ويُتراجع عنه.
 *
 * كان كلُّ ما صافيه فوق ٣٬٠٠٠ يُوسَم أصلاً بالمبلغ وحده فيخرج من تكلفة المبيعات، ولا زرَّ يرفعه: أكوابُ
 * الكوب الذهبي وبنُّ الغربيّة واشتراكُ فودكس — نحو ٣٢٬٥٠٠ ريال خرجت من تكلفة مايو–سبتمبر (٢٤ نوفمبر ٢٠٢٦).
 * فالمبلغُ يقترح، وهذا يُقرّ. والشهرُ المقفل يُفتح أوّلاً — شهرُ الإقرار وشهرُ الوصول، فالنوعُ يغيّر ربحه.
 */
export async function setInvoiceKind(
  tx: Tx,
  input: { invoiceId: string; kind: InvoiceKind; reason: string | null },
  actorId: string,
): Promise<{ changed: boolean; previous: InvoiceKind }> {
  const [inv] = await tx.select({
    id: invoices.id, periodMonth: invoices.periodMonth, isFixedAsset: invoices.isFixedAsset, operatingKind: invoices.operatingKind,
    receivedOn: invoices.receivedOn, invoiceDate: invoices.invoiceDate,
  }).from(invoices).where(eq(invoices.id, input.invoiceId)).for("update");
  if (!inv) throw new InvoiceCorrectionRefused("الفاتورة غير موجودة. حدّث الصفحة.", 404);
  const previous = invoiceKindOf(inv);
  const changed = previous !== input.kind;
  /* «نعم، هي بضاعة» جوابٌ يُحفظ ولو لم يغيّر شيئاً: به يسكت سؤالُ «ما هذه الفاتورة؟» (`non-stock.service.ts`) */
  if (changed) {
    const arrived = inv.receivedOn ?? isoDay(inv.invoiceDate);
    await assertMonthsOpen(tx, [...new Set([inv.periodMonth, arrived.slice(0, 7)])]);
    await tx.update(invoices).set({ ...kindColumns(input.kind), updatedAt: new Date() }).where(eq(invoices.id, inv.id));
  }
  await recordAudit({
    actorId,
    action: "INVOICE_KIND_SET",
    entityType: "invoice",
    entityId: inv.id,
    before: { التصنيف: INVOICE_KIND_LABEL[previous] },
    after: { التصنيف: INVOICE_KIND_LABEL[input.kind], السبب: input.reason },
  }, tx);
  return { changed, previous };
}
