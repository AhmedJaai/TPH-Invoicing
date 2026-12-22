import type { AttentionItem } from "@/lib/attention";
import type { CashAnswer } from "@/lib/cash-answer";
import type { WeekDue } from "@/lib/cash-outlook";
import type { StreamView } from "@/lib/design-stream";
import type { DesignVersion } from "@/lib/design-version";
import type { PulseView } from "@/lib/pulse";
import type { SinceYesterday } from "@/lib/since-yesterday";
import { SinceYesterdayLine } from "@/components/since-yesterday";
import { CashVerdict } from "../cash-verdict";
import { Stage } from "../context";
import { TimeStream } from "../time-stream";
import { Decisions, PanelHead, SalesCurve, SalesFoot, SalesToday, WeekScale, type HomeCash } from "./pieces";

/**
 * «اليوم» في النسخ الأربع — القطعُ نفسُها بأرقامها، والترتيبُ والحجمُ لكلّ نسخة:
 *   أ صفحةُ تقريرٍ تُقرأ من أعلى · ب لوحٌ رئيسيّ وثلاثةٌ تسانده · ج خطُّ الزمن أوّلاً · د لوحُ ب هو خطُّ ج.
 */
export interface HomeProps {
  design: DesignVersion;
  knowsNothing: boolean;
  pulse: PulseView | null;
  cash: HomeCash | null;
  week: WeekDue | null;
  weekNote: string | null;
  stream: { answer: CashAnswer; view: StreamView } | null;
  items: readonly AttentionItem[];
  total: number;
  attentionSince: SinceYesterday | null;
  trend: React.ReactNode;
  course: React.ReactNode;
  owed: React.ReactNode;
  purchases: React.ReactNode;
  close: React.ReactNode;
  attendance: React.ReactNode;
  changes: React.ReactNode;
}

export function HomeDesign(p: HomeProps) {
  if (p.knowsNothing) return <Decisions items={p.items} total={p.total} roomy />;
  if (p.design === "a") return <Ledger {...p} />;
  if (p.design === "c") return <Stream {...p} />;
  return <Desk {...p} />;
}

const since = (p: HomeProps) => p.attentionSince && <SinceYesterdayLine s={p.attentionSince} kind="count" quietWithoutSnapshot />;

/* ── أ: صفحةٌ واحدة، كلُّ سؤالٍ بجوابه تحته، وخطٌّ رفيع بين سؤالٍ وسؤال ── */
function Ledger(p: HomeProps) {
  const rule = "border-t border-(--rule) pt-7 mt-9";
  return (
    <div className="settle">
      <section aria-label="مبيعات اليوم" className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
        <div>
          <PanelHead title="مبيعات اليوم" href="/finance/sales" link="بالتفصيل" />
          <div className="mt-4"><SalesToday pulse={p.pulse} size="hero" /></div>
          {p.pulse && <SalesFoot pulse={p.pulse} className="mt-5" />}
        </div>
        {p.pulse && <SalesCurve pulse={p.pulse} className="h-56" />}
      </section>

      {p.cash && (
        <section aria-label="البنك وهذا الأسبوع" className={`grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)] ${rule}`}>
          <div>
            <PanelHead title="هل يكفي ما في البنك؟" href="/cash" link="يوماً بيوم" />
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">الشريطان على مقياس واحد: ما في الحساب، وما يخرج منه خلال سبعة أيام.</p>
          </div>
          <WeekScale cash={p.cash} week={p.week} note={p.weekNote} />
        </section>
      )}

      <section className={rule}>
        <PanelHead title="أهم ما ينتظر قرارك" href="/attention" link="القائمة كاملة"><span className="nums ms-2 text-muted">{p.total > 0 ? p.total : ""}</span></PanelHead>
        {since(p)}
        <Decisions items={p.items} total={p.total} roomy />
      </section>

      <div className="mt-9">{p.course}</div>
      {p.trend}

      <div className="mt-9 grid grid-cols-[minmax(0,1fr)] gap-x-12 md:grid-cols-2">{p.owed}{p.purchases}</div>
      <div className="mt-9 grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-10 lg:grid-cols-2">
        <div className="min-w-0 space-y-10">{p.close}{p.attendance}</div>
        <section className="min-w-0"><h2 className="mb-3 text-sm font-bold">ما تغيّر هذا الأسبوع</h2>{p.changes}</section>
      </div>
    </div>
  );
}

/* ── ب و د: لوحٌ كبير يحمل سؤالَ الصباح، وثلاثةٌ بجانبه ── */
function Desk(p: HomeProps) {
  const stream = p.design === "d" ? p.stream : null;
  return (
    <div className="settle bench">
      {stream ? (
        <div className="min-w-0 lg:col-span-12">
          <Stage to="/cash">
            <section className="bench-panel" aria-label="النقد القادم">
              <TimeStream view={stream.view} answer={<CashVerdict a={stream.answer} />} href="/cash" />
            </section>
          </Stage>
        </div>
      ) : (
        <div className="min-w-0 lg:col-span-8">
          <Stage to="/finance/sales">
            <section className="bench-panel h-full" aria-label="مبيعات اليوم">
              <PanelHead title="مبيعات اليوم" href="/finance/sales" link="المبيعات بالتفصيل" />
              <div className="mt-4"><SalesToday pulse={p.pulse} size="hero" /></div>
              {p.pulse && <div className="mt-7"><SalesCurve pulse={p.pulse} className="h-56 xl:h-64" /></div>}
              {p.pulse && <SalesFoot pulse={p.pulse} className="mt-auto pt-5" />}
            </section>
          </Stage>
        </div>
      )}

      <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5 ${stream ? "md:grid-cols-2 lg:col-span-12 lg:grid-cols-3" : "content-start lg:col-span-4"}`}>
        {stream && (
          <Stage to="/finance/sales">
            <section className="bench-panel" aria-label="مبيعات اليوم">
              <PanelHead title="مبيعات اليوم" href="/finance/sales" link="بالتفصيل" />
              <div className="mt-3"><SalesToday pulse={p.pulse} size="panel" /></div>
              {p.pulse && <div className="mt-5"><SalesCurve pulse={p.pulse} className="h-32" /></div>}
            </section>
          </Stage>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-3.5">
        <Stage to="/attention">
          <section className="bench-panel">
            <PanelHead title="يحتاج قرارك" href="/attention" link="كلها"><span className="nums ms-2 text-muted">{p.total > 0 ? p.total : ""}</span></PanelHead>
            {since(p)}
            <Decisions items={p.items} total={p.total} />
          </section>
        </Stage>
        {stream && p.close && <section className="bench-panel [&_.ui-section]:mt-0!">{p.close}</section>}
        </div>
        {!stream && p.cash && (
          <Stage to="/cash">
            <section className="bench-panel">
              <PanelHead title="البنك وهذا الأسبوع" href="/cash" link="يوماً بيوم" />
              <div className="mt-3"><WeekScale cash={p.cash} week={p.week} note={p.weekNote} /></div>
            </section>
          </Stage>
        )}
        {stream && <section className="bench-panel"><h2 className="mb-1 text-sm font-bold">ما تغيّر هذا الأسبوع</h2>{p.changes}</section>}
      </div>

      <div className="min-w-0 lg:col-span-12">{p.course}</div>
      {p.trend && <div className="min-w-0 *:mt-0! lg:col-span-12">{p.trend}</div>}
      <div className="grid min-w-0 lg:col-span-6">{p.owed}</div>
      <div className="grid min-w-0 lg:col-span-6">{p.purchases}</div>
      {!stream && (
        <div className="mt-6 min-w-0 space-y-8 lg:col-span-6">
          {p.close}
          <section><h2 className="mb-3 text-sm font-bold">ما تغيّر هذا الأسبوع</h2>{p.changes}</section>
        </div>
      )}
      {p.attendance && <div className={`mt-6 min-w-0 ${stream ? "lg:col-span-12" : "lg:col-span-6"}`}>{p.attendance}</div>}
    </div>
  );
}

/* ── ج: الزمنُ أوّلاً بعرض الشاشة، ثمّ اليومُ وقرارُه جنباً إلى جنب ── */
function Stream(p: HomeProps) {
  return (
    <div className="settle">
      {p.stream && (
        <Stage to="/cash">
          <section aria-label="النقد القادم" className="rounded-[26px] bg-(--field) p-5 sm:p-8">
            <TimeStream view={p.stream.view} answer={<CashVerdict a={p.stream.answer} />} href="/cash" tall />
          </section>
        </Stage>
      )}
      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-10 lg:grid-cols-2">
        <Stage to="/finance/sales">
          <section aria-label="مبيعات اليوم" className="min-w-0">
            <PanelHead title="مبيعات اليوم" href="/finance/sales" link="بالتفصيل" />
            <div className="mt-3"><SalesToday pulse={p.pulse} size="panel" /></div>
            {p.pulse && <div className="mt-5"><SalesCurve pulse={p.pulse} className="h-40" /></div>}
            {p.pulse && <SalesFoot pulse={p.pulse} className="mt-4" />}
          </section>
        </Stage>
        <Stage to="/attention">
          <section className="min-w-0">
            <PanelHead title="يحتاج قرارك" href="/attention" link="القائمة كاملة"><span className="nums ms-2 text-muted">{p.total > 0 ? p.total : ""}</span></PanelHead>
            {since(p)}
            <Decisions items={p.items} total={p.total} />
          </section>
        </Stage>
      </div>
      <div className="mt-10">{p.course}</div>
      {p.trend}
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">{p.owed}{p.purchases}</div>
      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-14 gap-y-10 lg:grid-cols-2">
        <div className="min-w-0 space-y-10">{p.close}{p.attendance}</div>
        <section className="min-w-0"><h2 className="mb-3 text-sm font-bold">ما تغيّر هذا الأسبوع</h2>{p.changes}</section>
      </div>
    </div>
  );
}
