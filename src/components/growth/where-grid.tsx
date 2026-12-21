import { Money } from "@/components/money";
import { T } from "@/components/i18n/t";
import { ORDER, countNoun } from "@/lib/arabic";
import { DAYPARTS } from "@/lib/growth/cube";
import { peakLabel, type Segment, type Trend } from "@/lib/growth/trend";

/**
 * «أين ذهب الفرق؟» — خمسةُ أوقاتٍ في مجموعتين من الأيّام، وفي كلّ خانةٍ فرقُها بالريال وطلباتُها.
 * مجموعُ الخانات هو الفرقُ المكتوب فوقها، هللةً بهللة. واللونُ بقدر الأثر، والإشارةُ مكتوبةٌ معه.
 */
const TINTS = ["", "30%", "60%", "100%"] as const;

function shade(s: Segment | undefined, max: number): React.CSSProperties | undefined {
  if (!s || s.deltaMinor === 0 || max === 0) return undefined;
  const step = Math.max(1, Math.ceil((Math.abs(s.deltaMinor) / max) * 3));
  return { backgroundColor: `color-mix(in srgb, var(${s.deltaMinor < 0 ? "--danger-bg" : "--ok-bg"}) ${TINTS[step] ?? TINTS[3]}, var(--raised))` };
}

export function WhereGrid({ trend: t }: { trend: Trend }) {
  const at = new Map(t.segments.map((s) => [s.key, s]));
  const max = Math.max(...t.segments.map((s) => Math.abs(s.deltaMinor)), 0);
  const rows = DAYPARTS.filter((p) => at.has(`PEAK:${p.id}`) || at.has(`REST:${p.id}`));
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-raised shadow-raised">
      <table className="w-full table-fixed border-collapse text-start">
        <caption className="sr-only">الفرق بين آخر أربعة أسابيع والأربعة التي قبلها، بوقت اليوم وأيام الأسبوع</caption>
        <thead>
          <tr className="border-b border-line text-[11px] font-bold text-muted">
            <th scope="col" className="w-[30%] px-3 py-2.5 text-start sm:w-[26%] sm:px-5">الوقت</th>
            <th scope="col" className="px-3 py-2.5 text-start sm:px-5">{peakLabel(t.peakWeekdays)}</th>
            <th scope="col" className="px-3 py-2.5 text-start sm:px-5">باقي الأسبوع</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className="border-b border-line-soft last:border-b-0">
              <th scope="row" className="px-3 py-3 text-start align-top sm:px-5">
                <span className="block text-[13px] font-bold leading-snug">{p.label}</span>
                <span className="mt-0.5 block text-[11px] font-normal leading-snug text-muted">{p.span}</span>
              </th>
              {[`PEAK:${p.id}`, `REST:${p.id}`].map((k) => {
                const s = at.get(k);
                return (
                  <td key={k} className="px-3 py-3 align-top sm:px-5" style={shade(s, max)}>
                    {s ? (
                      <>
                        <span className={`block text-[14px] font-bold leading-snug sm:text-[15px] ${s.deltaMinor < 0 ? "text-danger" : s.deltaMinor > 0 ? "text-ok" : ""}`}>
                          <bdi dir="ltr">{s.deltaMinor > 0 && <span className="nums">+</span>}<Money minor={s.deltaMinor} /></bdi>
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-ink-soft">
                          <T s="{0} بدل {1}" a={[countNoun(s.now.orders, ORDER), <span key="1" className="nums nums-count">{s.before.orders}</span>]} />
                        </span>
                      </>
                    ) : <span className="text-[11px] text-muted">لا بيع فيه</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
