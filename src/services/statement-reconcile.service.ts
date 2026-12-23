/**
 * مطابقةُ كشف المورّد بفواتيرنا وحفظُ نتيجتها — موضعٌ واحد.
 *
 * كانت في مسار `statement-reconcile` وحده، فلم يكن لإصلاح أسطرٍ محفوظة (عمودُ الرصيد
 * الجاري قُرئ مديناً — أفال وأوراق الزيتون) طريقٌ إلّا قراءةٌ ثانية من الدرايف.
 * فالمسارُ والإصلاحُ يمرّان هنا: الفترةُ من الأسطر، ونافذةُ الفواتير، والمطابقة،
 * ثمّ الحفظ (الأسطر والفترة والرصيدان والتنبيهات) والسجلّ.
 */
import { and, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import { INVOICE, countNoun } from "@/lib/arabic";
import { ISSUE } from "@/lib/issue-codes";
import { db } from "@/db";
import { invoices, issues, statementLines, statements } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { HALALA_TOLERANCE_MINOR, TOTAL_ROUNDING_TOLERANCE_MINOR, formatRiyalsDisplay } from "@/lib/money";
import { amountAgrees, misnumberedMatches, reconcileStatement, refsNameInvoices, STATEMENT_DATE_WINDOW_DAYS, type OurInvoice, type StatementLineInput } from "@/lib/statement-match";
import type { Conn, Tx } from "./types";
import { MS_PER_DAY, isoDay } from "@/lib/riyadh-time";
import { explainGap, type GapCause } from "@/lib/statement-why";

/**
 * سطرُ الكشف (بالاسم المستعار `alias`) له عندنا فاتورةٌ من مورّده باليوم والمبلغ نفسيهما لم
 * يطابقها سطرٌ آخر من كشفه — فليس «بلا ملف» ولو لم يطابق مرجعُه (بيكوف: «000285لـ#» وهي
 * 00346). شرطٌ واحد لعدّاد صفحة الكشوف وتنبيه الكشف — والقيدُ يعيد الحساب بنفسه.
 */
export function lineHasSameDayInvoice(alias: string): SQL {
  const a = sql.raw(alias);
  return sql`exists (
    select 1 from invoices si
      join statements sst on sst.id = ${a}.statement_id
      join documents sd on sd.id = si.document_id
     where si.supplier_id = sst.supplier_id and sd.status <> 'REJECTED'
       and (si.invoice_date at time zone 'UTC')::date = (${a}.date at time zone 'UTC')::date
       and (abs(si.total_minor - ${a}.debit_minor) <= ${HALALA_TOLERANCE_MINOR}
            or abs(coalesce(si.subtotal_minor, -1000000000) - ${a}.debit_minor) <= ${HALALA_TOLERANCE_MINOR})
       and not exists (select 1 from statement_lines so where so.statement_id = ${a}.statement_id and so.matched_invoice_id = si.id))`;
}

/**
 * سطرُ دينٍ في الكشف عكسه المورّدُ نفسُه: إشعارٌ دائن («Reversal of …» · ‎RINV‎ · «إشعار دائن») في أيّ
 * كشفٍ له، بيومه وبمبلغه بالهللة. فاتورةٌ ألغاها المورّد ليست «فاتورةً بلا ملف» — كان كشفُ أغسطس لأفال
 * يقول «سجّلها من الكشف» عن ‎S00102‎ (١٬٩٩٨٫٧٠) التي عكسها ‎RINV/2026/00016‎ في اليوم نفسه، وقيدُها
 * (‎INV-2026-00080‎) أُلغي عمداً لأنّها دُفعت مرّتين — فتسجيلُها كان يعيد مالاً لا ندين به.
 * والعبارةُ هي عبارةُ `classifyCredit` (`lib/credit-notes.ts`) في الإشعار الصريح.
 */
export function lineReversedBySupplier(alias: string): SQL {
  const a = sql.raw(alias);
  return sql`exists (
    select 1 from statement_lines rv
      join statements rst on rst.id = rv.statement_id
      join statements ast on ast.id = ${a}.statement_id
     where rst.supplier_id = ast.supplier_id
       and rv.credit_minor > 0 and rv.credit_minor = ${a}.debit_minor
       and (rv.date at time zone 'UTC')::date = (${a}.date at time zone 'UTC')::date
       and (coalesce(rv.ref, '') || ' ' || coalesce(rv.description, '')) ~* ${REVERSAL_PATTERN})`;
}
/** الإشعارُ الصريح بعكس فاتورة — كما في `classifyCredit`. */
const REVERSAL_PATTERN = "reversal[[:space:]]+of|rinv[/[:space:]-]?[0-9]|credit[[:space:]]*note|[اإ]شعار[[:space:]]*دائن";

export interface ReconcileInput {
  statementId: string | null;
  supplierId: string;
  supplierName: string;
  documentId: string | null;
  lines: StatementLineInput[];
  /** `null` «لم يُقرأ» — لا صفر */
  openingMinor: number | null;
  closingMinor: number | null;
  actorId: string | null;
  /** يُحفظ أم يُعرض فقط (فحصٌ سريع بلا كشفٍ مؤرشف) */
  persist: boolean;
  /** سببٌ يُكتب في السجلّ مع النتيجة — للإصلاح */
  note?: string;
  /** داخل معاملةٍ قائمة (قيدُ الكشف حين يُرفع) — وإلّا معاملةٌ خاصّة */
  tx?: Tx;
}

export async function reconcileAndPersist(input: ReconcileInput) {
  const conn: Conn = input.tx ?? db;
  /*
   * الفترة تُؤخذ من سطور الكشف نفسها لا من حقل مسجَّل.
   *
   * درسٌ من أوّل مطابقة حقيقية: الترحيل استنتج فترة الكشف من تاريخ اسم الملف
   * فجعلها شهراً واحداً، وكشف أوراق الزيتون تراكميّ يغطّي أربعة أشهر. فقُوبلت
   * سطوره كلّها بفواتير شهر واحد، فظهرت ست وثلاثون فاتورة «ناقصة» وهي عندنا.
   * والكشف يغطّي ما تغطّيه سطوره، لا ما يقوله اسم ملفه.
   */
  const times = input.lines.map((l) => l.date.getTime());
  const start = new Date(Math.min(...times));
  const end = new Date(Math.max(...times));

  /*
   * نافذة الفواتير أوسع من مدى السطور بأسبوع من الطرفين.
   *
   * تاريخ المورّد للحركة ليس تاريخ فاتورتنا: رأينا سطراً بتاريخ ٢٣ أغسطس
   * يخصّ فاتورة عندنا بتاريخ ٢٦. فحصر النافذة في مدى السطور يُخفي الفاتورة
   * عن المطابقة، فتُعلَن «ناقصة» وهي عندنا — وإنذارٌ كاذب في هذا الموضع
   * يُفقد الميزة كلّها قيمتها.
   */
  const PAD_MS = STATEMENT_DATE_WINDOW_DAYS * MS_PER_DAY;
  const ours: OurInvoice[] = await conn
    .select({
      invoiceId: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      invoiceDate: invoices.invoiceDate,
      totalMinor: invoices.totalMinor,
      subtotalMinor: invoices.subtotalMinor,
      grossMinor: sql<number | null>`(select sum(l.line_total_minor)::int from invoice_lines l where l.invoice_id = ${invoices}.id)`,
    })
    .from(invoices)
    .where(and(
      eq(invoices.supplierId, input.supplierId),
      gte(invoices.invoiceDate, new Date(start.getTime() - PAD_MS)),
      lte(invoices.invoiceDate, new Date(end.getTime() + PAD_MS)),
    ));

  /*
    المجهولُ ليس صفراً — ولا هو مجموعَ الكشف: افتتاحيٌّ لم يُقرأ يُمرَّر غائباً،
    و`reconcileStatement` تُرجع «لم تُفحَص» لا «فُحصت فنجحت».
  */
  const inOtherStatements = new Set((await conn.execute<{ id: string }>(sql`
    select distinct sl.matched_invoice_id as id from statement_lines sl join statements st on st.id = sl.statement_id
     where st.supplier_id = ${input.supplierId} and sl.matched_invoice_id is not null
       ${input.statementId ? sql`and st.id <> ${input.statementId}` : sql``}`)).rows.map((r) => r.id));
  const result = reconcileStatement(input.lines, ours, {
    inOtherStatements,
    openingBalanceMinor: input.openingMinor ?? undefined,
    closingBalanceMinor: input.closingMinor ?? undefined,
    periodStart: start,
    periodEnd: end,
  });
  const periodLabel = `${isoDay(start)} إلى ${isoDay(end)}`;

  /*
    ── كشفُه مقابلَ دفترنا ──
    الفحوصُ السابقة تقابل سطراً بسطر، ولا تقول إنّ ما يطالبنا به المورّدُ غيرُ ما ندين له به.
    فغاناش: كشفُ أغسطس يقول ٥٬٤٣٢٫٦٠ ودفترُنا يقول «لنا عنده ٢٠٬٤٢٤» — ولم ينبّه شيء.
    والمقارنةُ يومَ آخر سطر: فواتيرُه حتى يومها ناقصَ سدادِنا قبلها (سدادُ اليوم نفسه بعد
    إصدار الكشف غالباً — أفال ٢٧ سبتمبر).
  */
  if (input.closingMinor !== null) {
    const matched = result.lines.flatMap((l) => (l.status === "MATCHED" && l.invoice ? [{ invoiceId: l.invoice.invoiceId, debitMinor: l.line.debitMinor }] : []));
    const creditOnEnd = input.lines.some((l) => l.creditMinor > 0 && l.date.getTime() === end.getTime());
    const gap = await ledgerGapFinding(conn, input.supplierId, end, input.closingMinor, matched, creditOnEnd);
    if (gap) result.findings.push(gap);
  }

  if (!input.persist || !input.statementId) return { result, ours, start, end, periodLabel };
  const statementId = input.statementId;

  // ── الحفظ: سطور الكشف ونتيجته وتنبيهاته ──
  const persist = async (tx: Tx) => {
    // تُعاد كتابة السطور كاملةً فتبقى إعادة المطابقة ممكنة بلا تكرار
    await tx.delete(statementLines).where(eq(statementLines.statementId, statementId));
    if (result.lines.length > 0) {
      await tx.insert(statementLines).values(result.lines.map((l) => ({
        statementId,
        date: l.line.date,
        ref: l.line.ref ?? null,
        description: l.line.description ?? null,
        debitMinor: l.line.debitMinor,
        creditMinor: l.line.creditMinor,
        matchedInvoiceId: l.invoice?.invoiceId ?? null,
        matchStatus:
          l.status === "MATCHED" ? "MATCHED" as const
          : l.status === "AMOUNT_MISMATCH" ? "DISPUTED" as const
          : l.status === "PAYMENT" ? "IGNORED" as const
          : "UNMATCHED" as const,
      })));
    }

    // الفترة المسجَّلة كانت مستنتَجة من اسم الملف؛ الآن نعرف ما تغطّيه سطوره
    await tx.update(statements).set({
      periodStart: start,
      periodEnd: end,
      /* العمودان يقبلان `null` منذ الهجرة ٠١٨ — فالمجهول يُحفَظ مجهولاً */
      openingBalanceMinor: input.openingMinor,
      closingBalanceMinor: input.closingMinor,
    }).where(eq(statements.id, statementId));

    /*
      التنبيهات تُستبدَل كما تُستبدَل الأسطر: كان «أعِد المطابقة» يُدرجها
      فوق السابقة، فتتضاعف في «يحتاج انتباهك» وفي موانع الإقفال مع كلّ ضغطة.
      والمحسومُ بيد إنسان يبقى — لا يُمحى قرارُه بإعادة حساب.
    */
    await tx.delete(issues).where(and(
      eq(issues.entityType, "statement"),
      eq(issues.entityId, statementId),
      eq(issues.status, "OPEN"),
    ));
    for (const f of result.findings) {
      await tx.insert(issues).values({
        code: f.code,
        severity: f.severity,
        entityType: "statement",
        entityId: statementId,
        message: f.message,
      });
    }

    await recordAudit({
      actorId: input.actorId,
      action: "STATEMENT_RECONCILED",
      entityType: "statement",
      entityId: statementId,
      after: {
        المورّد: input.supplierName,
        الفترة: periodLabel,
        سطور: input.lines.length,
        طوبقت: result.matchedCount,
        ناقصة_من_الأرشيف: result.missingFromArchive.length,
        فروق_مبالغ: result.amountMismatches.length,
        المستند: input.documentId,
        ...(input.note ? { السبب: input.note } : {}),
      },
    }, tx);
  };
  /*
    تنبيها «بلا ملف» و«ملتبس» بعد الحفظ من القاعدة (`refreshStatementFindings`) — لهذا الكشف ولكشوف
    المورّد الأخرى: إشعارٌ دائن في هذا الكشف قد يعكس سطراً في كشفٍ قبله.
  */
  const withRefresh = async (tx: Tx) => {
    await persist(tx);
    const all = await tx.select({ id: statements.id }).from(statements).where(eq(statements.supplierId, input.supplierId));
    for (const s of all) await refreshStatementFindings(tx, s.id);
  };
  if (input.tx) await withRefresh(input.tx);
  else await db.transaction(withRefresh);

  return { result, ours, start, end, periodLabel };
}

/*
  ── كشفُه مقابلَ دفترنا ──
  الفحوصُ السابقة تقابل سطراً بسطر، ولا تقول إنّ ما يطالبنا به المورّدُ غيرُ ما ندين له به.
  فغاناش: كشفُ أغسطس يقول ٥٬٤٣٢٫٦٠ ودفترُنا يقول «لنا عنده ٢٠٬٤٢٤» — ولم ينبّه شيء.
  والمقارنةُ يومَ آخر سطر: فواتيرُه حتى يومها ناقصَ سدادِنا قبلها (سدادُ اليوم نفسه بعد
  إصدار الكشف غالباً — أفال ٢٧ سبتمبر).
*/
/*
  وفاتورةٌ طابقت سطراً من الكشف تُحسب **بسطرها** أيّاً كان تاريخُها: أفال يذكر التسليمَ
  S00124 يوم ٢٣ أغسطس وفاتورتُه عندنا بتاريخ ٢٧، فكان الفحصُ بالتاريخ وحده يقول
  «ينقصنا ١٬٩٤٤٫٩٤» عن فاتورةٍ عندنا ومطابَقة. وفاتورةُ هنقري مان الجامعة تُحسب بأسطرها
  التي في هذا الكشف لا بمجموعها كلّه.
*/
async function ledgerGapFinding(
  conn: Conn, supplierId: string, end: Date, closingMinor: number,
  matched: readonly { invoiceId: string; debitMinor: number }[],
  /* الكشفُ نفسُه يذكر سداداً في آخر أيّامه (هنقري مان ٥ يونيو) — فسدادُ ذلك اليوم داخلٌ فيه */
  creditOnEnd: boolean,
) {
  const day = isoDay(end);
  const ids = [...new Set(matched.map((m) => m.invoiceId))];
  /*
    والمطابَقةُ تُحسب بقيمتها عندنا ما دام سطرُها يساويها بأيّ صيغة — لوريفا يكتب المبلغ
    قبل الضريبة، فكان «ينقصنا ٥٩٩٫١٢» عن كشفٍ يطابق دفترنا. والجامعةُ التي تطابق أسطراً
    لا تساويها (هنقري مان) تُحسب بأسطرها في هذا الكشف.
  */
  const values = ids.length === 0 ? [] : (await conn.execute<{ id: string; total: number; sub: number | null; gross: number | null }>(sql`
    select i.id, i.total_minor as total, i.subtotal_minor as sub,
           (select sum(l.line_total_minor)::int from invoice_lines l where l.invoice_id = i.id) as gross
      from invoices i where i.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`)).rows;
  const valueOf = new Map(values.map((v) => [v.id, v]));
  const onLines = ids.reduce((s, id) => {
    const lines = matched.filter((m) => m.invoiceId === id).reduce((x, m) => x + m.debitMinor, 0);
    const v = valueOf.get(id);
    const agrees = v && amountAgrees({ totalMinor: Number(v.total), subtotalMinor: v.sub === null ? null : Number(v.sub), grossMinor: v.gross === null ? null : Number(v.gross) }, lines);
    return s + (agrees ? Number(v.total) : lines);
  }, 0);
  const notMatched = ids.length > 0 ? sql`and i.id not in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})` : sql``;
  const [ledger] = (await conn.execute<{ owed: string | number }>(sql`
    select (
      (select coalesce(sum(i.total_minor), 0) from invoices i join documents d on d.id = i.document_id
        where i.supplier_id = ${supplierId} and i.invoice_date::date <= ${day}::date and d.status <> 'REJECTED' ${notMatched})
      - (select coalesce(sum(p.amount_minor - p.fee_minor), 0) from payments p
        where p.supplier_id = ${supplierId} and p.status not in ('VOID', 'REVERSED')
          and ${creditOnEnd ? sql`p.paid_at::date <= ${day}::date` : sql`p.paid_at::date < ${day}::date`})
    )::bigint as owed`)).rows;
  const owed = Number(ledger?.owed ?? 0) + onLines;
  const gap = owed - closingMinor;
  if (Math.abs(gap) <= TOTAL_ROUNDING_TOLERANCE_MINOR) return null;
  return {
    owedMinor: owed,
    gapMinor: gap,
    code: ISSUE.STATEMENT_LEDGER_GAP,
    severity: "WARN" as const,
    message: `بحسب كشفه نحن مدينون له بـ${formatRiyalsDisplay(closingMinor)} يوم ${day}، وبحسب سجلاتنا ${owed >= 0 ? `المبلغ ${formatRiyalsDisplay(owed)}` : `لنا عنده ${formatRiyalsDisplay(-owed)}`}. `
      + (gap < 0 ? `سجلاتنا تنقص ${formatRiyalsDisplay(-gap)}: ربما فواتير في كشفه لم تُسجَّل، أو سداد سُجّل ولم يحدث فعلاً` : `سجلاتنا تزيد ${formatRiyalsDisplay(gap)}: ربما سداد لم يُسجَّل، أو فاتورة عندنا ليست في كشفه`),
  };
}

/**
 * تنبيهاتُ الكشف بعد أن تغيّر ما حوله — لا بعد قراءته وحدها.
 *
 * «قيّدها من الكشف» كان يقيّد فواتيرَه ويترك تنبيهَيه كما كُتبا قبلها: «ينقصنا ٥٬٢٢٥٫٦٠»
 * و«٨ فواتير لا ملفَّ لها» عن كشفٍ صار مطابِقاً لدفترنا (إصلاح ٣ أكتوبر). فيُعاد هنا
 * حسابُ الاثنين من القاعدة: ما بقي من أسطره بلا فاتورة، وما بين ختاميّه ودفترنا —
 * ويُحدَّث التنبيه أو يُحسَم. والمحسومُ بيد إنسانٍ لا يُمسّ.
 */
export async function refreshStatementFindings(tx: Tx, statementId: string): Promise<void> {
  const [st] = await tx.select({ supplierId: statements.supplierId, end: statements.periodEnd, closing: statements.closingBalanceMinor })
    .from(statements).where(eq(statements.id, statementId)).limit(1);
  if (!st) return;
  const open = (code: string) => and(eq(issues.entityType, "statement"), eq(issues.entityId, statementId), eq(issues.code, code), eq(issues.status, "OPEN"));
  const put = async (code: string, finding: { severity: "WARN"; message: string } | null) => {
    const [cur] = await tx.select({ id: issues.id }).from(issues).where(open(code)).limit(1);
    if (!finding) {
      if (cur) await tx.update(issues).set({ status: "RESOLVED", resolvedAt: new Date() }).where(open(code));
    } else if (cur) {
      await tx.update(issues).set({ message: finding.message }).where(eq(issues.id, cur.id));
    } else {
      await tx.insert(issues).values({ code, severity: finding.severity, entityType: "statement", entityId: statementId, message: finding.message });
    }
  };

  const [left] = (await tx.execute<{ n: number; total: number }>(sql`
    select count(*)::int as n, coalesce(sum(sl.debit_minor), 0)::bigint as total
      from statement_lines sl
     where sl.statement_id = ${statementId} and sl.match_status = 'UNMATCHED' and sl.debit_minor > 0
       and not ${lineHasSameDayInvoice("sl")} and not ${lineReversedBySupplier("sl")}
  `)).rows;
  await put(ISSUE.INVOICE_IN_STATEMENT_NOT_ARCHIVED, Number(left.n) === 0 ? null : {
    severity: "WARN",
    message: `${countNoun(Number(left.n), INVOICE)} في كشف المورّد بقيمة ${formatRiyalsDisplay(Number(left.total))} ريال، وليس لها ملف عندنا. اطلبها منه`,
  });
  /* وما استُثني من «بلا ملف» لأنّ له عندنا فاتورةً باليوم والمبلغ — يُقال ملتبساً حتى يُحسم */
  const [odd] = (await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from statement_lines sl
     where sl.statement_id = ${statementId} and sl.match_status = 'UNMATCHED' and sl.debit_minor > 0
       and ${lineHasSameDayInvoice("sl")} and not ${lineReversedBySupplier("sl")}`)).rows;
  await put(ISSUE.STATEMENT_LINE_AMBIGUOUS, Number(odd.n) === 0 ? null : {
    severity: "WARN",
    message: `${countNoun(Number(odd.n), INVOICE)} في الكشف مرجعها لا يطابق فاتورة، ولها عندنا فاتورة باليوم والمبلغ نفسيهما. ربما قُرئ المرجع خطأً، فقارنها بورقة الكشف ولا تقيّدها فاتورة جديدة`,
  });
  /* «يخالف مبلغها» من أسطره المتنازَع عليها — فاتورةٌ مصحَّحة أو مقروءةٌ من جديد تُسقطه */
  const [{ disputed }] = (await tx.execute<{ disputed: number }>(sql`
    select count(*)::int as disputed from statement_lines where statement_id = ${statementId} and match_status = 'DISPUTED'`)).rows;
  const amountOpen = and(open(ISSUE.STATEMENT_AMOUNT_MISMATCH), sql`${issues.message} like '%يخالف مبلغها%'`);
  if (Number(disputed) === 0) {
    await tx.update(issues).set({ status: "RESOLVED", resolvedAt: new Date() }).where(amountOpen);
  } else {
    await tx.update(issues).set({ message: `${countNoun(Number(disputed), INVOICE)} يخالف مبلغها في الكشف مبلغها عندنا` }).where(amountOpen);
  }
  if (st.closing !== null && st.end) {
    await put(ISSUE.STATEMENT_LEDGER_GAP, await storedLedgerGap(tx, statementId, st.supplierId, st.end, st.closing));
  }
}

/**
 * الفرقُ المحفوظ على كشوف المورّد يُعاد حسابُه بعد كلّ سدادٍ يُسجَّل أو يُلغى بيد — وكلَّ صباح (`supplierId` غائب)
 * لما تغيّر من بابٍ آخر. كان يبقى كما كُتب يوم الكشف: صُحّح حسابُ لوريفا وتنبيهُ «ينقصنا ٢٥٣٫٠٤» يمنع إقفالَ شهره.
 */
export async function refreshLedgerGaps(tx: Tx, supplierId?: string): Promise<number> {
  const rows = (await tx.execute<{ id: string }>(sql`
    select st.id from statements st
     where ${supplierId === undefined ? sql`true` : sql`st.supplier_id = ${supplierId}`}
       and (exists (select 1 from issues i where i.entity_type = 'statement' and i.entity_id = st.id
                      and i.code = ${ISSUE.STATEMENT_LEDGER_GAP} and i.status = 'OPEN')
            or st.id in (select distinct on (x.supplier_id) x.id from statements x
                          where x.closing_balance_minor is not null and x.period_end is not null order by x.supplier_id, x.period_end desc))`)).rows;
  for (const r of rows) await refreshStatementFindings(tx, r.id);
  return rows.length;
}

/**
 * أسطرُ كشفٍ كما حُفظت، وما طُوبق منها لفاتورةٍ رقمُها غيرُ رقمه يُقرأ «غير مطابَق» (`misnumberedMatches`).
 * بابٌ واحد للفرق مع الدفتر ولتفصيله — فلا يقول أحدُهما «ينقصنا» والآخرُ «كلُّه مطابَق».
 */
async function storedLines(conn: Conn, statementId: string) {
  const rows = await conn.select({
    id: statementLines.id, date: statementLines.date, ref: statementLines.ref, description: statementLines.description,
    debitMinor: statementLines.debitMinor, creditMinor: statementLines.creditMinor,
    status: statementLines.matchStatus, invoiceId: statementLines.matchedInvoiceId,
    invoiceNumber: invoices.invoiceNumber, invoiceDate: invoices.invoiceDate,
  }).from(statementLines).leftJoin(invoices, eq(invoices.id, statementLines.matchedInvoiceId))
    .where(eq(statementLines.statementId, statementId));
  const wrong = misnumberedMatches(rows.filter((r) => r.status === "MATCHED"));
  return rows.map((r) => ({ ...r, misnumbered: wrong.has(r), ...(wrong.has(r) ? { status: "UNMATCHED" as const, invoiceId: null } : {}) }));
}

/**
 * سطرٌ مطابَقٌ قد يكون لفاتورةٍ أخرى: يومُه غيرُ يومها ورقمُها ليس في مرجعه. ترشيحٌ في القاعدة، والحكمُ
 * في `misnumberedMatches` — فلا يُقرأ كلُّ كشفٍ سطراً سطراً في كلّ صفحة.
 */
function maybeMisnumbered(alias: string): SQL {
  const a = sql.raw(alias);
  const plain = (x: SQL) => sql`regexp_replace(upper(${x}), '[^A-Z0-9]', '', 'g')`;
  return sql`(${a}.match_status = 'MATCHED' and exists (
    select 1 from invoices mi where mi.id = ${a}.matched_invoice_id
       and (mi.invoice_date at time zone 'UTC')::date <> (${a}.date at time zone 'UTC')::date
       and position(${plain(sql`mi.invoice_number`)} in ${plain(sql`coalesce(${a}.ref, ${a}.description, '')`)}) = 0))`;
}

/** أسطرٌ طابقها النظامُ لفاتورةٍ رقمُها غيرُ رقمها — لمورّدٍ أو للجميع. */
export async function loadMisnumberedLines(conn: Conn = db, supplierId?: string): Promise<{ id: string; statementId: string; debitMinor: number }[]> {
  const { rows } = await conn.execute<{ id: string }>(sql`
    select distinct st.id from statements st join statement_lines sl on sl.statement_id = st.id
     where ${maybeMisnumbered("sl")} ${supplierId ? sql`and st.supplier_id = ${supplierId}` : sql``}`);
  const each = await Promise.all(rows.map(async (r) => (await storedLines(conn, r.id)).filter((l) => l.misnumbered).map((l) => ({ id: l.id, statementId: r.id, debitMinor: l.debitMinor }))));
  return each.flat();
}

/** عدّاداتُ قوائم الكشوف بعد ردّ تلك الأسطر إلى «ليس عندنا». */
export function withoutMisnumbered<T extends { id: string; matched: number }>(rows: readonly T[], wrong: readonly { statementId: string; debitMinor: number }[]): (T & { wrongCount: number; wrongMinor: number })[] {
  return rows.map((r) => {
    const mine = wrong.filter((w) => w.statementId === r.id);
    return { ...r, matched: Number(r.matched) - mine.length, wrongCount: mine.length, wrongMinor: mine.reduce((sum, w) => sum + w.debitMinor, 0) };
  });
}

/**
 * يفكّ ما طُوبق لغير فاتورته من كشوف المورّد — حين تصل منه فاتورة، فلا يبقى سطرُها محجوزاً لغيرها.
 * التنبيهاتُ تُعاد بعده، والتغييرُ في السجلّ بما كان.
 */
export async function releaseMisnumberedLines(tx: Tx, supplierId: string): Promise<number> {
  const wrong = await loadMisnumberedLines(tx, supplierId);
  for (const l of wrong) {
    const [before] = await tx.select({ ref: statementLines.ref, invoiceId: statementLines.matchedInvoiceId }).from(statementLines).where(eq(statementLines.id, l.id));
    await tx.update(statementLines).set({ matchedInvoiceId: null, matchStatus: "UNMATCHED" }).where(eq(statementLines.id, l.id));
    await recordAudit({
      actorId: null, action: "STATEMENT_LINE_RELEASED", entityType: "statement", entityId: l.statementId,
      before: { السطر: before?.ref ?? l.id, الفاتورة: before?.invoiceId ?? null }, after: { السبب: "رقم الفاتورة غير الرقم المكتوب في الكشف" },
    }, tx);
  }
  for (const id of new Set(wrong.map((l) => l.statementId))) await refreshStatementFindings(tx, id);
  return wrong.length;
}

async function storedLedgerGap(conn: Conn, statementId: string, supplierId: string, end: Date, closingMinor: number) {
  const rows = await storedLines(conn, statementId);
  return ledgerGapFinding(conn, supplierId, end, closingMinor,
    rows.flatMap((m) => (m.status === "MATCHED" && m.invoiceId ? [{ invoiceId: m.invoiceId, debitMinor: m.debitMinor }] : [])),
    rows.some((m) => m.creditMinor > 0 && isoDay(m.date) === isoDay(end)));
}

export interface SupplierLedgerGap {
  supplierName: string;
  slug: string;
  day: string;
  theirsMinor: number;
  oursMinor: number;
  gapMinor: number;
  /** القيدُ الواحد الذي يساوي الفرق (`lib/statement-why.ts`) — أو لا شيء يساويه وحده */
  cause: GapCause | null;
}

/** ما يُسأل عنه لتفسير فرق كشف: دفعاتُنا وفواتيرُنا إلى يومه، بما ذكرته كشوفُ المورّد منها. */
async function causeOfGap(conn: Conn, supplierId: string, endDay: string, gapMinor: number): Promise<GapCause | null> {
  if (gapMinor < 0) {
    const paid = (await conn.execute<{ id: string; d: string; amount: number; method: string; bank: boolean; on: { invoiceId: string; invoiceNumber: string }[] | null }>(sql`
      select p.id, to_char(p.paid_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as d, p.amount_minor as amount, p.method::text as method,
             exists (select 1 from bank_transactions b where b.matched_payment_id = p.id) as bank,
             (select json_agg(json_build_object('invoiceId', i.id, 'invoiceNumber', i.invoice_number))
                from payment_allocations a join invoices i on i.id = a.invoice_id where a.payment_id = p.id) as on
        from payments p
       where p.supplier_id = ${supplierId} and p.status not in ('VOID', 'REVERSED') and p.paid_at::date <= ${endDay}::date
         and p.amount_minor between ${-gapMinor - TOTAL_ROUNDING_TOLERANCE_MINOR} and ${-gapMinor + TOTAL_ROUNDING_TOLERANCE_MINOR}`)).rows;
    return explainGap(gapMinor, paid.map((p) => ({ paymentId: p.id, day: p.d, amountMinor: Number(p.amount), method: p.method, inBank: p.bank, invoices: p.on ?? [] })), []);
  }
  return explainGap(gapMinor, [], await invoicesAgainstStatements(conn, supplierId, endDay));
}

/** فواتيرُ المورّد في ستّين يوماً إلى يوم الكشف: أذكرها كشفٌ من كشوفه؟ وما عليها من إشعارٍ دائن. */
export async function invoicesAgainstStatements(conn: Conn, supplierId: string, endDay: string) {
  return (await conn.execute<{ id: string; num: string; d: string; total: number; credited: string | number; listed: boolean }>(sql`
    select i.id, i.invoice_number as num, i.invoice_date::date::text as d, i.total_minor as total,
           (select coalesce(sum(a.amount_minor), 0) from payment_allocations a join payments p on p.id = a.payment_id
             where a.invoice_id = i.id and p.method = 'CREDIT_NOTE' and p.status not in ('VOID', 'REVERSED')) as credited,
           exists (select 1 from statement_lines sl join statements st on st.id = sl.statement_id
                    where st.supplier_id = ${supplierId} and sl.matched_invoice_id = i.id) as listed
      from invoices i join documents d on d.id = i.document_id
     where i.supplier_id = ${supplierId} and d.status <> 'REJECTED'
       and i.invoice_date::date between ${endDay}::date - 60 and ${endDay}::date`)).rows
    .map((i) => ({ invoiceId: i.id, invoiceNumber: i.num, day: i.d, totalMinor: Number(i.total), creditedMinor: Number(i.credited), inStatement: i.listed }));
}

/**
 * كلُّ مورّدٍ مقابلَ آخر كشفه — لـ«يحتاج قرارك».
 *
 * كان الفرقُ يُكتب تنبيهاً على الكشف ولا يبلغ الصفحةَ التي يُسأل منها «ماذا أفعل اليوم؟»:
 * غاناش ينقصه ٦٤٨٫٦٠ (فواتيرُ ٢٩–٣١ يوليو) ولا يراه إلّا من فتح صفحة الكشوف. فيُحسب هنا
 * لآخر كشفٍ لكلّ مورّد — بالقاعدة نفسها التي تكتب التنبيه — وما قبله نسخَه آخرُه.
 */
export async function latestStatementGaps(conn: Conn = db): Promise<SupplierLedgerGap[]> {
  const latest = (await conn.execute<{ id: string; supplier_id: string; name_ar: string; slug: string; pe: string; cb: number }>(sql`
    select distinct on (st.supplier_id) st.id, st.supplier_id, s.name_ar, s.slug, st.period_end as pe, st.closing_balance_minor as cb
      from statements st join suppliers s on s.id = st.supplier_id
     where st.closing_balance_minor is not null and st.period_end is not null
       and exists (select 1 from statement_lines sl where sl.statement_id = st.id)
     order by st.supplier_id, st.period_end desc`)).rows;
  /* كشوفُ المورّدين مستقلّةٌ بعضُها عن بعض — معاً لا واحداً بعد واحد (كانت رحلاتٍ متتابعة لكلّ مورّد في كلّ صفحة) */
  const found = await Promise.all(latest.map(async (l) => {
    const end = new Date(l.pe);
    const f = await storedLedgerGap(conn, l.id, l.supplier_id, end, Number(l.cb));
    return f ? [{
      supplierName: l.name_ar, slug: l.slug, day: isoDay(end), theirsMinor: Number(l.cb), oursMinor: f.owedMinor, gapMinor: f.gapMinor,
      cause: await causeOfGap(conn, l.supplier_id, isoDay(end), f.gapMinor),
    }] : [];
  }));
  const out: SupplierLedgerGap[] = found.flat();
  return out.sort((a, b) => Math.abs(b.gapMinor) - Math.abs(a.gapMinor));
}

export interface StatementDiscrepancies {
  statementId: string;
  periodEnd: string;
  /** في كشفه وليست عندنا — اطلبها منه */
  missing: { ref: string | null; day: string; amountMinor: number; unclear: boolean }[];
  /** مرجعُه لا يطابق ولنا أكثرُ من فاتورةٍ باليوم والمبلغ — ليس ناقصاً، يُقارَن بالورقة */
  ambiguous: { ref: string | null; day: string; amountMinor: number; candidates: { invoiceId: string; invoiceNumber: string }[] }[];
  /** الرقمُ نفسُه والمبلغُ غيرُه — كشفُه مقابل فاتورتنا */
  priceDiffs: { ref: string | null; day: string; theirsMinor: number; oursMinor: number; invoiceId: string; invoiceNumber: string }[];
  /** عندنا في مدّته وليست في كشفه — فاتورةٌ لم يحسبها، أو ليست منه */
  notInStatement: { invoiceId: string; invoiceNumber: string; day: string; amountMinor: number }[];
  /** القيدُ الواحد الذي يساوي الفرقَ كلَّه — وحين تطابق الأسطرُ كلُّها فهو السببُ الذي لا تقوله */
  cause: GapCause | null;
}

/**
 * ما يفسّر الفرقَ بين آخر كشفٍ للمورّد ودفترنا — سطراً سطراً، لا رقماً واحداً.
 *
 * كانت صفحةُ المورّد تقول «الفرق ٩٠» وحده (أوراق الزيتون، سبتمبر ٢٠٢٦)، والجوابُ في
 * الأسطر: فاتورةٌ في كشفه ليست عندنا (260410 · ١٤٠) وثلاثٌ بسعرٍ غير سعره (−٥٠).
 *
 * ويُحسب حيّاً بالنواة نفسها (`reconcileStatement`) على فواتير اليوم — فالفاتورةُ التي
 * وصلت بعد الكشف تُرى، والكشفُ الذي لم يُطابَق حين قُيِّد لا يقول «كلُّه ناقص». وما
 * طابقه إنسانٌ أو القيدُ من الكشف (الفاتورةُ الجامعة) يبقى كما حُفظ.
 */
export async function latestStatementDiscrepancies(supplierId: string, conn: Conn = db): Promise<StatementDiscrepancies | null> {
  const [st] = (await conn.execute<{ id: string; ps: string; pe: string; cb: number | null }>(sql`
    select st.id, st.period_start::date::text as ps, st.period_end::date::text as pe, st.closing_balance_minor as cb
      from statements st
     where st.supplier_id = ${supplierId} and st.period_end is not null
       and exists (select 1 from statement_lines sl where sl.statement_id = st.id)
     order by st.period_end desc limit 1`)).rows;
  if (!st) return null;

  const stored = await storedLines(conn, st.id);

  const from = new Date(`${st.ps}T00:00:00Z`);
  const to = new Date(`${st.pe}T00:00:00Z`);
  const PAD_MS = STATEMENT_DATE_WINDOW_DAYS * MS_PER_DAY;
  const ours = (await conn.execute<{ id: string; num: string; d: string; total: number; sub: number | null; gross: number | null }>(sql`
    select i.id, i.invoice_number as num, i.invoice_date::date::text as d, i.total_minor as total, i.subtotal_minor as sub,
           (select sum(l.line_total_minor)::int from invoice_lines l where l.invoice_id = i.id) as gross
      from invoices i join documents d on d.id = i.document_id
     where i.supplier_id = ${supplierId} and d.status <> 'REJECTED'
       and i.invoice_date between ${new Date(from.getTime() - PAD_MS)} and ${new Date(to.getTime() + PAD_MS)}`)).rows
    .map((o) => ({ invoiceId: o.id, invoiceNumber: o.num, invoiceDate: new Date(`${o.d}T00:00:00Z`), totalMinor: Number(o.total), subtotalMinor: o.sub === null ? null : Number(o.sub), grossMinor: o.gross === null ? null : Number(o.gross) }));

  /*
    ما طابقه كشفٌ آخر من المورّد ورد هناك — كما في `reconcileStatementForImport`. كشفُ أفال
    لـ٢٥ أكتوبر يذكر المفتوحَ وحده من ١٢ أغسطس، فكانت ثماني فواتير مسدَّدةٍ واردةٍ في كشفَي
    أغسطس وسبتمبر تُقال «لم ترد في كشفه» (١٢٬٢٨٩٫٤٨).
  */
  const inOtherStatements = new Set((await conn.execute<{ id: string }>(sql`
    select distinct sl.matched_invoice_id as id from statement_lines sl join statements st on st.id = sl.statement_id
     where st.supplier_id = ${supplierId} and st.id <> ${st.id} and sl.matched_invoice_id is not null`)).rows.map((r) => r.id));

  const kept = stored.filter((l) => l.status === "MATCHED" && l.invoiceId);
  const keptIds = new Set(kept.map((l) => l.invoiceId!));
  const live = reconcileStatement(
    stored.filter((l) => !(l.status === "MATCHED" && l.invoiceId)).map((l) => ({ date: l.date, ref: l.ref, description: l.description, debitMinor: l.debitMinor, creditMinor: l.creditMinor })),
    ours.filter((o) => !keptIds.has(o.invoiceId)),
    /* الدليلُ أنّ المراجعَ أرقامُ فواتيرنا في الأسطر المطابَقة، وهي ليست بين ما يُسأل عنه هنا */
    { refsAreOurNumbers: refsNameInvoices(kept.map((l) => ({ ref: l.ref, description: l.description, invoiceNumber: l.invoiceNumber ?? "" }))) },
  );
  const byId = new Map(ours.map((o) => [o.invoiceId, o]));
  const day = (d: Date) => isoDay(d);

  /* الفاتورةُ الجامعة (هنقري مان) تطابق أسطراً — تُقابَل بمجموعها لا بكلّ سطر */
  const pairs = [
    ...kept.map((l) => ({ ref: l.ref, d: l.date, debit: l.debitMinor, inv: l.invoiceId! })),
    ...live.lines.filter((l) => l.invoice && l.line.debitMinor > 0).map((l) => ({ ref: l.line.ref ?? null, d: l.line.date, debit: l.line.debitMinor, inv: l.invoice!.invoiceId })),
  ];
  const groups = pairs.reduce((m, p) => m.set(p.inv, [...(m.get(p.inv) ?? []), p]), new Map<string, typeof pairs>());
  const claimed = new Set(groups.keys());
  const gap = st.cb === null ? null : await storedLedgerGap(conn, st.id, supplierId, to, Number(st.cb));

  return {
    statementId: st.id,
    periodEnd: st.pe,
    cause: gap ? await causeOfGap(conn, supplierId, st.pe, gap.gapMinor) : null,
    missing: live.missingFromArchive.map((l) => ({ ref: l.line.ref ?? null, day: day(l.line.date), amountMinor: l.line.debitMinor, unclear: Boolean(l.refFlag) })),
    ambiguous: live.ambiguous.map((l) => ({
      ref: l.line.ref ?? null, day: day(l.line.date), amountMinor: l.line.debitMinor,
      candidates: (l.candidates ?? []).map((c) => ({ invoiceId: c.invoiceId, invoiceNumber: c.invoiceNumber })),
    })),
    priceDiffs: [...groups.entries()].flatMap(([inv, g]) => {
      const o = byId.get(inv);
      const theirs = g.reduce((sum, p) => sum + p.debit, 0);
      /* بالضريبة أو قبلها — الكشفُ الذي يكتب الصافي ليس مخالفاً */
      if (!o || amountAgrees(o, theirs)) return [];
      return [{ ref: g.map((p) => p.ref).filter(Boolean).join("، ") || null, day: day(g[0].d), theirsMinor: theirs, oursMinor: o.totalMinor, invoiceId: inv, invoiceNumber: o.invoiceNumber }];
    }),
    /* في مدّته وحدها — النافذةُ الموسَّعة للمطابقة لا للدعوى — وما لم يرد في كشفٍ آخر له */
    notInStatement: ours
      .filter((o) => !claimed.has(o.invoiceId) && !inOtherStatements.has(o.invoiceId) && o.invoiceDate >= from && o.invoiceDate <= to)
      .map((o) => ({ invoiceId: o.invoiceId, invoiceNumber: o.invoiceNumber, day: day(o.invoiceDate), amountMinor: o.totalMinor })),
  };
}

export interface StatementMissingLine {
  supplierId: string;
  supplierName: string;
  slug: string;
  ref: string | null;
  day: string;
  amountMinor: number;
  /** مرجعُه لا يُقرأ — قد تكون عندنا برقمٍ آخر، فيُقال بحذر. */
  unclear: boolean;
}

/**
 * فواتيرُ في آخر كشفٍ لكلّ مورّد ليست في دفترنا — سطراً سطراً، بالنواة نفسها التي تعرضها
 * صفحةُ المورّد (`latestStatementDiscrepancies`).
 *
 * كان «يحتاج قرارك» يقارن الرصيدَ الختاميّ وحده: كشفُ لوريفا (١–٢٦ أكتوبر ٢٠٢٦) بلا رصيدٍ
 * مقروء فلم يُسأل عنه، وفيه فاتورةٌ ليست للمقهى (SI-0106 · ٤٩٧٫٩٨) لا تُرى إلّا بفتح صفحة
 * المورّد (أحمد: «لازم أدخل وأضغط عليه عشان تبان»). فالسطرُ نفسُه يبلغ التنبيهَ وقائمةَ المورّدين.
 */
export async function latestStatementMissing(conn: Conn = db): Promise<StatementMissingLine[]> {
  /*
    يُقرأ تفصيلُ من في آخر كشفه سطرٌ لم يُطابَق وحده: هذا يجري في كلّ صفحة (عددُ «يحتاج قرارك»
    في القشرة)، وقراءةُ كشوف المورّدين كلِّهم سطراً سطراً كانت عشراتِ الرحلات إلى القاعدة لكلّ صفحة.
  */
  const suppliersWithStatements = (await conn.execute<{ id: string; name_ar: string; slug: string }>(sql`
    select l.supplier_id as id, s.name_ar, s.slug
      from (select distinct on (st.supplier_id) st.supplier_id, st.id
              from statements st
             where st.period_end is not null and exists (select 1 from statement_lines sl where sl.statement_id = st.id)
             order by st.supplier_id, st.period_end desc) l
      join suppliers s on s.id = l.supplier_id
     where exists (select 1 from statement_lines sl where sl.statement_id = l.id and (sl.match_status = 'UNMATCHED' or ${maybeMisnumbered("sl")}))`)).rows;
  const out: StatementMissingLine[] = [];
  for (const s of suppliersWithStatements) {
    const d = await latestStatementDiscrepancies(s.id, conn);
    for (const m of d?.missing ?? []) {
      out.push({ supplierId: s.id, supplierName: s.name_ar, slug: s.slug, ref: m.ref, day: m.day, amountMinor: m.amountMinor, unclear: m.unclear });
    }
  }
  return out.sort((a, b) => b.amountMinor - a.amountMinor);
}
