/**
 * تحويلُ المالك لنفسه يومَ الراتب: لمن دُفع؟
 *
 * يحوّل المالكُ لحسابه مبلغاً واحداً ثمّ يدفع منه لموظّفين، ويوزّعه في المسيّر بيده سطراً سطراً. وحتى يفعل
 * يُحسب المالُ مرّتين: تحويلاً له، وراتباً لم يُدفع. والمبلغُ نفسُه يقول لمن هو: ٢٧ نوفمبر ٢٠٢٦ خرج
 * ١٢٬٠٠٥٫٦١، ومجموعُ ما بقي لأربعةٍ من موظّفيه ١٢٬٠٠٥٫٦١ — ولا جمعَ غيره يبلغه (وكذلك أغسطس وأكتوبر).
 *
 * فيُقترح ما اجتمع فيه: يومٌ من أيّام الصرف، ومجموعٌ **بالهللة**، وحلٌّ **واحد**. وما احتمل اثنين أو لم
 * يبلغه جمعٌ لا يُقترح. اقتراحٌ يوزّعه المالكُ بضغطة، والخادمُ يعيد حسابه.
 *
 * دالّةٌ خالصة؛ المالُ هللات.
 */
import { suggestedPayMonth } from "./calc";
import { PAYDAY } from "./period";

export interface PaydayTransfer {
  id: string;
  day: string;
  /** ما لم يُوزَّع منها. */
  freeMinor: number;
  viaOwner: boolean;
  /** حوالةُ «راتب» إلى موظّفٍ معروف لم تُربط بعد: راتبُه في الطريق إليه. */
  suggestion: { employeeId: string; month: string } | null;
}

export interface PaydaySheet {
  month: string;
  people: readonly { employeeId: string; name: string; remainingMinor: number }[];
}

export interface PaydayProposal {
  txId: string;
  day: string;
  month: string;
  amountMinor: number;
  parts: { employeeId: string; name: string; amountMinor: number }[];
}

/** قبل يوم الصرف بأيّامٍ (صُرف ٢٦) وحتى الخامس من الشهر التالي (صُرف ٣٠ و٣١). */
const FROM_DAY = PAYDAY - 3;
const TO_DAY = 5;
/** فوق هذا العدد يكثر الجمعُ المتساوي صدفةً، ويطول حسابُه. */
const MAX_PEOPLE = 16;

export function inPaydayWindow(day: string): boolean {
  const d = Number(day.slice(8, 10));
  return d >= FROM_DAY || d <= TO_DAY;
}

/** المجموعةُ الوحيدة التي تساوي المبلغ — `null` لا مجموعةَ أو أكثرُ من واحدة. */
function onlySubset<T extends { remainingMinor: number }>(people: readonly T[], target: number): T[] | null {
  if (people.length === 0 || people.length > MAX_PEOPLE) return null;
  let found: T[] | null = null;
  let clash = false;
  const walk = (i: number, left: number, taken: T[]): void => {
    if (clash) return;
    if (left === 0) {
      if (found) clash = true;
      else found = taken;
      return;
    }
    if (i === people.length || left < 0) return;
    walk(i + 1, left - people[i].remainingMinor, [...taken, people[i]]);
    walk(i + 1, left, taken);
  };
  walk(0, target, []);
  return clash ? null : found;
}

export function paydayProposals(transfers: readonly PaydayTransfer[], sheets: readonly PaydaySheet[]): PaydayProposal[] {
  const pools = new Map(sheets.map((s) => [s.month, s.people.map((p) => ({ ...p }))]));
  /* من له حوالةٌ باسمه في الطريق لا يُدفع له من تحويل المالك أيضاً */
  for (const t of transfers) {
    if (t.viaOwner || !t.suggestion || t.freeMinor <= 0) continue;
    const person = pools.get(t.suggestion.month)?.find((p) => p.employeeId === t.suggestion!.employeeId);
    if (person) person.remainingMinor -= t.freeMinor;
  }
  for (const [month, people] of pools) pools.set(month, people.filter((p) => p.remainingMinor > 0));

  let waiting = transfers.filter((t) => t.viaOwner && t.freeMinor > 0 && inPaydayWindow(t.day));
  const out: PaydayProposal[] = [];
  /* ما حُسم يُخرج أصحابَه، فقد يصير لتحويلٍ آخر حلٌّ واحد */
  for (let again = true; again;) {
    again = false;
    for (const t of waiting) {
      const month = suggestedPayMonth(t.day);
      const pool = pools.get(month) ?? [];
      const who = onlySubset(pool, t.freeMinor);
      if (!who) continue;
      out.push({ txId: t.id, day: t.day, month, amountMinor: t.freeMinor, parts: who.map((p) => ({ employeeId: p.employeeId, name: p.name, amountMinor: p.remainingMinor })) });
      pools.set(month, pool.filter((p) => !who.includes(p)));
      waiting = waiting.filter((w) => w !== t);
      again = true;
      break;
    }
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || b.amountMinor - a.amountMinor);
}
