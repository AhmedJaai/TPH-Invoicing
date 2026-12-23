import { Fragment } from "react";
import { redirect } from "next/navigation";
import { ArrowRight, Info } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { Badge, Callout, DataTable, EmptyState, LinkButton, LinkTabs, NoAccess, Section, type Column } from "@/components/ui";
import { PeriodTabs, loadFinancePeriod } from "@/components/finance-period";
import { OPEX_SOURCE_LABEL, isOpexCategory, opexLabel } from "@/lib/finance/pnl";
import { formatRiyalsDisplay } from "@/lib/money";
import { formatDay, formatMonth, monthEndDay } from "@/lib/riyadh-time";
import { INVOICE, LINE, countNoun } from "@/lib/arabic";
import { formatShare } from "@/lib/finance/format";
import { loadPnl, loadPurchaseInvoices, visibleOpexRows, type ExpenseRowView, type PurchaseInvoiceRow, type StockCogsDetail } from "@/services/profit.service";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

const LINES = ["cogs", "purchases", "opex", "excluded"] as const;
type Line = (typeof LINES)[number];
const TITLE: Record<Line, string> = {
  cogs: "تكلفة المبيعات ومكوّناتها",
  purchases: "مشتريات الشهر فاتورةً فاتورة",
  opex: "المصروفات التشغيلية بالتفصيل",
  excluded: "ما استُبعد من المصروفات",
};

const invoiceColumns: Column<PurchaseInvoiceRow>[] = [
  { key: "supplier", header: "المورّد", primary: true, cell: (r) => r.supplierName, sortBy: (r) => r.supplierName },
  { key: "number", header: "الفاتورة", cell: (r) => <bdi dir="ltr">{r.invoiceNumber}</bdi> },
  { key: "day", header: "تاريخ الاستلام", cell: (r) => <bdi>{formatDay(r.day)}</bdi>, sortBy: (r) => r.day },
  { key: "net", header: "بدون ضريبة", numeric: true, cell: (r) => <><Money minor={r.netMinor} />{r.grossOnly && <span className="block text-[10px] font-bold text-warn">بإجماليها</span>}</>, sortBy: (r) => r.netMinor },
];

const opexColumns: Column<ExpenseRowView>[] = [
  { key: "label", header: "الوصف", primary: true, cell: (r) => r.label },
  { key: "category", header: "التصنيف", cell: (r) => opexLabel(r.category), sortBy: (r) => opexLabel(r.category) },
  { key: "source", header: "المصدر", cell: (r) => <Badge tone={r.source === "SPREAD" || r.source === "OFF_BOOK" ? "accent" : "muted"}>{OPEX_SOURCE_LABEL[r.source]}</Badge>, secondary: true },
  { key: "day", header: "التاريخ", cell: (r) => (r.occurredOn ? <bdi>{formatDay(r.occurredOn)}</bdi> : "—"), sortBy: (r) => r.occurredOn },
  { key: "amount", header: "المبلغ", numeric: true, cell: (r) => <Money minor={r.amountMinor} />, sortBy: (r) => r.amountMinor },
];

/**
 * الصفوفُ التي كوّنت رقماً في قائمة الدخل — كلُّ سطرٍ هناك ينتهي هنا، وكلُّ صفٍّ هنا
 * يفتح سجلَّه (الفاتورة، حركة البنك، الإقرار).
 */
export default async function FinanceRowsPage({ searchParams }: { searchParams: Promise<{ month?: string; line?: string; category?: string; sort?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance");
  if (!can(user.role, "amounts:view")) {
    return <PageShell user={user} title="تفصيل الرقم"><NoAccess what="تفصيل قائمة الدخل" /></PageShell>;
  }
  const q = await searchParams;
  /* بلا شهرٍ في الرابط: آخرُ شهرٍ انتهى — كان يُحوَّل إلى «الربح» فيضيع ما طُلب */
  const period = await loadFinancePeriod(q.month);
  const month = period.month;
  const line: Line = LINES.find((l) => l === q.line) ?? "opex";
  const category = q.category && isOpexCategory(q.category) ? q.category : null;
  const [view, invoices] = await Promise.all([loadPnl(month), loadPurchaseInvoices(`${month}-01`, monthEndDay(month))]);
  /* الرواتبُ سطراً واحداً لمن لا يملك `payroll:view` */
  const opexShown = visibleOpexRows(view.opexRows, user.role);
  const p = view.pnl;
  const back = <LinkButton href={`/finance?month=${month}`} variant="quiet" size="sm" icon={ArrowRight}><T s="قائمة دخل {0}" a={[formatMonth(month)]} /></LinkButton>;
  const purchasesTotal = invoices.reduce((s, r) => s + r.netMinor, 0);
  const excludedTotal = view.excludedRows.reduce((s, r) => s + r.amountMinor, 0);
  /* الشهرُ يتبدّل والسطرُ يبقى، والسطرُ يتبدّل والشهرُ يبقى — الرابطُ يحمل الاثنين */
  const keep = `&line=${line}${category ? `&category=${category}` : ""}`;
  const head = (
    <>
      <PeriodTabs base="/finance/rows" period={period} extra={keep} />
      <div className="no-print mt-3">
        <LinkTabs label="الرقم" items={[
          { href: `/finance/rows?month=${month}&line=cogs`, label: "تكلفة المبيعات", active: line === "cogs" },
          { href: `/finance/rows?month=${month}&line=purchases`, label: "المشتريات", count: invoices.length, active: line === "purchases" },
          { href: `/finance/rows?month=${month}&line=opex`, label: "المصروفات", count: opexShown.length, active: line === "opex" },
          { href: `/finance/rows?month=${month}&line=excluded`, label: "المستبعد", count: view.excludedRows.length, active: line === "excluded" },
        ]} />
      </div>
    </>
  );

  if (line === "opex" || line === "excluded") {
    const rows = line === "opex" ? opexShown.filter((r) => category === null || r.category === category) : [];
    const total = rows.reduce((s, r) => s + r.amountMinor, 0);
    const share = p.revenueMinor && p.revenueMinor > 0 ? formatShare(Math.round((total * 10_000) / p.revenueMinor)) : null;
    return (
      <PageShell user={user} width="wide" title={category ? `${opexLabel(category)} — ${formatMonth(month)}` : `${TITLE[line]} — ${formatMonth(month)}`} actions={back}
        intro={line === "opex" ? "كل بند دخل في مصروفات الشهر ومصدره. سداد المورّدين ليس هنا، لأنه محسوب بفواتيرهم." : "مبالغ دُفعت وليست مصروفات تشغيلية."}>
        {head}
        {line === "opex" ? (
          <>
            <Answer label={category ? opexLabel(category) : "المصروفات التشغيلية"} minor={total}
              sub={<T s="{0}{1}. سداد المورّدين ليس هنا، لأنه محسوب بفواتيرهم." a={[countNoun(rows.length, LINE), share ? ` · ${share} من الإيراد` : ""]} />} />
            {p.opexByCategory.length > 1 && (
              <div className="no-print mb-4">
                <LinkTabs label="التصنيف" items={[
                  { href: `/finance/rows?month=${month}&line=opex`, label: "الكل", active: category === null },
                  ...p.opexByCategory.map((o) => ({ href: `/finance/rows?month=${month}&line=opex&category=${o.category}`, label: `${o.label} · ${formatRiyalsDisplay(o.amountMinor)}`, active: category === o.category })),
                ]} />
              </div>
            )}
            <DataTable
              columns={opexColumns} rows={rows} keyOf={(r) => r.id} sort={q.sort ?? null}
              hrefOf={(r) => (r.source === "PAYROLL" ? `/payroll?month=${month}` : r.declarationId ? `/finance/inputs?month=${month}` : r.bankTransactionId ? `/bank/tx/${r.bankTransactionId}` : r.invoiceId ? `/purchases/invoices/${r.invoiceId}` : undefined)}
              searchOf={(r) => `${r.label} ${opexLabel(r.category)}`}
              empty={<EmptyState icon={Info} title="لا توجد مصروفات مسجّلة هنا." hint="ما لا يظهر في الكشف، كالراتب النقدي أو الإيجار من حساب شخصي، تضيفه من «ما لا يظهر في الكشف»." />}
            />
            <div className="mt-4"><LinkButton href={`/finance/inputs?month=${month}${category ? `&category=${category}` : ""}`} size="sm">أضف ما لا يظهر في الكشف</LinkButton></div>
          </>
        ) : (
          <>
          <Answer label="ما استُبعد من المصروفات" minor={excludedTotal} sub="مبالغ دُفعت وليست مصروفات تشغيلية: ضريبة تُخصم في الإقرار، أو مال محسوب في المشتريات، أو تجهيزات تبقى سنوات." />
          <DataTable
            columns={[
              { key: "label", header: "الوصف", primary: true, cell: (r) => r.label },
              { key: "reason", header: "سبب الاستبعاد", cell: (r) => r.reason },
              { key: "amount", header: "المبلغ", numeric: true, cell: (r) => <Money minor={r.amountMinor} /> },
            ]}
            rows={view.excludedRows} keyOf={(r) => r.id}
            empty={<EmptyState icon={Info} title="لا توجد مبالغ مستبعدة هذا الشهر." />}
          />
          </>
        )}
      </PageShell>
    );
  }

  const stock = view.stock;

  return (
    <PageShell user={user} width="wide" title={`${TITLE[line]} — ${formatMonth(month)}`} actions={back}
      intro={line === "cogs" ? "تكلفة المبيعات بالجرد = مشتريات الشهر + مخزون أول الشهر − مخزون آخره. وهذه مكوّناتها." : "الفواتير التي دخلت بضاعتها في هذا الشهر، بدون ضريبتها وبدون الأصول الثابتة."}>
      {head}
      {line === "cogs"
        ? <Answer label={p.cogsMethod === "STOCK" ? "تكلفة المبيعات بالجرد" : "تكلفة المبيعات (بالمشتريات، لا جرد)"} minor={p.cogsMinor}
            sub={p.revenueMinor && p.cogsMinor !== null ? <T s="{0} من الإيراد." a={[formatShare(Math.round((p.cogsMinor * 10_000) / p.revenueMinor))]} /> : undefined} />
        : <Answer label="مشتريات الشهر بلا ضريبة" minor={purchasesTotal} sub={countNoun(invoices.length, INVOICE)} />}
      {line === "cogs" && (
        stock ? (
          <>
            <Callout tone="info" icon={Info} title="المعادلة بالأرقام">
              <T s={stock.repricedMinor === undefined
                /* لقطةٌ جُمّدت حين كان الطرفان بسعر الشهر نفسِه */
                ? "مشتريات الشهر {0} + مخزون عُدّ في {1} {2} − مخزون عُدّ في {3} {4}{5} = {6}. يُقيَّم المخزون بآخر تكلفة معروفة لكل صنف في نهاية الشهر، وبسعر واحد للطرفين، فلا يتحول تغيّر السعر إلى تكلفة. وما فاته أحد الجردين يُقدَّر من آخر عدّ له، وما لا يُعدّ أصلاً (كالحلويات اليومية) يُحسب مستهلكاً عند شرائه."
                : "مشتريات الشهر {0} + مخزون عُدّ في {1} {2} − مخزون عُدّ في {3} {4}{5} = {6}. يُحسب مخزون أول الشهر بسعر آخر الشهر السابق، ومخزون آخره بآخر سعر معروف فيه. وما فاته أحد الجردين يُقدَّر من آخر عدّ له، وما لا يُعدّ أصلاً (كالحلويات اليومية) يُحسب مستهلكاً عند شرائه."} a={[<strong key="0"><Money minor={stock.purchasesMonthMinor} /></strong>, <bdi key="1">{formatDay(stock.openingDay)}</bdi>, <strong key="2"><Money minor={stock.openingValueMinor} /></strong>, <bdi key="3">{formatDay(stock.closingDay)}</bdi>, <strong key="4"><Money minor={stock.closingValueMinor} /></strong>, stock.adjustedDays > 0 && <Fragment key="5"><T s="، ثم عُدّلت الأيام ({0}) بين يوم العدّ ونهاية الشهر بما اشتُري وما يُفترض أنه صُرف فيها" a={[stock.adjustedDays]} /></Fragment>, <strong key="6"><Money minor={stock.minor} currency /></strong>]} /></Callout>
            <Section title="المخزون المعدود في البداية والنهاية" count={stock.items.length} hint="كل صنف عُدّ وله تكلفة معروفة. وما فاته أحد الجردين كُتب تحته من أي عدّ قُدّر.">
              <DataTable
                columns={[
                  { key: "name", header: "الصنف", primary: true, cell: (r) => <ShelfName row={r} /> },
                  { key: "open", header: "أول الشهر", numeric: true, cell: (r) => <Money minor={r.openingMinor} />, sortBy: (r) => r.openingMinor },
                  { key: "close", header: "آخر الشهر", numeric: true, cell: (r) => <Money minor={r.closingMinor} />, sortBy: (r) => r.closingMinor },
                  { key: "delta", header: "نقص المخزون (يرفع التكلفة)", numeric: true, cell: (r) => <Money minor={r.openingMinor - r.closingMinor} signed />, sortBy: (r) => r.openingMinor - r.closingMinor },
                ]}
                rows={stock.items} keyOf={(r) => r.productId} sort={q.sort ?? null}
                hrefOf={(r) => `/finance/stock/item?id=${r.productId}&month=${month}`}
              />
              {stock.suspectItems.length > 0 && (
                <p className="mt-3 text-xs text-warn"><T s="فيها عدّ لا يُصدَّق، قفز بأكثر من عشرين ضعفاً بلا شراء: {0}. استُبعد ذلك العدّ واعتُمد ما قبله. صحّحه في فودكس أو في الجرد." a={[stock.suspectItems.join("، ")]} /></p>
              )}
            </Section>
          </>
        ) : (
          <Callout tone="warn" icon={Info} title="لا توجد تكلفة بالجرد لهذا الشهر">
            <T s="{0}. لذلك تُعتمد مشتريات الشهر أدناه، وما بقي منها على الرف يُحسب كأنه بيع.{1}" a={[view.input.cogs.stockMissing ?? "لا يوجد جرد يفصل المخزون", <div key="1" className="mt-3"><LinkButton href="/inventory" size="sm">أدخل الجرد</LinkButton></div>]} /></Callout>
        )
      )}
      <Section title="فواتير الشهر" count={invoices.length} hint={line === "cogs" ? `مشتريات الشهر في المعادلة: مجموعها بدون ضريبة ${formatRiyalsDisplay(purchasesTotal)} ريال.` : undefined}>
        <DataTable
          columns={invoiceColumns} rows={invoices} keyOf={(r) => r.id} sort={q.sort ?? null}
          hrefOf={(r) => `/purchases/invoices/${r.id}`}
          searchOf={(r) => `${r.supplierName} ${r.invoiceNumber}`}
          empty={<EmptyState icon={Info} title="لا توجد فواتير دخلت بضاعتها في هذا الشهر." />}
        />
      </Section>
    </PageShell>
  );
}

/** اسمُ الصنف، وتحته من أين جاء طرفُه الذي فاته العدّ — تقديرٌ يُقال إنّه تقدير. */
function ShelfName({ row }: { row: StockCogsDetail["items"][number] }) {
  const notes = [
    row.openingBasis === "NOT_YET" ? "دخل المقهى بعد جرد أول الشهر" : null,
    row.closingBasis === "ARRIVED" ? "وصل حديثاً ولم يُجرد بعد، فحُسب كله على الرف" : null,
    row.closingBasis === "UNCOUNTED" ? "لم يُجرد منذ وصوله، فحُسب كأنه استُهلك" : null,
    row.openingBasis === "ROLLED" && row.openingCountDay ? `أوله مقدَّر من عدّ ${formatDay(row.openingCountDay)}` : null,
    row.closingBasis === "ROLLED" && row.closingCountDay ? `آخره مقدَّر من عدّ ${formatDay(row.closingCountDay)}` : null,
  ].filter((n): n is string => n !== null);
  return <span className="block">{row.name}{notes.length > 0 && <span className="block text-[10px] font-normal text-muted">{notes.join(" · ")}</span>}</span>;
}

/** جوابُ الصفحة: الرقمُ الذي فُتحت لأجله باسمه، فوق صفوفه — ومجهولُه «غير معروف». */
function Answer({ label, minor, sub }: { label: string; minor: number | null; sub?: React.ReactNode }) {
  return (
    <div className="mb-5 mt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-1 rounded-2xl border border-line bg-raised px-4 py-4 shadow-raised sm:px-5">
      <div className="min-w-0">
        <p className="text-xs font-bold text-muted">{label}</p>
        <p className="mt-1 text-[1.6rem] font-semibold leading-tight tracking-tight sm:text-[2rem]">
          {minor === null ? <span className="text-xl text-muted">غير معروف</span> : <Money minor={minor} currency />}
        </p>
      </div>
      {sub && <p className="min-w-0 max-w-md flex-1 basis-56 text-xs leading-relaxed text-muted sm:text-end">{sub}</p>}
    </div>
  );
}
