/**
 * تصحيحاتُ الفترات السابقة في إقرار الضريبة — «ما قُدّم» مقابل «ما يحسبه النظام اليوم».
 *
 * الإقرارُ المقدَّم لقطةٌ لا تتغيّر (`vat_filings`). فإن تغيّر حسابُ ربعٍ مقدَّم بعد تقديمه —
 * خطأٌ أُصلح في الشيفرة، أو حركةٌ صُنّفت من جديد — فالفرقُ (`drift`) خطأٌ في ذلك الإقرار.
 * والهيئةُ تقبل تصحيحه في الإقرار التالي ما دام **صافي** تصحيح الفترة دون ٥٬٠٠٠ ريال
 * (خانة ١٤ في النموذج)؛ وما بلغها أو زاد يُصحَّح بإقرارٍ معدّل للفترة نفسها.
 *
 * هنا الحسابُ وحده: الفرقُ جانباً جانباً، والمقترحُ لفرق المدخلات، والحدّ. والخادمُ يعيده
 * لحظةَ الإقرار (`vat-correction.service.ts`)، ولا يُؤخَذ مبلغٌ من المتصفّح.
 *
 * الإشارة: `vatMinor` موجبٌ **يزيد** جانبَه. فتصحيحُ مدخلاتٍ +٦٫٤٨ يُنقص المستحقّ، وتصحيحُ
 * مخرجاتٍ +٢٬٤٢٨ يزيده.
 */
import { vatInsideGross } from "./vat";
import { formatRiyalsDisplay } from "./money";
import { nextQuarter, parseVatPeriod, periodKey, quarterLabel, type VatQuarter } from "./vat-return";

/** الحدّ: صافي تصحيح الفترة **دون** ٥٬٠٠٠ ريال يُحمَل إلى الإقرار التالي. وهو نفسُه في مؤثِّر 122. */
export const CARRY_LIMIT_MINOR = 500_000;

export type CorrectionSide = "OUTPUT" | "INPUT";
/**
 * فرقُ ما قُدّم عن حساب اليوم: من هنا فصاعداً يُنبَّه إليه ويُراجَع المحاسب، ودونه يُقال رقمُه ولا يُنذَر
 * به — ستّةُ ريالاتٍ بصندوقٍ برتقاليّ تُعلّم قارئها أن يتجاوز البرتقاليّ. (١٠٠ ريال)
 */
export const VAT_DRIFT_ALERT_MINOR = 100_00;

export type CorrectionOrigin = "DRIFT" | "MANUAL";

export interface CorrectionLine {
  sourcePeriod: string;
  targetPeriod: string;
  side: CorrectionSide;
  origin: CorrectionOrigin;
  vatMinor: number;
}

/** أثرُ السطر في المستحقّ: المخرجاتُ تزيده، والمدخلاتُ تُنقصه. */
export function payableEffect(l: Pick<CorrectionLine, "side" | "vatMinor">): number {
  return l.side === "OUTPUT" ? l.vatMinor : -l.vatMinor;
}

export interface CorrectionTotals {
  outputVatMinor: number;
  inputVatMinor: number;
  /** أثرُها في المستحقّ: مخرجات − مدخلات. */
  netMinor: number;
  count: number;
}

export function correctionTotals(lines: readonly Pick<CorrectionLine, "side" | "vatMinor">[]): CorrectionTotals {
  let out = 0, inp = 0;
  for (const l of lines) {
    if (l.side === "OUTPUT") out += l.vatMinor;
    else inp += l.vatMinor;
  }
  return { outputVatMinor: out, inputVatMinor: inp, netMinor: out - inp, count: lines.length };
}

/** يُحمَل إلى الإقرار التالي؟ — صافي تصحيح الفترة دون الحدّ، بأيّ إشارة. */
export function carryAllowed(netMinor: number): boolean {
  return Math.abs(netMinor) < CARRY_LIMIT_MINOR;
}

/**
 * الإقرارُ الذي يُطبَّق فيه تصحيحُ `source`: أوّلُ ربعٍ بعده لم يُقدَّم.
 * لا يُقبل ربعٌ قُدّم — ما قُدّم لا يتغيّر.
 */
export function correctionTarget(source: VatQuarter, filedKeys: ReadonlySet<string>): VatQuarter {
  let q = nextQuarter(source);
  for (let i = 0; i < 400 && filedKeys.has(periodKey(q)); i++) q = nextQuarter(q);
  return q;
}

/* ───────────── الفرق: ما قُدّم مقابل حساب اليوم ───────────── */

/** ما يُقرأ من حساب اليوم لربعٍ مقدَّم — `VatReturn` وما حُسب فيه بمعرّفاته. */
export interface QuarterNow {
  outputVatMinor: number;
  inputVatMinor: number;
  inputBaseMinor: number;
  parts: { invoicesMinor: number; feesMinor: number; selectedMinor: number };
  /** ما حُسب في الخصم اليوم — كما تحفظه اللقطة. */
  invoices: readonly { id: string; vatMinor: number }[];
  txs: readonly { id: string; vatMinor: number; direction: "DEBIT" | "CREDIT"; label?: string; day?: string }[];
}

export interface QuarterFiled {
  periodKey: string;
  filingId: string;
  filedOn: string;
  outputVatMinor: number;
  inputVatMinor: number;
  /** لقطةُ الحساب كما حُفظت — JSON كُتب في وقته، يُقرأ بفحص. */
  snapshot: unknown;
}

export interface SideDrift {
  filedMinor: number;
  nowMinor: number;
  /** حسابُ اليوم − ما قُدّم. */
  driftMinor: number;
  /** ما صُحّح منه من قبل (أسطرُ «الفرق» القائمة من هذا الربع، في أيّ إقرار). */
  correctedMinor: number;
  /** ما بقي بلا تصحيح. */
  residualMinor: number;
}

export interface DriftItem {
  kind: "tx" | "invoice";
  id: string;
  /** ضريبتُه اليوم − ضريبتُه في اللقطة: موجبٌ دخل أو زاد، سالبٌ خرج أو نقص. */
  diffMinor: number;
  label?: string;
  day?: string;
}

export interface DriftEvidence {
  source: string;
  filingId: string;
  filedOn: string;
  filed: { inputVatMinor: number; outputVatMinor: number };
  now: { inputVatMinor: number; outputVatMinor: number };
  /** أبوابُ المدخلات: ما في اللقطة (`null` لم يُحفظ) وما اليوم. */
  parts: { label: string; filedMinor: number | null; nowMinor: number }[];
  /** ما دخل الخصم أو خرج منه أو تغيّرت ضريبتُه بعد التقديم — الأكبرُ أوّلاً، وخمسون على الأكثر. */
  items: DriftItem[];
  itemCount: number;
}

export interface QuarterDrift {
  source: string;
  input: SideDrift;
  output: SideDrift;
  evidence: DriftEvidence;
  /** فرقُ وعاء المدخلات (قبل الضريبة) — `null` إن لم يُحفظ في اللقطة. */
  inputBaseDriftMinor: number | null;
}

function minorAt(root: unknown, path: readonly string[]): number | null {
  let node: unknown = root;
  for (const key of path) {
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, key)) return null;
    node = (node as Record<string, unknown>)[key];
  }
  return typeof node === "number" && Number.isSafeInteger(node) ? node : null;
}

function listAt(root: unknown, key: string): { id: string; vatMinor: number; direction?: string }[] {
  if (typeof root !== "object" || root === null || !Object.hasOwn(root, key)) return [];
  const v = (root as Record<string, unknown>)[key];
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    if (typeof x !== "object" || x === null) return [];
    const r = x as Record<string, unknown>;
    if (typeof r.id !== "string" || typeof r.vatMinor !== "number") return [];
    return [{ id: r.id, vatMinor: r.vatMinor, direction: typeof r.direction === "string" ? r.direction : undefined }];
  });
}

const EVIDENCE_ITEMS = 50;

/** ما تغيّر في خصم المدخلات بين اللقطة وحساب اليوم — بالمعرّفات. */
function inputItems(snapshot: unknown, now: QuarterNow): DriftItem[] {
  const items: DriftItem[] = [];
  const diff = <T extends { id: string; vatMinor: number }>(
    kind: DriftItem["kind"], before: readonly T[], after: readonly (T & { label?: string; day?: string })[],
  ) => {
    const was = new Map(before.map((b) => [b.id, b.vatMinor]));
    const is = new Map(after.map((a) => [a.id, a]));
    for (const a of after) {
      const d = a.vatMinor - (was.get(a.id) ?? 0);
      if (d !== 0) items.push({ kind, id: a.id, diffMinor: d, label: a.label, day: a.day });
    }
    for (const b of before) if (!is.has(b.id) && b.vatMinor !== 0) items.push({ kind, id: b.id, diffMinor: -b.vatMinor });
  };
  diff("invoice", listAt(snapshot, "invoices"), now.invoices);
  diff("tx", listAt(snapshot, "txs").filter((t) => t.direction === "DEBIT"), now.txs.filter((t) => t.direction === "DEBIT"));
  return items.sort((a, b) => Math.abs(b.diffMinor) - Math.abs(a.diffMinor));
}

/**
 * فرقُ ربعٍ مقدَّم عن حساب اليوم، جانباً جانباً، وما بقي منه بلا تصحيح.
 * `recorded`: أسطرُ التصحيح القائمة من هذا الربع — يُطرح منها ما أصلُه «الفرق» وحده؛ فما
 * كتبه صاحبُه بيده (نقدٌ لم يُدخَل) خارجُ الحساب أصلاً، فلا يُطرح من فرقه.
 */
export function quarterDrift(filed: QuarterFiled, now: QuarterNow, recorded: readonly CorrectionLine[]): QuarterDrift {
  const mine = recorded.filter((r) => r.sourcePeriod === filed.periodKey && r.origin === "DRIFT");
  const side = (s: CorrectionSide, filedMinor: number, nowMinor: number): SideDrift => {
    const correctedMinor = mine.filter((r) => r.side === s).reduce((sum, r) => sum + r.vatMinor, 0);
    return { filedMinor, nowMinor, driftMinor: nowMinor - filedMinor, correctedMinor, residualMinor: nowMinor - filedMinor - correctedMinor };
  };
  const items = inputItems(filed.snapshot, now);
  const filedBase = minorAt(filed.snapshot, ["result", "input", "baseMinor"]);
  return {
    source: filed.periodKey,
    input: side("INPUT", filed.inputVatMinor, now.inputVatMinor),
    output: side("OUTPUT", filed.outputVatMinor, now.outputVatMinor),
    inputBaseDriftMinor: filedBase === null ? null : now.inputBaseMinor - filedBase,
    evidence: {
      source: filed.periodKey,
      filingId: filed.filingId,
      filedOn: filed.filedOn,
      filed: { inputVatMinor: filed.inputVatMinor, outputVatMinor: filed.outputVatMinor },
      now: { inputVatMinor: now.inputVatMinor, outputVatMinor: now.outputVatMinor },
      parts: [
        { label: "ضريبة الفواتير", filedMinor: minorAt(filed.snapshot, ["result", "input", "invoices", "vatMinor"]), nowMinor: now.parts.invoicesMinor },
        { label: "ضريبة رسوم الشبكة والبنك", filedMinor: minorAt(filed.snapshot, ["result", "input", "bankVat", "vatMinor"]), nowMinor: now.parts.feesMinor },
        { label: "ضريبة حركات اخترتها من الكشف", filedMinor: minorAt(filed.snapshot, ["result", "input", "selected", "vatMinor"]), nowMinor: now.parts.selectedMinor },
      ],
      items: items.slice(0, EVIDENCE_ITEMS),
      itemCount: items.length,
    },
  };
}

/* ───────────── المقترح ───────────── */

export interface CorrectionSuggestion {
  source: string;
  target: string;
  side: CorrectionSide;
  /** المبلغُ الذي يُكتب — مجموعُ ما يحلّ محلّه وما بقي. */
  vatMinor: number;
  baseMinor: number | null;
  reason: string;
  evidence: DriftEvidence;
  /** سطرُ «الفرق» القائم في الإقرار نفسه الذي يحلّ هذا محلّه — `null` جديد. */
  replacesId: string | null;
  /** صافي تصحيح الفترة بعده (كلُّ أسطرها القائمة). */
  sourceNetAfterMinor: number;
  /** دون الحدّ فيُحمَل؛ وإلّا فالإقرارُ المعدَّل. */
  carry: boolean;
}

function riyals(minor: number): string {
  return `${formatRiyalsDisplay(Math.abs(minor))} ريال`;
}

/**
 * مقترحُ تصحيح فرق المدخلات لربعٍ مقدَّم في الإقرار `target`. `null` لا فرقَ باقٍ.
 * `live`: كلُّ أسطر التصحيح القائمة من هذا الربع (بأصلَيها) — للحدّ وللسطر الذي يُستبدَل.
 */
export function inputDriftSuggestion(
  drift: QuarterDrift,
  target: string,
  live: readonly (CorrectionLine & { id: string })[],
): CorrectionSuggestion | null {
  const residual = drift.input.residualMinor;
  if (residual === 0) return null;
  const fromSource = live.filter((l) => l.sourcePeriod === drift.source);
  const replaced = fromSource.find((l) => l.targetPeriod === target && l.side === "INPUT" && l.origin === "DRIFT") ?? null;
  const vatMinor = residual + (replaced?.vatMinor ?? 0);
  if (vatMinor === 0) return null;
  const others = fromSource.filter((l) => l !== replaced);
  const sourceNetAfterMinor = correctionTotals([...others, { side: "INPUT", vatMinor }]).netMinor;
  const q = parseVatPeriod(drift.source);
  const name = q && q.kind === "quarter" ? quarterLabel(q) : drift.source;
  const reason = vatMinor > 0
    ? `ضريبة مدخلات ${name} خُصمت في الإقرار المقدَّم ناقصة ${riyals(vatMinor)}: قُدّم ${riyals(drift.input.filedMinor)}، وحسابها اليوم ${riyals(drift.input.nowMinor)}`
    : `ضريبة مدخلات ${name} خُصمت في الإقرار المقدَّم زائدة ${riyals(vatMinor)}: قُدّم ${riyals(drift.input.filedMinor)}، وحسابها اليوم ${riyals(drift.input.nowMinor)}`;
  /*
    وعاءُ الفرق من فرق الوعاءين — حين يغطّي السطرُ الفرقَ كلَّه. وإلّا (بعضُه صُحّح في إقرارٍ
    قبله) فلا يُقسَّم الوعاءُ تقديراً: غير معروف.
  */
  const baseMinor = vatMinor === drift.input.driftMinor ? drift.inputBaseDriftMinor : null;
  return {
    source: drift.source, target, side: "INPUT", vatMinor, baseMinor, reason,
    evidence: drift.evidence, replacesId: replaced?.id ?? null,
    sourceNetAfterMinor, carry: carryAllowed(sourceNetAfterMinor),
  };
}

/* ───────────── نقدُ فودكس الذي لم يدخل إقراراً مقدَّماً ───────────── */

export interface CashCorrectionHint {
  source: string;
  target: string;
  months: { month: string; foodicsCashMinor: number }[];
  /** مجموعُ نقد فودكس شاملَ الضريبة. */
  grossMinor: number;
  /** ضريبتُه ١٥/١١٥ من المجموع — تقريبٌ واحد كما في الإقرار. */
  vatMinor: number;
  /** صافي تصحيح الفترة لو سُجّل كاملاً. */
  sourceNetAfterMinor: number;
  carry: boolean;
}

/**
 * مقترحُ «نقد فودكس لم يدخل الإقرار» — **لا يُكتب من نفسه**: الرقمُ يقرّه صاحبُه ومحاسبُه
 * (أكان النقد أُودِع؟ أكلُّه خاضع؟). يُعرض بدليله، ويكتبه صاحبُه بيده. `null` إن سُجّل تصحيحُ
 * مخرجاتٍ يدويّ من الفترة، أو لا نقدَ غائب.
 */
export function cashCorrectionHint(
  source: string,
  target: string,
  untyped: readonly { month: string; foodicsCashMinor: number }[],
  live: readonly CorrectionLine[],
): CashCorrectionHint | null {
  const fromSource = live.filter((l) => l.sourcePeriod === source);
  if (untyped.length === 0 || fromSource.some((l) => l.side === "OUTPUT" && l.origin === "MANUAL")) return null;
  const grossMinor = untyped.reduce((s, m) => s + m.foodicsCashMinor, 0);
  const vatMinor = vatInsideGross(grossMinor);
  const sourceNetAfterMinor = correctionTotals([...fromSource, { side: "OUTPUT", vatMinor }]).netMinor;
  return {
    source, target, months: untyped.map((m) => ({ month: m.month, foodicsCashMinor: m.foodicsCashMinor })),
    grossMinor, vatMinor, sourceNetAfterMinor, carry: carryAllowed(sourceNetAfterMinor),
  };
}

/** تصحيحٌ يكتبه صاحبُه من مبلغٍ شاملِ الضريبة — الضريبةُ ١٥/١١٥ منه والوعاءُ الباقي. */
export function manualFromGross(grossMinor: number, decrease: boolean): { vatMinor: number; baseMinor: number } {
  const vat = vatInsideGross(grossMinor);
  const base = grossMinor - vat;
  return decrease ? { vatMinor: -vat, baseMinor: -base } : { vatMinor: vat, baseMinor: base };
}
