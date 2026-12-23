import type { Commitment } from "@/lib/commitments";
import { buildCommitments } from "@/lib/commitments";
import { buildCashAnswer, type CashAnswer } from "@/lib/cash-answer";
import { STREAM_BACK_DAYS, buildStream, weekdayDate, type StreamView } from "@/lib/design-stream";
import { CATEGORY_LABEL } from "@/lib/bank/rules";
import { can, type Role } from "@/lib/permissions";
import { seesSalaries } from "@/lib/payroll/visibility";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { loadLedger } from "@/services/bank-view.service";
import { COMMITMENT_MONTHS, loadCashOutlook } from "@/services/cash-outlook.service";

/** ما دخل الحسابَ في الأسبوعين الماضيين، حركةً حركة — من السجلّ نفسِه الذي تعرضه صفحةُ البنك. */
export async function loadIncoming(role: Role, today: string) {
  const ledger = await loadLedger("in", null, null, !seesSalaries(role), 1, {
    fromDay: addDays(today, -STREAM_BACK_DAYS), toDay: today, minMinor: null, maxMinor: null, category: null, state: null,
  }).catch(() => null);
  return (ledger?.rows ?? []).map((r) => ({ id: r.id, day: todayInRiyadh(r.valueDate), label: r.supplier ?? r.who ?? "", amountMinor: r.amountMinor }));
}

/** سطرٌ لا يملك الدورُ صفحتَه يُقرأ ولا يُفتح — كما في «النقد القادم». */
export function streamHref(role: Role): (c: Commitment) => string | null {
  const canPay = can(role, "payment:approve");
  const canVat = can(role, "month:close");
  return (c) =>
    c.kind === "SUPPLIER_RUN" ? (canPay ? c.href ?? null : "/suppliers")
    : c.kind === "VAT" ? (canVat ? c.href ?? null : null)
    : c.href ?? null;
}

/** خطُّ الزمن للرئيسية — من «النقد القادم» نفسه بضريبته، فالرقمان واحد في الصفحتين. */
export async function loadStream(role: Role): Promise<{ answer: CashAnswer; view: StreamView } | null> {
  if (!can(role, "bank:view")) return null;
  const today = todayInRiyadh();
  const [o, incoming] = await Promise.all([loadCashOutlook({ withVat: true, canSeePayroll: can(role, "payroll:view") }), loadIncoming(role, today)]);
  const answer = buildCashAnswer({
    commitments: buildCommitments({ today, fromMonth: o.thisMonth, months: COMMITMENT_MONTHS, ...o.inputs, expiries: [] }),
    today, balanceMinor: o.balanceMinor, balanceAsOf: o.balanceAsOf, withVat: true, floorMinor: o.floorMinor,
  });
  return { answer, view: buildStream({ answer, today, hrefFor: streamHref(role), incoming }) };
}

/** كم يوماً يُرسم في مجرى الحساب. */
const RIVER_DAYS = 28;

/** حركاتُ آخر أربعة أسابيع في الكشف يوماً بيوم — من السجلّ نفسِه، حتى آخر يومٍ وصله الكشف لا حتى اليوم. */
export async function loadRiver(role: Role, lastDay: string | null) {
  if (!lastDay) return null;
  const first = addDays(lastDay, 1 - RIVER_DAYS);
  const ledger = await loadLedger("all", null, null, !seesSalaries(role), 1, { fromDay: first, toDay: lastDay, minMinor: null, maxMinor: null, category: null, state: null }).catch(() => null);
  if (!ledger || ledger.rows.length === 0) return null;
  const entries = ledger.rows.map((r) => ({ id: r.id, day: todayInRiyadh(r.valueDate), label: r.supplier ?? r.who ?? CATEGORY_LABEL[r.category], amountMinor: r.amountMinor, credit: r.direction === "CREDIT" }));
  /* السجلُّ يقف عند حدّه: يومٌ لم تصل حركاتُه كلُّها لا يُرسم كأنّه تامّ */
  const complete = ledger.total <= ledger.rows.length;
  const oldest = entries.reduce((m, e) => (e.day < m ? e.day : m), lastDay);
  const from = complete ? first : addDays(oldest, 1);
  const days = Array.from({ length: RIVER_DAYS }, (_, i) => addDays(first, i)).filter((d) => d >= from)
    .map((day) => ({ day, short: String(Number(day.slice(8, 10))), title: weekdayDate(day), href: `/bank?show=all&from=${day}&to=${day}#transactions` }));
  return { days, entries: entries.filter((e) => e.day >= from) };
}
