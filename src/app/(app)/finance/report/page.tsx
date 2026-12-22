import { Fragment } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, FileSpreadsheet, ReceiptText, Wallet } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { PrintButton } from "@/components/print-button";
import { MaybeMoney } from "@/components/finance-bits";
import { ProfitAnswer } from "@/components/finance-answer";
import { PeriodTabs, loadFinancePeriod, pnlLineHref } from "@/components/finance-period";
import { Badge, Card, DataTable, EmptyState, LinkButton, NoAccess, Section, type Column } from "@/components/ui";
import { OPEX_SOURCE_LABEL, opexLabel, type OpexCategory } from "@/lib/finance/pnl";
import { formatShare } from "@/lib/finance/format";
import { formatDay, formatMoment, formatMonth, monthEndDay } from "@/lib/riyadh-time";
import { INVOICE, PRODUCT, countNoun } from "@/lib/arabic";
import { loadPnl, loadPurchaseInvoices, visibleOpexRows, type PurchaseInvoiceRow } from "@/services/profit.service";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

interface OpexLine { key: string; label: string; day: string | null; category: string; source: string; amountMinor: number; href?: string; group: boolean }

const opexColumns: Column<OpexLine>[] = [
  { key: "label", header: "الوصف", primary: true, cell: (r) => <bdi dir="auto">{r.label}</bdi> },
  { key: "category", header: "التصنيف", cell: (r) => r.category, sortBy: (r) => r.category },
  { key: "source", header: "المصدر", secondary: true, cell: (r) => <Badge tone="muted">{r.source}</Badge> },
  { key: "day", header: "التاريخ", meta: true, cell: (r) => (r.day ? <bdi>{formatDay(r.day)}</bdi> : r.group ? "مجموع الشهر" : "—"), sortBy: (r) => r.day },
  { key: "amount", header: "المبلغ", numeric: true, cell: (r) => <Money minor={r.amountMinor} />, sortBy: (r) => r.amountMinor },
];

const invoiceColumns: Column<PurchaseInvoiceRow>[] = [
  { key: "supplier", header: "المورّد", primary: true, cell: (r) => <bdi dir="auto">{r.supplierName}</bdi>, sortBy: (r) => r.supplierName },
  { key: "number", header: "الفاتورة", cell: (r) => <bdi dir="ltr">{r.invoiceNumber}</bdi> },
  { key: "day", header: "تاريخ الاستلام", meta: true, cell: (r) => <bdi>{formatDay(r.day)}</bdi>, sortBy: (r) => r.day },
  { key: "net", header: "بدون ضريبة", numeric: true, cell: (r) => <><Money minor={r.netMinor} />{r.grossOnly && <span className="block text-[10px] font-bold text-warn">بإجماليها</span>}</>, sortBy: (r) => r.netMinor },
];

/**
 * تقريرُ الشهر للمحاسب — «ما رقمُ هذا الشهر، وما الذي كوّنه؟» في ورقةٍ تُطبَع أو تُحفَظ PDF.
 * الجوابُ أوّلاً (الربحُ باسمه وما ينقصه)، ثمّ قائمةُ الدخل وكلُّ سطرٍ فيها يفتح صفوفه، ثمّ
 * الصفوف نفسُها. الأرقامُ من `loadPnl` وحدها. ودفاترُ الشهر في «حزمة المحاسب» بملفّ Excel.
 */
export default async function FinanceReportPage({ searchParams }: { searchParams: Promise<{ month?: string; sort?: string; isort?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/report");
  if (!can(user.role, "amounts:view")) {
    return <PageShell user={user} title="تقرير الشهر"><NoAccess what="تقرير الشهر" /></PageShell>;
  }
  const q = await searchParams;
  const period = await loadFinancePeriod(q.month);
  const month = period.month;
  const [view, invoices] = await Promise.all([loadPnl(month), loadPurchaseInvoices(`${month}-01`, monthEndDay(month))]);
  /* الرواتبُ سطراً واحداً لمن لا يملك `payroll:view` */
  const opexShown = visibleOpexRows(view.opexRows, user.role);
  const p = view.pnl;
  const c = view.input.cogs;
  const purchasesTotal = invoices.reduce((s, r) => s + r.netMinor, 0);

  /* رسومُ الشبكة والبنك مئاتُ حركاتٍ صغيرة — سطرٌ واحد بمجموعها يفتح صفوفه */
  const fees = new Set<OpexCategory>(["POS_FEE", "BANK_FEE"]);
  const opexLines: OpexLine[] = [
    ...opexShown.filter((r) => !fees.has(r.category)).map((r) => ({
      key: r.id, label: r.label, day: r.occurredOn, category: opexLabel(r.category), source: OPEX_SOURCE_LABEL[r.source], amountMinor: r.amountMinor, group: false,
      href: r.declarationId ? `/finance/inputs?month=${month}` : r.bankTransactionId ? `/bank/tx/${r.bankTransactionId}` : r.invoiceId ? `/purchases/invoices/${r.invoiceId}` : undefined,
    })),
    ...p.opexByCategory.filter((o) => fees.has(o.category)).map((o) => ({
      key: o.category, label: `${o.label} (مجموع حركاتها الصغيرة)`, day: null, category: o.label, source: OPEX_SOURCE_LABEL.BANK, amountMinor: o.amountMinor, group: true,
      href: `/finance/rows?month=${month}&line=opex&category=${o.category}`,
    })),
  ];

  const status = view.frozenAt
    ? `شهر مقفل، والتقرير مجمَّد ${formatMoment(new Date(view.frozenAt))}.`
    : view.closed ? "شهر مقفل، ولم يُجمَّد تقريره بعد." : view.input.open ? "شهر لم ينتهِ، وأرقامه حتى آخر يوم مقروء." : "شهر مفتوح، وتتغيّر أرقامه بما يُسجَّل فيه.";

  return (
    <PageShell
      user={user}
      width="wide"
      title={`تقرير ${formatMonth(month)}`}
      eyebrow="مؤسسة ذا بوبليك هاوس · الرقم الضريبي 310007971600003"
      intro={status}
      actions={
        <span className="no-print flex max-w-full flex-wrap items-center gap-2">
          <LinkButton href={`/finance?month=${month}`} variant="quiet" size="sm" icon={ArrowRight}>الربح</LinkButton>
          <LinkButton href={`/close/pack?month=${month}`} variant="secondary" icon={FileSpreadsheet}>حزمة المحاسب (Excel)</LinkButton>
          <PrintButton />
        </span>
      }
    >
      <PeriodTabs base="/finance/report" period={period} />

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <div className="space-y-4">
          <ProfitAnswer pnl={p} month={month} />
          <div className="grid grid-cols-2 gap-3">
            <Card href={pnlLineHref("revenue", month) ?? undefined}>
              <p className="text-[11px] font-bold text-muted">الإيراد بلا ضريبة</p>
              <p className="mt-1 text-base font-semibold"><MaybeMoney minor={p.revenueMinor} /></p>
            </Card>
            <Card href={pnlLineHref("gross", month) ?? undefined}>
              <p className="text-[11px] font-bold text-muted">مجمل الربح</p>
              <p className="mt-1 text-base font-semibold"><MaybeMoney minor={p.grossProfitMinor} /></p>
              <p className="mt-1 text-[11px] text-muted"><T s="هامش {0}" a={[formatShare(p.grossMarginBp)]} /></p>
            </Card>
          </div>
        </div>

        <section aria-label="قائمة الدخل">
          <h2 className="sr-only">قائمة الدخل</h2>
          <Card padded={false}>
            <ul className="divide-y divide-line-soft">
              {p.lines.map((l) => {
                const href = pnlLineHref(l.id, month);
                const strong = l.kind === "total";
                return (
                  <li key={l.id} className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-2.5 ${l.id === "profit" ? "bg-sunken/60" : ""} ${l.kind === "memo" ? "text-ink-soft" : ""}`}>
                    <span className={`min-w-0 flex-1 basis-48 text-[13px] ${strong ? "font-bold" : l.kind === "sub" ? "ps-4 text-[12px] text-ink-soft" : l.kind === "memo" ? "text-[12px]" : ""}`}>
                      {href ? <Link href={href} className="hover:underline">{l.label}</Link> : l.label}
                      {l.note && <span className="block text-[11px] font-normal text-muted">{l.note}</span>}
                    </span>
                    <span className={`text-sm ${strong ? "font-bold" : ""}`}>
                      {l.amountMinor === null ? <span className="text-[12px] font-bold text-ink-soft">غير معروف</span>
                        : <Money minor={l.negative ? -l.amountMinor : l.amountMinor} signed={l.id === "profit" || l.id === "gross"} />}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
          <p className="mt-2 text-[11px] text-ink-soft">
            <T s="هامش مجمل الربح {0} · هامش «{1}» {2}. كل سطر يفتح الصفوف التي كوّنته." a={[formatShare(p.grossMarginBp), p.profitLabel, formatShare(p.netMarginBp)]} /></p>
        </section>
      </div>

      <Section title="ما يشمله هذا الرقم وما ينقصه">
        <ul className="list-disc space-y-1.5 ps-5 text-[13px] leading-relaxed text-ink-soft">
          <li><T s="الإيراد: ما دفعه الزبائن في فودكس (نقداً وبالبطاقة) بعد المرتجعات {0}، مطروحاً منه ضريبة المبيعات {1}. ومشروبات الموظفين («House Account») ليست إيراداً." a={[<MaybeMoney key="0" minor={view.revenue?.paidMinor ?? null} />, <MaybeMoney key="1" minor={view.revenue?.vatMinor ?? null} />]} /></li>
          <li>
            <T s="تكلفة المبيعات: {0}" a={[p.cogsMethod === "STOCK" && c.stock
              ? <Fragment key="0"><T s="بالجرد: مشتريات الشهر + مخزون عُدّ في {0} ({1}) − مخزون عُدّ في {2} ({3})، والمعدود {4}{5}، مقيَّماً بآخر تكلفة معروفة." a={[<bdi key="0">{formatDay(c.stock.openingDay)}</bdi>, <Money key="1" minor={c.stock.openingValueMinor} />, <bdi key="2">{formatDay(c.stock.closingDay)}</bdi>, <Money key="3" minor={c.stock.closingValueMinor} />, countNoun(c.stock.countedItems, PRODUCT), (c.stock.estimatedItems ?? 0) > 0 && <T key="5" s="، والمقدَّر من عدّ أسبق {0}" a={[countNoun(c.stock.estimatedItems!, PRODUCT)]} />]} /></Fragment>
              : <Fragment key="0"><T s="مشتريات الشهر ({0})، وهي ليست تكلفة ما بيع." a={[c.stockMissing ?? "لا يوجد جرد"]} /></Fragment>]} /></li>
          <li>المصروفات: ما سُجّل من كشف البنك بتصنيفه، وما أضافه المالك مما لا يظهر في الكشف. سداد المورّدين محسوب في المشتريات لا هنا، وضريبة الرسوم وسداد الهيئة ليسا مصروفاً.</li>
          {p.gaps.length === 0
            ? <li className="font-bold text-ink">لا ينقصه عنصر أساسي.</li>
            : p.gaps.map((g) => <li key={g.id} className="font-bold text-ink"><T s="ينقصه: {0}." a={[g.label]} /></li>)}
        </ul>
      </Section>

      {/* الورقةُ المطبوعة تحمل الصفوف كلَّها: الجدولُ الطويل يتمرّر داخل إطاره على الشاشة، وعلى الورق يمتدّ */}
      <div className="mt-10 print:**:max-h-none print:**:overflow-visible">
      <Section
        title="المصروفات التشغيلية"
        icon={Wallet}
        count={opexLines.length}
        hint="سداد المورّدين ليس هنا، لأنه محسوب بفواتيرهم. وكل صف يفتح حركته أو إضافته."
        action={<span className="text-sm"><T s="المجموع {0}" a={[<strong key="0"><Money minor={p.opexMinor} currency /></strong>]} /></span>}
      >
        <DataTable
          columns={opexColumns} rows={opexLines} keyOf={(r) => r.key} sort={q.sort ?? null}
          hrefOf={(r) => r.href}
          searchOf={(r) => `${r.label} ${r.category}`}
          empty={<EmptyState icon={Wallet} title="لا توجد مصروفات مسجّلة لهذا الشهر." hint="ما لا يظهر في الكشف، كالراتب النقدي أو الإيجار من حساب شخصي، يُضاف من «ما لا يظهر في الكشف»." action={<LinkButton href={`/finance/inputs?month=${month}`} size="sm">ما لا يظهر في الكشف</LinkButton>} />}
        />
      </Section>

      <Section
        title="مشتريات الشهر"
        icon={ReceiptText}
        count={invoices.length}
        hint={invoices.some((r) => r.grossOnly) ? "ما عليه «بإجماليها» لم يُقرأ صافيه ولا ضريبته، فدخل بإجماليه." : undefined}
        action={<span className="text-sm"><T s="{0} · بلا ضريبة {1}" a={[countNoun(invoices.length, INVOICE), <strong key="1"><Money minor={purchasesTotal} currency /></strong>]} /></span>}
      >
        <DataTable
          columns={invoiceColumns} rows={invoices} keyOf={(r) => r.id} sort={q.isort ?? null} sortParam="isort"
          hrefOf={(r) => `/purchases/invoices/${r.id}`}
          searchOf={(r) => `${r.supplierName} ${r.invoiceNumber}`}
          empty={<EmptyState icon={ReceiptText} title="لا توجد فواتير دخلت بضاعتها في هذا الشهر." />}
        />
      </Section>
      </div>
    </PageShell>
  );
}
