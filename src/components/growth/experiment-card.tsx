import { ColumnChart } from "@/components/column-chart";
import { Money } from "@/components/money";
import { T } from "@/components/i18n/t";
import { Badge } from "@/components/ui";
import type { Tone } from "@/components/ui";
import { DAY, ORDER, countNoun } from "@/lib/arabic";
import { DECISION_LABEL, type ExperimentFields, type Verdict } from "@/lib/growth/experiment";
import { VERDICT_LABEL, scopeLabel } from "@/lib/growth/words";
import { formatDay, formatRange } from "@/lib/riyadh-time";
import type { ExperimentView, NoticedView } from "@/services/growth.service";
import { ExperimentDecide, ExperimentForm, ExperimentVoid } from "./experiment-form";

/**
 * تجربةٌ وحكمُها: ما غُيّر، وكم زاد أو نقص في الأسبوع، وأثبت الأثرُ أم خفت، وأسابيعُها تُرى.
 * وما لاحظه النظام وحده بطاقةٌ مثلها، زرُّها «سجّلها تجربة».
 */
const TONE: Record<Verdict, Tone | undefined> = {
  RUNNING: "info", UNKNOWN: undefined, NONE: undefined, UP: "ok", LIKELY_UP: "ok", DOWN: "danger", LIKELY_DOWN: "warn",
};

const Signed = ({ minor }: { minor: number }) => (
  <bdi dir="ltr" className="font-bold text-ink">{minor > 0 && <span className="nums">+</span>}<Money minor={minor} /></bdi>
);

function Body({ e }: { e: Pick<ExperimentView, "measured" | "weeks" | "staying"> }) {
  const { effect, verdict, daysLeft } = e.measured;
  const s = e.staying;
  return (
    <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] md:items-end">
      <div className="space-y-1.5 text-[13px] leading-relaxed text-ink-soft">
        {verdict === "RUNNING" ? (
          <p><T s="بقي {0} ليُحكم عليها: أسبوع واحد لا يكفي ليُعرف الأثر من المصادفة." a={[countNoun(daysLeft, DAY)]} /></p>
        ) : effect ? (
          <>
            <p><T s="{0} في الأسبوع عن المتوقع بدونها، و{1} في الأسبوع بدل {2}." a={[<Signed key="0" minor={effect.weeklyMinor} />, countNoun(Math.round((effect.actualOrders * 7) / effect.days), ORDER), <span key="2" className="nums nums-count">{Math.round((effect.expectedOrders * 7) / effect.days)}</span>]} /></p>
            {verdict === "NONE" && <p>فرق بهذا الحجم يقع في الأيام العادية أيضاً، فلا يُنسب إليها.</p>}
            {verdict === "UNKNOWN" && <p>ما سبقها من أيام لا يكفي ليُعرف حجم التذبذب المعتاد.</p>}
            {s && Math.abs(s.firstMinor - s.lastMinor) * 4 >= Math.abs(s.firstMinor) && (
              <p><T s="أول أسبوعين {0} فوق المعتاد في الأسبوع، وآخر أسبوعين {1}." a={[<Signed key="0" minor={s.firstMinor} />, <Signed key="1" minor={s.lastMinor} />]} /></p>
            )}
          </>
        ) : (
          <p>لا توجد مبيعات كافية قبلها للمقارنة.</p>
        )}
      </div>
      {e.weeks.length > 1 && (
        <ColumnChart
          unit="money"
          label="مبيعات هذا الوقت في كل أسبوع، قبل التغيير وبعده"
          series={[{ name: "المبيعات" }]}
          points={e.weeks.map((w) => ({
            key: w.from,
            label: `${Number(w.from.slice(8))}/${Number(w.from.slice(5, 7))}`,
            title: `${formatRange(w.from, w.to)} (${w.after ? "بعد" : "قبل"})`,
            values: [w.paidMinor],
            strong: w.after,
            extra: [{ label: "الطلبات", value: w.orders.toLocaleString("en-US") }],
          }))}
          height={72}
          framed={false}
          compact
        />
      )}
    </div>
  );
}

const frame = "rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-5";

export function ExperimentCard({ e, canEdit }: { e: ExperimentView; canEdit: boolean }) {
  const fields: ExperimentFields = { title: e.title, note: e.note, startedOn: e.startedOn, endedOn: e.endedOn, weekdays: e.weekdays, hourFrom: e.hourFrom, hourTo: e.hourTo };
  return (
    <li id={`experiment-${e.id}`} className={`${frame} scroll-mt-24`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-bold sm:text-[15px]">{e.title}</h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted sm:text-xs">
            {scopeLabel(e)} · {e.endedOn ? formatRange(e.startedOn, e.endedOn) : <T s="منذ {0}" a={[formatDay(e.startedOn)]} />}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {e.decision && <Badge>{DECISION_LABEL[e.decision]}</Badge>}
          <Badge tone={TONE[e.measured.verdict]} dot>{VERDICT_LABEL[e.measured.verdict]}</Badge>
        </div>
      </div>
      <Body e={e} />
      {e.note && <p className="mt-2 break-words text-xs leading-relaxed text-muted">{e.note}</p>}
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
          <ExperimentDecide id={e.id} decided={e.decision !== null} />
          <span className="grow" />
          <ExperimentForm id={e.id} initial={fields} label="عدّل" variant="quiet" size="sm" />
          <ExperimentVoid id={e.id} title={e.title} />
        </div>
      )}
    </li>
  );
}

export function NoticedCard({ n, canEdit }: { n: NoticedView; canEdit: boolean }) {
  const title = "البيع في ساعات جديدة";
  return (
    <li className={`${frame} border-dashed`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold sm:text-[15px]">لاحظ النظام: تبيع في ساعات لم تكن تبيع فيها</h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted sm:text-xs">
            {scopeLabel(n.scope)} · <T s="منذ {0}" a={[formatDay(n.startedOn)]} />
          </p>
        </div>
        <Badge tone={TONE[n.measured.verdict]} dot>{VERDICT_LABEL[n.measured.verdict]}</Badge>
      </div>
      <Body e={n} />
      {canEdit && (
        <div className="mt-3 border-t border-line-soft pt-3">
          <ExperimentForm initial={{ title, startedOn: n.startedOn, ...n.scope }} label="سجّلها تجربة" variant="secondary" size="sm" />
        </div>
      )}
    </li>
  );
}
