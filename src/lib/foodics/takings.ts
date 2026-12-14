/**
 * ما قبضه فودكس أمام ما دخل البنك — دفعةً بدفعة للبطاقات، وشهراً بشهر للنقد.
 *
 * ── البطاقات: دفعةُ الجهاز مقطعٌ متّصلٌ من الزمن، وحدُّه لا يُفترَض ──
 *
 * الجهازُ يجمع عمليّاته في «دفعة» يُقفلها ثمّ يودعها البنكُ برقمها وتاريخها. فكلُّ
 * دفعةٍ = بطاقاتُ فودكس من إقفالٍ إلى الذي يليه. والإقفالُ قيس على حساب المقهى
 * قبل أن يُكتب (١١ أكتوبر ٢٠٢٦):
 *
 *   حتى يوليو — آليٌّ عند منتصف الليل تماماً: جُرّبت كلُّ دقيقة، فتطابقت أيّامٌ
 *   كاملة إلى الهللة (‏٥٬٨٤٧٫٦٤ = ‏٥٬٨٤٧٫٦٤).
 *   منذ أغسطس — بيدِ من يُغلق المقهى، بين الثانية والثالثة فجراً، ويتغيّر كلَّ ليلة.
 *
 * فساعةٌ ثابتة تُخطئ كلَّ ليلةٍ بما بِيع حول الحدّ. **فيُبحَث عن الحدّ**: تُمشى دفعاتُ
 * البطاقة بترتيب وقتها، ولكلّ دفعة بنكٍ يُختار موضعُ القطع — داخل نافذةٍ حول ليلتها —
 * الذي يجعل مجموعَ المقطع أقربَ ما يكون إلى مبلغها. إن وُجد موضعٌ يساويه فقد ثبت
 * اليومُ إلى الهللة؛ وإن لم يوجد فالباقي **فرقُ ذلك اليوم بعينه**: عمليّةٌ في الجهاز
 * لم تُسجَّل في فودكس، أو سُجّلت فيه «بطاقة» ودُفعت بغيرها، أو دفعةٌ لم تصل.
 *
 * **ولا يُسمّى الفرقُ ضياعاً**: يُقال «فودكس قبض كذا ووصل البنكَ كذا»، والحكمُ لصاحبه.
 * ودفعاتُ الأيّام الأخيرة قد لا تكتمل (أمريكان إكسبرس تتأخّر أيّاماً) فلا يُحكَم فيها.
 */
import { addDays } from "@/lib/riyadh-time";
import { formatRiyalsDisplay } from "@/lib/money";
import { schemeLabel } from "@/lib/bank/pos-watch";

/** الرياضُ ثلاثُ ساعاتٍ شرقَ التوقيت العالميّ، بلا توقيتٍ صيفيّ. */
const RIYADH_OFFSET_MS = 3 * 3_600_000;
const HOUR_MS = 3_600_000;
/**
 * نافذةُ البحث عن الإقفال حول منتصف ليل تاريخ الدفعة: ثلاثُ ساعاتٍ قبله إلى ستٍّ بعده.
 * أوسعُ منها يجد «تطابقاً» بالمصادفة بين عمليّات الصباح، فيُخفي فرقاً حقيقيّاً.
 */
const CLOSE_WINDOW_BEFORE_MS = 3 * HOUR_MS;
const CLOSE_WINDOW_AFTER_MS = 6 * HOUR_MS;
/** فرقُ دفعةٍ دون هذا تقريبٌ لا يُقال. */
export const CARD_TOLERANCE_MINOR = 100;
/**
 * وفرقٌ دون هذا «صغير» — يُعرَض ولا يُنبَّه عليه وحده. موضعُ الإقفال يُقدَّر، فعمليّةٌ
 * على حدّه تظهر زائدةً في دفعةٍ وناقصةً في جارتها؛ والشهرُ — حيث تتقاصّ — هو الحكم.
 */
export const CARD_SMALL_MINOR = 100_00;
/** فرقُ الشهر دون هذا لا يُقال. */
export const CARD_MONTH_TOLERANCE_MINOR = 50_00;
/** كم يوماً قبل آخر الكشف تُعدّ الدفعةُ «قد لا تكتمل» — بعضُ الشبكات تودع بعد أيّام. */
export const CARD_RECENT_DAYS = 4;

export interface CardPayment {
  /** لحظةُ الدفع — ملّي ثانية منذ البدء. */
  atMs: number;
  /** سالبٌ لما رُدّ على البطاقة. */
  amountMinor: number;
}

export interface BankBatchDay {
  /** تاريخُ الدفعة كما في وصف البنك (أو يومُ القيمة إن لم يحمله). */
  day: string;
  settlementMinor: number;
  /** الوصفُ لا يحمل تاريخَ الدفعة — نُسبت إلى يوم وصولها، فمقارنتُها تقريب. */
  byValueDate: boolean;
  /** التسويةُ برمز شبكتها — لتُسمّى الشبكةُ التي جاءت منها زيادةٌ غير معتادة. */
  schemes?: Readonly<Record<string, number>>;
}

/**
 * لماذا وصل البنكَ أكثر — بما يُعرف لا بالتخمين:
 *   `CASH_COVERS`  نقدُ فودكس في المقطع نفسِه يكفي الفرق: ربما دُفع بيعٌ بالبطاقة وسُجّل نقداً.
 *   `BEYOND_CASH`  الفرقُ أكبر من كلّ نقد المقطع: لا يفسّره خطأُ طريقة الدفع — مالٌ مرّ بالجهاز
 *                  بلا طلبٍ في فودكس (بيعٌ لم يُدخَل، فهو خارج المبيعات والإقرار، أو مبلغٌ ليس بيعاً).
 */
export type BankOverCause = "CASH_COVERS" | "BEYOND_CASH";

/** شبكةٌ جاءت دفعتُها أكبرَ من عادتها بكثير — تقول أين يُبحث. */
export interface UnusualScheme {
  code: string;
  amountMinor: number;
  /** وسيطُ دفعاتها السابقة. */
  usualMinor: number;
}

/** ردٌّ لعميلٍ بحوالة (`CUSTOMER_REFUND`) — مالٌ دخل بالشبكة بالخطأ وخرج من الحساب. */
export interface CustomerRefund {
  day: string;
  amountMinor: number;
}

export interface CardExtras {
  /** نقدُ فودكس بلحظاته — بلاه لا يُقال لماذا وصل البنكَ أكثر. */
  cash?: readonly CardPayment[] | null;
  refunds?: readonly CustomerRefund[];
}

/** دفعةُ الردّ: تاريخُها بين أسبوعين قبل الحوالة ويومين بعدها. */
export const REFUND_BATCH_BEFORE_DAYS = 14;
export const REFUND_BATCH_AFTER_DAYS = 2;

/** كم دفعةً سابقةً للشبكة تلزم لتُعرف عادتُها، وكم يُؤخذ منها على الأكثر. */
export const SCHEME_USUAL_MIN = 5;
export const SCHEME_USUAL_WINDOW = 28;
/** «غير معتادة»: ثلاثةُ أضعاف وسيطها على الأقلّ. */
export const SCHEME_UNUSUAL_FACTOR = 3;

export type CardVerdict =
  /** وُجد موضعُ قطعٍ يساوي مبلغَ الدفعة (داخل السماحة). */
  | "AGREES"
  /** فرقٌ صغير — يُعرَض ولا يُنبَّه عليه وحده. */
  | "SMALL_GAP"
  /** فودكس قبض أكثر ممّا وصل. */
  | "BANK_SHORT"
  /** وصل البنكَ أكثر ممّا سجّله فودكس بطاقةً. */
  | "BANK_OVER"
  /** دفعةٌ حديثة قد لا تكون اكتملت في الكشف — لا حكم. */
  | "RECENT";

export interface CardBatchRow {
  /** تاريخُ الدفعة في البنك. */
  day: string;
  bankMinor: number;
  /** ما رُدّ من هذه الدفعة لعميلٍ بحوالة — يُخصم قبل المقابلة. صفرٌ لا ردّ. */
  refundMinor: number;
  /** بطاقاتُ فودكس في المقطع الذي نُسب إلى هذه الدفعة. */
  foodicsMinor: number;
  /** فودكس − (البنك − الردّ). */
  gapMinor: number;
  /** أوّلُ وآخرُ دفعةِ بطاقةٍ في المقطع — `null` مقطعٌ فارغ. */
  fromMs: number | null;
  toMs: number | null;
  payments: number;
  verdict: CardVerdict;
  approximate: boolean;
  /** نقدُ فودكس بين إقفال الدفعة السابقة وإقفال هذه — `null` لم يُقرأ النقد أو المقطعُ فارغ. */
  cashMinor: number | null;
  /** لـ`BANK_OVER` وحده، وحين يُعرف النقد. */
  overCause: BankOverCause | null;
  /** لـ`BANK_OVER` وحده: شبكةٌ دفعتُها فوق عادتها بما يقارب الفرق. */
  unusualScheme: UnusualScheme | null;
}

export interface CardMonth {
  month: string;
  /** أوّلُ يومِ بيعٍ وآخرُه في دفعاتٍ حُكم فيها — الصفُّ عن هذه الأيّام لا عن الشهر كلّه. */
  firstDay: string;
  lastDay: string;
  /** دفعاتٌ حُكم فيها — عليها وحدها يُحسَب الفرق. */
  comparedBatches: number;
  /** وكم منها ثبت إلى الهللة. */
  exactBatches: number;
  foodicsMinor: number;
  bankMinor: number;
  gapMinor: number;
  notable: boolean;
}

export interface CardComparison {
  batches: CardBatchRow[];
  months: CardMonth[];
  /** بطاقاتٌ بعد آخر دفعةٍ قوبلت — لم يبلغها الكشفُ بعد. `null` لا شيء. */
  unsettled: { fromMs: number; toMs: number; foodicsMinor: number; payments: number } | null;
}

/**
 * ماذا يفعل صاحبُ المقهى بدفعةٍ وصل البنكَ منها أكثر — جملةٌ واحدة للصفحة و«يحتاج قرارك».
 * كان النصُّ «ربما دُفع بيعٌ بالبطاقة وسُجّل نقداً» لكلّ فرق، وفرقُ ٢٦ نوفمبر (٩٬٠٩٤ ريالاً)
 * أكبرُ من نقد تلك الليلة كلّه (١٧١ ريالاً) — فكان يرسل إلى ما لا يفسّره.
 */
export function bankOverAdvice(row: { overCause: BankOverCause | null; unusualScheme: UnusualScheme | null }): string {
  const scheme = row.unusualScheme
    ? `دفعة ${schemeLabel(row.unusualScheme.code)} وحدها ${formatRiyalsDisplay(row.unusualScheme.amountMinor)} ريال، وعادتها نحو ${formatRiyalsDisplay(row.unusualScheme.usualMinor)}. `
    : "";
  if (row.overCause === "CASH_COVERS") return `${scheme}نقد فودكس في تلك الفترة يكفي الفرق، فربما دُفع بيع بالبطاقة وسُجّل نقداً. راجع طلبات النقد تلك الليلة.`;
  if (row.overCause === "BEYOND_CASH") {
    return `${scheme}الفرق أكبر من نقد تلك الفترة كله، فلا يفسّره بيع سُجّل نقداً: إما بيع بالبطاقة لم يُسجَّل في فودكس أصلاً، فهو خارج المبيعات والإقرار الضريبي، وإما مبلغ مرّ بالجهاز وليس بيعاً. قارن إيصالات الجهاز لتلك الليلة بطلبات فودكس.`;
  }
  return `${scheme}راجع طلبات تلك الليلة في فودكس، فربما دُفع بيع بالبطاقة وسُجّل نقداً.`;
}

function medianOf(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/** منتصفُ ليل اليوم بتوقيت الرياض، لحظةً. */
function riyadhMidnightMs(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d) - RIYADH_OFFSET_MS;
}

/**
 * يقابل دفعاتِ البنك بمقاطع بطاقات فودكس. الأحدثُ أوّلاً.
 *
 * `lastBankDay` آخرُ يومٍ في الكشف: ما قاربه من الدفعات «حديث» لا يُحكَم فيه.
 * و`foodicsUntilMs` حدُّ ما يعرفه فودكس: ليلةٌ بلا بطاقاتٍ داخله صفرٌ بدليل، وخارجه مجهولة.
 * والنتيجةُ لا تتغيّر بترتيب المدخلات — تُرتَّب هنا.
 */
export function compareCardTakings(
  payments: readonly CardPayment[],
  bank: readonly BankBatchDay[],
  lastBankDay: string | null,
  /** آخرُ لحظةٍ قُرئ فودكس حتّاها — ما أُقفل بعدها من دفعاتٍ لا يعرفه فودكس بعد. */
  foodicsUntilMs: number | null = null,
  extras: CardExtras = {},
): CardComparison {
  const pays = [...payments].sort((a, b) => a.atMs - b.atMs || a.amountMinor - b.amountMinor);
  const batches = [...bank].sort((a, b) => a.day.localeCompare(b.day));
  if (pays.length === 0 || batches.length === 0) return { batches: [], months: [], unsettled: null };

  /* مجموعٌ تراكميّ: `prefix[i]` مجموعُ أوّل `i` دفعة */
  const prefix = new Array<number>(pays.length + 1).fill(0);
  pays.forEach((p, i) => { prefix[i + 1] = prefix[i] + p.amountMinor; });

  const recentFrom = lastBankDay === null ? null : addDays(lastBankDay, -CARD_RECENT_DAYS);
  const rows: CardBatchRow[] = [];

  /* البداية: ما قبل نافذة أوّل دفعةٍ بيومٍ كامل ليس منها — بِيع قبل أن يبدأ الكشف */
  const firstLo = riyadhMidnightMs(batches[0].day) - 24 * HOUR_MS - CLOSE_WINDOW_BEFORE_MS;
  let start = 0;
  while (start < pays.length && pays[start].atMs < firstLo) start++;

  const firstPayMs = pays[0].atMs;
  const cashSorted = extras.cash ? [...extras.cash].sort((a, b) => a.atMs - b.atMs) : null;
  /** نقدُ فودكس في (`afterMs`، `beforeMs`) — بين إقفالين. */
  const cashBetween = (afterMs: number, beforeMs: number): number | null =>
    cashSorted === null ? null : cashSorted.reduce((s, c) => (c.atMs > afterMs && c.atMs < beforeMs ? s + c.amountMinor : s), 0);

  /* عادةُ كلّ شبكةٍ عند كلّ دفعة: وسيطُ سابقاتها وحدها (`null` لا عادةَ بعد) */
  const history = new Map<string, number[]>();
  const usualAt = batches.map((b) => {
    const usual = new Map<string, number | null>();
    for (const [code, amountMinor] of Object.entries(b.schemes ?? {})) {
      const past = history.get(code) ?? [];
      usual.set(code, past.length >= SCHEME_USUAL_MIN ? medianOf(past.slice(-SCHEME_USUAL_WINDOW)) : null);
      history.set(code, [...past, amountMinor]);
    }
    return usual;
  });
  /** شبكاتُ الدفعة فوق عادتها بكثير، بزيادتها. */
  const spikes = (i: number) => Object.entries(batches[i].schemes ?? {}).flatMap(([code, amountMinor]) => {
    const usualMinor = usualAt[i].get(code) ?? null;
    return usualMinor !== null && amountMinor >= SCHEME_UNUSUAL_FACTOR * usualMinor ? [{ code, amountMinor, usualMinor, excess: amountMinor - usualMinor }] : [];
  });

  /*
    ردٌّ لعميلٍ بحوالة يُقابَل بدفعة الشبكة التي جاءت بمبلغه: دفعةٌ في الأسبوعين قبله (أو يومين بعده)
    فيها شبكةٌ زادت عن عادتها بقدره. عميلٌ دفع ٢٦ نوفمبر بالخطأ، فجاءت فيزا ١١٬٣٢٩٫٥٠ وعادتُها
    ٧١٣، وردّ أحمد ١٠٬٤٠٠ بحوالة في اليوم نفسه. بلا هذا كان «دخل البنك أكثر ٩٬٠٩٤» — **وأزاح
    البحثُ عن الإقفال حدودَ الليالي التالية** فظهرت ٢٨ و٢٩ نوفمبر و١ ديسمبر فروقاً (٥٥٧ · ٣٥٦ · ٣٣٦)،
    وكلُّها دون ٢٥ ريالاً بعد خصم الردّ. واحدٌ بواحد؛ وما لا دفعةَ له يبقى كما هو.
  */
  const refundOf = new Array<number>(batches.length).fill(0);
  for (const r of [...(extras.refunds ?? [])].sort((a, b) => a.day.localeCompare(b.day) || b.amountMinor - a.amountMinor)) {
    let pick = -1;
    let pickMiss = Number.POSITIVE_INFINITY;
    batches.forEach((b, i) => {
      if (refundOf[i] !== 0 || b.day < addDays(r.day, -REFUND_BATCH_BEFORE_DAYS) || b.day > addDays(r.day, REFUND_BATCH_AFTER_DAYS)) return;
      for (const sp of spikes(i)) {
        const miss = Math.abs(sp.excess - r.amountMinor);
        if (sp.excess >= r.amountMinor - CARD_SMALL_MINOR && miss < pickMiss) { pick = i; pickMiss = miss; }
      }
    });
    if (pick >= 0) refundOf[pick] = r.amountMinor;
  }

  batches.forEach((b, i) => {
    const midnight = riyadhMidnightMs(b.day);
    const lo = midnight - CLOSE_WINDOW_BEFORE_MS;
    const hi = midnight + CLOSE_WINDOW_AFTER_MS;
    /*
      دفعةٌ أُقفلت قبل أوّل ما قُرئ من فودكس، أو بعد آخره: فودكس **لا يعرف** تلك
      الليلة — لا «لم يقبض شيئاً». فلا صفَّ لها ولا فرق؛ المجهولُ ليس صفراً.
    */
    if (hi < firstPayMs || (foodicsUntilMs !== null && lo > foodicsUntilMs)) return;
    /* ما يُقابَل بفودكس: الدفعةُ ناقصاً ما رُدّ منها لعميل */
    const expected = b.settlementMinor - refundOf[i];

    /*
      موضعُ القطع `e`: بين الدفعة `e − 1` والدفعة `e`. يصحّ إن وقع فراغُ ما بينهما
      على شيءٍ من النافذة: ما قبله لا يتجاوز آخرَها، وما بعده لا يسبق أوّلَها.
    */
    let best = -1;
    let bestGap = Number.POSITIVE_INFINITY;
    for (let e = start; e <= pays.length; e++) {
      if (e > start && pays[e - 1].atMs > hi) break;
      if (e < pays.length && pays[e].atMs < lo) continue;
      const gap = Math.abs(prefix[e] - prefix[start] - expected);
      /* عند التساوي يُؤخَذ الأبكر — ترتيبٌ ثابت */
      if (gap < bestGap) { bestGap = gap; best = e; }
    }
    /* لا موضعَ في النافذة (فودكس لم يبلغها): المقطعُ فارغ والفرقُ كلُّ الدفعة */
    const end = best < 0 ? start : best;
    const foodicsMinor = prefix[end] - prefix[start];
    const gapMinor = foodicsMinor - expected;
    const size = Math.abs(gapMinor);
    const recent = recentFrom !== null && b.day > recentFrom;
    const verdict: CardVerdict = recent ? "RECENT" : size <= CARD_TOLERANCE_MINOR ? "AGREES" : size <= CARD_SMALL_MINOR ? "SMALL_GAP" : gapMinor > 0 ? "BANK_SHORT" : "BANK_OVER";
    /* النقدُ بين الإقفالين: من بعد آخر بطاقةٍ في الدفعة السابقة إلى قبل أوّل بطاقةٍ في التالية */
    const cashMinor = end > start
      ? cashBetween(start > 0 ? pays[start - 1].atMs : pays[start].atMs - 24 * HOUR_MS, end < pays.length ? pays[end].atMs : pays[end - 1].atMs + 1)
      : null;
    const overCause: BankOverCause | null = verdict !== "BANK_OVER" || cashMinor === null ? null : cashMinor >= size ? "CASH_COVERS" : "BEYOND_CASH";
    const spike = verdict === "BANK_OVER" && refundOf[i] === 0
      ? spikes(i).filter((sp) => sp.excess >= Math.max(size / 2, CARD_SMALL_MINOR)).sort((x, y) => y.excess - x.excess)[0]
      : undefined;
    rows.push({
      day: b.day,
      bankMinor: b.settlementMinor,
      refundMinor: refundOf[i],
      foodicsMinor,
      gapMinor,
      fromMs: end > start ? pays[start].atMs : null,
      toMs: end > start ? pays[end - 1].atMs : null,
      payments: end - start,
      approximate: b.byValueDate,
      verdict,
      cashMinor,
      overCause,
      unusualScheme: spike ? { code: spike.code, amountMinor: spike.amountMinor, usualMinor: spike.usualMinor } : null,
    });
    start = end;
  });

  const byMonth = new Map<string, CardMonth>();
  for (const r of rows) {
    if (r.verdict === "RECENT") continue;
    /*
      الدفعةُ المؤرّخةُ بيومٍ تحمل مبيعاتِ اليوم الذي قبله (دفعةُ ١ أغسطس: من ٣١ يوليو ٠٠:٠٨ إلى
      ١ أغسطس ٠٠:٠٨). فالشهرُ بيوم البيع لا بيوم الدفعة — كان يُنسب آخرُ يومٍ من كلّ شهرٍ إلى الذي
      بعده، فقال أغسطس ١٥٤٬٠٠١ و«المبيعات» ١٤٧٬٤٧٢ (أحمد: «الأرقام غلط»).
    */
    const saleDay = addDays(r.day, -1);
    const month = saleDay.slice(0, 7);
    const m = byMonth.get(month) ?? { month, firstDay: saleDay, lastDay: saleDay, comparedBatches: 0, exactBatches: 0, foodicsMinor: 0, bankMinor: 0, gapMinor: 0, notable: false };
    byMonth.set(month, m);
    if (saleDay < m.firstDay) m.firstDay = saleDay;
    if (saleDay > m.lastDay) m.lastDay = saleDay;
    m.comparedBatches++;
    if (r.verdict === "AGREES") m.exactBatches++;
    m.foodicsMinor += r.foodicsMinor;
    m.bankMinor += r.bankMinor - r.refundMinor;
    m.gapMinor += r.gapMinor;
  }
  const months = [...byMonth.values()]
    .map((m) => ({ ...m, notable: Math.abs(m.gapMinor) > CARD_MONTH_TOLERANCE_MINOR }))
    .sort((a, b) => b.month.localeCompare(a.month));

  const unsettled = start < pays.length
    ? { fromMs: pays[start].atMs, toMs: pays[pays.length - 1].atMs, foodicsMinor: prefix[pays.length] - prefix[start], payments: pays.length - start }
    : null;

  return { batches: rows.reverse(), months, unsettled };
}

/* ─────────────────────────── النقدُ ومشروباتُ الموظّفين ─────────────────────────── */

export interface CashMonthInput {
  month: string;
  /** نقدٌ قبضه فودكس، صافياً ممّا رُدّ نقداً. */
  cashMinor: number;
  /** ما قُيّد على «House Account» — مشروباتُ الموظّفين: ليست بيعاً ولا ديناً ولا ضريبةَ عليها. */
  staffDrinksMinor: number;
  /** طرقُ دفعٍ أخرى (بطاقةُ هديّة، طرفٌ ثالث). */
  otherMinor: number;
  /** مجموعُ فروق إقفال الصندوق (المعدود − المتوقَّع). `null` لا صناديقَ مقفلة. */
  tillVarianceMinor: number | null;
  /** واردُ البنك الذي قد يكون إيداعَ نقد (`possibleCashDeposit`). */
  bankOtherCreditsMinor: number;
  /** ما كتبه صاحبُ المقهى نقداً للإقرار — `null` لم يُكتب. */
  typedForVatMinor: number | null;
  /**
   * ما قُيّد أنّه صُرف من نقد الصندوق في الشهر (110): مصروفاتٌ «نقداً من الصندوق» وسداداتُ مورّدين
   * نقداً. صفرٌ هنا «لم يُقيَّد شيء» — والباقي يُسمّى «بلا أثرٍ معروف» لا «صُرف».
   */
  tillSpentMinor: number;
}

export interface CashMonth extends CashMonthInput {
  /** نقدُ فودكس − وارد البنك غير الشبكة: ما قُبض نقداً ولا أثرَ لإيداعه. */
  notBankedMinor: number;
  /** نقدُ فودكس − ما كُتب للإقرار. `null` لم يُكتب. */
  vatTypedGapMinor: number | null;
  /** ما لم يدخل البنك ولم يُقيَّد صرفُه من الصندوق — قد يكون عند المالك، أو صُرف ولم يُقيَّد. */
  untracedMinor: number;
}

/** عبارةُ إيداعٍ نقديّ أو قناةُ الصرّاف في وصف البنك. */
const CASH_DEPOSIT_WORDS = /ايداع\s*نقد|إيداع\s*نقد|CASH\s*DEP|\bATM\b|صراف/i;

/**
 * واردٌ قد يكون نقدَ الصندوق أُودع (F7)؟ كان كلُّ واردٍ غير الشبكة يُطرح من «لم يُودَع»:
 * ثمنُ بيعٍ خارج فودكس، وردُّ مورّد، وتحويلٌ داخليّ — فصغرت فجوةُ النقد الحقيقيّة.
 * فلا يُطرح إلّا ما نصُّه إيداعٌ نقديّ أو من الصرّاف، أو ما لا يُعرف أصلُه (شخصيّ · مجهول · أخرى).
 */
export function possibleCashDeposit(category: string, ...texts: readonly (string | null | undefined)[]): boolean {
  if (CASH_DEPOSIT_WORDS.test(texts.filter(Boolean).join(" "))) return true;
  return category === "PERSONAL" || category === "UNKNOWN" || category === "OTHER";
}

/** النقدُ لا يُقابَل يوماً بيوم: الإيداعُ يجمع أيّاماً. فالشهرُ وحدتُه، والفرقُ يُعرَض ولا يُسمّى. */
export function summariseCash(months: readonly CashMonthInput[]): CashMonth[] {
  return [...months]
    .sort((a, b) => b.month.localeCompare(a.month))
    .map((m) => ({
      ...m,
      notBankedMinor: m.cashMinor - m.bankOtherCreditsMinor,
      untracedMinor: Math.max(0, m.cashMinor - m.bankOtherCreditsMinor - m.tillSpentMinor),
      vatTypedGapMinor: m.typedForVatMinor === null ? null : m.cashMinor - m.typedForVatMinor,
    }));
}
