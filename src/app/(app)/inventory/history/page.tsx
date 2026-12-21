import { redirect } from "next/navigation";
import { Suspense } from "react";
import { WasteBoardSection } from "@/components/waste-board";
import { SectionBoundary } from "@/components/ui-client";
import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Badge, DataTable, EmptyState, LinkButton, NoAccess, Section, type Column } from "@/components/ui";
import { VarianceSplit, formatWeek } from "@/components/inventory-ui";
import { loadInventorySetup, setupProgress } from "@/services/inventory-overview.service";
import { Money } from "@/components/money";
import { listCounts, type CountSummary } from "@/services/inventory.service";
import { formatBp } from "@/lib/inventory/equation";
import { coverageLabel, isThin } from "@/lib/inventory/coverage";
import { T } from "@/components/i18n/t";
import { share } from "@/components/loss-trend";

export const dynamic = "force-dynamic";

/**
 * سجلُّ الجرد — كلُّ أسبوعٍ بسطر.
 *
 * والفرقُ يُعرَض بالريال وبالنسبة معاً: ‏٢٬١٠٠ ريالاً من ‏٧٤٬٢١٠ غيرُها
 * من ‏١٨٬٠٠٠. والرقمُ المطلق وحده يُخيف أو يُطمئن بلا وجه.
 */
export default async function InventoryHistoryPage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/inventory/history");
  if (!can(user.role, "inventory:view") || !can(user.role, "amounts:view")) {
    return (
      <PageShell user={user} width="wide" title="سجل الجرد">
        <NoAccess what="الجرد" />
      </PageShell>
    );
  }

  const [rows, setup] = await Promise.all([listCounts(), loadInventorySetup()]);
  const finalised = rows.filter((r) => r.status === "FINALISED");
  const latest = finalised[0] ?? null;
  /* الجردُ الذي قبله — ليُقال «أكثر أم أقلّ من الأسبوع الماضي» بجانب الرقم */
  const previous = finalised[1] ?? null;
  const drafts = rows.filter((r) => r.status !== "FINALISED");
  const comparable = latest && previous
    && latest.summary.linesMeasured > 0 && previous.summary.linesMeasured > 0;
  const rateNow = latest?.summary.shortageRateBp ?? null;
  const ratePrev = previous?.summary.shortageRateBp ?? null;
  const progress = setupProgress(setup);

  /* كلُّها مقفلة ومقروءة: «مقفل» في كلّ سطرٍ لا يفرّق بينها. والحالُ يُعرض حين يختلف جردٌ واحد */
  const oneState = rows.every((r) => r.status === "FINALISED" && r.readiness !== "BLOCKED" && !isThin(r.coverage));
  /* فرعٌ واحد لا يفرّق سطراً عن سطر */
  const manyBranches = new Set(rows.map((r) => r.branchName)).size > 1;

  const columns: readonly Column<CountSummary>[] = [
    {
      key: "period", header: "الفترة", primary: true,
      cell: (r) => (
        <span className="block min-w-0">
          <Link href={`/inventory/counts/${r.id}`} className="font-bold hover:text-accent">
            <T s="أسبوع {0}" a={[formatWeek(r.periodStart, r.periodEnd)]} /></Link>
          {manyBranches && r.branchName && <span className="mt-0.5 block text-[11px] font-normal text-muted">{r.branchName}</span>}
        </span>
      ),
    },
    ...(oneState ? [] : [{
      key: "status", header: "الحالة",
      cell: (r: CountSummary) => (
        <span className="flex flex-wrap gap-1">
          <Badge tone={r.status === "FINALISED" ? undefined : "accent"} dot>
            {r.status === "FINALISED" ? "مقفل" : "مسودة"}
          </Badge>
          {r.readiness === "BLOCKED"
            ? <Badge tone="danger">{coverageLabel(r.coverage)}</Badge>
            /* نصيبُ المبيعات رقماً — «جزئي» كانت حالَ كلّ جرد فلا تفرّق بينها */
            : <span className={`self-center text-[11px] ${isThin(r.coverage) ? "font-bold text-warn" : "text-muted"}`}>{coverageLabel(r.coverage)}</span>}
        </span>
      ),
    } satisfies Column<CountSummary>]),
    {
      key: "sales", header: "مبيعات الفترة", numeric: true,
      cell: (r) => (r.salesMinor === null ? <span className="text-muted">غير معروف</span> : <Money minor={r.salesMinor} />),
    },
    /*
      ── النقصُ والزيادةُ عمودان لا عمودٌ صافٍ ──

      نقصٌ بألفٍ وزيادةٌ بألفٍ صافيهما صفر — «لا مشكلة» في أسبوعٍ فيه
      مشكلتان. فالنقصُ أوّلاً، والزيادةُ بجانبه، والصافي ثانويّ.
    */
    {
      key: "shortage", header: "النقص", numeric: true,
      cell: (r) => (
        r.summary.linesMeasured === 0
          ? <span className="text-muted">غير معروف</span>
          : r.summary.linesShort === 0 ? <span className="text-muted">لا نقص</span>
            : <Money minor={r.summary.shortageCostMinor} tone="danger" />
      ),
    },
    {
      key: "overage", header: "الزيادة", numeric: true,
      cell: (r) => (
        r.summary.linesMeasured === 0
          ? <span className="text-muted">غير معروف</span>
          : r.summary.linesOver === 0 ? <span className="text-muted">لا زيادة</span>
            : <span className="text-info"><Money minor={r.summary.overageCostMinor} /></span>
      ),
    },
    {
      key: "rate", header: "النقص من الاستهلاك", numeric: true,
      cell: (r) => (
        <span className="nums">
          {r.summary.shortageRateBp === null ? "غير محسوبة" : formatBp(-r.summary.shortageRateBp)}
          {!r.summary.consumptionCostComplete && <span className="text-muted"> *</span>}
        </span>
      ),
    },
    {
      key: "net", header: "الصافي", numeric: true, secondary: true,
      cell: (r) => r.summary.linesMeasured === 0 ? <span className="text-muted">لم يُقَس</span> : <Money minor={r.summary.netCostMinor} />,
    },
    {
      key: "items", header: "الأصناف المعدودة", numeric: true, secondary: true,
      cell: (r) => <span className="nums"><T s="{0} من {1}" a={[r.itemsCounted, r.itemsInScope]} /></span>,
    },
  ];

  return (
    <PageShell
      user={user}
      width="wide"
      title="سجل الجرد"
      intro="يبقى كل جرد مقفل كما أُقفل، فلا تغيّره وصفة عُدّلت بعده ولا فاتورة وصلت لاحقاً."
    >
      {drafts.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-accent-line bg-accent-soft/60 px-4 py-3">
          <p className="min-w-0 flex-1 basis-60 text-sm">
            <strong>{drafts.length === 1 ? "جرد لم يُقفل بعد:" : "جرود لم تُقفل بعد:"}</strong>{" "}
            {drafts.map((d) => `أسبوع ${formatWeek(d.periodStart, d.periodEnd)}`).join("، ")}. لا يدخل في السجل ولا في الاتجاه حتى يُقفل.
          </p>
          <LinkButton href={drafts.length === 1 ? `/inventory/counts/${drafts[0].id}` : "/inventory"} variant="primary" size="sm">أكمله</LinkButton>
        </div>
      )}

      {latest && (
        <Section title={`آخر جرد مقفل — أسبوع ${formatWeek(latest.periodStart, latest.periodEnd)}`} className="mb-10 mt-0!">
          {comparable && (
            /* الرقمُ وحده لا يقول «أهذا كثير؟» — فيُقابَل بالأسبوع الذي قبله، بالنسبة لا بالمبلغ وحده (المبيعاتُ تتغيّر) */
            <p className="mb-3 text-sm leading-relaxed text-ink-soft">
              {rateNow !== null && ratePrev !== null ? (
                <>
                  نقص هذا الجرد <strong className="nums text-ink">{share(rateNow)}</strong> من الاستهلاك المتوقع،{" "}
                  {Math.abs(rateNow - ratePrev) < 50
                    ? <>مثل الجرد الذي قبله تقريباً (<span className="nums">{share(ratePrev)}</span>).</>
                    : rateNow > ratePrev
                      ? <>وكان <span className="nums">{share(ratePrev)}</span> في الجرد الذي قبله، <strong className="text-danger">فزاد الفاقد</strong>.</>
                      : <>وكان <span className="nums">{share(ratePrev)}</span> في الجرد الذي قبله، <strong className="text-ok">فقلّ الفاقد</strong>.</>}
                </>
              ) : (
                <>النقص <Money minor={latest.summary.shortageCostMinor} /> مقابل <Money minor={previous.summary.shortageCostMinor} /> في الجرد الذي قبله، ونسبته من الاستهلاك غير محسوبة في أحدهما.</>
              )}
              {" "}<Link href="/inventory/trend" className="font-bold text-accent underline-offset-4 hover:underline">الاتجاه عبر كل الجرود</Link>
            </p>
          )}
          <VarianceSplit
            shortage={latest.summary.shortageCostMinor}
            overage={latest.summary.overageCostMinor}
            linesShort={latest.summary.linesShort}
            linesOver={latest.summary.linesOver}
            showAmounts
            measured={latest.summary.linesMeasured > 0}
          />
        </Section>
      )}

      <DataTable
        columns={columns}
        rows={rows}
        keyOf={(r) => r.id}
        hrefOf={(r) => `/inventory/counts/${r.id}`}
        searchOf={(r) => `${formatWeek(r.periodStart, r.periodEnd)} ${r.periodStart} ${r.branchName ?? ""}`}
        searchLabel={manyBranches ? "ابحث بالأسبوع أو الفرع" : "ابحث بالأسبوع أو الشهر"}
        empty={
          <EmptyState
            icon={ClipboardCheck}
            title="لا يوجد جرد في السجل بعد."
            hint={setup.openCountId
              ? "لديك جرد مفتوح. أكمله وأقفله ليظهر هنا بأرقامه النهائية."
              : progress.next === "catalog"
                ? "يمتلئ السجل عند إقفال أول جرد. ابدأ بكتالوج فودكس، ثم ملف المبيعات، ثم العدّ."
                : progress.next === "sales"
                  ? "الكتالوج جاهز. ارفع ملف مبيعات الأسبوع، ثم ابدأ أول جرد."
                  : "كل شيء جاهز. ابدأ أول جرد أسبوعي وأقفله ليظهر هنا."}
            action={
              setup.openCountId ? <LinkButton href="/inventory" variant="primary" size="sm">أكمل الجرد المفتوح</LinkButton>
                : progress.next === "catalog" ? <LinkButton href="/inventory/import#catalog" variant="primary" size="sm">ارفع كتالوج فودكس</LinkButton>
                  : progress.next === "sales" ? <LinkButton href="/inventory/import#sales" variant="primary" size="sm">ارفع ملف المبيعات</LinkButton>
                    : <LinkButton href="/inventory#start" variant="primary" size="sm">ابدأ جرداً</LinkButton>
            }
          />
        }
      />
      {rows.some((r) => !r.summary.consumptionCostComplete) && (
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          * النسبة غير مكتملة: تكلفة جزء من استهلاك ذلك الأسبوع غير معروفة، فحُسبت النسبة على المعروف منه فقط.
        </p>
      )}
      {/* الهدرُ يُقرأ بعد الجدول، وعطبُه لا يُسقط السجلّ */}
      <SectionBoundary what="لوحة الهدر">
        <Suspense fallback={null}>
          <WasteBoardSection />
        </Suspense>
      </SectionBoundary>
    </PageShell>
  );
}
