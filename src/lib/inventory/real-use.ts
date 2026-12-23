/**
 * ما يخرج من الرفّ فعلاً مقابل ما تقوله الوصفة — يُتعلَّم من الجرود، لا يُكتب بيد.
 *
 * بين كلّ عدّين: **الخارج = المعدودُ أوّلاً + ما اشتُري − الهدرُ المسجَّل − المعدودُ آخراً**. وقسمتُه على ما
 * تقوله الوصفات عن المدّة نفسها رقمٌ يثبت أسبوعاً بعد أسبوع: بنُّ الترشيح ١٫٠٣–١٫١٠ (بقايا المطحنة)،
 * وخلطةُ الإسبريسو ١٫٢٣–١٫٣٢ (جرعةُ ضبط الطحن)، والماتشا ١٫١٣. فهو عادةٌ تُحسب لا فاقدٌ يُسأل عنه كلَّ
 * أسبوع، وما زاد عليه وحده يستحقّ السؤال.
 *
 * وقيس على ٢٦٧ مدّةً بين جردين (أغسطس–ديسمبر ٢٠٢٦، يُخفى الجردُ ويُقدَّر بما قبله): وسيطُ الخطأ في «كم بقي»
 * نزل من ٧٫٨٪ إلى ٤٫٧٪ في البنّ، ومن ١٩٫٤٪ إلى ٦٫٦٪ في غيره.
 *
 * - **بكمّيّات الوصفة اليوم** (`withTodaysQuantities`): وصفةٌ صُحّحت لا يُحمَّل خطؤها القديمُ على الجديدة.
 * - **الوسيطُ لا المتوسّط**: فاتورةٌ دخلت بعد يومها تجعل أسبوعاً ٣× والذي يليه سالباً.
 * - ولا يُقال إلّا وأكثرُ الجرود تتّفق عليه؛ وإلّا `null` — يبقى رقمُ الوصفة، ولا يُخترَع معامِل.
 */

/** كم جرداً يُنظر إليه إلى الوراء — شهران: عادةُ اليوم لا عادةُ الصيف. */
export const USE_COUNTS = 8;
/** ثلاثةٌ تكفي: قيست بثلاثةٍ وأربعةٍ وخمسة فكان الخطأُ واحداً (٤٫٧٪ في البنّ)، وتشمل صنفاً جديداً أبكر. */
export const MIN_USE_COUNTS = 3;
/** يتّفق الجردُ إن وقع في ±٢٠٪ من الوسيط، ويلزم أن يتّفق ثلاثةُ أخماسها. */
export const USE_BAND_BP = 2_000;
export const USE_AGREE_BP = 6_000;
/** عدٌّ جزئيّ بعد يومين لا يقيس عادة، وانقطاعُ الجرد ثلاثةَ أسابيع يخلط أشياء. */
export const USE_STEP_DAYS = { min: 4, max: 16 } as const;

/** مدّةٌ بين عدّين متتاليين لصنف — بالمِلّي المعياريّ. */
export interface UseStep {
  /** أوّلُ يومٍ بعد العدّ الأوّل، ويومُ العدّ الثاني. */
  from: string;
  to: string;
  days: number;
  /** ما خرج من الرفّ غيرَ الهدر المسجَّل — قد يكون سالباً (شراءٌ لم يُسجَّل). */
  leftMilli: number;
  /** ما تقوله الوصفات بكمّيّاتها اليوم. */
  recipeMilli: number;
}

export interface RealUse {
  /** الخارجُ فعلاً ÷ ما تقوله الوصفة، بنقاط الأساس (١٠٬٠٠٠ = كما تقول). */
  factorBp: number;
  /** كم جرداً قيس، وكم اتّفق منها. */
  counts: number;
  agreeing: number;
  /** أدنى ما اتّفق وأعلاه. */
  lowBp: number;
  highBp: number;
}

const usable = (s: UseStep) => s.recipeMilli > 0 && s.days >= USE_STEP_DAYS.min && s.days <= USE_STEP_DAYS.max;
const ratioBp = (s: UseStep) => Math.round((s.leftMilli * 10_000) / s.recipeMilli);

/** العادةُ من آخر الجرود — `null` إن قلّت أو تفرّقت. والمُدد مرتَّبةٌ الأقدمُ أوّلاً. */
export function learnUse(steps: readonly UseStep[]): RealUse | null {
  const ratios = steps.filter(usable).slice(-USE_COUNTS).map(ratioBp).sort((a, b) => a - b);
  if (ratios.length < MIN_USE_COUNTS) return null;
  const mid = ratios.length >> 1;
  const factorBp = ratios.length % 2 === 1 ? ratios[mid] : Math.round((ratios[mid - 1] + ratios[mid]) / 2);
  if (factorBp <= 0) return null;
  const agreeing = ratios.filter((r) => Math.abs(r - factorBp) * 10_000 <= factorBp * USE_BAND_BP);
  if (agreeing.length * 10_000 < ratios.length * USE_AGREE_BP) return null;
  return { factorBp, counts: ratios.length, agreeing: agreeing.length, lowBp: agreeing[0], highBp: agreeing[agreeing.length - 1] };
}

/** كمّيّةُ الوصفة كما تخرج فعلاً — وبلا عادةٍ معروفة تبقى كما هي. */
export function realMilli(recipeMilli: number, use: Pick<RealUse, "factorBp"> | null | undefined): number {
  return use ? Math.round((recipeMilli * use.factorBp) / 10_000) : recipeMilli;
}

export interface LastCount {
  from: string;
  to: string;
  /** كم جرداً قبله بُنيت عليه العادة. */
  counts: number;
  /** ما خرج في مدّته، وما يخرج عادةً لمثل بيعها، والفرقُ بينهما (موجبٌ زاد عن العادة). */
  leftMilli: number;
  usualMilli: number;
  beyondMilli: number;
}

/**
 * آخرُ جردٍ مقابل العادة **قبله** — لا يدخل في عادته فيخفي نفسَه. وما وقع في نطاق ما اتّفقت عليه الجرودُ
 * قبله معتادٌ: لا يُقال «زاد» لأسبوعٍ كغيره.
 */
export function lastCountAgainstUsual(steps: readonly UseStep[]): LastCount | null {
  const last = steps.at(-1);
  if (!last || !usable(last)) return null;
  const before = learnUse(steps.slice(0, -1));
  if (!before) return null;
  const usualMilli = realMilli(last.recipeMilli, before);
  const inside = last.leftMilli >= realMilli(last.recipeMilli, { factorBp: before.lowBp }) && last.leftMilli <= realMilli(last.recipeMilli, { factorBp: before.highBp });
  return { from: last.from, to: last.to, counts: before.counts, leftMilli: last.leftMilli, usualMilli, beyondMilli: inside ? 0 : last.leftMilli - usualMilli };
}

/** دون هذا بالريال لا يُسأل عن زيادة جردٍ واحد — ستّ عشرة مرّةً في أربعة أشهر، لا كلَّ أسبوع. */
export const BEYOND_NOTICE_MINOR = 75_00;
/** جردٌ مضى عليه أكثر من هذا لا يُسأل عنه: لا يتذكّر أحدٌ أسبوعَه. */
export const BEYOND_FRESH_DAYS = 10;

/** أكثرُ كمّيّةٍ تتكرّر في الوصفات السارية — «الجرعة». التعادلُ للأصغر؛ و`null` لا وصفة. */
export function usualDose(quantities: readonly number[]): number | null {
  const seen = new Map<number, number>();
  for (const q of quantities) if (q > 0) seen.set(q, (seen.get(q) ?? 0) + 1);
  return [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}

/** ما يُقال عن فرقٍ بين الوصفة والواقع: قريبٌ منها، أو جرعةٌ غيرُ المكتوبة، أو وصفةٌ بعيدةٌ عن الواقع. */
export type UseVerdict = "MATCHES" | "DOSE" | "RECIPE_OFF";
/** بالمئة كما تُكتب: ١٠٫٠٧٪ تُقرأ «10٪» فتُعدّ موافقة. */
export const USE_MATCH_PCT = 10;
export const USE_RECIPE_OFF_BP = 5_000;

export function judgeUse(use: Pick<RealUse, "factorBp">): UseVerdict {
  const off = Math.abs(use.factorBp - 10_000);
  /* الثلثُ أقلُّ من الوصفة كالنصف فوقها: ٠٫٦٧ و١٫٥ خطأٌ واحد من جهتين */
  if (use.factorBp >= 10_000 + USE_RECIPE_OFF_BP || use.factorBp * 15_000 <= 100_000_000) return "RECIPE_OFF";
  return Math.round(off / 100) <= USE_MATCH_PCT ? "MATCHES" : "DOSE";
}

/** الفرقُ بكلمات: «يخرج منه عادة 29٪ أكثر من الوصفة» — وما ضاعفها يُقال بالأضعاف. */
export function gapWords(factorBp: number): string {
  if (factorBp >= 20_000) return `يخرج منه عادة ${(Math.round(factorBp / 1_000) / 10).toFixed(1)} أضعاف ما في الوصفة`;
  const pct = Math.round(Math.abs(factorBp - 10_000) / 100);
  if (pct === 0) return "يخرج منه عادة ما تقوله الوصفة";
  return factorBp > 10_000 ? `يخرج منه عادة ${pct}٪ أكثر من الوصفة` : `يخرج منه عادة ${pct}٪ أقل من الوصفة`;
}
