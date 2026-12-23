import { whatsappHref } from "@/lib/supplier-edit";
import { statementRequestMonth } from "@/lib/supplier-requests";
import Link from "next/link";
import { redirect } from "next/navigation";
import { asc, eq, sql } from "drizzle-orm";
import { MailQuestion, MessageCircle } from "lucide-react";
import { db } from "@/db";
import { invoices, suppliers } from "@/db/schema";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { StatementQuickCheck, StatementReconcile } from "@/components/statement-reconcile";
import { Callout, Monogram, NoAccess, buttonClass } from "@/components/ui";
import { INVOICE, SUPPLIER, countNoun, countNounGen } from "@/lib/arabic";
import { formatDay, formatMonth, todayInRiyadh } from "@/lib/riyadh-time";
import { buildStatementRequest } from "@/lib/supplier-requests";
import { loadMissingStatementSuppliers } from "@/services/supplier-followups.service";
import { lineHasSameDayInvoice, lineReversedBySupplier, loadMisnumberedLines, withoutMisnumbered } from "@/services/statement-reconcile.service";
import { loadStatementCredits } from "@/services/statement-credit.service";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";


/**
 * الكشوف — مقابلةُ كشف المورّد بفواتيرك، وهي وحدها تكشف الفاتورة التي
 * حمّلها عليك ولم تصلك.
 *
 * الترتيبُ بالعمل: ما أُرشف ولم يُطابَق أوّلاً، ثمّ كلُّ الكشوف في جدولٍ
 * يُبحث فيه. وبجانبها: فحصُ كشفٍ وصل الآن، ومن لم يصل كشفُه عن الشهر
 * المنقضي — بأسمائهم ورسالةِ طلبٍ جاهزة (كان لا يُرى إلّا بـ`?missing=1`،
 * والغائبُ لا يُرى في قائمة الواصل).
 */
export default async function StatementsPage({
  searchParams,
}: {
  searchParams: Promise<{ missing?: string; supplier?: string }>;
}) {
  const params = await searchParams;
  const user = await currentUser();
  if (!user) redirect("/login?from=/statements");
  if (!can(user.role, "amounts:view")) {
    return (
      <PageShell user={user} width="wide" title="الكشوف">
        <NoAccess />
      </PageShell>
    );
  }

  /* الشهر نفسه الذي يعدّ به التنبيه: المنقضي بتوقيت الرياض */
  const missingMonth = statementRequestMonth(todayInRiyadh());

  const [rows, missing, supplierRows, [monthInvoices], misnumbered] = await Promise.all([
    db.execute<{
      id: string; supplier_name: string | null; supplier_slug: string | null; ps: string; pe: string;
      closing: number | null; file_name: string | null; lines: number; invoice_lines: number; matched: number; missing: number; missing_minor: number;
    }>(sql`
      select st.id, s.name_ar as supplier_name, s.slug as supplier_slug,
             to_char(st.period_start, 'YYYY-MM-DD') as ps, to_char(st.period_end, 'YYYY-MM-DD') as pe,
             st.closing_balance_minor as closing, d.file_name,
             (select count(*)::int from statement_lines sl where sl.statement_id = st.id) as lines,
             /* مقامُ «طُوبق» أسطرُ الفواتير (المدينة) وحدها — سطرُ السداد ليس فاتورةً لم تُطابَق */
             (select count(*)::int from statement_lines sl where sl.statement_id = st.id and sl.debit_minor > 0) as invoice_lines,
             (select count(*)::int from statement_lines sl where sl.statement_id = st.id and sl.match_status = 'MATCHED' and sl.debit_minor > 0) as matched,
             /* سطور مدينة برقم لم يطابق: فواتير يذكرها الكشف ولا ملفّ لها — إلّا ما له عندنا فاتورةٌ
                باليوم والمبلغ نفسيهما (مرجعٌ مقروءٌ خطأً، بيكوف «000285لـ#»): ليس ناقصاً */
             (select count(*)::int from statement_lines sl where sl.statement_id = st.id and sl.match_status = 'UNMATCHED' and sl.debit_minor > 0 and sl.ref is not null and not ${lineHasSameDayInvoice("sl")} and not ${lineReversedBySupplier("sl")}) as missing,
             (select coalesce(sum(sl.debit_minor), 0)::bigint from statement_lines sl where sl.statement_id = st.id and sl.match_status = 'UNMATCHED' and sl.debit_minor > 0 and sl.ref is not null and not ${lineHasSameDayInvoice("sl")} and not ${lineReversedBySupplier("sl")}) as missing_minor
        from statements st
        left join suppliers s on s.id = st.supplier_id
        left join documents d on d.id = st.document_id
       /*
         «كشوفه» و«طابقها» في ملفّ المورّد تفتح كشوفه وحده (BTN-032) —
         فالمرشّح بالمعرّف المختصر، ويختار المورّد سلفاً في الفحص.
       */
       ${params.supplier ? sql`where s.slug = ${params.supplier}` : sql``}
       order by st.period_end desc
    `),
    loadMissingStatementSuppliers(missingMonth),
    db
      .select({ id: suppliers.id, nameAr: suppliers.nameAr, slug: suppliers.slug })
      .from(suppliers)
      .where(eq(suppliers.isActive, true))
      .orderBy(asc(suppliers.nameAr)),
    /* «وصلت كل الكشوف» عن شهرٍ بلا فاتورة صدقٌ منطقيّ وكذبٌ عمليّ — يُسأل أوّلاً أفيه فواتير */
    db.select({ n: sql<number>`count(*)::int` }).from(invoices).where(eq(invoices.periodMonth, missingMonth)),
    loadMisnumberedLines(),
  ]);
  const monthHasInvoices = Number(monthInvoices?.n ?? 0) > 0;
  /* إشعاراتُ كلّ كشفٍ مقابلَ ما قيّدناه — «دائنٌ في الكشف بلا إشعار مسجَّل» يُقيَّد من صفّه */
  const credits = await loadStatementCredits(rows.rows.map((r) => r.id));

  const focusSupplier = params.supplier ? supplierRows.find((r) => r.slug === params.supplier) ?? null : null;
  const focusMissing = params.missing === "1";

  const missingPanel = (
    <section
      id="missing"
      aria-labelledby="missing-title"
      className={`scroll-mt-28 overflow-hidden rounded-xl border bg-raised shadow-raised ${focusMissing && missing.length > 0 ? "border-warn/40" : "border-line"}`}
    >
      <header className="border-b border-line-soft px-4 py-3.5 sm:px-5">
        <h2 id="missing-title" className="flex items-center gap-2 text-sm font-bold">
          <MailQuestion className={`h-4 w-4 ${missing.length > 0 ? "text-warn" : monthHasInvoices ? "text-ok" : "text-muted"}`} strokeWidth={2} aria-hidden />
          {missing.length === 0 && !monthHasInvoices
            ? `لا فواتير في ${formatMonth(missingMonth)} تُطلب لها كشوف`
            : missing.length === 0
            ? `وصلت كل كشوف ${formatMonth(missingMonth)}`
            : `لم يصل كشف ${formatMonth(missingMonth)} من ${countNounGen(missing.length, SUPPLIER)}`}
        </h2>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          {missing.length === 0 && !monthHasInvoices
            ? "يُطلب كشف المورّد عن شهر فيه فواتير منه. ارفع فواتير الشهر أولاً."
            : missing.length === 0
            ? "وصل من كل مورّد له فواتير عندنا كشفٌ ينتهي في هذا الشهر."
            : "لهؤلاء المورّدين فواتير عندنا، ولم يصل منهم كشف ينتهي في هذا الشهر. اطلب منهم الكشف، ثم ارفعه وطابقه."}
        </p>
      </header>
      {missing.length > 0 && (
        <ul className="divide-y divide-line-soft">
          {missing.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
              <Monogram name={m.nameAr} />
              <span className="min-w-0 flex-1">
                <Link href={`/suppliers/${m.slug}`} className="block truncate text-[13px] font-bold hover:text-accent">{m.nameAr}</Link>
                <span className="block text-[11px] text-muted">
                  {countNoun(m.invoiceCount, INVOICE)}
                  {m.lastInvoiceDate && <> <T s=" · آخر فاتورة {0}" a={[formatDay(m.lastInvoiceDate)]} /></>}
                  {/* بلا رقمٍ محفوظ يفتح واتساب بلا مستلِم — يُقال ذلك قبل الضغط لا بعده */}
                  {!m.phoneE164 && <> · <Link href={`/suppliers/${m.slug}`} className="font-bold text-accent hover:underline">لا رقم واتساب محفوظ</Link></>}
                </span>
              </span>
              <a
                href={whatsappHref(m.phoneE164, buildStatementRequest(m.nameAr, missingMonth))}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`اطلب كشف ${m.nameAr} عبر واتساب`}
                title="اطلب الكشف (واتساب)"
                className={buttonClass("quiet", "sm")}
              >
                <T s="{0}اطلب الكشف" a={[<MessageCircle key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></a>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line-soft px-4 py-2.5 text-[11px] leading-relaxed text-muted sm:px-5">
        إن كان المورّد لا يصدر كشوفاً فسجّل ذلك في صفحته (قسم «بياناته») ولن يظهر هنا.
      </p>
    </section>
  );

  return (
    <PageShell
      user={user}
      width="wide"
      title="الكشوف"
      intro="قارن كشف المورّد بفواتيرك. هذه المقارنة وحدها تكشف الفاتورة التي سجّلها المورّد عليك ولم تصلك، لأنها ليست في أرشيفك أصلاً."
    >
      {params.supplier && (
        <Callout
          tone="info"
          className="mb-6"
          action={<Link href="/statements" className={buttonClass("secondary", "sm")}>كشوف كل المورّدين</Link>}
        >
          {focusSupplier
            ? <><T s="كشوف {0} فقط، وهو محدد مسبقاً في الفحص." a={[<strong key="0" className="text-ink">{focusSupplier.nameAr}</strong>]} /></>
            : <>لا يوجد مورّد نشط بهذا المعرّف.</>}
        </Callout>
      )}

      {/* بندُ الطابور يفتح `?missing=1`: الغائبون أوّلاً، لا في ذيل العمود الجانبيّ */}
      {focusMissing && !params.supplier && <div className="mb-8 max-w-2xl">{missingPanel}</div>}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-10 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <StatementReconcile
          canApprove={can(user.role, "payment:approve")}
          archived={withoutMisnumbered(rows.rows, misnumbered).map((r) => ({
            id: r.id,
            supplierName: r.supplier_name ?? "—",
            supplierSlug: r.supplier_slug,
            periodStart: r.ps,
            periodEnd: r.pe,
            fileName: r.file_name ?? "",
            closingBalanceMinor: r.closing === null ? null : Number(r.closing),
            lineCount: Number(r.lines),
            invoiceLineCount: Number(r.invoice_lines),
            matchedCount: Number(r.matched),
            missingCount: Number(r.missing) + r.wrongCount,
            missingMinor: Number(r.missing_minor) + r.wrongMinor,
            credits: (() => {
              const c = credits.get(r.id)?.result;
              return {
                matched: c?.matched.length ?? 0,
                suggested: c?.suggested.length ?? 0,
                unrecorded: (c?.unrecorded ?? []).flatMap((l) => (l.id ? [{ lineId: l.id, date: l.day, ref: l.ref ?? l.description, amountMinor: l.amountMinor }] : [])),
                notInStatement: c?.notInStatement.length ?? 0,
              };
            })(),
          }))}
        />
        <aside className="min-w-0 space-y-6">
          <StatementQuickCheck
            suppliers={supplierRows.map(({ id, nameAr }) => ({ id, nameAr }))}
            initialSupplierId={focusSupplier?.id}
          />
          {!params.supplier && !focusMissing && missingPanel}
        </aside>
      </div>
    </PageShell>
  );
}
