/**
 * تنبيهاتُ المشتريات — ما يعالجه مسؤولُ المشتريات في «TPH Team» لا صاحبُ المقهى (أحمد، ٢٢ ديسمبر ٢٠٢٦).
 *
 *   سعرٌ ارتفع · تكلفةٌ في فودكس تخالف الفاتورة · فاتورةٌ لم تدخل فودكس أو مبلغُها فيه غيرُه ·
 *   وصنفٌ يُباع ورفُّه فارغٌ في الحساب ·
 *   وورقةٌ لم تصل إلى الدرايف (في فودكس، أو في كشف المورّد، أو مبدئيّةٌ بلا أصلها).
 *
 * ما دام في المقهى مستلمٌ للفواتير (`employees.invoices_since`) تخرج هذه من «يحتاج قرارك» وتذهب إلى رابطه.
 * ولا يضيع منها شيء: ما أعاده للإدارة بسببه، وما مضى عليه أسبوعٌ بلا علاج، يعودان بنداً عند صاحب المقهى،
 * والبقيّةُ تُرى عنده في «عند مسؤول المشتريات». وبلا مستلمٍ يبقى كلُّ شيءٍ كما كان.
 *
 * وجوابُه لا يُغلق شيئاً في الدفاتر: «عالجتها» تُخفي التنبيهَ أيّاماً، فإن أكّدته القراءةُ التالية زال من نفسه،
 * وإلّا عاد إليه. ولا يُكتب هنا اسمُ أحد — المستودعُ عامّ والصلاحيةُ في القاعدة.
 */
import { formatRiyalsDisplay } from "./money";
import { addDays, daysBetween, formatDay, formatMonth } from "./riyadh-time";
import { noFileKey, pastEmptyKey, priceDecisionCovers, proformaKey } from "./signal-decisions";
import type { StaleFoodicsCost } from "./inventory/foodics-cost";
import { pastEmptyWords, type PastEmpty } from "./inventory/past-empty";

export const PURCHASE_ALERT_KINDS = [
  "NOT_IN_FOODICS", "FOODICS_DIFFERS", "FOODICS_COST", "PRICE_RISE", "SOLD_PAST_EMPTY", "NOT_IN_DRIVE", "STATEMENT_MISSING", "NO_FILE", "PROFORMA",
] as const;
export type PurchaseAlertKind = (typeof PURCHASE_ALERT_KINDS)[number];

/** يومان لإدخال الفاتورة في فودكس قبل أن يُسأل عنها. */
export const ENTRY_GRACE_DAYS = 2;
/** ما بقي عنده أسبوعاً بلا علاجٍ يُقال لصاحب المقهى. */
export const OVERDUE_DAYS = 7;

interface KindText {
  heading: string;
  /** ما المطلوب منه — جملةٌ واحدة تحت العنوان. */
  todo: string;
  done: string;
  /** كم يوماً تُصدَّق «عالجتها» قبل أن يعود إن لم يؤكّدها النظام — `null`: لا يعود (السعرُ مفتاحُه فيه، فارتفاعٌ جديد تنبيهٌ جديد). */
  graceDays: number | null;
}

export const PURCHASE_ALERT_TEXT: Record<PurchaseAlertKind, KindText> = {
  NOT_IN_FOODICS: { heading: "فواتير لم تدخل فودكس", todo: "أدخلها في مشتريات فودكس برقمها كما هو في الفاتورة.", done: "أدخلتها في فودكس", graceDays: 3 },
  FOODICS_DIFFERS: { heading: "مبلغها في فودكس يختلف عن الفاتورة", todo: "قارن الورقة بما في فودكس، وصحّح ما في فودكس. وإن كان الخطأ في قراءتنا فأخبر الإدارة.", done: "صحّحتها في فودكس", graceDays: 3 },
  FOODICS_COST: { heading: "تكلفتها في فودكس قديمة", todo: "في فودكس: المخزون ← الأصناف، افتح الصنف واكتب سعر آخر فاتورة في تكلفته.", done: "حدّثتها في فودكس", graceDays: 3 },
  PRICE_RISE: { heading: "أسعار ارتفعت عند المورّد", todo: "تأكد أن العبوة لم تتغيّر، ثم كلّم المورّد أو اسأل غيره عن سعره.", done: "كلّمت المورّد", graceDays: null },
  /* ثلاثةُ أيّام: فاتورةٌ صُوّرت تُعتمد وتُربط فيها، وعدٌّ جديد يُنهي السؤال من نفسه */
  SOLD_PAST_EMPTY: { heading: "تُباع ورفها فارغ في الحساب", todo: "إن وصل منها شيء ولم تُصوَّر فاتورته فصوّرها الآن. وإن لم يصل فالعدّ السابق ناقص: عُدّها اليوم.", done: "صوّرت فاتورتها أو عددتها", graceDays: 3 },
  NOT_IN_DRIVE: { heading: "في فودكس وفاتورتها ليست عندنا", todo: "صوّر الفاتورة وأرسلها من «صوّر فاتورة»، أو اطلبها من المورّد.", done: "أرسلتها أو طلبتها", graceDays: 7 },
  STATEMENT_MISSING: { heading: "في كشف المورّد وليست عندنا", todo: "اطلب ورقتها من المورّد وصوّرها. وإن لم تكن لنا فأخبر الإدارة.", done: "أرسلتها أو طلبتها", graceDays: 7 },
  NO_FILE: { heading: "سُجّلت بلا ورقة", todo: "سجّلناها من كشف المورّد، وورقتها لم تصل. اطلبها منه وصوّرها.", done: "أرسلتها أو طلبتها", graceDays: 7 },
  PROFORMA: { heading: "فاتورة مبدئية بلا فاتورتها الضريبية", todo: "اطلب من المورّد الفاتورة الضريبية وصوّرها.", done: "أرسلتها أو طلبتها", graceDays: 7 },
};

export interface PurchaseAlert {
  /** `النوع/المفتاح` — يثبت ما ثبت الحدث، فإن تغيّرت أرقامُه صار تنبيهاً جديداً. */
  id: string;
  kind: PurchaseAlertKind;
  title: string;
  detail: string;
  /** مفتاحُ «محلول» عند صاحب المقهى (`signal-decisions.ts`) — لكلّ نوع: ما حسمه يخرج من عند المستلم. */
  signalKey: string;
  /** سجلُّه في تطبيق صاحب المقهى. لا يُرسَل إلى رابط المستلم. */
  href: string;
}

export interface PriceMove { key: string; itemName: string; supplierName: string; fromMinor: number; toMinor: number }

export interface PurchaseAlertFacts {
  priceMoves: readonly PriceMove[];
  foodicsDiffers: readonly { key: string; supplierName: string; invoiceNumber: string; foodicsMinor: number; invoiceMinor: number }[];
  /** في فودكس ولا فاتورةَ عندنا. `nearInvoiceNumber`: فاتورةٌ عندنا بمبلغها ومورّدها ورقمٍ آخر — الأرجح أنّها هي. */
  foodicsOnly: readonly { key: string; supplierName: string; invoiceNumber: string | null; totalMinor: number; day: string; nearInvoiceNumber: string | null }[];
  notInFoodics: readonly { key: string; invoiceId: string; supplierName: string; invoiceNumber: string; totalMinor: number; day: string }[];
  staleCosts: readonly (StaleFoodicsCost & { key: string })[];
  pastEmpty: readonly PastEmpty[];
  statementMissing: readonly { key: string; supplierName: string; slug: string; ref: string | null; day: string; amountMinor: number; unclear: boolean }[];
  noFile: readonly { invoiceId: string; supplierName: string; slug: string; invoiceNumber: string; totalMinor: number; day: string }[];
  proformas: readonly { documentId: string; supplierName: string; supplierSlug: string; number: string | null; periodMonth: string | null }[];
  /** ما قال صاحبُ المقهى إنّه محلول من الورق الناقص (`noFileKey` · `proformaKey`). */
  settledPaper: ReadonlySet<string>;
}

const riyals = (minor: number) => `${formatRiyalsDisplay(minor)} ريال`;
const supplierHref = (slug: string, tab?: string) => `/suppliers/${encodeURIComponent(slug)}${tab ? `?tab=${tab}` : ""}`;
const alertId = (kind: PurchaseAlertKind, key: string) => `${kind}/${key}`;

/** كم بالمئة ارتفع — عددٌ صحيح، بلا كسورٍ عشريّة في حساب المال. */
function risePercent(from: number, to: number): number {
  return from > 0 ? Math.round(((to - from) * 100) / from) : 0;
}

/** تنبيهاتُ المشتريات كما هي اليوم — مرتّبةً بالنوع (ما يُدخَل ثمّ ما يُصحَّح ثمّ ما يُطلَب). */
export function buildPurchaseAlerts(f: PurchaseAlertFacts, today: string): PurchaseAlert[] {
  const out: PurchaseAlert[] = [];
  /* بلا ورقةٍ لا تُدخَل: يُطلب المستندُ أوّلاً، ولا يُسأل عن الفاتورة مرّتين */
  const paperless = new Set(f.noFile.map((n) => n.invoiceId));
  const latestEntry = addDays(today, -ENTRY_GRACE_DAYS);
  for (const i of f.notInFoodics) {
    /* وما حُسم أمرُ ورقتها حُسمت: لا تعود في اللحظة نفسها «لم تدخل فودكس» */
    if (paperless.has(i.invoiceId) || f.settledPaper.has(noFileKey(i.invoiceId)) || i.day > latestEntry) continue;
    out.push({ id: alertId("NOT_IN_FOODICS", i.key), kind: "NOT_IN_FOODICS", title: `${i.supplierName} · ${i.invoiceNumber}`, detail: `${formatDay(i.day)} · ${riyals(i.totalMinor)}`, signalKey: i.key, href: "/purchases/foodics#only-ours" });
  }
  for (const d of f.foodicsDiffers) {
    /* المبلغان في المفتاح: صُحّح أحدُهما وبقي فرقٌ آخر فالسؤالُ جديد */
    out.push({ id: alertId("FOODICS_DIFFERS", `${d.key}:${d.foodicsMinor}:${d.invoiceMinor}`), kind: "FOODICS_DIFFERS", title: `${d.supplierName} · ${d.invoiceNumber}`, detail: `في فودكس ${riyals(d.foodicsMinor)} · في الفاتورة ${riyals(d.invoiceMinor)}`, signalKey: d.key, href: "/purchases/foodics#differs" });
  }
  for (const c of f.staleCosts) {
    out.push({ id: alertId("FOODICS_COST", c.key), kind: "FOODICS_COST", title: c.name.trim(), detail: `في فودكس ${formatRiyalsDisplay(c.foodicsMinor)} لكل ${c.packUnit} · آخر فاتورة ${riyals(c.invoiceMinor)}`, signalKey: c.key, href: "/inventory/import" });
  }
  for (const p of f.priceMoves) {
    out.push({ id: alertId("PRICE_RISE", p.key), kind: "PRICE_RISE", title: p.itemName, detail: `${p.supplierName} · كان ${formatRiyalsDisplay(p.fromMinor)} وصار ${riyals(p.toMinor)}، زاد ${risePercent(p.fromMinor, p.toMinor)}٪`, signalKey: p.key, href: "/analysis#price-moves" });
  }
  for (const x of f.pastEmpty) {
    const key = pastEmptyKey(x.productId, x.countDay);
    out.push({ id: alertId("SOLD_PAST_EMPTY", key), kind: "SOLD_PAST_EMPTY", title: x.name, detail: pastEmptyWords(x), signalKey: key, href: `/inventory/items/${x.productId}` });
  }
  for (const p of f.foodicsOnly) {
    const near = p.nearInvoiceNumber ? `. عندنا فاتورة منه بالمبلغ نفسه رقمها ${p.nearInvoiceNumber}، فإن كانت هي فصحّح الرقم في فودكس` : "";
    out.push({ id: alertId("NOT_IN_DRIVE", p.key), kind: "NOT_IN_DRIVE", title: `${p.supplierName} · ${p.invoiceNumber ?? "بلا رقم"}`, detail: `أُدخلت في فودكس ${formatDay(p.day)} · ${riyals(p.totalMinor)}${near}`, signalKey: p.key, href: "/purchases/foodics#only-foodics" });
  }
  for (const m of f.statementMissing) {
    out.push({ id: alertId("STATEMENT_MISSING", m.key), kind: "STATEMENT_MISSING", title: `${m.supplierName} · ${m.ref ?? "بلا رقم"}`, detail: `في كشفه يوم ${formatDay(m.day)} · ${riyals(m.amountMinor)}${m.unclear ? ". رقمها غير واضح في الكشف، فقد تكون عندنا برقم آخر" : ""}`, signalKey: m.key, href: supplierHref(m.slug, "statements") });
  }
  for (const n of f.noFile) {
    if (f.settledPaper.has(noFileKey(n.invoiceId))) continue;
    out.push({ id: alertId("NO_FILE", n.invoiceId), kind: "NO_FILE", title: `${n.supplierName} · ${n.invoiceNumber}`, detail: `${formatDay(n.day)} · ${riyals(n.totalMinor)}`, signalKey: noFileKey(n.invoiceId), href: supplierHref(n.slug) });
  }
  for (const p of f.proformas) {
    out.push({ id: alertId("PROFORMA", p.documentId), kind: "PROFORMA", title: `${p.supplierName} · ${p.number ?? "بلا رقم"}`, detail: p.periodMonth ? `مبدئية ${formatMonth(p.periodMonth)}` : "مبدئية", signalKey: proformaKey(p.documentId), href: supplierHref(p.supplierSlug) });
  }
  return out;
}

export type PurchaseAnswer = "DONE" | "RETURNED";

export interface PurchaseAlertState {
  alertId: string;
  /** أوّلُ يومٍ نُبّه به (الرياض). */
  firstSeenOn: string;
  answer: PurchaseAnswer | null;
  note: string | null;
  answeredOn: string | null;
  answeredBy: string | null;
}

export interface RoutedAlert extends PurchaseAlert {
  /** منذ متى ينتظره — `null` لم يُنبَّه به بعد. */
  waitingSince: string | null;
  note: string | null;
  answeredOn: string | null;
  answeredBy: string | null;
  /** قال «عالجتها» ومضت مهلتُها وما زالت — يُقال له ذلك لا كأنّها جديدة. */
  cameBack: boolean;
}

/** ما عند مسؤول المشتريات: ينتظره · قال إنّه عالجه · أعاده للإدارة. */
export interface PurchaseDesk {
  waiting: RoutedAlert[];
  done: RoutedAlert[];
  returned: RoutedAlert[];
}

export function routePurchaseAlerts(alerts: readonly PurchaseAlert[], states: readonly PurchaseAlertState[], today: string): PurchaseDesk {
  const byId = new Map(states.map((s) => [s.alertId, s]));
  const desk: PurchaseDesk = { waiting: [], done: [], returned: [] };
  /* «كلّمت المورّد» عند ٢٢٠ جوابٌ عن ٢١٥ كذلك — لا يُسأل ثانيةً إلّا إن ارتفع */
  const pricesAnswered = states.filter((s) => s.answer !== null && s.alertId.startsWith("PRICE_RISE/"));
  for (const a of alerts) {
    const s = byId.get(a.id) ?? (a.kind === "PRICE_RISE" ? pricesAnswered.find((p) => priceDecisionCovers(p.alertId.slice("PRICE_RISE/".length), a.signalKey)) : undefined);
    const row: RoutedAlert = { ...a, waitingSince: s?.firstSeenOn ?? null, note: s?.note ?? null, answeredOn: s?.answeredOn ?? null, answeredBy: s?.answeredBy ?? null, cameBack: false };
    if (s?.answer === "RETURNED") { desk.returned.push(row); continue; }
    if (s?.answer === "DONE" && s.answeredOn) {
      const grace = PURCHASE_ALERT_TEXT[a.kind].graceDays;
      const back = grace === null ? null : addDays(s.answeredOn, grace);
      if (back === null || today < back) { desk.done.push(row); continue; }
      /* المهلةُ تبدأ من يوم عودتها لا من أوّل مرّة — وإلّا قيل لصاحب المقهى «أهملها» يوم عادت */
      desk.waiting.push({ ...row, waitingSince: back, cameBack: true });
      continue;
    }
    desk.waiting.push(row);
  }
  return desk;
}

/** ما مضى عليه أسبوعٌ عنده بلا علاج — يُقال لصاحب المقهى. */
export function overdueAlerts(desk: Pick<PurchaseDesk, "waiting">, today: string): RoutedAlert[] {
  return desk.waiting.filter((a) => a.waitingSince !== null && daysBetween(a.waitingSince, today) >= OVERDUE_DAYS);
}
