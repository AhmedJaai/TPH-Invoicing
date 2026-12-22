import Link from "next/link";
import { isUntaxedInvoice, UNTAXED_HINT, UNTAXED_LABEL } from "@/lib/invoice-tax-display";
import { redirect } from "next/navigation";
import { and, asc, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { ArrowLeft, ArrowRight, Check, CircleCheck, FileText, Receipt, Scale, Search, Upload, Wallet, X } from "lucide-react";
import { db } from "@/db";
import { documents, invoices, suppliers } from "@/db/schema";
import { evaluateInvoice, missingPillars } from "@/lib/invoice-findings";
import { companyConfig } from "@/config/drive";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { MarkInvoicePaid } from "@/components/mark-invoice-paid";
import { FilterSelect } from "@/components/filter-select";
import { FilterDrawer } from "@/components/filter-drawer";
import { formatRiyals } from "@/lib/money";
import { Money } from "@/components/money";
import {
  Badge, DataTable, EmptyState, LinkButton, LinkTabs, Monogram, NoAccess, Stat, buttonClass,
} from "@/components/ui";
import {
  OVERDUE_DAYS, PAGE_SIZE, PAID_LABEL, SORT_LABEL, TAX_LABEL,
  describe as describeFilters, filterChips, linkTo, parseFilters, queryAmountMinor, type PaidFilter,
} from "@/lib/invoice-filter";
import { escapeLike, normalizeArabic } from "@/lib/search";
import { INVOICE, countNoun, countNounGen } from "@/lib/arabic";
import { SETTLED_TOLERANCE_MINOR } from "@/lib/supplier-balances";
import { formatDay, formatMonth } from "@/lib/riyadh-time";
import { invoiceHref } from "@/lib/invoice-profile";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

/**
 * قائمة الفواتير — ووجهة كل تنبيه يخصّها.
 *
 * كان التنبيه يقول «٦٥ فاتورة ينقصها ركن» ثمّ يرسل إلى صفحة عامّة يبحث
 * فيها المستخدم من جديد. فصار لكلّ حالٍ رابطُه (`tax` · `paid` · `month`
 * · `supplier` · `overdue` · `noLines`)، والتنبيهُ والإقفالُ يفتحانها بعينها.
 *
 * وهي نفسها شاشة المستحقّات: «ما عليّ» ليس نوعاً آخر من السجلات، بل
 * هذه القائمة مُرشَّحةً بما لم يُسدَّد. فالسدادُ ألسنةٌ فوق الجدول بأعدادها،
 * وما عداه قوائمُ منسدلة في سطرٍ واحد — كانت أربعةَ صفوفٍ من الشارات
 * تسبق أوّلَ فاتورة.
 */
export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/purchases/invoices");
  if (!can(user.role, "amounts:view")) {
    return (
      <PageShell user={user} width="wide" title="الفواتير">
        <NoAccess what="الفواتير" />
      </PageShell>
    );
  }

  const params = await searchParams;
  const f = parseFilters(params);
  /*
    `?fix=` كان يفتح لوحَ المعالجة فوق القائمة. وصار للفاتورة ملفُّها،
    والرابطُ القديم (تنبيهٌ محفوظ أو علامةُ متصفّح) يُوجَّه إليه.
  */
  const fixId = params.fix?.trim();
  if (fixId) redirect(invoiceHref(fixId, "tax"));

  /*
    `${invoices}.id` لا `${invoices.id}`: الثاني يُصيَّر عموداً مجرّداً في
    استعلامٍ على جدولٍ واحد فيُحلّ إلى `pa.id` ويصمت.
  */
  const allocated = sql<number>`coalesce((
    select sum(pa.amount_minor)::int from payment_allocations pa where pa.invoice_id = ${invoices}.id
  ), 0)`;
  const remaining = sql<number>`${invoices.totalMinor} - ${allocated}`;
  const lineCount = sql<number>`(
    select count(*)::int from invoice_lines l where l.invoice_id = ${invoices}.id
  )`;

  /* حالُ السداد — العتبة نفسها في كلّ شاشةٍ تقول «عليك»: ما بقي فوق هللة */
  const PAID_WHERE: Record<PaidFilter, SQL> = {
    /* قسمةٌ لا تتداخل: «عليها رصيد» = «غير مسدّدة» + «جزئياً»، و«مسدّدة» ما عداها.
       كان «جزئياً» يعدّ ما سُدّد إلّا هللاتٍ تحت العتبة فيظهر في «مسدّدة» أيضاً،
       و«غير مسدّدة» بلا عتبة فتساوي «عليها رصيد» عدداً وتخالفها معنىً */
    OPEN: sql`${remaining} > ${SETTLED_TOLERANCE_MINOR}`,
    UNPAID: sql`${allocated} = 0 and ${remaining} > ${SETTLED_TOLERANCE_MINOR}`,
    PARTIAL: sql`${allocated} > 0 and ${remaining} > ${SETTLED_TOLERANCE_MINOR}`,
    PAID: sql`${remaining} <= ${SETTLED_TOLERANCE_MINOR}`,
  };

  /* كلُّ ترشيحٍ عدا السداد — فأعدادُ ألسنة السداد تُحسَب تحت ما عداها */
  const others: SQL[] = [];
  if (f.month) others.push(eq(invoices.periodMonth, f.month));
  if (f.supplier) others.push(eq(suppliers.slug, f.supplier));
  if (f.tax) others.push(eq(invoices.taxStatus, f.tax));
  /* وفاتورةُ سطر الكشف (057) لا ملفَّ لها تُقرأ منه بنود — ليست «بلا بنود مقروءة» */
  if (f.noFile) others.push(sql`exists (select 1 from ${documents} where ${documents}.id = ${invoices}.document_id and ${documents}.origin = 'STATEMENT_LINE')`);
  if (f.noLines) others.push(sql`${lineCount} = 0 and not exists (select 1 from ${documents} where ${documents}.id = ${invoices}.document_id and ${documents}.origin is not null)`);
  if (f.withVat) others.push(sql`${invoices.vatMinor} > 0`);
  if (f.fixedAsset) others.push(sql`${invoices.isFixedAsset}`);
  /*
    ── البحثُ في كلّ الفواتير، لا في الصفحة المعروضة ──

    الاسمُ يُطبَّع كما يُطبَّع في المتصفّح (أ/إ/آ ← ا، ى ← ي، ة ← ه) فـ«الاحمدي»
    تجد «الأحمدي». والمبلغُ يُطابَق الإجماليَّ أو المتبقّي **بالضبط** بالهللات.
  */
  if (f.q) {
    const needle = `%${escapeLike(normalizeArabic(f.q).toLowerCase())}%`;
    const norm = (col: SQL) => sql`translate(lower(coalesce(${col}, '')), 'إأآٱىة', 'اااايه')`;
    const amount = queryAmountMinor(f.q);
    const any: SQL[] = [
      sql`${norm(sql`${suppliers.nameAr}`)} like ${needle}`,
      sql`${norm(sql`${suppliers.nameEn}`)} like ${needle}`,
      sql`lower(coalesce(${invoices.invoiceNumber}, '')) like ${`%${escapeLike(f.q.toLowerCase())}%`}`,
    ];
    if (amount !== null) {
      any.push(sql`${invoices.totalMinor} = ${amount}`);
      any.push(sql`${remaining} = ${amount}`);
    }
    others.push(or(...any)!);
  }
  if (f.overdue) {
    others.push(sql`${remaining} > 0`);
    others.push(sql`${invoices.invoiceDate} < now() - interval '${sql.raw(String(OVERDUE_DAYS))} days'`);
  }
  const clauses = f.paid ? [...others, PAID_WHERE[f.paid]] : others;
  const where = clauses.length ? and(...clauses) : undefined;
  const whereOthers = others.length ? and(...others) : undefined;

  const [rows, totals, buckets, months, supplierList] = await Promise.all([
    db
      .select({
        id: invoices.id,
        number: invoices.invoiceNumber,
        date: invoices.invoiceDate,
        month: invoices.periodMonth,
        total: invoices.totalMinor,
        taxStatus: invoices.taxStatus,
        supplier: suppliers.nameAr,
        supplierSlug: suppliers.slug,
        allocated,
        lineCount,
        /* لتسمية الركن الناقص بجانب «غير صالحة» — بالحكم نفسه الذي في صفحة الفاتورة */
        kind: documents.kind,
        sellerVat: invoices.sellerVat,
        buyerVat: invoices.buyerVat,
        subtotalMinor: invoices.subtotalMinor,
        vatMinor: invoices.vatMinor,
        discountMinor: invoices.discountMinor,
        chargesMinor: invoices.chargesMinor,
        issuesInvoices: suppliers.issuesInvoices,
        contractOnFile: suppliers.contractOnFile,
        supplierVat: suppliers.vatNumber,
      })
      .from(invoices)
      .leftJoin(suppliers, eq(invoices.supplierId, suppliers.id))
      .leftJoin(documents, eq(documents.id, invoices.documentId))
      .where(where)
      .orderBy(...(f.sort === "oldest"
        ? [asc(invoices.invoiceDate), asc(invoices.id)]
        : f.sort === "amount"
          ? [desc(invoices.totalMinor), desc(invoices.invoiceDate)]
          : f.sort === "remaining"
            ? [desc(remaining), desc(invoices.invoiceDate)]
            : [desc(invoices.invoiceDate), desc(invoices.id)]))
      .limit(PAGE_SIZE)
      .offset((f.page - 1) * PAGE_SIZE),

    db
      .select({
        n: sql<number>`count(*)::int`,
        billed: sql<number>`coalesce(sum(${invoices.totalMinor}), 0)::bigint`,
        outstanding: sql<number>`coalesce(sum(${remaining}) filter (where ${remaining} > ${SETTLED_TOLERANCE_MINOR}), 0)::bigint`,
        openN: sql<number>`count(*) filter (where ${remaining} > ${SETTLED_TOLERANCE_MINOR})::int`,
      })
      .from(invoices)
      .leftJoin(suppliers, eq(invoices.supplierId, suppliers.id))
      .where(where),

    /* عددُ كلّ لسان سداد — بالشروط نفسها التي يرشّح بها اللسان */
    db
      .select({
        all: sql<number>`count(*)::int`,
        OPEN: sql<number>`count(*) filter (where ${PAID_WHERE.OPEN})::int`,
        UNPAID: sql<number>`count(*) filter (where ${PAID_WHERE.UNPAID})::int`,
        PARTIAL: sql<number>`count(*) filter (where ${PAID_WHERE.PARTIAL})::int`,
        PAID: sql<number>`count(*) filter (where ${PAID_WHERE.PAID})::int`,
      })
      .from(invoices)
      .leftJoin(suppliers, eq(invoices.supplierId, suppliers.id))
      .where(whereOthers),

    db
      .select({ month: invoices.periodMonth })
      .from(invoices)
      .groupBy(invoices.periodMonth)
      .orderBy(desc(invoices.periodMonth)),

    db
      .select({ slug: suppliers.slug, nameAr: suppliers.nameAr })
      .from(suppliers)
      .where(eq(suppliers.isActive, true))
      .orderBy(asc(suppliers.nameAr)),
  ]);

  const t = totals[0];
  const b = buckets[0];
  const count = Number(t.n);
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const canPay = can(user.role, "payment:approve");
  const supplierName = supplierList.find((x) => x.slug === f.supplier)?.nameAr;
  const noInvoicesAtAll = months.length === 0;
  const chips = filterChips(f, supplierName, formatMonth);
  /* ما يبقى من المرشِّحات حين يُرسل حقلُ البحث — الحقلُ يغيّر النصَّ وحده */
  const keep = new URLSearchParams(linkTo({ ...f, q: undefined }, {}).split("?")[1] ?? "");

  const paidTabs: { v: PaidFilter | undefined; label: string; n: number }[] = [
    { v: undefined, label: "الكل", n: Number(b.all) },
    { v: "OPEN", label: PAID_LABEL.OPEN, n: Number(b.OPEN) },
    { v: "UNPAID", label: PAID_LABEL.UNPAID, n: Number(b.UNPAID) },
    { v: "PARTIAL", label: PAID_LABEL.PARTIAL, n: Number(b.PARTIAL) },
    { v: "PAID", label: PAID_LABEL.PAID, n: Number(b.PAID) },
  ];

  type Row = (typeof rows)[number];

  return (
    <PageShell
      user={user}
      width="wide"
      title="الفواتير"
      intro={describeFilters(f, supplierName, formatMonth)}
    >
      {noInvoicesAtAll ? (
        /* قاعدةٌ بلا فاتورة: لا «٠٫٠٠ بقي» — فالصفرُ يُقرأ «لا دَين» */
        <EmptyState
          icon={Receipt}
          title="لم تُسجَّل أي فاتورة بعد."
          hint="تُسجَّل الفاتورة حين ترفع مستندها أو يقرؤه النظام من الدرايف. صوّرها أو اختر ملفها، وسيقرأ النظام اسم المورّد والمبالغ لتؤكدها."
          action={<LinkButton href="/upload" variant="primary" icon={Upload}>ارفع أول فاتورة</LinkButton>}
        />
      ) : (
        <>
          {/* ── الأرقام: ما يُعرَض، وقيمتُه، وما بقي عليه ── */}
          {/* على الجوّال: ما بقي أوّلاً بعرض الشاشة، والرقمان الآخران تحته جنباً إلى جنب */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="order-2 sm:order-1">
              <Stat icon={FileText} label="المعروض" value={countNoun(count, INVOICE)} sub="اضغط أي صف لفتح الفاتورة." />
            </div>
            <div className="order-3 sm:order-2">
              <Stat icon={Scale} label="قيمتها" minor={Number(t.billed)} sub="مجموع إجماليات الفواتير شاملاً الضريبة." />
            </div>
            {/*
              ── ليست «عليك» ──

              مجموعُ ما بقي على **الفواتير المعروضة**. و«عليك للمورّدين» في
              صفحة المورّدين محسوبةٌ بالمورّد: يُخصَم رصيدُه عندنا من دَينه.
              فكان الرقمان يحملان الكلمة نفسها ويفترقان — فصار لكلٍّ اسمُه.
            */}
            <div className="order-1 col-span-2 sm:order-3 sm:col-span-1">
            <Stat
              icon={Wallet}
              label="المتبقي على هذه الفواتير"
              minor={Number(t.outstanding)}
              tone={Number(t.outstanding) > 0 ? "warn" : "ok"}
              href={f.paid === "OPEN" ? undefined : linkTo(f, { paid: "OPEN" })}
              sub={
                Number(t.openN) > 0
                  ? `على ${countNounGen(Number(t.openN), INVOICE)}. أما حساب كل مورّد بعد خصم رصيدك عنده ففي «المورّدون».`
                  : "لا شيء متبقٍ على الفواتير المعروضة."
              }
            />
            </div>
          </div>

          {/*
            ── ابحث في كلّ الفواتير ──

            كان حقلُ البحث داخل الجدول يرشّح الأربعين المعروضة وحدها. وصار
            طلباً إلى الخادم: الاسمُ والرقمُ والمبلغُ في كلّ الصفحات، ويبقى في
            العنوان مع باقي المرشِّحات.
          */}
          <form action="/purchases/invoices" role="search" className="mt-6 flex gap-2">
            {[...keep.entries()].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">ابحث في كل الفواتير</span>
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={2} aria-hidden />
              <input
                type="search"
                name="q"
                defaultValue={f.q ?? ""}
                enterKeyHint="search"
                placeholder="مورّد، رقم فاتورة، أو مبلغ مثل 303.60"
                className="min-h-11 w-full rounded-lg border border-line-input bg-raised ps-9 pe-3 text-sm placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </label>
            <button type="submit" className={buttonClass("primary", "md")}>ابحث</button>
          </form>

          {chips.length > 0 && (
            <ul aria-label="التصفية الحالية" className="mt-3 flex flex-wrap items-center gap-2">
              {chips.map((c) => (
                <li key={c.key}>
                  <Link
                    href={c.removeHref}
                    scroll={false}
                    aria-label={`أزل «${c.label}»`}
                    className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-accent-line bg-accent-soft px-3 text-[13px] font-bold text-accent hover:bg-accent-soft/70 sm:min-h-8"
                  >
                    <span className="break-words">{c.label}</span>
                    <X className="h-3.5 w-3.5 shrink-0" strokeWidth={2.25} aria-hidden />
                  </Link>
                </li>
              ))}
              {chips.length > 1 && (
                <li>
                  <Link href={f.sort ? `/purchases/invoices?sort=${f.sort}` : "/purchases/invoices"} className="inline-flex min-h-11 items-center px-2 text-[13px] font-bold text-muted underline-offset-4 hover:underline sm:min-h-8">
                    أزلها كلها
                  </Link>
                </li>
              )}
            </ul>
          )}

          {/* ── السداد ألسنةٌ بأعدادها، والباقي قوائمُ منسدلة — وعلى الجوّال مطويّةٌ خلف زرٍّ بعددها ── */}
          <div className="mt-4 border-b border-line pb-3">
          <FilterDrawer active={chips.filter((c) => c.key !== "q").length}>
          <div className="space-y-3">
            <LinkTabs
              label="حالة السداد"
              items={paidTabs.map((x) => ({
                href: linkTo(f, { paid: x.v }),
                label: x.label,
                count: x.n,
                active: f.paid === x.v,
              }))}
            />
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <FilterSelect
                label="الضريبة"
                value={f.tax ?? ""}
                options={[
                  { value: "", label: "كل الحالات الضريبية", href: linkTo(f, { tax: undefined }) },
                  ...(["INVALID", "UNKNOWN", "VALID"] as const).map((v) => ({
                    value: v, label: TAX_LABEL[v], href: linkTo(f, { tax: v }),
                  })),
                ]}
              />
              <FilterSelect
                label="الشهر"
                value={f.month ?? ""}
                options={[
                  { value: "", label: "كل الأشهر", href: linkTo(f, { month: undefined }) },
                  ...months.filter((m) => m.month).map((m) => ({
                    value: m.month, label: formatMonth(m.month), href: linkTo(f, { month: m.month }),
                  })),
                ]}
              />
              <FilterSelect
                label="المورّد"
                value={f.supplier ?? ""}
                options={[
                  { value: "", label: "كل المورّدين", href: linkTo(f, { supplier: undefined }) },
                  ...supplierList.map((s) => ({ value: s.slug, label: s.nameAr, href: linkTo(f, { supplier: s.slug }) })),
                ]}
              />
              <FilterSelect
                label="الترتيب"
                value={f.sort ?? ""}
                options={[
                  { value: "", label: SORT_LABEL.newest, href: linkTo(f, { sort: undefined }) },
                  ...(["oldest", "amount", "remaining"] as const).map((v) => ({
                    value: v, label: SORT_LABEL[v], href: linkTo(f, { sort: v }),
                  })),
                ]}
              />
              <Toggle href={linkTo(f, { overdue: !f.overdue })} on={Boolean(f.overdue)}>
                <T s="متأخرة أكثر من {0} يوماً" a={[<span key="0" className="nums">{OVERDUE_DAYS}</span>]} /></Toggle>
              <Toggle href={linkTo(f, { noLines: !f.noLines })} on={Boolean(f.noLines)}>
                بلا بنود
              </Toggle>
              <Toggle href={linkTo(f, { noFile: !f.noFile })} on={Boolean(f.noFile)}>
                من الكشف بلا ملف
              </Toggle>
              <Toggle href={linkTo(f, { fixedAsset: !f.fixedAsset })} on={Boolean(f.fixedAsset)}>
                أصول ثابتة
              </Toggle>
            </div>
          </div>
          </FilterDrawer>
          </div>

          <div className="mt-4">
            <DataTable
              rows={rows}
              keyOf={(r) => r.id}
              hrefOf={(r) => invoiceHref(r.id)}
              empty={
                <EmptyState
                  icon={CircleCheck}
                  title={f.q
                    ? `لا فاتورة تطابق «${f.q}»${chips.length > 1 ? " في هذه التصفية" : ""}.`
                    : f.paid === "OPEN" ? "لا توجد فاتورة عليها مبلغ متبقٍ في هذه التصفية." : "لا توجد فاتورة تطابق هذه التصفية."}
                  hint={f.q
                    ? "يُبحث في اسم المورّد ورقم الفاتورة، والمبلغ يُطابق الإجمالي أو المتبقي بالضبط. أزل بعض التصفية أو جرّب جزءاً من الاسم."
                    : "وسّع التصفية، أو أزلها لترى كل الفواتير."}
                  action={<LinkButton href="/purchases/invoices" variant="primary">أزل التصفية</LinkButton>}
                />
              }
              columns={[
                {
                  key: "supplier",
                  header: "المورّد",
                  primary: true,
                  cell: (r) => (
                    <span className="flex min-w-0 items-center gap-3">
                      <Monogram name={r.supplier ?? "؟"} />
                      <span className="min-w-0">
                        <span className="block line-clamp-2 break-words font-bold">{r.supplier ?? "بلا مورّد"}</span>
                        {/*
                          `isolate` يعزل ترتيب الرقم الداخليّ ويُبقي الكتلة في
                          اتّجاه الصفحة، فيقع تحت الاسم محاذياً له.
                        */}
                        <span className="nums block truncate text-[11px] font-normal text-muted" style={{ unicodeBidi: "isolate" }}>
                          {r.number ?? "بلا رقم"}
                        </span>
                      </span>
                    </span>
                  ),
                },
                { key: "date", header: "التاريخ", meta: true, cell: (r) => <span className="text-ink-soft">{formatDay(r.date)}</span> },
                {
                  key: "tax",
                  header: "الضريبة",
                  /* الشارةُ بابٌ إلى سببها: من ضغطها رأى أيّ ركنٍ ينقص وصحّحه */
                  cell: (r) => {
                    /* مورّدٌ بلا شهادة ضريبيّة: لا «ناقصة» ولا «ينقصها» — `invoice-tax-display.ts` */
                    if (isUntaxedInvoice({ vatMinor: r.vatMinor, sellerVat: r.sellerVat, supplierVat: r.supplierVat })) {
                      return <span title={UNTAXED_HINT}><Badge tone="muted">{UNTAXED_LABEL}</Badge></span>;
                    }
                    const badge = (
                      <Badge tone={r.taxStatus === "INVALID" ? "danger" : "muted"} dot>
                        {TAX_LABEL[r.taxStatus as keyof typeof TAX_LABEL] ?? r.taxStatus}
                      </Badge>
                    );
                    /* السليمُ يهمس والناقصُ يُرى: كانت شارةٌ خضراء في كلّ صفّ فتضيع بينها الحمراء */
                    if (r.taxStatus === "VALID") {
                      return <span className="inline-flex items-center gap-1 align-middle text-xs text-muted" title={TAX_LABEL.VALID}><Check className="h-3.5 w-3.5 text-ok" strokeWidth={2.25} aria-hidden />مكتملة</span>;
                    }
                    const gaps = missingPillars(evaluateInvoice(
                      { kind: r.kind, invoiceNumber: r.number, sellerVat: r.sellerVat, buyerVat: r.buyerVat,
                        subtotalMinor: r.subtotalMinor, vatMinor: r.vatMinor, totalMinor: r.total, discountMinor: r.discountMinor, chargesMinor: r.chargesMinor },
                      r.issuesInvoices === null ? null : { issuesInvoices: r.issuesInvoices, contractOnFile: r.contractOnFile ?? false },
                      companyConfig.vatNumber,
                    ).reasons);
                    return (
                      <Link
                        href={invoiceHref(r.id, "tax")}
                        className="relative inline-flex min-h-11 flex-wrap items-center gap-1.5 underline-offset-4 hover:underline sm:min-h-0"
                        title="لماذا؟ وكيف تصلحها؟"
                      >
                        {badge}
                        <span className="text-[11px] text-muted">{gaps.length > 0 ? `ينقصها: ${gaps.join("، ")}` : "لماذا؟"}</span>
                      </Link>
                    );
                  },
                },
                {
                  key: "lines",
                  header: "البنود",
                  numeric: true,
                  secondary: true,
                  cell: (r) =>
                    Number(r.lineCount) > 0
                      ? <span className="nums">{r.lineCount}</span>
                      : <span className="text-[11px] text-warn">لم تُقرأ</span>,
                },
                { key: "total", header: "الإجمالي", numeric: true, headline: true, cell: (r) => <Money minor={r.total} /> },
                {
                  key: "remaining",
                  header: "المتبقي",
                  numeric: true,
                  cell: (r: Row) => {
                    const rem = r.total - Number(r.allocated);
                    if (rem <= SETTLED_TOLERANCE_MINOR) return <span className="inline-flex items-center gap-1 align-middle text-xs text-muted"><Check className="h-3.5 w-3.5 text-ok" strokeWidth={2.25} aria-hidden />مسدّدة</span>;
                    return (
                      <span className="inline-flex flex-col items-end">
                        <span className="font-bold"><Money minor={rem} tone="warn" /></span>
                        {Number(r.allocated) > 0 && <span className="text-[10px] text-muted">مسدّدة جزئياً</span>}
                      </span>
                    );
                  },
                },
                {
                  /*
                    ── تسجيل السداد حيث تُرى الفاتورة ──

                    الفاتورة التي سُدّدت نقداً أو من شهرٍ أقدم لا موضعَ لتسجيلها
                    إلّا هنا — وإلّا بقيت «غير مسدَّدة» أبداً.
                  */
                  key: "pay",
                  header: "",
                  wrap: true,
                  reveal: true,
                  cell: (r) => {
                    const rem = r.total - Number(r.allocated);
                    if (rem <= SETTLED_TOLERANCE_MINOR) return null;
                    /* تسجيل السداد كتابةُ مال — من لا يعتمد السداد يرى المتبقّي ولا يرى الزرّ */
                    return canPay ? <MarkInvoicePaid invoiceId={r.id} label={formatRiyals(rem)} /> : null;
                  },
                },
              ]}
            />
          </div>

          {pages > 1 && (
            <nav className="mt-5 flex items-center justify-between gap-3" aria-label="الصفحات">
              {f.page > 1 ? (
                <LinkButton href={linkTo(f, { page: f.page - 1 })} size="sm" icon={ArrowRight}>الأحدث</LinkButton>
              ) : <span />}
              <span className="text-xs text-muted">
                <T s="صفحة {0} من {1}" a={[<span key="0" className="nums">{f.page}</span>, <span key="1" className="nums">{pages}</span>]} /></span>
              {f.page < pages ? (
                <Link href={linkTo(f, { page: f.page + 1 })} className={buttonClass("secondary", "sm")}>
                  <T s="الأقدم{0}" a={[<ArrowLeft key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></Link>
              ) : <span />}
            </nav>
          )}
        </>
      )}
    </PageShell>
  );
}

/**
 * مرشِّحٌ يُشغَّل ويُطفأ — والحالُ مكتوبةٌ لا باللون وحده. رابطٌ لا زرّ، و`aria-pressed`
 * لا يُسمَح به على رابط (axe) فيُقرأ «فعّال» نصّاً مخفيّاً.
 */
function Toggle({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={on ? "true" : undefined}
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-[13px] font-bold transition-colors sm:min-h-9 ${
        on ? "border-accent-line bg-accent-soft text-accent" : "border-line-input bg-raised text-ink-soft hover:border-ink-soft"
      }`}
    >
      <span aria-hidden className={`grid h-3.5 w-3.5 place-items-center rounded-[4px] border ${on ? "border-accent bg-accent text-accent-ink" : "border-line-input"}`}>
        {on && <svg viewBox="0 0 12 12" className="h-2.5 w-2.5"><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      </span>
      {children}
      {on && <span className="sr-only"> (فعّال)</span>}
    </Link>
  );
}
