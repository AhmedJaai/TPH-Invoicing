/**
 * قراءة ما يخصّ كشف الحساب من مخرَج النموذج الخام: أسطره ورصيداه.
 *
 * كان مسار الأرشفة يأخذ الرصيد الختاميّ وحده ويرمي الباقي — فبقيت
 * `statement_lines` فارغةً في كل كشفٍ أُرشف، ثمّ قيل في بوّابة الإنتاج
 * «أحد عشر كشفاً ولم يُطابَق منها واحد» كأنّ التقصير من المستخدم.
 *
 * ويُقرأ من `rawExtraction` — ما قاله النموذج قبل أي تعديل — لا من حقلٍ
 * يرسله المتصفّح، على قاعدة `reviewConfirmed()`: الخادم يشتقّ الرقم
 * المالي بنفسه.
 *
 * والمجهول يبقى مجهولاً: سطرٌ بلا تاريخٍ صالح يسقط ولا يُعطى تاريخ اليوم،
 * ورصيدٌ لم يُقرأ يُرجَع `null` لا صفراً.
 */
import { parseRiyals } from "@/lib/money";
import type { RawStatementLine } from "@/services/invoice.service";

export interface StatementExtras {
  openingBalanceMinor: number | null;
  closingBalanceMinor: number | null;
  lines: RawStatementLine[];
  /**
   * أسطرٌ فيها مبلغٌ لم يُقرأ أو تاريخٌ لم يُقرأ — تُعلَن ولا تُسقَط.
   * كان «1,2O0.00» يصير صفراً فيُحذف السطر، فتظهر فاتورته «عندنا ولم ترد
   * في كشفه» والمجهول صار نفياً.
   */
  unreadLines: { date: string; description: string; amountText: string }[];
  /** عمودُ الرصيد الجاري قُرئ مديناً أو دائناً فأُعيد إلى موضعه (`repairRunningBalance`) */
  columnsRepaired: boolean;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asText(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** تاريخٌ صالح أو `null` — ولا يُستبدَل المجهول بـ«اليوم». */
function parseDay(v: unknown): Date | null {
  const s = asText(v);
  if (!ISO_DAY.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export interface StatementExtrasOptions {
  /**
   * يومُ وصول الكشف (YYYY-MM-DD): سطرٌ بعده لم يقع بعد — قُرئ تاريخُه خطأً. كشفُ ZED
   * (٢١ ديسمبر ٢٠٢٦) طبع «10/12/2026» بصيغة شهرٍ/يوم، فقُرئت فواتيرُ أكتوبر الثمانية
   * في ديسمبر (١٠ و١٧ و٢٨ و٣١…)، فقيل «ليست عندك» وهي عندنا، وسُمّي الكشفُ ٣١ ديسمبر.
   * فيُعلَن ولا يُصحَّح بقلب اليوم والشهر — «10/17» لا ينقلب، والتخمينُ أسوأ من الإعلان.
   */
  notAfter?: string | null;
}

/** أسطرٌ بتاريخٍ بعد يوم الوصول — لا يُبنى عليها آخرُ الفترة ولا اسمُ الكشف. */
export function isFutureLine(date: string, notAfter: string | null | undefined): boolean {
  return Boolean(notAfter) && ISO_DAY.test(date) && date > notAfter!;
}

export function parseStatementExtras(raw: unknown, opts: StatementExtrasOptions = {}): StatementExtras {
  const rec = asRecord(raw);
  if (!rec) return { openingBalanceMinor: null, closingBalanceMinor: null, lines: [], unreadLines: [], columnsRepaired: false };

  const rawLines = Array.isArray(rec.statementLines) ? rec.statementLines : [];
  const lines: RawStatementLine[] = [];
  /** ما طبعه الكشفُ في خانة «الرصيد» لكلّ سطرٍ حُفظ — شاهدٌ للإصلاح لا قيمةٌ تُخزَّن. */
  const printed: (number | null)[] = [];
  const unreadLines: StatementExtras["unreadLines"] = [];

  for (const item of rawLines) {
    const l = asRecord(item);
    if (!l) continue;

    const debitText = asText(l.debit);
    const creditText = asText(l.credit);
    const debitRead = debitText ? parseRiyals(debitText) : 0;
    const creditRead = creditText ? parseRiyals(creditText) : 0;
    const unread = () => unreadLines.push({
      date: asText(l.date), description: asText(l.description), amountText: debitText || creditText,
    });

    if (debitRead === null || creditRead === null) { unread(); continue; }
    const debitMinor = debitRead;
    const creditMinor = creditRead;
    if (debitMinor === 0 && creditMinor === 0) continue; // سطرُ رصيدٍ أو ترويسة

    const date = parseDay(l.date);
    // سطرٌ بلا تاريخ لا يُقيَّد — التاريخ هو ما يُطابَق به — ويُعلَن
    if (!date) { unread(); continue; }
    // ولا سطرٌ بتاريخٍ لم يأتِ بعد — قراءةٌ خاطئة تُعلَن (`notAfter`)
    if (isFutureLine(asText(l.date), opts.notAfter)) { unread(); continue; }

    lines.push({
      date,
      ref: asText(l.ref) || null,
      description: asText(l.description) || null,
      debitMinor: Math.abs(debitMinor),
      creditMinor: Math.abs(creditMinor),
    });
    const printedText = asText(l.balance);
    printed.push(printedText ? parseRiyals(printedText) : null);
  }

  const openingBalanceMinor = parseRiyals(asText(rec.openingBalance));
  const closingBalanceMinor = parseRiyals(asText(rec.closingBalance));
  const repaired = repairRunningBalance(lines, openingBalanceMinor, closingBalanceMinor, printed);
  const fixed = repaired ? null : repairStatementArithmetic(lines, openingBalanceMinor, closingBalanceMinor);
  return {
    openingBalanceMinor: fixed ? fixed.openingMinor : openingBalanceMinor,
    closingBalanceMinor,
    lines: repaired ?? fixed?.lines ?? lines,
    unreadLines,
    columnsRepaired: repaired !== null || fixed !== null,
  };
}

/**
 * كشفٌ لا يستقيم حسابُه بقراءةٍ واحدةٍ خاطئة — يُصلَح حين يشهد الكشفُ نفسُه وحده.
 *
 * وُجد في الإنتاج نوعان، وكلاهما «حساب الكشف نفسه لا يستقيم» بلا علاج:
 * - **الافتتاحيُّ هو أوّلُ سطر** (أوراق الزيتون، كشف يونيو): ٤٢٠ افتتاحياً وأوّلُ فاتورةٍ
 *   ٤٢٠، فحُسبت مرّتين. فإن ساوى الافتتاحيُّ أوّلَ مدين، واستقام الحسابُ بافتتاحيٍّ صفر
 *   ولم يستقم بالمقروء — فهو صفر.
 * - **مبلغُ سطرٍ قُرئ رصيدَه** (هنقري مان، يونيو): «حوالة سداد شهر مايو» دائنُها ٢٤٠
 *   ورصيدُها بعدها ٨٠، فقُرئ ٨٠. فالمبلغُ الذي يُقيم الحساب يُحسب لكلّ سطر، ولا يُقبل
 *   إلّا إن ساوى المقروءُ الرصيدَ الجاريَ بعد السطر بذلك المبلغ — وفي سطرٍ واحدٍ فقط.
 * وما سوى ذلك لا يُمسّ: التخمينُ أسوأ من قراءةٍ مُعلَنة.
 */
export function repairStatementArithmetic(
  lines: readonly RawStatementLine[],
  openingMinor: number | null,
  closingMinor: number | null,
): { lines: RawStatementLine[]; openingMinor: number } | null {
  if (openingMinor === null || closingMinor === null || lines.length === 0) return null;
  const net = lines.reduce((s, l) => s + l.debitMinor - l.creditMinor, 0);
  if (openingMinor + net === closingMinor) return null;

  if (openingMinor > 0 && lines[0].debitMinor === openingMinor && net === closingMinor) {
    return { lines: [...lines], openingMinor: 0 };
  }

  const hits: { i: number; side: "debit" | "credit"; amount: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const side = l.creditMinor > 0 && l.debitMinor === 0 ? "credit" : l.debitMinor > 0 && l.creditMinor === 0 ? "debit" : null;
    if (!side) continue;
    const rest = net - (l.debitMinor - l.creditMinor);
    const amount = side === "credit" ? openingMinor + rest - closingMinor : closingMinor - openingMinor - rest;
    if (amount <= 0) continue;
    const before = openingMinor + lines.slice(0, i).reduce((s, x) => s + x.debitMinor - x.creditMinor, 0);
    const after = side === "credit" ? before - amount : before + amount;
    const read = side === "credit" ? l.creditMinor : l.debitMinor;
    if (read === after) hits.push({ i, side, amount });
  }
  if (hits.length !== 1) return null;
  const [h] = hits;
  return {
    openingMinor,
    lines: lines.map((l, i) => (i !== h.i ? l : h.side === "credit" ? { ...l, creditMinor: h.amount } : { ...l, debitMinor: h.amount })),
  };
}

/**
 * كشفٌ يطبع لكلّ سطرٍ مبلغَه ورصيدَه الجاري — فيأخذ النموذجُ الرصيدَ مديناً والمبلغَ دائناً.
 *
 * وُجد في الإنتاج: كشفُ أفال (٢٧ سبتمبر) «مدين ٥٠٦ · ١٬٦٥٧٫١٥ · ٢٬٦٥٣٫٣٤…» وهي أرصدة،
 * و«دائن ٥٠٦ · ١٬١٥١٫١٥ · ٩٩٦٫١٩…» وهي الفواتير — فصارت خمسُ فواتير «متنازَعاً عليها»
 * وقال الكشفُ إنّا سدّدنا ما حُمّل علينا. والحسابُ يكشفه بلا نموذج: فرقُ الرصيدين المتتاليين
 * يساوي مبلغَ السطر في كلّ سطر. فإن صدق ذلك في الأسطر كلّها (وطابق آخرُ رصيدٍ الختاميَّ
 * إن قُرئ) فالعمودُ رصيد: يُسقَط، والمبلغُ مدينٌ إن زاد به الرصيد ودائنٌ إن نقص.
 * وما لم يصدق في سطرٍ واحد لا يُمسّ — التخمينُ أسوأ من قراءةٍ مُعلَنة.
 */
export function repairRunningBalance(
  lines: readonly RawStatementLine[],
  openingMinor: number | null,
  closingMinor: number | null,
  /** «الرصيد» المطبوع لكلّ سطر بالموضع نفسه — شاهدٌ لما لا يقوم بالحساب وحده (سدادٌ جزئيّ). */
  printed?: readonly (number | null)[],
): RawStatementLine[] | null {
  if (lines.length < 2) return null;
  const TOL = 1;
  for (const balanceIs of ["debit", "credit"] as const) {
    const bal = (l: RawStatementLine) => (balanceIs === "debit" ? l.debitMinor : l.creditMinor);
    const amt = (l: RawStatementLine) => (balanceIs === "debit" ? l.creditMinor : l.debitMinor);
    /* المبلغُ في كلّ سطر، والرصيدُ قد يكون صفراً (سدادٌ صفّى الحساب — أوراق الزيتون) */
    if (lines.some((l) => amt(l) === 0) || lines.every((l) => bal(l) === 0)) continue;
    /* قبل السطر الأوّل: الافتتاحيّ إن قُرئ، وإلّا صفرٌ لا يُفترض إلّا إن كان أوّلُ رصيدٍ هو أوّلَ مبلغ */
    let prev = openingMinor ?? (Math.abs(bal(lines[0]) - amt(lines[0])) <= TOL ? 0 : null);
    if (prev === null) continue;
    const out: RawStatementLine[] = [];
    let ok = true;
    for (const l of lines) {
      const step = bal(l) - prev;
      if (Math.abs(Math.abs(step) - amt(l)) > TOL) { ok = false; break; }
      out.push({ ...l, debitMinor: step > 0 ? amt(l) : 0, creditMinor: step > 0 ? 0 : amt(l) });
      prev = bal(l);
    }
    if (!ok) continue;
    if (closingMinor !== null && Math.abs(prev - closingMinor) > TOL) continue;
    return out;
  }
  return balanceOnly(lines, openingMinor, closingMinor, TOL) ?? witnessedBalanceOnly(lines, openingMinor, closingMinor, printed, TOL);
}

/**
 * والصورةُ الثانية: الرصيدُ وحده في «مدين» والمبلغُ لم يُنقل — أوراق الزيتون (يوليو):
 * «٤٢٠ · ٥٨٥ · ٨٦٥…» ثمّ سدادٌ دائنٌ ٤٬٢٨٣ والرصيدُ صفر. فالمبلغُ فرقُ الرصيدين المطبوعين.
 * وشرطُه أشدّ: الختاميُّ مقروءٌ ويساوي آخرَ رصيد، وكلُّ سدادٍ يُنقص الرصيدَ بمبلغه بالضبط —
 * فسطرٌ سقط من القراءة يكسر الحساب ولا يُدمج فاتورتين في سطرٍ صامتاً.
 */
function balanceOnly(
  lines: readonly RawStatementLine[],
  openingMinor: number | null,
  closingMinor: number | null,
  TOL: number,
): RawStatementLine[] | null {
  if (closingMinor === null) return null;
  /* الافتتاحيُّ المقروء هو أوّلُ رصيد؟ فهو نسخةٌ منه لا رصيدٌ قبله */
  let prev = openingMinor === null || openingMinor === lines[0].debitMinor ? 0 : openingMinor;
  const out: RawStatementLine[] = [];
  let charges = 0;
  for (const l of lines) {
    if (l.creditMinor === 0) {
      const step = l.debitMinor - prev;
      if (step <= 0) return null;
      out.push({ ...l, debitMinor: step, creditMinor: 0 });
      charges++;
      prev = l.debitMinor;
    } else {
      /* سدادٌ: الرصيدُ بعده = ما قبله − المبلغ (وصفرٌ مكتوبٌ صفر) */
      if (l.debitMinor !== 0 && Math.abs(prev - l.creditMinor - l.debitMinor) > TOL) return null;
      if (l.debitMinor === 0 && Math.abs(prev - l.creditMinor) > TOL) return null;
      out.push({ ...l, debitMinor: 0 });
      prev -= l.creditMinor;
    }
  }
  if (charges < 2 || Math.abs(prev - closingMinor) > TOL) return null;
  return out;
}

/**
 * الصورةُ الثالثة: كالثانية **وفيها سدادٌ جزئيّ** — أوراق الزيتون (كشف ٣١ أكتوبر، ٧٦ سطراً): «٤٢٠ · ٥٨٥ · ٨٦٥…»
 * أرصدةٌ في «مدين»، ثمّ سدادٌ ٦٬٢٣٥ من رصيد ٧٬٠٠٠ يبقى بعده ٧٦٥. فلا يُصفّي السدادُ الحسابَ، ولا يقوم الحسابُ
 * وحده بنفي سطرٍ سقط (فاتورتان مدمجتان).
 *
 * فالشاهدُ ما طبعه النموذجُ في خانة «الرصيد» لكلّ سطرٍ: مبلغُ الفاتورة في أسطر الفواتير، والرصيدُ بعد السداد في
 * السدادات. ولا يُقبل الإصلاحُ إلّا إن **شهد على كلّ سطرٍ بلا استثناء** (بريالٍ تسامحاً) وطابق آخرُ رصيدٍ الختاميَّ.
 * فسطرٌ ساقط أو مبلغٌ مخمَّن يكسر الشهادةَ في موضعه فيُترك الكشفُ كما قُرئ ومُعلَناً.
 */
function witnessedBalanceOnly(
  lines: readonly RawStatementLine[],
  openingMinor: number | null,
  closingMinor: number | null,
  printed: readonly (number | null)[] | undefined,
  TOL: number,
): RawStatementLine[] | null {
  if (closingMinor === null || !printed || printed.length !== lines.length || lines.length === 0) return null;
  let prev = openingMinor === null || openingMinor === lines[0].debitMinor ? 0 : openingMinor;
  const out: RawStatementLine[] = [];
  let charges = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const witness = printed[i];
    if (witness === null) return null;
    if (l.creditMinor === 0) {
      const step = l.debitMinor - prev;
      if (step <= 0 || Math.abs(witness - step) > TOL) return null;
      out.push({ ...l, debitMinor: step, creditMinor: 0 });
      charges++;
      prev = l.debitMinor;
    } else {
      const after = prev - l.creditMinor;
      if (after < -TOL || Math.abs(witness - after) > TOL) return null;
      if (l.debitMinor !== 0 && Math.abs(l.debitMinor - after) > TOL) return null;
      out.push({ ...l, debitMinor: 0 });
      prev = Math.max(0, after);
    }
  }
  if (charges < 2 || Math.abs(prev - closingMinor) > TOL) return null;
  return out;
}

/**
 * أيستقيم حسابُ القراءة؟ افتتاحيٌّ + مدين − دائن = ختاميّ، بريالٍ تسامحاً. و`null`: لا يُعرف
 * (ختاميٌّ لم يُقرأ) — فلا يُحكم به لقراءةٍ ولا عليها.
 *
 * بيكوف (٢٣ أكتوبر ٢٠٢٦): كشفُها مطابَقٌ سليم منذ ٦ أكتوبر (١٨ سطراً بلا فرق)، فضُغط
 * «أعد القراءة» فأخذ النموذجُ عمودَ الرصيد مديناً ودائناً وأسقط سطرين — فحلّت قراءةٌ
 * لا يستقيم حسابُها (صافيها ٦٬٠٥٠ والختاميّ ٦٨٠) محلَّ قراءةٍ تستقيم، وظهرت ١١ «فرقاً».
 */
export function readingBalances(
  lines: readonly { debitMinor: number; creditMinor: number }[],
  openingMinor: number | null,
  closingMinor: number | null,
): boolean | null {
  if (closingMinor === null || lines.length === 0) return null;
  const net = lines.reduce((s, l) => s + l.debitMinor - l.creditMinor, 0);
  return Math.abs((openingMinor ?? 0) + net - closingMinor) <= 100;
}
