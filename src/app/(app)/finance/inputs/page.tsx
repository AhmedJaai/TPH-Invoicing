import { redirect } from "next/navigation";
import { ArrowRight, CheckCircle2, ChevronLeft, CircleDashed, HandCoins, ListChecks, Lock, Plus, Zap } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { PostAction } from "@/components/post-action";
import { DeclarationForm, type SpreadCandidate } from "@/components/finance-declaration-form";
import { UtilityMonths } from "@/components/utility-months";
import { DataTable, EmptyState, LinkButton, NoAccess, Section, type Column } from "@/components/ui";
import { CATEGORY_LABEL, isTxCategory, type TxCategory } from "@/lib/bank/rules";
import { monthsBetween, spreadShare } from "@/lib/finance/pnl";
import { formatRiyalsDisplay } from "@/lib/money";
import { countNoun, countNounGen, MONTH } from "@/lib/arabic";
import { currentMonthRiyadh, formatDay, formatMonth } from "@/lib/riyadh-time";
import { DECLARABLE_CATEGORIES, loadDeclarations, loadPnlSeries, loadSpreadCandidates, loadUnassignedUtilityBills } from "@/services/profit.service";
import { loadCashCustody } from "@/services/app-settings.service";
import { CashCustodyChoice } from "@/components/cash-custody";
import Link from "next/link";
import { closedMonthsAmong } from "@/services/month-guard";
import { addMonths } from "@/lib/filing";
import { db } from "@/db";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** ما يُقرّ به: مصروفاتُ تشغيلٍ قد تقع خارج الكشف أو تُدفَع دفعةً لأشهر. */
const CATEGORIES: readonly TxCategory[] = DECLARABLE_CATEGORIES;
const KIND_LABEL = { SPREAD: "دفعة موزّعة", OFF_BOOK: "خارج الكشف (شهرياً)", MEMO: "للعلم (لا يُطرح من الربح)", NONE: "لا يوجد" } as const;

/**
 * ما لا يراه الكشف — الإيجارُ الذي يغطّي أشهراً، والراتبُ النقديّ، وما يُدفَع من حسابٍ
 * شخصيّ. بدونه يبقى الشهرُ «ربحاً قبل كذا». إقرارٌ يُقرأ فوق الدفاتر، لا قيدٌ فيها.
 */
export default async function FinanceInputsPage({ searchParams }: { searchParams: Promise<{ month?: string; category?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/inputs");
  if (!can(user.role, "amounts:view")) {
    return <PageShell user={user} title="ما لا يظهر في الكشف"><NoAccess what="إضافات المالك" /></PageShell>;
  }
  const q = await searchParams;
  const month = q.month && MONTH_RE.test(q.month) ? q.month : currentMonthRiyadh();
  const category: TxCategory = q.category && isTxCategory(q.category) && CATEGORIES.includes(q.category) ? q.category : "RENT";
  const canEdit = can(user.role, "month:close");

  const [declarations, series, custody, utilityBills, ...lists] = await Promise.all([loadDeclarations(), loadPnlSeries(), loadCashCustody(), loadUnassignedUtilityBills(), ...CATEGORIES.map((c) => loadSpreadCandidates(c))]);
  /* ما يغطّي شهراً مقفلاً لا يُسحب (٠٩٦) — يُقال قبل الضغط لا بعده */
  const closed = await closedMonthsAmong(db, declarations.flatMap((d) => monthsBetween(d.fromMonth, d.toMonth)));
  /* أشهرُ كلّ دفعةٍ يصحّ نسبتُها إليها (شهرُها وستّةٌ قبله) — ما أُقفل منها يُقال قبل الضغط */
  const utilityMonths = new Set(utilityBills.flatMap((b) => Array.from({ length: 7 }, (_, i) => addMonths(b.day.slice(0, 7), -i))));
  const utilityClosed = [...(await closedMonthsAmong(db, [...utilityMonths]))].sort();
  const candidates: Record<string, SpreadCandidate[]> = {};
  CATEGORIES.forEach((c, i) => {
    candidates[c] = lists[i].map((t) => ({ id: t.id, day: t.day, dayLabel: formatDay(t.day), amountText: formatRiyalsDisplay(t.amountMinor), label: t.label, spread: t.spread }));
  });
  /* إيجارٌ في الكشف لم يُقَل كم شهراً يغطّي — أوّلُ ما يُسأل عنه */
  const lumps = lists[CATEGORIES.indexOf("RENT")].filter((t) => !t.spread);
  const sorted = [...declarations].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  /*
    ما بقي أن يقوله صاحبُ المقهى — من نواقص قائمة الدخل نفسِها (`pnl.gaps`) في الأشهر التي
    انتهت، لا قاعدةٌ ثانية. الإيجارُ والرواتبُ الغائبان يُسألان مرّةً لكلّ أشهرهما، والدفعةُ
    التي لم يُقَل كم تغطّي تُسأل بحركتها، وما يُكمَل من صفحةٍ أخرى (جردٌ، كشفٌ) يُقال بوجهته.
  */
  const current = currentMonthRiyadh();
  const finished = series.filter((v) => v.month < current);
  const missing = new Map<"RENT" | "SALARY", string[]>();
  const elsewhere = new Map<string, { label: string; action: string; href: string; months: string[] }>();
  for (const v of finished) {
    for (const g of v.pnl.gaps) {
      if (g.id === "RENT" || g.id === "SALARY") missing.set(g.id, [...(missing.get(g.id) ?? []), v.month]);
      else if (g.id === "COGS_IS_PURCHASES" || g.id === "NO_BANK" || g.id === "BANK_DAYS") {
        const key = g.id === "COGS_IS_PURCHASES" ? "stock" : "bank";
        const e = elsewhere.get(key) ?? { label: key === "stock" ? "جرد أول الشهر وآخره" : "كشف البنك كاملاً", action: g.action, href: g.href, months: [] };
        e.months.push(v.month);
        elsewhere.set(key, e);
      }
    }
  }
  const spanOf = (months: string[]) => { const s = [...months].sort(); return { from: s[0], to: s.at(-1)! }; };
  const monthsText = (months: string[]) => [...months].sort().map(formatMonth).join("، ");
  const open = lumps.length + missing.size + (custody.value === null ? 1 : 0);
  /* رابطٌ جاء بفئةٍ لا بندَ لها في القائمة (من «أضف ما لا يظهر في الكشف») يفتح النموذجَ العامّ */
  const askedElsewhere = !!q.category && !(q.category === "RENT" && lumps.length > 0) && !missing.has(q.category as "RENT" | "SALARY");
  const forms = { categories: CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] })), candidates };

  /*
    ما نُسب إلى شهرٍ واحد من فواتير المرافق (عشرون سطراً متشابهاً) جدولٌ وحده، وما أُضيف (إيجار، راتب،
    إهلاك) جدولٌ وحده — كانت اثنتين وثلاثين بطاقةً، على أكثرها الجملةُ نفسها عن الشهر المقفل.
  */
  type Declaration = (typeof sorted)[number];
  const isBill = (d: Declaration) => d.category === "UTILITY" && d.kind === "SPREAD" && d.fromMonth === d.toMonth;
  const added = sorted.filter((d) => !isBill(d));
  const assignedBills = sorted.filter(isBill).sort((a, b) => b.fromMonth.localeCompare(a.fromMonth) || a.label.localeCompare(b.label));
  const withdraw: Column<Declaration> = {
    key: "act", header: "", align: "end",
    cell: (d) => !canEdit ? null
      : monthsBetween(d.fromMonth, d.toMonth).some((m) => closed.has(m))
        ? <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-muted" title="يغطي شهراً مقفلاً، فأعد فتحه لتسحبه"><Lock className="h-3 w-3" strokeWidth={2} aria-hidden />شهر مقفل</span>
        : <PostAction url="/api/finance/declaration" body={{ action: "void", id: d.id }} variant="quiet" done="سُحبت الإضافة">اسحبها</PostAction>,
  };
  const columns: readonly Column<Declaration>[] = [
    {
      key: "label", header: "ما أضفته", primary: true,
      cell: (d) => <span><span className="font-bold">{d.label}</span><span className="block text-[11px] font-normal text-muted">{CATEGORY_LABEL[d.category]} · {KIND_LABEL[d.kind]}</span></span>,
    },
    {
      key: "span", header: "يغطّي",
      cell: (d) => {
        const months = monthsBetween(d.fromMonth, d.toMonth);
        return (
          <span className="text-xs text-ink-soft">
            {d.fromDay && d.toDay ? <T s="من {0} إلى {1} بالأيام" a={[formatDay(d.fromDay), formatDay(d.toDay)]} />
              : d.fromMonth === d.toMonth ? formatMonth(d.fromMonth)
              : <T s="من {0} إلى {1} ({2})" a={[formatMonth(d.fromMonth), formatMonth(d.toMonth), countNoun(months.length, MONTH)]} />}
            {/* بالأيّام: حصّةُ كلّ شهرٍ تختلف — تُسرد لا «بواقع» واحد */}
            {d.kind === "SPREAD" && d.fromDay && d.toDay && (
              <span className="mt-0.5 block text-[11px] text-muted">{months.map((m) => `${formatMonth(m)} ${formatRiyalsDisplay(spreadShare(d.amountMinor, d.fromMonth, d.toMonth, m, { fromDay: d.fromDay!, toDay: d.toDay! }))}`).join(" · ")}</span>
            )}
          </span>
        );
      },
    },
    { key: "amount", header: "المبلغ", numeric: true, cell: (d) => (d.kind === "NONE" ? <span className="text-xs text-muted">لا يوجد</span> : <Money minor={d.amountMinor} />) },
    {
      key: "monthly", header: "في الشهر", numeric: true, secondary: true,
      cell: (d) => d.kind === "NONE" ? <span className="text-muted">—</span>
        : d.kind !== "SPREAD" ? <Money minor={d.amountMinor} />
        : d.fromDay && d.toDay ? <span className="text-[11px] text-muted">بالأيام</span>
        : <Money minor={spreadShare(d.amountMinor, d.fromMonth, d.toMonth, d.fromMonth)} />,
    },
    withdraw,
  ];
  const billColumns: readonly Column<Declaration>[] = [
    /* الشهرُ عمودٌ — فلا يُعاد في اسم الفاتورة */
    { key: "label", header: "الفاتورة", primary: true, cell: (d) => <bdi className="font-bold">{d.label.split(" — ")[0]}</bdi> },
    { key: "month", header: "شهرها", cell: (d) => <span className="text-xs text-ink-soft">{formatMonth(d.fromMonth)}</span> },
    { key: "amount", header: "المبلغ", numeric: true, cell: (d) => <Money minor={d.amountMinor} /> },
    withdraw,
  ];

  return (
    <PageShell
      user={user}
      title="ما لا يظهر في الكشف"
      intro="ما لا يعرفه النظام إلا منك: إيجار دُفع عن أشهر، وراتب نقدي، وما يُدفع من حساب شخصي. أجب مرة واحدة فيكتمل ربح الشهر."
      actions={<LinkButton href={`/finance?month=${month}`} variant="quiet" size="sm" icon={ArrowRight}>قائمة الدخل</LinkButton>}
    >
      <Section title="ما بقي أن تخبر به النظام" icon={ListChecks} count={open}
        hint="كل بند يكمل رقماً في قائمة الدخل. أجب عنه هنا مرة واحدة، فيدخل الأشهر كلها باسمه ويُسحب متى شئت.">
        <ol className="space-y-2">
          {lumps.map((t) => (
            <Item key={t.id} open={q.category === "RENT"} title={<T s="إيجار {0} في {1}: كم شهراً يغطّي؟" a={[<Money key="0" minor={t.amountMinor} currency />, <bdi key="1">{formatDay(t.day)}</bdi>]} />}
              detail="حالياً يتحمّل شهر الدفع المبلغ كله، وتبقى الأشهر الأخرى «ربحاً قبل الإيجار». حدّد أشهره فيُوزَّع عليها.">
              {canEdit && <DeclarationForm {...forms} bare kinds={["SPREAD"]} defaults={{ category: "RENT", month: t.day.slice(0, 7), kind: "SPREAD", txId: t.id }} />}
            </Item>
          ))}
          {[...missing].map(([cat, months]) => {
            const { from, to } = spanOf(months);
            return (
              <Item key={cat} open={q.category === cat}
                title={<T s="{0}: لا يظهر في الكشف في {1}" a={[CATEGORY_LABEL[cat], countNounGen(months.length, MONTH)]} />}
                detail={<T s="{0}. إن دفعته نقداً أو من حساب شخصي فاكتب مبلغ الشهر، وإن لم يكن عليك فاختر «لا يوجد». وإلى أن تجيب يبقى ربح هذه الأشهر «ربحاً قبل {1}»." a={[monthsText(months), cat === "RENT" ? "الإيجار" : "الرواتب"]} />}>
                {canEdit && <DeclarationForm {...forms} bare kinds={cat === "RENT" ? ["OFF_BOOK", "SPREAD", "NONE"] : ["OFF_BOOK", "NONE"]} defaults={{ category: cat, month: from, toMonth: to, kind: "OFF_BOOK" }} />}
              </Item>
            );
          })}
          {custody.value === null && (
            <Item title="نقد الصندوق: أين يذهب بعد الإقفال؟" open
              detail="يعرف فودكس كم دخل نقداً، ولا يعرف هل بقي عندك أم صُرف على المقهى. جوابك يغيّر تفسير الهامش والمستشار، ولا يغيّر رقماً.">
              {can(user.role, "bank:edit") && <CashCustodyChoice value={null} />}
            </Item>
          )}
          {open === 0 && (
            <li className="flex items-center gap-3 rounded-xl border border-ok/30 bg-ok-bg px-4 py-3 text-sm font-bold text-ok">
              <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden />
              لا شيء ينقص قائمة الدخل مما تقوله أنت. كل شهر انتهى يعرف إيجاره ورواتبه.
            </li>
          )}
        </ol>
        {!canEdit && open > 0 && <p className="mt-3 text-xs text-muted">يجيب عن هذه البنود من لديه صلاحية إقفال الشهر.</p>}

        {elsewhere.size > 0 && (
          <ul className="mt-4 space-y-2" aria-label="ما يُكمَل من صفحته">
            {[...elsewhere.values()].map((e) => (
              <li key={e.href}>
                <Link href={e.href} className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-raised px-4 py-3 text-sm shadow-raised hover:border-accent-line">
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="font-bold">{e.label}</span>
                    <span className="block text-xs text-muted"><T s="ينقص {0}، ويُكمَل من صفحته لا من هنا." a={[monthsText(e.months)]} /></span>
                  </span>
                  <span className="flex items-center gap-1 text-xs font-bold text-accent">{e.action}<ChevronLeft className="h-4 w-4" aria-hidden /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {utilityBills.length > 0 && (
        <Section id="utilities" title="فواتير المرافق: لأي شهر دُفعت كل دفعة؟" icon={Zap} count={utilityBills.length}
          hint="الكهرباء والاتصالات تُدفع بعد شهر استهلاكها. انسب كل دفعة إلى شهرها فيحملها ربحُ ذلك الشهر لا شهر الدفع. الشهر المقترح من تواريخ الدفع وحدها، فراجعه على الفاتورة.">
          {canEdit
            ? <UtilityMonths
                closed={utilityClosed}
                bills={utilityBills.map((b) => ({ id: b.id, dayLabel: formatDay(b.day), payMonth: b.day.slice(0, 7), amountText: formatRiyalsDisplay(b.amountMinor), account: b.account, suggested: b.suggested, twin: b.twin }))}
              />
            : <p className="text-xs text-muted">ينسبها من لديه صلاحية إقفال الشهر.</p>}
        </Section>
      )}

      {canEdit && (
        <details className="group mt-10" open={askedElsewhere || undefined}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-[15px] font-bold">
            <Plus className="h-[18px] w-[18px] text-muted transition-transform duration-200 group-open:rotate-45 motion-reduce:transition-none" aria-hidden />
            أضف شيئاً آخر لا يراه الكشف
          </summary>
          <p className="mb-3 mt-1 max-w-3xl text-xs leading-relaxed text-muted">مصروف شهري خارج الكشف، أو دفعة تغطي أشهراً، أو رقم للعلم كإهلاك جهاز.</p>
          <DeclarationForm {...forms} defaults={{ category, month, kind: category === "RENT" && lumps.length > 0 ? "SPREAD" : "OFF_BOOK" }} />
        </details>
      )}

      <Section title="ما أضفته" icon={HandCoins} count={added.length} hint="يظهر كل ما تضيفه في قائمة الدخل ضمن أشهره وباسمه، وإذا سحبته عاد الشهر إلى ما يظهره الكشف. وما غطّى شهراً مقفلاً يُسحب بعد إعادة فتح شهره.">
        <DataTable
          columns={columns} rows={added} keyOf={(d) => d.id}
          empty={<EmptyState icon={HandCoins} title="لم تضف شيئاً بعد." hint="بدون الإيجار والرواتب يبقى رقم الشهر «ربحاً قبل الإيجار»، لا «صافي الربح»." />}
        />
      </Section>

      {assignedBills.length > 0 && (
        <Section title="فواتير مرافق نُسبت إلى شهرها" icon={Zap} count={assignedBills.length} hint="دفعات من الكشف نقلتها إلى شهر استهلاكها، فيحملها ربح ذلك الشهر لا شهر الدفع.">
          <DataTable
            columns={billColumns} rows={assignedBills} keyOf={(d) => d.id}
            searchOf={(d) => `${d.label} ${formatMonth(d.fromMonth)}`} searchLabel="ابحث بالجهة أو الشهر"
          />
        </Section>
      )}
    </PageShell>
  );
}

/** بندٌ في القائمة: سؤالٌ بجوابه داخله — يُفتح بضغطة، ومفتوحٌ حين جاء الرابطُ لأجله. */
function Item({ title, detail, open, children }: { title: React.ReactNode; detail: React.ReactNode; open?: boolean; children?: React.ReactNode }) {
  return (
    <li className="rounded-xl border border-warn/30 bg-raised shadow-raised">
      <details className="group" open={open || undefined}>
        <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 px-4 py-3">
          <CircleDashed className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">{title}</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-ink-soft">{detail}</span>
          </span>
          <ChevronLeft className="mt-0.5 h-4 w-4 shrink-0 text-muted transition-transform duration-200 group-open:-rotate-90 motion-reduce:transition-none" aria-hidden />
        </summary>
        {children && <div className="border-t border-line-soft px-4 pb-4 pt-3">{children}</div>}
      </details>
    </li>
  );
}
