import { redirect } from "next/navigation";
import { ArrowUpRight, CircleCheck, Coffee, HelpCircle, Megaphone, MoonStar, PackageX, PiggyBank, Scissors, Sparkles, Tag, Tags, Utensils, type LucideIcon } from "lucide-react";
import { Unknown } from "@/components/finance-bits";
import { T } from "@/components/i18n/t";
import { Rough } from "@/components/course-bar";
import { Money } from "@/components/money";
import { PageShell } from "@/components/page-shell";
import { PriceTrialCard, type TrialItem } from "@/components/price-trial";
import { Badge, Callout, Card, DataTable, EmptyState, KeyFigure, LinkButton, NoAccess, Section, type Column } from "@/components/ui";
import { DAY, NIGHT, ORDER, PRODUCT, countNoun, countNounGen } from "@/lib/arabic";
import { formatShare, formatUnits, formatWholeShare } from "@/lib/finance/format";
import { priceTrial, type MenuFamily, type MenuVerdict } from "@/lib/finance/menu";
import type { PriceEvent, PriceVerdict, PromoEvent } from "@/lib/finance/price-change";
import type { AbsenceItem, AbsenceView } from "@/lib/growth/absence";
import { can } from "@/lib/permissions";
import { formatClock, formatDay, formatRange } from "@/lib/riyadh-time";
import { WEEKDAY_LABEL } from "@/lib/sales/weekday-habit";
import { currentUser } from "@/lib/session";
import { loadMenuPage } from "@/services/menu.service";

export const dynamic = "force-dynamic";
const TITLE = "القائمة";

const VERDICT: Record<MenuVerdict, { label: string; tone?: "ok" | "warn" | "info" }> = {
  STAR: { label: "يحمل القائمة", tone: "ok" },
  PRICE: { label: "جرّب رفع سعره", tone: "warn" },
  SHOW: { label: "أبرزه", tone: "info" },
  QUIET: { label: "اتركه" },
  REVIEW: { label: "راجع بقاءه", tone: "warn" },
  NEW: { label: "ما زال جديداً" },
  UNKNOWN: { label: "كلفته غير معروفة" },
};

const CHANGE_WORD: Record<PriceVerdict, { label: string; tone?: "ok" | "danger" }> = {
  PAID: { label: "نفع", tone: "ok" }, LOST: { label: "لم يعوّض", tone: "danger" }, UNCLEAR: { label: "لا فرق يُعتدّ به" }, WAIT: { label: "يُقاس الآن" },
};

/** أصنافٌ تُعرض في كلّ بطاقة قبل الجدول. */
const SHOWN = 5;

/**
 * «القائمة» — ماذا أفعل بكلّ صنف؟ يُحكم بما يبقى من الواحد بالريال وبكم يُباع (`lib/finance/menu.ts`)، ويُجرَّب
 * السعرُ قبل تغييره، ويُقاس ما غُيّر من قبل من البيع نفسِه (`lib/finance/price-change.ts`).
 */
export default async function MenuPage({ searchParams }: { searchParams: Promise<{ sort?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/menu");
  if (!can(user.role, "amounts:view")) return <PageShell user={user} title={TITLE}><NoAccess what="ربح الأصناف" /></PageShell>;
  const [v, q] = [await loadMenuPage(), await searchParams];
  if (!v) {
    return (
      <PageShell user={user} title={TITLE} intro="ما يبقى لك من كل صنف، وماذا تفعل به.">
        <EmptyState icon={Coffee} title="لا يُعرف بعد" hint="يحتاج إلى مبيعات من فودكس ووصفات للأصناف." action={<LinkButton href="/inventory/recipes" size="sm">الوصفات</LinkButton>} />
      </PageShell>
    );
  }
  const weekly = (milli: number) => Math.round(milli / v.weeks);
  const of = (x: MenuVerdict) => v.menu.families.filter((f) => f.verdict === x);
  const trials = v.menu.families.flatMap((f): TrialItem[] => (f.keepUnitMinor === null || f.suspect || f.quantityMilli < 10_000 ? [] : [{ key: f.key, name: f.name, priceMinor: f.priceMinor, keepUnitMinor: f.keepUnitMinor, weeklyMilli: weekly(f.quantityMilli) }]));
  /* أوّلُ ما يُجرَّب: يُباع كثيراً ويُبقي أقلّ من غيره، والريالُ فيه لا يتجاوز عُشر سعره */
  const priceable = of("PRICE").filter((f) => f.priceMinor >= 10_00);
  const gain = (f: MenuFamily) => priceTrial({ priceMinor: f.priceMinor, keepUnitMinor: f.keepUnitMinor ?? 0, weeklyMilli: weekly(f.quantityMilli) }, 100);
  const first = [...priceable].sort((a, b) => (gain(b)?.weeklyMinor ?? 0) - (gain(a)?.weeklyMinor ?? 0))[0];
  const firstGain = first ? gain(first) : null;
  const top = v.menu.families[0];
  const unknown = of("UNKNOWN");
  const suspects = unknown.filter((f) => f.suspect);

  const columns: Column<MenuFamily>[] = [
    { key: "name", header: "الصنف", primary: true, cell: (f) => <>{f.name}<Missed f={f} weekly={weekly} /></>, sortBy: (f) => f.name },
    { key: "verdict", header: "القرار", meta: true, cell: (f) => <Badge tone={VERDICT[f.verdict].tone}>{VERDICT[f.verdict].label}</Badge>, sortBy: (f) => VERDICT[f.verdict].label },
    { key: "qty", header: "يُباع في الأسبوع", numeric: true, cell: (f) => <span className="nums">{formatUnits(roundUnits(weekly(f.quantityMilli)))}</span>, sortBy: (f) => f.quantityMilli },
    { key: "price", header: "سعره", numeric: true, cell: (f) => <Money minor={f.priceMinor} />, sortBy: (f) => f.priceMinor, secondary: true },
    { key: "unit", header: "يبقى من الواحد", numeric: true, cell: (f) => (f.keepUnitMinor === null || f.suspect ? <Unknown /> : <Money minor={f.keepUnitMinor} />), sortBy: (f) => (f.suspect ? null : f.keepUnitMinor) },
    { key: "keep", header: "يبقى في الأسبوع", numeric: true, headline: true, cell: (f) => (f.keepMinor === null || f.suspect ? <Unknown /> : <Money minor={weekly(f.keepMinor)} />), sortBy: (f) => (f.suspect ? null : f.keepMinor) },
    { key: "margin", header: "الهامش", numeric: true, cell: (f) => (f.marginBp === null || f.suspect ? <Unknown /> : formatShare(f.marginBp)), sortBy: (f) => (f.suspect ? null : f.marginBp), secondary: true },
  ];

  return (
    <PageShell user={user} width="wide" title={TITLE} intro="كم يبقى لك من كل صنف بعد الضريبة ومكوّناته، وماذا تفعل به.">
      <div className="ui-figures grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <KeyFigure icon={PiggyBank} label="يبقى من الصنف الواحد" value={<Money minor={v.menu.averageKeepUnitMinor} currency />}
          sub={<T s="متوسط كل ما بيع في أربعة أسابيع. منها تُدفع الرواتب والإيجار." a={[]} />} />
        {top?.keepMinor !== null && top && (
          <KeyFigure icon={Coffee} label="أكثر صنف يحمل المقهى" value={<span className="text-xl sm:text-2xl"><bdi>{top.name}</bdi></span>}
            sub={<T s="يبقى منه {0} في الأسبوع، وهو {1} من كل ما يبقى من القائمة." a={[<Money key="0" minor={weekly(top.keepMinor ?? 0)} />, formatShare(Math.round(((top.keepMinor ?? 0) * 10_000) / v.menu.keepMinor))]} />} />
        )}
        {first && firstGain && (
          <KeyFigure icon={Tag} label="أول سعر يستحق التجربة" value={<span className="text-xl sm:text-2xl"><bdi>{first.name}</bdi></span>} href="#trial"
            sub={<T s="ريال واحد فوق سعره يزيدك نحو {0} في الأسبوع ما دام لم يتركه أكثر من {1} من كل 100." a={[<Rough key="0" minor={firstGain.weeklyMinor} />, <span key="1" className="nums">{Math.round(firstGain.breakEvenLossBp / 100)}</span>]} />} />
        )}
      </div>

      {trials.length > 0 && (
        <Section id="trial" title="جرّب سعراً قبل أن تغيّره" icon={Tag} hint="السعر يُغيَّر في فودكس. وبعد أسبوعين من تغييره يظهر أثره في هذه الصفحة وحده، بلا أن تسجّل شيئاً.">
          <PriceTrialCard items={trials} initial={first?.key ?? trials[0].key} />
        </Section>
      )}

      <Section title="ماذا تفعل بكل صنف" icon={Utensils} hint="الحكم بالريال الذي يبقى من الواحد لا بنسبة الهامش: كيكة هامشها أقل من القهوة قد يبقى منها أكثر. والبارد والحار من المشروب نفسه صنف واحد.">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
          <Group icon={ArrowUpRight} title="يحمل القائمة" why="يُباع كثيراً ويبقى منه كثير. لا تدعه ينفد." items={of("STAR")} weekly={weekly} />
          <Group icon={Tag} title="جرّب رفع سعره" why="يُباع كثيراً ويبقى منه أقل من غيره. ريال واحد فيه يصنع فرقاً." items={of("PRICE")} weekly={weekly} />
          <Group icon={Megaphone} title="أبرزه" why="يبقى منه كثير ولا يعرفه إلا القليل. اقترحه عند الطلب وضعه في أول القائمة." items={of("SHOW")} weekly={weekly} />
          <Group icon={Scissors} title="راجع بقاءه" why="يُباع قليلاً ويبقى منه قليل، وله ما يُشترى له وحده." items={of("REVIEW")} weekly={weekly} own />
        </div>
        {of("QUIET").length > 0 && (
          <p className="mt-3 text-[13px] text-ink-soft"><T s="و{0} تُباع قليلاً ولا يكلفك بقاؤها شيئاً لأن مكوّناتها من أصناف أخرى: {1}." a={[countNoun(of("QUIET").length, PRODUCT), <bdi key="1">{of("QUIET").map((f) => f.name).join("، ")}</bdi>]} /></p>
        )}
        {unknown.length > 0 && (
          <Callout tone="warn" icon={HelpCircle} className="mt-3" title={`${countNoun(unknown.length, PRODUCT)} كلفتها غير معروفة`} action={<LinkButton href="/inventory/recipes" size="sm">أكمل الوصفات</LinkButton>}>
            <T s="{0}. ليست لها وصفة، أو في وصفتها مكوّن بلا كلفة، فلا يُحكم عليها." a={[<bdi key="0">{unknown.map((f) => f.name).join("، ")}</bdi>]} />
            {suspects.length > 0 && <> <T s="وفي وصفة {0} مكوّنات ناقصة: كلفتها المكتوبة {1} فقط." a={[<bdi key="0">{suspects[0].name}</bdi>, <Money key="1" minor={Math.round(((suspects[0].costMinor ?? 0) * 1000) / suspects[0].quantityMilli)} />]} /></>}
          </Callout>
        )}
      </Section>

      <Section id="absent" title="ما غاب عن البيع" icon={PackageX} hint="صنف لم يُبع قد يكون غير موجود لا غير مرغوب، ولا يسجّل فودكس متى نفد. فيُحسب من البيع نفسه: كم مرة كان يُنتظر أن يُطلب في الطلبات التي مرّت، ولم يُطلب ولا مرة. ومشروب الموظف يُعدّ دليلاً أن الصنف موجود.">
        <Absences view={v.absences} keepOf={(key) => v.menu.families.find((f) => f.key === key && !f.suspect)?.keepUnitMinor ?? null} />
      </Section>

      {(v.changes.length > 0 || v.promos.length > 0) && (
        <Section title="أسعار غيّرتها وعروض قدّمتها" icon={Tags} hint="يُكتشف تغيّر السعر من البيع نفسه. ويُقاس بأربعة أسابيع قبله وبعده، بعد حذف ما زاد أو نقص في باقي القائمة، وبكلفة المكوّنات اليوم.">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
            {v.changes.map((c) => <Change key={c.day + c.direction} c={c} />)}
            {v.promos.map((p) => <Promo key={p.from} p={p} />)}
          </div>
        </Section>
      )}

      <Section title="كل الأصناف" icon={Sparkles} count={v.menu.families.length} hint={`${formatRange(v.from, v.to)}، مقسومة على أربعة أسابيع. السعر متوسط ما بيع به شاملاً الضريبة وقبل خصم الطلب.`}>
        <DataTable columns={columns} rows={v.menu.families} keyOf={(f) => f.key} sort={q.sort ?? null} searchOf={(f) => f.name} />
      </Section>
    </PageShell>
  );
}

const roundUnits = (milli: number) => Math.round(milli / 1000) * 1000;
/** فاته من البيع في غيابه ما يستحقّ أن يُقال: عُشرُ ما بيع فأكثر. */
const missedEnough = (f: MenuFamily) => f.missedMilli * 10 >= f.quantityMilli && f.missedMilli >= 1000;

function Missed({ f, weekly }: { f: MenuFamily; weekly: (v: number) => number }) {
  if (!missedEnough(f)) return null;
  return <span className="block text-[11px] font-normal text-muted"><T s="غاب أياماً، ولولاها لبيع منه نحو {0} في الأسبوع" a={[<span key="0" className="nums">{formatUnits(roundUnits(weekly(f.quantityMilli + f.missedMilli)))}</span>]} /></span>;
}

/** ما قاله متوسّطُ الطلب — خبرٌ عمّا كان لا حكمٌ بأنّ الغياب سببُه. */
function Ticket({ item: i }: { item: Pick<AbsenceItem, "effect" | "usualTicketMinor" | "absentTicketMinor"> }) {
  if (i.effect === "UNKNOWN") return null;
  return i.effect === "LOWER"
    ? <span className="text-warn"><T s="متوسط الطلب في غيابه {0} بدل {1}" a={[<Money key="0" minor={i.absentTicketMinor} />, <Money key="1" minor={i.usualTicketMinor} />]} /></span>
    : <>متوسط الطلب في غيابه كالمعتاد</>;
}

function Absences({ view: a, keepOf }: { view: AbsenceView | null; keepOf: (key: string) => number | null }) {
  if (!a) return <p className="text-[13px] text-muted">لا يُعرف الآن: لم تُقرأ مبيعات فودكس منذ أكثر من يوم.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
      <Card padded={false}>
        <div className="px-4 pb-2 pt-4">
          <h3 className="flex items-center gap-2 text-sm font-bold">
            {a.now.length > 0 ? <PackageX className="h-4 w-4 text-warn" strokeWidth={2} aria-hidden /> : <CircleCheck className="h-4 w-4 text-ok" strokeWidth={2} aria-hidden />}
            {a.now.length > 0 ? <T s="غائب الآن: {0}" a={[countNoun(a.now.length, PRODUCT)]} /> : "لا صنف غائب الآن"}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">{a.items.length > 0 ? "وما غاب يوماً أو أكثر في الأسابيع الأربعة الأخيرة. الرقم ما كان يبقى لك من بيعه لو لم يطلب الزبون غيره." : "ولم يغب صنف يُباع عادةً يوماً كاملاً في الأسابيع الأربعة الأخيرة."}</p>
        </div>
        {a.items.length > 0 && (
          <ul className="divide-y divide-line-soft border-t border-line-soft">
            {a.items.map((i) => {
              const missed = i.gaps.reduce((s, g) => s + g.missedMilli, 0);
              const keep = keepOf(i.key);
              return (
                <li key={i.key} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-[13px]">
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 font-bold"><bdi>{i.name}</bdi>{i.gaps[0].backDay === null && <Badge tone="warn">غائب الآن</Badge>}</span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">
                      {i.gaps.map((g, n) => <span key={g.lastDay}>{n > 0 && " · "}{g.backDay ? <T s="غاب {0}" a={[formatRange(g.lastDay, g.backDay)]} /> : <T s="آخر بيع {0}" a={[formatDay(g.lastDay)]} />}</span>)}
                    </span>
                    <span className="block text-[11px] leading-relaxed text-muted"><Ticket item={i} /></span>
                  </span>
                  <span className="shrink-0 text-end">
                    <strong>{keep === null ? <Unknown /> : <Rough minor={Math.round((keep * missed) / 1000)} />}</strong>
                    <span className="block text-[11px] text-muted"><T s="نحو {0}" a={[<span key="0" className="nums">{formatUnits(roundUnits(missed))}</span>]} /></span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {(a.endsEarly.length > 0 || a.stopped.length > 0) && (
        <Card>
          {a.endsEarly.length > 0 && <h3 className="flex items-center gap-2 text-sm font-bold"><MoonStar className="h-4 w-4 text-accent" strokeWidth={2} aria-hidden />ينتهي قبل الإقفال</h3>}
          {a.endsEarly.map((e) => (
            <p key={e.key} className="mt-2 text-[13px] leading-relaxed">
              <T s="{0} لم يُبع بعد {1} تقريباً في {2} من آخر {3} ({4})، ويأتي بعد هذا الوقت نحو {5}." a={[
                <strong key="0"><bdi>{e.name}</bdi></strong>, <bdi key="1">{formatClock(new Date((e.medianMinute - RIYADH_MINUTES) * 60_000))}</bdi>,
                <span key="2" className="nums">{e.nights}</span>, countNounGen(e.ofNights, NIGHT), e.weekdays.map((d) => WEEKDAY_LABEL[d]).join(" و"), countNoun(Math.round(e.medianOrdersAfter / 10) * 10, ORDER),
              ]} />{" "}
              <span className="text-muted">{e.effect === "LOWER" ? "ومتوسط الطلب بعده أقل من المعتاد في مثل وقته." : e.effect === "SAME" ? "ومتوسط الطلب بعده كالمعتاد في مثل وقته، فلا يظهر أنه ينقصك." : ""}</span>
            </p>
          ))}
          {a.stopped.length > 0 && (
            <p className={`text-[13px] leading-relaxed text-ink-soft ${a.endsEarly.length > 0 ? "mt-3 border-t border-line-soft pt-3" : ""}`}>
              <T s="لم يُبع منذ أسبوعين أو أكثر، والأغلب أنه خرج من القائمة: {0}. فإن كان شيء منه ما زال معروضاً فاسأل عنه." a={[<span key="0">{a.stopped.map((s, n) => <span key={s.key}>{n > 0 && "، "}<bdi>{s.name}</bdi> ({formatDay(s.lastDay)})</span>)}</span>]} />
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
const RIYADH_MINUTES = 180;

function Group({ icon: Icon, title, why, items, weekly, own = false }: { icon: LucideIcon; title: string; why: string; items: readonly MenuFamily[]; weekly: (v: number) => number; own?: boolean }) {
  const more = items.length - SHOWN;
  return (
    <Card padded={false}>
      <div className="px-4 pb-2 pt-4">
        <h3 className="flex items-center gap-2 text-sm font-bold"><Icon className="h-4 w-4 text-accent" strokeWidth={2} aria-hidden />{title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted">{why}</p>
      </div>
      {items.length === 0 ? <p className="px-4 pb-4 text-xs text-muted">لا صنف هنا الآن.</p> : (
        <ul className="divide-y divide-line-soft border-t border-line-soft">
          {items.slice(0, SHOWN).map((f) => (
            <li key={f.key} className="flex items-baseline justify-between gap-3 px-4 py-2 text-[13px]">
              <span className="min-w-0">
                <span className="block truncate font-bold" title={f.name}><bdi>{f.name}</bdi></span>
                <span className="block truncate text-[11px] text-muted">
                  <T s="{0} في الأسبوع" a={[<span key="0" className="nums">{formatUnits(roundUnits(weekly(f.quantityMilli)))}</span>]} />
                  {missedEnough(f) && <> · <T s="ولولا غيابه نحو {0}" a={[<span key="0" className="nums">{formatUnits(roundUnits(weekly(f.quantityMilli + f.missedMilli)))}</span>]} /></>}
                  {own && f.own.length > 0 && <> · <T s="يُشترى له: {0}" a={[<bdi key="0">{f.own.join("، ")}</bdi>]} /></>}
                </span>
              </span>
              <span className="shrink-0 text-end"><strong><Money minor={f.keepUnitMinor ?? 0} /></strong> <span className="text-[11px] text-muted">من الواحد</span></span>
            </li>
          ))}
          {more > 0 && <li className="px-4 py-2 text-[11px] text-muted"><T s="و{0} في الجدول أدناه." a={[countNoun(more, PRODUCT)]} /></li>}
        </ul>
      )}
    </Card>
  );
}

const pct = (bp: number) => formatWholeShare(Math.abs(bp));

function Change({ c }: { c: PriceEvent }) {
  const word = CHANGE_WORD[c.verdict];
  const down = c.direction === "DOWN";
  const names = [...new Map(c.moves.map((m) => [`${m.name.replace(/^(Hot|Iced)\s+/i, "")}|${m.fromMinor}|${m.toMinor}`, m])).values()];
  const diff = c.actualKeepMinor - c.expectedKeepMinor;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold">{down ? "خفّضت أسعاراً" : "رفعت أسعاراً"} <span className="font-normal text-muted">{formatDay(c.day)}</span></h3>
        <Badge tone={word.tone}>{word.label}</Badge>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-muted">
        {names.slice(0, 6).map((m, i) => <span key={m.key}>{i > 0 && "، "}<bdi>{m.name.replace(/^(Hot|Iced)\s+/i, "")}</bdi> <T s="من {0} إلى {1}" a={[<Money key="0" minor={m.fromMinor} />, <Money key="1" minor={m.toMinor} />]} /></span>)}
      </p>
      {c.verdict === "WAIT" ? (
        <p className="mt-3 text-[13px]"><T s="يظهر الحكم بعد {0}." a={[countNounGen(c.daysLeft, DAY)]} /></p>
      ) : (
        <>
          <p className="mt-3 text-[13px] leading-relaxed">
            {down
              ? <T s="كان يلزم أن يزيد بيعها {0} لتعوّض السعر الأقل، و{1}." a={[<strong key="0">{pct(c.neededBp)}</strong>, <strong key="1">{c.gotBp >= 0 ? `زاد ${pct(c.gotBp)}` : `نقص ${pct(c.gotBp)}`}</strong>]} />
              : <T s="كان يجوز أن ينقص بيعها حتى {0}، و{1}." a={[<strong key="0">{pct(c.neededBp)}</strong>, <strong key="1">{c.gotBp >= 0 ? `زاد ${pct(c.gotBp)}` : `نقص ${pct(c.gotBp)}`}</strong>]} />}
            {c.verdict === "UNCLEAR" && " والفرق أصغر من أن يُنسب إلى السعر."}
          </p>
          <Pair before={c.expectedKeepMinor} after={c.actualKeepMinor} diff={diff} label="يبقى منها في الأسبوع" was="لو لم تغيّر" now="بعد التغيير" />
        </>
      )}
    </Card>
  );
}

function Promo({ p }: { p: PromoEvent }) {
  const more = p.usualMilli > 0 ? Math.round(((p.actualMilli - p.usualMilli) * 10_000) / p.usualMilli) : null;
  const diff = p.actualKeepMinor - p.usualKeepMinor;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold"><T s="عرض خصم {0}" a={[formatWholeShare(p.offBp)]} /> <span className="font-normal text-muted">{p.from === p.to ? formatDay(p.from) : formatRange(p.from, p.to)}</span></h3>
        <Badge tone={diff > 0 ? "ok" : "danger"}>{diff > 0 ? "نفع" : "لم يعوّض"}</Badge>
      </div>
      <p className="mt-1.5 text-xs text-muted"><T s="على {0}، في {1}." a={[countNounGen(p.items, PRODUCT), countNounGen(p.days, DAY)]} /></p>
      {more !== null && (
        <p className="mt-3 text-[13px] leading-relaxed"><T s="بيع في أيامه {0} من المعتاد في الأيام نفسها. وإن وافق عطلة فبعض الزيادة من العطلة لا من الخصم." a={[<strong key="0">{more >= 0 ? `أكثر بـ${pct(more)}` : `أقل بـ${pct(more)}`}</strong>]} /></p>
      )}
      <Pair before={p.usualKeepMinor} after={p.actualKeepMinor} diff={diff} label="بقي من المبيعات بعد المكوّنات" was="أيام معتادة" now="أيام العرض" />
    </Card>
  );
}

/** رقمان بشريطين على مقياسٍ واحد: ما كان يبقى وما بقي. */
function Pair({ before, after, diff, label, was, now }: { before: number; after: number; diff: number; label: string; was: string; now: string }) {
  const max = Math.max(before, after, 1);
  return (
    <div className="mt-3 border-t border-line-soft pt-3">
      <p className="mb-2 flex items-baseline justify-between gap-2 text-xs text-muted">{label}<strong className={diff < 0 ? "text-danger" : "text-ok"}><Money minor={Math.round(diff / 100) * 100} signed /></strong></p>
      {([[was, before, "bg-ink-soft/45"], [now, after, "bg-accent"]] as const).map(([name, v, color]) => (
        <div key={name} className="mt-1.5 grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-2 text-[12px]">
          <span className="text-ink-soft">{name}</span>
          <span className="h-2.5 rounded-full bg-sunken"><span className={`block h-full rounded-full ${color}`} style={{ width: `${Math.max(2, (v / max) * 100)}%` }} /></span>
          <Money minor={Math.round(v / 100) * 100} />
        </div>
      ))}
    </div>
  );
}
