import { DAY, MONTH, PRODUCT, countNoun, countNounGen } from "@/lib/arabic";
import { Fragment } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Boxes, Info, Link2, PackageCheck, Scale, ShoppingCart, Timer, Utensils } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { MaybeMoney } from "@/components/finance-bits";
import { SignalControls } from "@/components/signal-controls";
import { Callout, DataTable, EmptyState, KeyFigure, LinkButton, LinkTabs, NoAccess, Section, type Column, Fold } from "@/components/ui";
import { BALANCE_NOTE_LABEL, COVER_WARN_DAYS, PURCHASE_SOURCE_LABEL, runningOut as runningOutItems, soldPastEmpty, type BalanceItem, type BalanceNote } from "@/lib/finance/stock-balance";
import { readableQuantity } from "@/lib/finance/quantity";
import { formatRiyalsDisplay } from "@/lib/money";
import { formatDay, formatMonth, todayInRiyadh } from "@/lib/riyadh-time";
import { loadFinanceAttentionFacts, stockGapKey } from "@/services/finance-attention.service";
import { loadStockBalance, loadSuspectUnitCosts } from "@/services/stock-balance.service";
import { loadPurchaseLinks, loadStockItemOptions } from "@/services/inventory-purchase-link.service";
import { PackFixList } from "@/components/inventory-purchase-links";
import { storedUnitLabel, type StoredUnit } from "@/lib/unit-conversion";
import { MILLI_MINOR } from "@/lib/money";
import { loadFlowMonths } from "@/services/stock-flow.service";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * المشترى والمباع — لكلّ صنف مخزون: كم اشتريتَ، كم بِيع منه، وكم يُتوقَّع أنّه بقي.
 * **بلا اشتراط جرد**؛ والجردُ إن وُجد يقول كم ضاع (`lib/finance/stock-balance.ts`).
 */
/** «فواتيرنا أكمل في 11 صنفاً، وفودكس في 28، ويتفقان في 13» — بلا «في لا أصناف» لما عددُه صفر */
function sourcesSentence(t: { invoicesBetter: number; foodicsBetter: number; sourcesAgree: number }): string {
  const parts = [
    t.invoicesBetter > 0 ? `فواتيرنا أكمل في ${countNounGen(t.invoicesBetter, PRODUCT)}` : null,
    t.foodicsBetter > 0 ? `فودكس أكمل في ${countNounGen(t.foodicsBetter, PRODUCT)}` : null,
    t.sourcesAgree > 0 ? `يتفقان في ${countNounGen(t.sourcesAgree, PRODUCT)}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? ` ${parts.join("، و")}.` : "";
}

export default async function FinanceStockPage({ searchParams }: { searchParams: Promise<{ month?: string; sort?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/stock");
  if (!can(user.role, "amounts:view")) {
    return <PageShell user={user} title="المشترى والمباع"><NoAccess what="تقرير المشترى والمباع" /></PageShell>;
  }
  const q = await searchParams;
  const months = await loadFlowMonths();
  const month = q.month && MONTH_RE.test(q.month) && months.includes(q.month) ? q.month : null;
  const [b, attention, suspects, linkOptions] = await Promise.all([
    loadStockBalance(month), loadFinanceAttentionFacts(), loadSuspectUnitCosts(), loadStockItemOptions(),
  ]);
  /* أصنافُ المورّدين وراء كلّ سعرٍ لا يُصدَّق — بعبواتها، لتُصحَّح هنا */
  const suspectIds = new Set(suspects.map((x) => x.productId));
  const packRows = suspects.length === 0 ? [] : (await loadPurchaseLinks("2020-01-01", todayInRiyadh(), linkOptions))
    .filter((r) => r.productId !== null && suspectIds.has(r.productId));
  const t = b.totals;
  const param = month ?? "all";
  const recurring = attention.recurring;
  const canSilence = can(user.role, "bank:edit");

  /* ما له حركةٌ أو عدّ — وما لا شيءَ له لا يملأ الجدول */
  const active = b.items.filter((x) => x.purchasedMilli !== null || (x.soldMilli ?? 0) !== 0 || x.count !== null);
  const rows = [...active].sort((a, c) =>
    Math.abs(c.lostMinor ?? 0) - Math.abs(a.lostMinor ?? 0) || Math.abs(c.expectedMinor ?? 0) - Math.abs(a.expectedMinor ?? 0) || (c.purchasedMinor ?? 0) - (a.purchasedMinor ?? 0));
  const qty = (x: BalanceItem, milli: number | null) => readableQuantity(milli, x.baseUnit);
  const lacking = (note: BalanceNote) => active.filter((x) => x.notes.includes(note)).sort((a, c) => (c.shortMinor ?? 0) - (a.shortMinor ?? 0));
  const never = lacking("NEVER_BOUGHT");
  const short = lacking("SOLD_MORE_THAN_BOUGHT");
  const minorOf = (xs: readonly BalanceItem[]) => xs.reduce((s, x) => s + (x.shortMinor ?? 0), 0);
  const linkAction = b.unlinkedInvoiceMinor > 0 ? <LinkButton href="/finance/stock/links" size="sm">اربط البنود</LinkButton> : undefined;

  const columns: Column<BalanceItem>[] = [
    {
      key: "name", header: "الصنف", primary: true, sortBy: (x) => x.name,
      /* الملاحظةُ تحت اسم صنفها: كان لها عمودٌ أكثرُه «—» يزاحم ثمانيةَ أعمدة */
      cell: (x) => (
        <span className="block min-w-0">
          {x.name}
          {x.notes.map((n) => <span key={n} className="mt-0.5 block max-w-64 whitespace-normal text-[11px] font-normal text-warn">{BALANCE_NOTE_LABEL[n]}</span>)}
        </span>
      ),
    },
    {
      key: "purchased", header: month ? "المشترى في الشهر" : "المشترى", numeric: true,
      cell: (x) => (x.purchasedMilli === null ? <span className="text-[11px] font-bold text-ink-soft">غير معروف</span> : (
        <span className="block">
          <span className="nums">{qty(x, x.purchasedMilli)}</span>
          {x.purchasedMinor !== null && <span className="block text-[10px] text-muted"><Money minor={x.purchasedMinor} /></span>}
        </span>
      )),
      sortBy: (x) => x.purchasedMinor,
    },
    {
      /* الرقمان معاً منذ البداية، وأيُّهما اعتُمد — «يشوف إيش اللي أدقّ» */
      key: "sources", header: "فواتيرنا / فودكس", numeric: true, secondary: true,
      cell: (x) => (
        <span className="block text-[11px]">
          <span className={`nums block ${x.source === "INVOICES" || x.source === "SAME" ? "font-bold text-ink" : "text-muted"}`}>{x.invoicesToDateMilli === null ? "غير مربوطة" : qty(x, x.invoicesToDateMilli)}</span>
          <span className={`nums block ${x.source === "FOODICS" || x.source === "SAME" ? "font-bold text-ink" : "text-muted"}`}>{x.foodicsToDateMilli === null ? "غير مُدخل" : qty(x, x.foodicsToDateMilli)}</span>
          {x.source && <span className="block text-[10px] text-muted">{PURCHASE_SOURCE_LABEL[x.source]}</span>}
        </span>
      ),
    },
    {
      key: "sold", header: month ? "المباع في الشهر" : "المباع", numeric: true,
      cell: (x) => (x.soldMilli === null ? <span className="text-[11px] font-bold text-ink-soft">غير معروف</span> : (
        <span className="block">
          <span className="nums">{qty(x, x.soldMilli)}</span>
          {x.staffMilli > 0 && <span className="block whitespace-nowrap text-[10px] text-muted"><T s="للموظفين {0}" a={[<span key="0" className="nums">{qty(x, x.staffMilli)}</span>]} /></span>}
        </span>
      )),
      sortBy: (x) => x.soldMinor,
    },
    {
      key: "expected", header: "المتوقع بقاؤه", numeric: true,
      cell: (x) => (x.expectedMilli === null ? <span className="text-[11px] font-bold text-ink-soft">غير معروف</span> : x.expectedMilli < 0 && x.shortMilli === 0 ? (
        <span className="text-[11px] text-muted">لا يُعرف من الوصفة</span>
      ) : x.expectedMilli < 0 ? (
        <span className="block text-[11px] text-warn"><span className="font-bold">بيع أكثر مما سُجّل شراؤه</span><span className="nums block"><T s="بزيادة {0}" a={[qty(x, x.shortMilli)]} /></span></span>
      ) : (
        <span className="block"><span className="nums">{qty(x, x.expectedMilli)}</span><span className="block text-[10px] text-muted"><MaybeMoney minor={x.expectedMinor} /></span></span>
      )),
      sortBy: (x) => x.expectedMinor,
    },
    {
      key: "counted", header: "المعدود", numeric: true, secondary: true,
      cell: (x) => (x.count === null ? <span className="text-[11px] text-muted">لم يُعدّ</span> : (
        <span className="block">
          <span className="nums">{qty(x, x.count.milli)}</span>
          {x.count.day !== b.countDay && <span className="block whitespace-nowrap text-[10px] text-muted"><T s="آخر عدّ {0}" a={[<bdi key="0">{formatDay(x.count.day)}</bdi>]} /></span>}
          {x.distrusted && x.distrusted.day > x.count.day && <span className="block text-[10px] font-bold text-warn"><T s="عُدّ {0} في {1} ولا يُصدَّق" a={[<span key="0" className="nums">{qty(x, x.distrusted.milli)}</span>, <bdi key="1">{formatDay(x.distrusted.day)}</bdi>]} /></span>}
        </span>
      )),
    },
    {
      key: "lost", header: "المفقود", numeric: true,
      cell: (x) => {
        if (x.lostMilli === null) return <span className="text-[11px] text-muted">{x.count === null ? "لا يوجد جرد يقيسه" : "—"}</span>;
        return (
          <span className="block">
            <span className="font-bold"><MaybeMoney minor={x.lostMinor} signed why="بلا تكلفة" /></span>
            <span className="nums block text-[10px] text-muted">{x.lostMilli >= 0 ? qty(x, x.lostMilli) : `وُجد أكثر بـ${qty(x, -x.lostMilli)}`}</span>
          </span>
        );
      },
      sortBy: (x) => (x.lostMinor === null ? null : Math.abs(x.lostMinor)),
    },
    {
      key: "cover", header: "يكفي", numeric: true,
      cell: (x) => (x.cover === null
        ? <span className="text-[11px] text-muted">{x.count === null ? "لم يُعدّ" : "غير معروف"}</span>
        : x.cover.daysLeft === null
          ? <span className="text-[11px] text-muted">لم يعد يُصرف منه</span>
          : soldPastEmpty(x.cover)
          ? <span className="block font-bold text-warn">
              عُدّه من جديد
              <span className="block text-[10px] font-normal text-muted">بيع أكثر مما عُدّ واشتُري</span>
            </span>
          : <span className={`block ${x.cover.daysLeft < COVER_WARN_DAYS ? "font-bold text-warn" : ""}`}>
              {x.cover.daysLeft === 0 ? "نفد أو يكاد" : countNoun(x.cover.daysLeft, DAY)}
              <span className="nums block text-[10px] font-normal text-muted">{qty(x, x.cover.onShelfMilli)}</span>
            </span>),
      sortBy: (x) => x.cover?.daysLeft ?? null,
      sortFirst: "asc",
    },
  ];

  const runningOut = runningOutItems(b.items);

  return (
    <PageShell
      user={user}
      width="wide"
      title="المشترى والمباع"
      eyebrow={b.from ? <>{formatMonth(month ?? "")}</> : b.firstDay ? <><T s="من {0} إلى {1}" a={[<bdi key="0">{formatDay(b.firstDay)}</bdi>, <bdi key="1">{formatDay(b.to)}</bdi>]} /></> : undefined}
      intro="لكل صنف: كم اشتريت، وكم بيع منه حسب الوصفات، وكم يُتوقع أن يتبقى. وإذا عُدّ الرف، يظهر كم فُقد."
      actions={<LinkButton href="/finance/stock/links" icon={Link2} variant="secondary">اربط بنود الفواتير</LinkButton>}
    >
      <LinkTabs
        label="المدة"
        items={[
          { href: "/finance/stock", label: "كل الفترات", active: month === null },
          ...months.map((m) => ({ href: `/finance/stock?month=${m}`, label: formatMonth(m), active: m === month })),
        ]}
      />

      {t.items === 0 ? (
        /* بلا صنفٍ واحد: أربعةُ «0.00» صفرٌ عن غير علم — يُقال ما ينقص ومن أين يأتي */
        <div className="mt-5">
          <EmptyState
            icon={Boxes}
            title="لا يعرف النظام بعدُ ما اشتُري وما بيع."
            hint="المشترى من فواتيرك المربوطة بأصناف المخزون ومن مشتريات فودكس، والمباع من مبيعات فودكس ووصفاتها."
            action={<LinkButton href="/inventory/import" size="sm" variant="primary">ارفع كتالوج فودكس</LinkButton>}
          />
        </div>
      ) : (
      <div className="ui-figures mt-5 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KeyFigure
          icon={ShoppingCart}
          label={month ? "المشترى في الشهر" : "المشترى"}
          value={<Money minor={t.purchasedMinor} currency />}
          sub={<><T s="من المصدرين معاً، ويُعتمد الأكمل منهما لكل صنف.{0}{1}" a={[sourcesSentence(t), b.unlinkedInvoiceMinor > 0 && <Fragment key="3"> <T s=" وهناك بنود فواتير بقيمة {0} لم تُربط بعد." a={[<Money key="0" minor={b.unlinkedInvoiceMinor} />]} /></Fragment>]} /></>}
          href="/finance/stock/links"
        />
        <KeyFigure
          icon={Utensils}
          label={month ? "المباع في الشهر" : "المباع"}
          value={<Money minor={t.soldMinor} currency />}
          sub={<><T s="حسب الوصفات والكميات المباعة، بسعر الشراء.{0}" a={[b.salesWithoutRecipeMinor > 0 && <Fragment key="0"> <T s=" لا يشمل مبيعات بلا وصفة قيمتها {0}." a={[<Money key="0" minor={b.salesWithoutRecipeMinor} />]} /></Fragment>]} /></>}
        />
        <KeyFigure
          icon={Boxes}
          label="المتوقع بقاؤه"
          value={<Money minor={t.expectedMinor} currency />}
          sub={<><T s="كل ما اشتريته منذ البداية، مطروحاً منه ما بيع والهدر المسجّل، حتى {0}." a={[<bdi key="0">{formatDay(b.to)}</bdi>]} /></>}
        />
        <KeyFigure
          icon={Scale}
          label={b.countDay ? `المفقود حتى عدّ ${formatDay(b.countDay)}` : "المفقود"}
          tone={(t.lostMinor ?? 0) > 0 ? "warn" : undefined}
          value={t.lostMinor === null ? <span className="text-xl text-muted">لا يوجد جرد يقيسه</span> : <Money minor={t.lostMinor} currency />}
          sub={b.countDay
            ? <><T s="المتوقع يوم آخر عدّ لكل صنف، مطروحاً منه ما عُدّ فعلاً، في {0}.{1}" a={[countNounGen(t.counted, PRODUCT), t.foundMinor !== null && t.foundMinor < 0 && <Fragment key="1"> <T s=" ووُجد في أصناف أخرى أكثر مما سُجّل شراؤه بقيمة {0}." a={[<Money key="0" minor={-t.foundMinor} />]} /></Fragment>]} /></>
            : "لم يُعدّ الرف بعد، وقد يكون «المتوقع» كله موجوداً عليه."}
          href="/inventory"
        />
      </div>
      )}

      {/* لا «اربط البنود» إلّا وبندٌ ينتظر الربط — والسببُ لكلّ صنفٍ لا جملةٌ واحدة للجميع */}
      {never.length > 0 && (
        <Callout tone="warn" icon={Info} className="mt-4"
          title={`بيع ولم يُسجَّل له شراء قط: ${countNoun(never.length, PRODUCT)}، بتكلفة نحو ${formatRiyalsDisplay(minorOf(never))} ريال`}
          action={linkAction}>
          <ShortList items={never} param={param} />
          <p className="mt-2 text-xs text-ink-soft">إن كان يُشترى فلم تصل فاتورته، أو كُتب فيها باسم آخر. وإن كان يُصنع في المقهى فاكتب مكوّناته في وصفته. وما توقف بيعه لا يحتاج شيئاً الآن.</p>
        </Callout>
      )}
      {short.length > 0 && (
        <Callout tone="warn" icon={Info} className="mt-4"
          title={`بيع أكثر مما سُجّل شراؤه: ${countNoun(short.length, PRODUCT)}، والناقص بتكلفة نحو ${formatRiyalsDisplay(minorOf(short))} ريال`}
          action={never.length > 0 ? undefined : linkAction}>
          <ShortList items={short} param={param} />
          <p className="mt-2 text-xs text-ink-soft">محسوبة بما صُرف فعلاً في فودكس وقت البيع، فليست خطأ وصفة. الأرجح فاتورة لم تصل، أو بضاعة اشتُريت قبل أول فاتورة.</p>
        </Callout>
      )}

      {/* سعرُ وحدةٍ من الفواتير يخالف الكتالوج أضعافاً — عبوةٌ كُتبت خطأً تُفسد التكلفة والربح */}
      {suspects.length > 0 && (
        <Section id="unit-cost" title="سعر الوحدة من الفواتير لا يُصدَّق" icon={Scale} count={suspects.length}
          hint="سعر الوحدة المحسوب من فواتيرك يخالف تكلفة الكتالوج في فودكس ثلاثة أضعاف أو أكثر. الأرجح أن «ما في الوحدة» عند المورّد كُتب خطأ. وتكلفة المبيعات في «الربح» تأخذ سعر الفواتير، فيصغر الخطأ التكلفة أو يكبرها بالنسبة نفسها. صحّح العبوة أدناه، وإن كان الكتالوج هو القديم فصحّحه في فودكس.">
          <ul className="mb-4 space-y-1 text-sm">
            {suspects.map((x) => (
              <li key={x.productId} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <strong>{x.name}</strong>
                <span className="text-xs text-ink-soft">
                  <T s="من الفواتير {0} · في الكتالوج {1} · لكل {2}" a={[
                    <UnitCost key="0" rate={x.invoiceRate} unit={x.baseUnit} />,
                    <UnitCost key="1" rate={x.catalogRate} unit={x.baseUnit} />,
                    storedUnitLabel(displayBase(x.baseUnit)),
                  ]} />
                </span>
              </li>
            ))}
          </ul>
          <PackFixList rows={packRows} options={linkOptions} canEdit={can(user.role, "inventory:count")} />
        </Section>
      )}

      {/* ما ينفد خلال أسبوع — من آخر عدٍّ لا من كلّ ما اشتُري: يُطلب قبل أن ينفد */}
      {runningOut.length > 0 && (
        <Callout tone="warn" icon={Timer} className="mt-4" title={`${countNoun(runningOut.length, PRODUCT)} قد ينفد خلال أسبوع`}
          action={<LinkButton href="/inventory/order" size="sm" icon={ShoppingCart}>جهّز قائمة الطلب</LinkButton>}>
          <ul className="mt-1 space-y-0.5">
            {runningOut.map((x) => (
              <li key={x.productId}>
                <T s="{0}: يكفي {1} تقريباً — على الرف نحو {2}، ويُصرف منه {3} يومياً" a={[<strong key="0">{x.name}</strong>, x.cover!.daysLeft === 0 ? "أقل من يوم" : countNounGen(x.cover!.daysLeft!, DAY), <span key="2" className="nums">{qty(x, x.cover!.onShelfMilli)}</span>, <span key="3" className="nums">{qty(x, x.cover!.dailyUseMilli)}</span>]} />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-soft">تقدير من آخر عدّ لكل صنف: المعدود، وما اشتُري بعده، وما صُرف بعده، ومتوسط صرف آخر أربعة أسابيع. والصرف من الوصفات مضبوطاً بما خرج فعلاً في الجرود السابقة. فاتورة لم تُربط بصنفها تجعله يبدو أقل مما على الرف.</p>
        </Callout>
      )}

      {recurring.length > 0 && (
        <Section id="recurring" title="فروق متكررة" icon={Scale} count={recurring.length} hint="أصناف يزيد فرقها على 150 ريالاً بين جردين، لشهرين متتاليين أو أكثر.">
          <ul className="space-y-2">
            {recurring.map((g) => (
              <li key={`${g.productId}${g.kind}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/30 bg-warn-bg px-4 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm font-bold">
                    <T s="{0} — {1}: {2} في {3}" a={[<Link key="0" href={`/finance/stock/item?id=${g.productId}&month=all`} className="hover:underline">{g.name}</Link>, g.kind === "SHORTAGE" ? "يخرج من الرف أكثر مما تفسّره وصفته" : "بيع منه أكثر مما اشتريت", <Money key="2" minor={g.totalMinor} />, countNounGen(g.months.length, MONTH)]} /></p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
                    {g.months.map((m) => formatMonth(m)).join(" · ")}.{" "}
                    {g.kind === "SHORTAGE" ? "راجع الوصفة وتأكد أنها تطابق ما يُصرف فعلاً، وسجّل الهدر حين يحدث." : "ربما توجد فاتورة ناقصة. افتح الصنف وراجع فواتيره."}
                  </p>
                </div>
                {canSilence && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1"><SignalControls signalKey={stockGapKey(g.productId, g.kind)} dismissLabel="أعرف السبب" snoozeDays={30} /></div>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="الأصناف" icon={PackageCheck} count={rows.length} hint="مرتبة حسب قيمة المفقود ثم قيمة المتوقع، بالريال لا بالنسبة.">
        <DataTable
          columns={columns} rows={rows} keyOf={(x) => x.productId} sort={q.sort ?? null}
          hrefOf={(x) => `/finance/stock/item?id=${x.productId}&month=${param}`}
          searchOf={(x) => x.name}
        />
      </Section>

      <Fold className="mt-6" summary={<span className="inline-flex items-center gap-1.5"><Info className="h-4 w-4 text-info" strokeWidth={2} aria-hidden />كيف تقرأ الأرقام</span>}>
        <ul className="list-disc space-y-0.5 ps-4 text-xs leading-relaxed text-ink-soft">
          <li><T s="{0}، منذ البداية، ولا يحتاج إلى جرد." a={[<strong key="0" className="text-ink">المتوقع بقاؤه = كل ما اشتريته − كل ما بيع منه − الهدر المسجّل</strong>]} /></li>
          <li><T s="{0}. قد يكون هدراً لم يُسجَّل، أو كمية أكبر من الوصفة، أو تسريباً، والبيانات وحدها لا تحدد السبب." a={[<strong key="0" className="text-ink">المفقود = المتوقع يوم العدّ − ما عُدّ على الرف</strong>]} /></li>
          <li><T s="تُحسب المشتريات من {0} ومن {1} معاً، ويُعتمد الأكمل منهما، لأن المشتريات قد تسقط من أحد السجلين لكنها لا تظهر فيه من لا شيء. يعرض عمود «فواتيرنا / فودكس» الرقمين منذ البداية، والرقم الغامق هو المعتمد." a={[<strong key="0" className="text-ink">فواتيرنا المربوطة</strong>, <strong key="1" className="text-ink">ما أُدخل في فودكس</strong>]} /></li>
          <li>الوحدة والعبوة من كتالوج فودكس، وكل بند فاتورة تربطه يُكمل سجل صنفه.</li>
        </ul>
      </Fold>
    </PageShell>
  );
}

/** كم صنفاً يُسمّى في التنبيه — والباقي في الجدول بملاحظته. */
const NAMED = 5;

function ShortList({ items, param }: { items: readonly BalanceItem[]; param: string }) {
  return (
    <ul className="mt-1 space-y-0.5">
      {items.slice(0, NAMED).map((x) => (
        <li key={x.productId}>
          <T s="{0}: {1} بقيمة {2}" a={[
            <Link key="0" href={`/finance/stock/item?id=${x.productId}&month=${param}`} className="font-bold hover:underline">{x.name}</Link>,
            <span key="1" className="nums">{readableQuantity(x.shortMilli, x.baseUnit)}</span>, <MaybeMoney key="2" minor={x.shortMinor} />,
          ]} />
        </li>
      ))}
      {items.length > NAMED && <li className="text-xs text-ink-soft"><T s="و{0} غيرها في الجدول." a={[countNoun(items.length - NAMED, PRODUCT)]} /></li>}
    </ul>
  );
}

/** وحدةُ العرض: الكيلو للجرام واللترُ للمليلتر — سعرُ الجرام كسورُ هللة لا تُقرأ. */
function displayBase(u: StoredUnit): StoredUnit {
  return u === "G" ? "KG" : u === "ML" ? "L" : u;
}

/** سعرُ وحدة العرض بالهللات من مِلّي‑الهللة لوحدة الأساس. */
function unitMinor(rateMilliMinor: number, u: StoredUnit): number {
  const factor = u === "G" || u === "ML" ? 1000 : 1;
  return Math.round((rateMilliMinor * factor) / MILLI_MINOR);
}

/** سعرُ الوحدة — وما دون الهللة يُقال «أقل من هللة» لا «0.00»: الصفرُ يُقرأ «مجّاناً». */
function UnitCost({ rate, unit }: { rate: number; unit: StoredUnit }) {
  const minor = unitMinor(rate, unit);
  return minor === 0 ? <span>أقل من هللة</span> : <MaybeMoney minor={minor} />;
}

