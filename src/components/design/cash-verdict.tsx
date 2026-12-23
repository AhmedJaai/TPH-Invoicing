import { CircleAlert, CircleCheck, CircleHelp } from "lucide-react";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { dayLabel } from "@/components/cash-answer";
import type { CashAnswer } from "@/lib/cash-answer";
import { formatMonth } from "@/lib/riyadh-time";

/** «هل يكفي؟» في جملة — الأحوالُ أحوالُ `CashAnswerHero` نفسُها وأرقامُه، بلا صندوقها. */
export function CashVerdict({ a }: { a: CashAnswer }) {
  const next = formatMonth(a.horizonEnd.month);
  const line = (tone: "ok" | "warn" | "danger" | "muted", head: React.ReactNode, sub?: React.ReactNode) => {
    const Icon = tone === "ok" ? CircleCheck : tone === "muted" ? CircleHelp : CircleAlert;
    const color = { ok: "text-ok", warn: "text-warn", danger: "text-danger", muted: "text-muted" }[tone];
    return (
      <p className="flex items-start gap-2">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} strokeWidth={2.25} aria-hidden />
        <span><strong className={color}>{head}</strong>{sub && <span className="block text-ink-soft">{sub}</span>}</span>
      </p>
    );
  };
  if (a.balanceMinor === null) return line("muted", "لا يمكن الحكم: الرصيد غير معروف.", "استورد كشفاً فيه عمود الرصيد.");
  if (a.firstShort) return line("danger", <T s="ينقص المال: {0}" a={[<bdi key="0">{dayLabel(a.firstShort.day)}</bdi>]} />, <T s="بمقدار {0} إن لم يدخل شيء قبله." a={[<Money key="0" minor={a.firstShort.shortMinor} />]} />);
  if (a.firstBelowFloor) return line("warn", <T s="يكفي، لكنه ينزل تحت حدّك: {0}" a={[<bdi key="0">{dayLabel(a.firstBelowFloor.day)}</bdi>]} />, <T s="ويبقى بعدها {0} على الأقل." a={[<Money key="0" minor={a.firstBelowFloor.afterMinor} />]} />);
  if (a.days.length === 0) return line("ok", `لا التزامات معروفة حتى آخر ${next}.`);
  return line("ok", `نعم، يكفي حتى آخر ${next}.`, a.horizonEnd.afterMinor === null ? undefined : <T s="ويبقى حينها {0} على الأقل، بلا ما سيدخل." a={[<Money key="0" minor={a.horizonEnd.afterMinor} />]} />);
}
