import { Fragment } from "react";
import { ledgerNote } from "@/lib/bank/ledger-note";
import { loadCashPosition } from "@/services/briefing.service";
import { parseLedgerSearch } from "@/lib/bank/ledger-search";
import { parseLedgerPage } from "@/lib/bank/ledger-window";
import { hasLedgerFilters, ledgerFilterParams, parseLedgerFilters } from "@/lib/bank/ledger-filters";
import { LedgerFilterBar, LedgerResultSummary } from "@/components/bank-ledger-filters";
import { BankHeldRows } from "@/components/bank-held-rows";
import { loadOpenHeldRows } from "@/services/bank-held.service";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeft, ArrowRight, CalendarRange, CircleAlert, CircleCheck, Clock3, Inbox, Landmark,
  ListFilter, Upload,
} from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { seesSalaries } from "@/lib/payroll/visibility";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { Callout, Badge, DataTable, EmptyState, Fold, LinkButton, LinkTabs, NoAccess, Section, buttonClass } from "@/components/ui";
import { CategoryBadge, DirectionIcon } from "@/components/bank-bits";
import { txHref } from "@/lib/inspector";
import { BankImport } from "@/components/bank-import";
import { MatchExplain } from "@/components/match-explain";
import { ReconcileQueue } from "@/components/reconcile-queue";
import { AccountReview } from "@/components/account-review";
import { loadHandPaymentLinks } from "@/services/account-review.service";
import { countNoun, countNounGen, DAY, GROUP, ITEM, TRANSACTION } from "@/lib/arabic";
import { daysSinceRiyadh, formatDay, formatMonth } from "@/lib/riyadh-time";
import { BANK_STALE_DAYS } from "@/lib/attention";
import { attentionItems } from "@/lib/work";
import { countedArea } from "@/lib/nav";
import { TaskList } from "@/components/task-list";
import { formatRiyalsDisplay } from "@/lib/money";
import {
  TX_VIEWS, countOpenDoublePaid, loadBankCoverage, loadBankQueue, loadLedger,
  type LedgerRow, type TxView,
} from "@/services/bank-view.service";
import { T } from "@/components/i18n/t";
import { currentDesign } from "@/lib/design-server";
import { hasStream } from "@/lib/design-version";
import { loadRiver } from "@/components/design/stream-data";
import { BankDesign } from "@/components/design/pages/bank";

export const dynamic = "force-dynamic";

const VIEW_LABEL: Record<TxView, string> = {
  out: "المبالغ الخارجة",
  in: "المبالغ الداخلة",
  fees: "رسوم البنك والشبكة",
  unknown: "غير مصنّفة",
  all: "الكلّ",
};

/**
 * حركة البنك — ثلاثةُ أسئلةٍ بترتيبها:
 *
 *   ١. **إلى أين يصل الكشف؟** كلُّ رقمٍ في النظام على ما قبل آخر يومٍ فيه،
 *      فالتغطيةُ أوّلُ ما يُقرأ، ومعها فعلُ الاستيراد حين تقف.
 *   ٢. **ما الذي ينتظرني؟** الطابور — مجموعةً مجموعة، ولكلٍّ فعلُه.
 *   ٣. **ماذا حدث؟** السجلّ: بحثٌ فوريّ، وألسنةٌ وشهورٌ في العنوان، وكلُّ
 *      مطابقةٍ تقول لماذا ويُتراجَع عنها.
 *
 * ثمّ الاستيراد في آخرها بمرساته `#import` — روابطُ الرئيسية ولوحة الأوامر
 * تهبط إليه.
 */
export default async function BankPage({
  searchParams,
}: {
  searchParams: Promise<{
    tx?: string; show?: string; month?: string; q?: string; page?: string;
    from?: string; to?: string; min?: string; max?: string; cat?: string; state?: string;
  }>;
}) {
  const params = await searchParams;
  const user = await currentUser();
  if (!user) redirect("/login?from=/bank");
  if (!can(user.role, "bank:view")) {
    return (
      <PageShell user={user} width="wide" title="حركات البنك">
        <NoAccess what="كشف البنك" />
      </PageShell>
    );
  }

  const view: TxView = (TX_VIEWS as readonly string[]).includes(params.show ?? "")
    ? (params.show as TxView)
    : "out";
  const month = params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : null;
  const search = parseLedgerSearch(params.q);
  const filters = parseLedgerFilters(params);
  const filtered = hasLedgerFilters(filters);

  /* الرابطُ القديم `/bank?tx=` يفتح ملفَّ الحركة — تبقى الإشاراتُ المحفوظة تعمل */
  if (params.tx) redirect(txHref(params.tx));

  const design = await currentDesign();
  const coverageP = loadBankCoverage();
  const riverP = hasStream(design) ? coverageP.then((c) => loadRiver(user.role, c.lastDay)).catch(() => null) : null;
  const [coverage, cash, queue, ledger, doublePaid, handLinks, held, attention] = await Promise.all([
    coverageP,
    loadCashPosition().catch(() => null),
    loadBankQueue(),
    loadLedger(view, month, search, !seesSalaries(user.role), parseLedgerPage(params.page), filters),
    countOpenDoublePaid(),
    can(user.role, "payment:approve") ? loadHandPaymentLinks() : Promise.resolve([]),
    loadOpenHeldRows(),
    /* كما في شارة «البنك» في الشريط (`workByArea`): لمن يرى الطابورَ وحده */
    can(user.role, "reports:view") ? attentionItems(user.role).catch(() => []) : Promise.resolve([]),
  ]);
  /*
    بنودُ «يحتاج قرارك» التي تقع في هذه المساحة — هي التي تعدّها شارةُ «البنك».
    كانت الشارةُ تقول ١ والصفحةُ «لا توجد حركات تنتظر» فلا يُعرف ما الواحد.
    وما وجهتُه الطابورُ هنا (`#queue`) يُعرض في الطابور نفسه تحت.
  */
  /* و«الكشف يقف عند…» يقوله شريطُ التغطية فوقه بفعله — لا يُكرَّر بطاقةً ثانية في الطابور */
  const areaWork = attention.filter((i) => countedArea(i.href) === "/bank" && !i.href.startsWith("/bank#queue") && i.id !== "bank-stale");

  const canApprove = can(user.role, "payment:approve");
  const canEdit = can(user.role, "bank:edit");
  const empty = coverage.txCount === 0;
  const staleDays = coverage.lastDay ? daysSinceRiyadh(coverage.lastDay) : null;
  const stale = staleDays !== null && staleDays > BANK_STALE_DAYS;
  const queuedTx = queue.groups.reduce((n, g) => n + g.items.length, 0);

  /*
    اللسانُ والشهرُ والبحثُ يعيدون الصفحةَ إلى أوّلها — `page` وحده يحملها.
    والبحثُ والمرشِّحُ يبقيان مع تبديل اللسان والشهر، ويُزالان برقاقاتهما.
  */
  const filterParams = ledgerFilterParams(filters);
  const href = (next: { show?: TxView; month?: string | null; q?: null; page?: number; drop?: readonly string[] }) => {
    const q = new URLSearchParams();
    const s = next.show ?? view;
    const m = next.month === undefined ? month : next.month;
    const drop = new Set(next.drop ?? []);
    if (s !== "out") q.set("show", s);
    if (m) q.set("month", m);
    if (search && next.q !== null && !drop.has("q")) q.set("q", search.text);
    for (const [k, v] of Object.entries(filterParams)) if (!drop.has(k)) q.set(k, v);
    if (next.page && next.page > 1) q.set("page", String(next.page));
    const qs = q.toString();
    return `/bank${qs ? `?${qs}` : ""}#transactions`;
  };

  /* القطعُ التي تعرضها كلُّ نسخةٍ بترتيبها — الأرقامُ والروابطُ واحدة */
  const intro = "كل ما خرج من حسابك وما دخل إليه كما يظهر في كشف البنك. في الأعلى ما ينتظر قرارك، ثم سجل الحركات كاملاً. لكل مطابقة سببها، ويمكنك التراجع عنها.";
  const actions = canEdit ? (
    <LinkButton href="#import" icon={Upload} variant={empty ? "primary" : "secondary"}>
      استورد كشفاً
    </LinkButton>
  ) : undefined;
  const typeItems = TX_VIEWS
    .filter((v) => v !== "unknown" || ledger.counts.unknown > 0 || view === "unknown")
    .map((v) => ({ href: href({ show: v }), label: VIEW_LABEL[v], count: ledger.counts[v], active: v === view }));
  const monthItems = [
    { href: href({ month: null }), label: "كل الأشهر", active: month === null },
    ...ledger.months.map((m) => ({ href: href({ month: m }), label: formatMonth(m), active: m === month })),
  ];
  const doublePaidNote = doublePaid > 0 && (
            <div id="double-paid" className="mt-4 flex scroll-mt-28 flex-wrap items-center gap-3 rounded-xl border border-danger/25 bg-danger-bg px-4 py-3">
              <CircleAlert className="h-[18px] w-[18px] shrink-0 text-danger" strokeWidth={2} aria-hidden />
              <p className="min-w-0 flex-1 text-xs leading-relaxed text-ink-soft">
                <T s="{0}يمكنك مطالبة الجهة التي استلمت المبلغ بإعادته، فلا يمكن تصحيحه بقيد في النظام." a={[<span key="0" className="block text-[13px] font-bold text-danger"><T s="مبلغ خرج مرتين في يوم واحد: {0}" a={[countNoun(doublePaid, ITEM)]} /></span>]} /></p>
              <LinkButton href="/attention?item=duplicate-payments" variant="primary" size="sm">قرّر بشأنه في «يحتاج قرارك»</LinkButton>
            </div>
          );
  const queueSection = queue.groups.length + held.length + handLinks.length + areaWork.length === 0 ? (
            <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">
              <CircleCheck className="h-4 w-4 shrink-0 text-ok" strokeWidth={2} aria-hidden />
              <span className="font-bold text-ok">لا حركات تنتظر التصنيف{coverage.lastDay ? <> <T s="حتى {0}" a={[<bdi key="0">{formatDay(coverage.lastDay)}</bdi>]} /></> : null}.</span>
              <Link href="/attention" className="font-bold text-accent hover:underline">حوالات تنتظر فواتيرها في «يحتاج قرارك» ←</Link>
            </p>
          ) : (
          <Section
            id="queue"
            title="ما ينتظر قرارك"
            icon={Inbox}
            count={queue.groups.length + held.length + areaWork.length > 0 ? queue.groups.length + held.length + areaWork.length : undefined}
            hint={queue.groups.length > 0
              ? `${countNoun(queue.groups.length, GROUP)} تضم ${countNounGen(queuedTx, TRANSACTION)}. نسألك سؤالاً واحداً عن الحركات المتشابهة، ويتذكر النظام ما تؤكده.`
              : undefined}
          >
            {/*
              حوالةٌ في الطابور سدادُها مقيَّدٌ بيد — «لا فاتورة مفتوحة» صحيحٌ حرفاً
              وخطأٌ معنىً: فاتورتُها أُغلقت بتلك الدفعة. فيُقال ذلك فوق الطابور، وبابُه بجانبه.
            */}
            {handLinks.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-accent-line bg-accent-soft/50 px-4 py-3">
                <p className="min-w-0 flex-1 text-xs leading-relaxed">
                  <T s="{0}: {1}. أُغلقت الفاتورة بذلك السداد، فلم يجد النظام فاتورة مفتوحة يطابقها. اربط الحركة بذلك السداد ولا تسجّله مرة ثانية." a={[<span key="0" className="font-bold">
                    {handLinks.length === 1 ? "حركة سبق أن سجّلت سدادها يدوياً" : `${countNoun(handLinks.length, TRANSACTION)} سبق أن سجّلت سداد كل منها يدوياً`}
                  </span>, handLinks.map((l) => `${l.supplierName} ${formatRiyalsDisplay(l.transferMinor)}`).join("، ")]} /></p>
                <AccountReview size="sm" variant="primary" />
              </div>
            )}
            {areaWork.length > 0 && (
              <div className="mb-3">
                <TaskList items={areaWork} />
              </div>
            )}
            <BankHeldRows rows={held} canEdit={canEdit} />
            {queue.groups.length > 0 && (
              <ReconcileQueue groups={queue.groups} suppliers={queue.suppliers} canApprove={canApprove} canEdit={canEdit} />
            )}
          </Section>

          );
  const tabs = (
    <div className="mb-3 space-y-2">
      <LinkTabs
        label="نوع الحركة"
        items={typeItems}
      />
      {ledger.months.length > 1 && (
        <LinkTabs
          label="الشهر"
          items={monthItems}
        />
      )}
    </div>
  );
  const filterBar = (
    <>
      {/* بحثٌ ومرشِّحٌ في الحركات كلِّها عند الخادم — لا في الصفوف المرسومة وحدها */}
      <LedgerFilterBar
        q={search?.text ?? ""}
        filters={filters}
        hidden={{ ...(view !== "out" ? { show: view } : {}), ...(month ? { month } : {}) }}
        clearHref={href({ q: null, drop: Object.keys(filterParams) })}
        chipHref={(drop) => href({ drop })}
      />

      {(search || filtered) && ledger.sums ? (
        ledger.total === 0 ? null : (
          <LedgerResultSummary
            total={ledger.total}
            shown={ledger.rows.length}
            sums={ledger.sums}
            scope={<>
              <T s="في «{0}»{1}" a={[VIEW_LABEL[view], month ? ` في ${formatMonth(month)}` : filters.fromDay || filters.toDay ? "" : " في كل الأشهر"]} />
              {search?.amount && " · يُقرأ ما كتبته مبلغاً أو نصاً"}
              {view !== "all" && <Fragment> · <Link href={href({ show: "all" })} className="font-bold text-accent hover:underline">ابحث في كل الأنواع</Link></Fragment>}
            </>}
          />
        )
      ) : !month && ledger.total > ledger.rows.length && (
        <p className="mb-3 flex items-start gap-2 text-xs text-muted">
          <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
          <span><T s="المعروض هو أحدث {0} من {1}. ابحث أو ضيّق بالتاريخ من الأعلى، أو اختر شهراً لترى حركاته." a={[countNoun(ledger.recentLimit, TRANSACTION), <span key="1" className="nums">{ledger.total}</span>]} /></span>
        </p>
      )}

      {ledger.hiddenSalary > 0 && (
        <p className="mb-3 text-xs text-muted" role="note">
          <T s="{0} محجوبة هنا: الرواتب للمالك وحده، ومجموعها في قائمة الدخل." a={[countNoun(ledger.hiddenSalary, TRANSACTION) + " رواتب"]} /></p>
      )}
    </>
  );
  const table = (
    <>
      <DataTable
        rows={ledger.rows}
        keyOf={(t) => t.id}
        hrefOf={(t) => txHref(t.id)}
        /*
          بلا تصفيةٍ محلّيّة (`searchOf`): البحثُ فوقها يبحث في الحركات كلِّها
          بالمبلغ والاسم ونصّ البنك، وكان حقلٌ ثانٍ «تصفية المعروض» تحته يُربك
          على الجوّال: أيُّهما يبحث في ماذا؟
        */
        empty={
          <EmptyState
            compact
            icon={ListFilter}
            title={search ? `لا توجد حركات تطابق «${search.text}».` : filtered ? "لا توجد حركات بهذه الشروط." : `لا توجد حركات في «${VIEW_LABEL[view]}»${month ? ` في ${formatMonth(month)}` : ""}.`}
            hint={search || filtered ? `بحثتَ في «${VIEW_LABEL[view]}»${month ? ` في ${formatMonth(month)}` : ""}. وسّع البحث إلى كل الأنواع والأشهر، أو أزل شرطاً من الرقاقات أعلاه.` : "جرّب نوعاً أو شهراً آخر."}
            action={<LinkButton href={href({ show: "all", month: null })} size="sm">{search || filtered ? "ابحث في كل الأنواع والأشهر" : "اعرض الكل"}</LinkButton>}
          />
        }
        columns={[
          {
            key: "who", header: "الجهة", primary: true,
            cell: (t) => (
              <span className="flex min-w-0 items-start gap-2.5">
                <DirectionIcon direction={t.direction} />
                {/* نصُّ الكشف طويل: كان يمدّ العمود فيُقصّ عمودُ «الحالة» على شاشة ١٢٨٠ — والكاملُ في `title` */}
                <span className="min-w-0 max-w-[20rem] @min-[36rem]:max-w-[14rem] @min-[52rem]:max-w-[20rem] 2xl:max-w-[26rem]">
                  {/* المورّدُ باسمه عندنا: البنكُ يكتب «CUP AND HALF Account Offi cer» لمن نعرفه */}
                  <span className="block truncate font-bold" dir="auto" title={t.who || t.description || undefined}>{t.supplier || t.who || t.description?.trim().slice(0, 60) || "حركة بلا وصف"}</span>
                  {/* بلا اسم مستفيد صار الوصفُ هو السطرَ الأوّل — فلا يُكرَّر تحته */}
                  {(t.supplier || t.who) && t.description && (
                    <span className="mt-0.5 block truncate text-[11px] font-normal text-muted" dir="auto" title={t.description}>
                      {ledgerNote(t.description) ?? t.description}
                    </span>
                  )}
                </span>
              </span>
            ),
          },
          { key: "date", header: "التاريخ", meta: true, cell: (t) => <bdi className="whitespace-nowrap text-ink-soft">{formatDay(t.valueDate)}</bdi> },
          { key: "kind", header: "التصنيف", secondary: true, cell: (t) => <CategoryBadge category={t.category} /> },
          {
            key: "amount", header: "المبلغ", numeric: true,
            cell: (t) => (
              <span className={`relative font-bold ${t.direction === "CREDIT" ? "text-ok" : ""}`}>
                <span className="sr-only">{t.direction === "DEBIT" ? "خارج" : "داخل"} </span>
                <span dir="ltr">{t.direction === "CREDIT" ? "+" : "−"}<Money minor={t.amountMinor} /></span>
              </span>
            ),
          },
          {
            key: "state", header: "الحالة", wrap: true, meta: true,
            cell: (t) => <span id={`tx-${t.id}`} className="block scroll-mt-28"><StateCell tx={t} queued={queue.queuedIds.has(t.id)} canUndo={canApprove} /></span>,
          },
        ]}
      />

      {/* الشهرُ صفحاتٌ من مئة — كان يُرسَم حتى أربعمئة دفعةً، وكلُّ صفٍّ مرّتين */}
      {ledger.pages > 1 && (
        <nav className="mt-5 flex items-center justify-between gap-3" aria-label="صفحات الشهر">
          {ledger.page > 1 ? (
            <LinkButton href={href({ page: ledger.page - 1 })} size="sm" icon={ArrowRight}>الأحدث</LinkButton>
          ) : <span />}
          <span className="text-xs text-muted">
            <T s="صفحة {0} من {1}" a={[<span key="0" className="nums">{ledger.page}</span>, <span key="1" className="nums">{ledger.pages}</span>]} /></span>
          {ledger.page < ledger.pages ? (
            <Link href={href({ page: ledger.page + 1 })} className={buttonClass("secondary", "sm")}>
              <T s="الأقدم{0}" a={[<ArrowLeft key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></Link>
          ) : <span />}
        </nav>
      )}
    </>
  );
  const importer = (
    <>
      {/* ── الاستيراد — `#import` مرساةٌ تهبط إليها روابطُ الرئيسية ولوحة الأوامر وزرُّ الرأس، فتفتحه (`HashScroll`).
          مطويٌّ ما دام للكشف حركات: كان منطقةَ إفلاتٍ بارتفاع ثلاثمئة بكسل تحت السجلّ في كلّ زيارة،
          والاستيرادُ مرّةً في الأسبوع. ومفتوحٌ حين لا كشف بعد — هو العملُ الوحيد هنا. ── */}
      <Fold
        id="import"
        open={empty}
        className="mt-8"
        summary={<span className="inline-flex items-center gap-2 font-bold"><Upload className="h-4 w-4 text-ink-soft" strokeWidth={2} aria-hidden />استيراد كشف</span>}
        aside={<span className="hidden text-[11px] text-muted sm:inline">لا يُستورد الملف نفسه مرتين، وتُعاين الحركات قبل الحفظ</span>}
      >
        {canEdit
          ? <BankImport openInvoiceCount={coverage.openInvoices} suppliers={queue.suppliers} />
          : <EmptyState compact title="ليست لديك صلاحية استيراد الكشف." hint="اطلب من مالك الحساب أن يستورده بنفسه أو أن يمنحك الصلاحية." />}
      </Fold>
    </>
  );

  if (design && !empty) {
    const river = await riverP;
    return (
      <PageShell laid user={user} width="wide" title="حركات البنك" intro={intro} actions={actions}>
        <BankDesign
          design={design}
          balanceMinor={cash?.balanceMinor ?? null}
          asOf={coverage.lastDay ? <T s="حتى {0}" a={[<bdi key="0">{formatDay(coverage.lastDay)}</bdi>]} /> : "آخر يوم في الكشف غير معروف"}
          range={<T s="من {0} · {1}" a={[<bdi key="0">{formatDay(coverage.firstDay)}</bdi>, countNoun(coverage.txCount, TRANSACTION)]} />}
          stale={stale && staleDays !== null ? (
            <Callout tone="warn" icon={CircleAlert} className="mt-4" action={canEdit ? <LinkButton href="#import" size="sm" variant="primary" icon={Upload}>استورد الأحدث</LinkButton> : undefined}>
              <T s="توقف الكشف قبل {0}. لا يعرف النظام ما بعد ذلك اليوم، وكل الأرقام مبنية على ما قبله." a={[countNounGen(staleDays, DAY)]} />
            </Callout>
          ) : null}
          river={river}
          alerts={doublePaidNote}
          queue={queueSection}
          types={typeItems}
          months={ledger.months.length > 1 ? monthItems : []}
          tabs={tabs}
          filters={filterBar}
          table={table}
          importer={importer}
        />
      </PageShell>
    );
  }

  return (
    <PageShell
      user={user}
      width="wide"
      /* اسمُ الصفحة هو اسمُ لسانها حرفاً بحرف — «فعلٌ واحد باسمٍ واحد» */
      title="حركات البنك"
      intro={intro}
      actions={actions}
    >
      {empty ? (
        /*
          بلا كشفٍ لا يُعرض «إيداعات مدى ٠٫٠٠» بالأخضر ولا «كلُّها مصنّفة» —
          صفرٌ عن غير علم. يُقال ما ينقص، والاستيرادُ تحته مباشرةً.
        */
        <EmptyState
          icon={Landmark}
          title="استورد أول كشف حساب."
          hint="بدون كشف الحساب لا يعرف النظام ما خرج من حسابك وما دخل إليه، ولا أي فاتورة سُدّدت، لذلك لا تظهر هنا أرقام. نزّل كشف الحساب من تطبيق بنكك (Excel أو PDF) وارفعه أدناه، وستظهر لك معاينة قبل حفظ أي شيء."
          action={canEdit ? <LinkButton href="#import" variant="primary" icon={Upload}>ابدأ الاستيراد</LinkButton> : undefined}
        />
      ) : (
        <>
          <CoverageBand
            firstDay={coverage.firstDay}
            lastDay={coverage.lastDay}
            txCount={coverage.txCount}
            staleDays={stale ? staleDays : null}
            balanceMinor={cash?.balanceMinor ?? null}
            canEdit={canEdit}
          />

          {doublePaidNote}

          {queueSection}

          {/* ── السجلّ ── */}
          <Section
            id="transactions"
            title="سجل الحركات"
            icon={ListFilter}
            hint="لمن خرج المال ومن أين دخل، وحالة كل حركة. تُحسب الحالة دائماً من الحركة نفسها."
          >
            {tabs}

            {filterBar}
            {table}
          </Section>
        </>
      )}

      {importer}
    </PageShell>
  );
}

/* ─────────────────────────── القطع ─────────────────────────── */

/**
 * إلى أين يصل الكشف — أوّلُ ما يُقرأ، لأنّ كلَّ رقمٍ في النظام يقف معه.
 * وكان يُقال «١٤٤٠ حركة» ولا يُقال إنّ آخرها قبل ثلاثة أسابيع.
 */
function CoverageBand({
  firstDay, lastDay, txCount, staleDays, balanceMinor, canEdit,
}: {
  firstDay: string | null;
  lastDay: string | null;
  txCount: number;
  staleDays: number | null;
  /** رصيدُ آخر حركةٍ في الكشف — `null` لا عمودَ رصيدٍ فيه. */
  balanceMinor: number | null;
  canEdit: boolean;
}) {
  const stale = staleDays !== null;
  return (
    <div className={`flex flex-wrap items-center gap-x-6 gap-y-4 rounded-2xl border px-4 py-4 shadow-raised sm:px-5 ${stale ? "border-warn/30 bg-warn-bg" : "border-line bg-raised"}`}>
      <div className="flex min-w-[15rem] flex-1 items-start gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${stale ? "bg-raised text-warn" : "bg-accent-soft text-accent"}`}>
          {stale ? <CircleAlert className="h-5 w-5" strokeWidth={2} aria-hidden /> : <CalendarRange className="h-5 w-5" strokeWidth={2} aria-hidden />}
        </span>
        <div className="min-w-0">
          <p className="text-xs font-bold text-muted">آخر كشف مستورد</p>
          <p className={`mt-0.5 text-lg font-bold leading-snug ${stale ? "text-warn" : ""}`}>
            {lastDay ? <><T s="حتى {0}" a={[<bdi key="0">{formatDay(lastDay)}</bdi>]} /></> : "غير معروف"}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
            {stale
              ? <><T s="توقف الكشف قبل {0}. لا يعرف النظام ما بعد ذلك اليوم، وكل الأرقام مبنية على ما قبله." a={[countNounGen(staleDays, DAY)]} /></>
              : <><T s="من {0} · {1}" a={[<bdi key="0">{formatDay(firstDay)}</bdi>, countNoun(txCount, TRANSACTION)]} /></>}
          </p>
        </div>
      </div>
      <dl className="min-w-0">
        {/* كان هنا مجموعُ إيداعات الشبكة منذ أوّل يوم: مليونٌ لا يُبنى عليه شيء. والمسؤولُ عنه في صفحة البنك رصيدُه */}
        <dt className="text-xs font-bold text-muted">الرصيد في آخر الكشف</dt>
        <dd className="mt-0.5 text-lg font-bold">{balanceMinor === null ? <span className="text-sm text-muted">غير معروف</span> : <Money minor={balanceMinor} />}</dd>
        <dd><Link href="/cash" className="text-[11px] font-bold text-accent hover:underline">ما يخرج منه قريباً</Link></dd>
      </dl>
      {stale && canEdit && (
        <a href="#import" className={buttonClass("primary")}>
          <T s="{0}استورد الأحدث" a={[<Upload key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></a>
      )}
    </div>
  );
}

/** حالُ الحركة في السجلّ — والفعلُ بجانبه حيث يوجد. */
function StateCell({ tx, queued, canUndo }: { tx: LedgerRow; queued: boolean; canUndo: boolean }) {
  const m = tx.match;
  if (m.matched || m.disposition !== null || m.outcome === "NOT_A_PAYMENT") {
    return <MatchExplain match={m} canUndo={canUndo} title={tx.who ?? undefined} />;
  }
  if (tx.pending) {
    return queued ? (
      <a href="#queue" className="relative z-10 inline-flex min-h-11 items-center sm:min-h-0">
        <Badge tone="warn" dot>تنتظر قرارك، وهي في القائمة أعلاه</Badge>
      </a>
    ) : (
      <Link href="/attention" className="relative z-10 inline-flex min-h-11 items-center sm:min-h-0">
        <Badge tone="warn" dot>تنتظر قرارك في «يحتاج قرارك»</Badge>
      </Link>
    );
  }
  return <span className="text-[11px] text-muted">لا تحتاج إلى مطابقة</span>;
}
