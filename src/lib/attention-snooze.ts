/**
 * «أجِّله إلى…» — بندُ الطابور الذي لا يُحسم اليوم يخرج من العدّ ويعود في يومه.
 *
 * كان البندُ مفتوحاً أو محسوماً ولا ثالث؛ فما ينتظر ردَّ مورّدٍ أو آخرَ الشهر يبقى
 * أحمرَ كلَّ صباح، ويتعلّم صاحبُه تجاهلَ القائمة كلِّها. فصار له أن يؤجّله بسببٍ
 * يكتبه — **ولا يُخفى**: المؤجَّلُ يظهر في سطرٍ يُفتح، بيوم عودته وزرّ «أعِده الآن».
 *
 * **وتأجيلُ ما كان لا يُسكت ما استجدّ**: يُحفظ مع القرار ما كان في البند بأسمائه (`aboutOf`) — صناديقُه وأيّامُه
 * وربعُه — ويبقى صامتاً ما دام ما فيه الآن ممّا كان يومَها وبمقداره أو أقلّ. كان الحكمُ بالمبلغ والعدد وحدهما:
 * من أسكت «صندوق ١٧ نوفمبر» (واحدٌ بلا مبلغ) أسكت كلَّ صندوقٍ بعده، ومن أسكت إقرارَ ربعٍ أسكت كلَّ إقرار؛
 * ومن أسكت ثلاثةً فعولج أحدُها عاد إليه الاثنان كأنّهما جديدان.
 */
import { ARRIVED, QUEUED, type AboutEntry, type AttentionItem } from "./attention";
import { DISMISSED, snoozeDay } from "./signal-decisions";
import { addDays, isoDay } from "@/lib/riyadh-time";

/** أبعدُ تأجيل: شهر — ما يُؤجَّل أبعدَ منه يُنسى، وذلك حسمٌ لا تأجيل. */
export const SNOOZE_MAX_DAYS = 31;

export function snoozeKey(item: Pick<AttentionItem, "id" | "count" | "amountMinor">): string {
  return `attn:${item.id}:${item.amountMinor ?? "-"}:${item.count}`;
}

/** بادئةُ كلّ تأجيلٍ لبندٍ بعينه — للحذف عند «أعِده الآن» مهما كان مبلغُه حين أُجِّل. */
export function snoozePrefix(itemId: string): string {
  return `attn:${itemId}:`;
}

export interface SnoozeRow {
  key: string;
  decision: string;
  note: string | null;
  /** ما كان في البند يومَ القرار — `null`: قرارٌ قبل ٢٣ ديسمبر ٢٠٢٦. */
  about?: readonly AboutEntry[] | null;
  /** لحظةُ القرار. */
  at?: string | Date | null;
}

/** قرارٌ قديمٌ بلا مبلغٍ في مفتاحه: قبل هذا اليوم لا يُعرف أعن هذا قيل أم عن سابقه، فيُسأل مرّةً أخرى. */
const LEGACY_SINCE = Date.parse("2026-12-01T00:00:00+03:00");

/**
 * ما في البند الآن بأسمائه: هويّتُه المعلنة (`about`)، وإلّا فأدلّتُه بأسمائها ومبالغها. وما عُرض بعضُ أدلّته يُضاف
 * إليها عددُه ومجموعُه، فلا يختبئ جديدٌ خلف القائمة المقصوصة. `null`: لا يُعرف منه إلّا العددُ والمبلغ.
 */
export function aboutOf(item: Pick<AttentionItem, "about" | "evidence" | "count" | "amountMinor">): AboutEntry[] | null {
  if (item.about) return item.about.map((e) => ({ k: e.k, a: e.a }));
  if (item.evidence.length === 0) return null;
  const seen = new Map<string, number>();
  const out = [...item.evidence]
    .map((e) => ({ label: e.label, a: e.amountMinor === undefined ? null : Math.abs(e.amountMinor) }))
    .sort((x, y) => x.label.localeCompare(y.label) || (y.a ?? 0) - (x.a ?? 0))
    .map(({ label, a }) => {
      const n = (seen.get(label) ?? 0) + 1;
      seen.set(label, n);
      return { k: n === 1 ? label : `${label}#${n}`, a };
    });
  if (item.count > item.evidence.length) out.push({ k: "#العدد", a: item.count }, { k: "#المجموع", a: item.amountMinor ?? null });
  return out;
}

/** أيشمل القرارُ ما في البند الآن؟ — كلُّ ما فيه كان يومَها، وبمقداره أو أقلّ. */
export function coversNow(row: Pick<SnoozeRow, "key" | "about" | "at">, item: Pick<AttentionItem, "id" | "about" | "evidence" | "count" | "amountMinor">): boolean {
  const now = aboutOf(item);
  if (row.about && now) {
    const then = new Map(row.about.map((e) => [e.k, e.a]));
    return now.every((e) => then.has(e.k) && (e.a === null || (then.get(e.k) ?? Number.POSITIVE_INFINITY) >= e.a));
  }
  /*
    قرارٌ قديمٌ لا يقول عمَّ كان: يُقبل بمبلغه وعدده. وما لا مبلغَ له فبلحظته — طابورٌ لم يصله شيءٌ بعدها وإن نقص، أو
    بندٌ حديث؛ وما صارت له هويّةٌ معلنة (ربعٌ، يومٌ) لا يُعرف أهو هذا أم سابقُه فيظهر.
  */
  const at = row.at ? new Date(row.at).getTime() : Number.NaN;
  if (item.about) return item.about.every((e) => e.k === QUEUED || (e.k === ARRIVED && e.a !== null && e.a <= at));
  if (row.key !== snoozeKey(item)) return false;
  return item.amountMinor !== undefined || Number.isNaN(at) || at >= LEGACY_SINCE;
}

export interface SnoozedItem {
  item: AttentionItem;
  /**
   * يومُ العودة `YYYY-MM-DD` — يعود صباحَه. و`null`: «علمت، لا تظهره» — لا يعود إلّا إن
   * استجدّ فيه شيء أو زاد مقدارُه (`coversNow`)، أو أُعيد بيد.
   */
  until: string | null;
  note: string | null;
}

/** المؤجَّلُ صامتٌ حتى اليوم السابق ليوم عودته، ويعود في يومه نفسِه. */
export function partitionSnoozed(
  items: readonly AttentionItem[],
  rows: readonly SnoozeRow[],
  today: string,
): { active: AttentionItem[]; snoozed: SnoozedItem[] } {
  const active: AttentionItem[] = [];
  const snoozed: SnoozedItem[] = [];
  for (const item of items) {
    const mine = rows.filter((r) => r.key.startsWith(snoozePrefix(item.id)) && coversNow(r, item));
    const dismissed = mine.find((r) => r.decision === DISMISSED);
    const later = mine.flatMap((r) => { const until = snoozeDay(r.decision); return until !== null && today < until ? [{ until, note: r.note }] : []; })
      .sort((a, b) => b.until.localeCompare(a.until))[0];
    if (dismissed) snoozed.push({ item, until: null, note: dismissed.note });
    else if (later) snoozed.push({ item, until: later.until, note: later.note });
    else active.push(item);
  }
  return { active, snoozed };
}

export function validSnoozeDay(day: string, today: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day > today && day <= addDays(today, SNOOZE_MAX_DAYS);
}

/** اختياراتُ التأجيل الجاهزة — غداً، بعد ثلاثة، بعد أسبوع، وأوّلُ الشهر القادم. */
export function snoozeOptions(today: string): { label: string; day: string }[] {
  const [y, m] = today.split("-").map(Number);
  const nextMonth = isoDay(new Date(Date.UTC(y, m, 1)));
  const options = [
    { label: "غداً", day: addDays(today, 1) },
    { label: "بعد 3 أيام", day: addDays(today, 3) },
    { label: "بعد أسبوع", day: addDays(today, 7) },
    { label: "أول الشهر القادم", day: nextMonth },
  ];
  /* أوّلُ الشهر قد يكون غداً أو بعد ثلاثة — لا يُعرض اليومُ نفسُه مرّتين */
  return options.filter((o, i) => options.findIndex((x) => x.day === o.day) === i && validSnoozeDay(o.day, today));
}
