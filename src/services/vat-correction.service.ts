/**
 * تصحيحاتُ الفترات السابقة في إقرار الضريبة — من القاعدة، والحسابُ في `lib/vat-correction.ts`.
 *
 * لكلّ ربعٍ مقدَّم: ما قُدّم (لقطةُ `vat_filings`) مقابل ما يحسبه النظام اليوم (`loadVatReturn`).
 * فرقُ المدخلات يُقترح تصحيحاً في أوّل إقرارٍ مفتوحٍ بعده، ويُقرّه صاحبُه بضغطة — والخادمُ
 * يعيد حسابه لحظةَ الإقرار، فلا يأتي مبلغٌ من المتصفّح. ونقدُ فودكس الذي لم يدخل الإقرار
 * يُعرض بدليله ويكتب صاحبُه رقمه بيده: ذلك رقمُه ورقمُ محاسبه، لا رقمُ النظام.
 *
 * والسطرُ لا يُحذف: التراجعُ إلغاءٌ بسببه. ومؤثِّرُ 122 يرفض الكتابة في إقرارٍ قُدّم،
 * والتصحيحَ لفترةٍ لم يُسجَّل تقديمها، وصافياً يبلغ ٥٬٠٠٠ ريال.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { vatCorrections, vatFilings } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { formatRiyalsDisplay } from "@/lib/money";
import {
  CARRY_LIMIT_MINOR, carryAllowed, cashCorrectionHint, correctionTarget, correctionTotals, inputDriftSuggestion,
  manualFromGross, quarterDrift,
  type CashCorrectionHint, type CorrectionSide, type CorrectionSuggestion, type QuarterDrift, type QuarterNow,
} from "@/lib/vat-correction";
import { parseVatPeriod, periodKey, periodMonths, quarterLabel, untypedFoodicsCash, type VatQuarter } from "@/lib/vat-return";
import { loadFoodicsCashByMonth } from "./sales-witness.service";
import {
  loadLiveCorrections, loadVatReturn, VatChoiceRefused, type VatCorrectionRow, type VatReturnView,
} from "./vat-return.service";
import type { Conn } from "./types";

function quarterOrRefuse(key: string): VatQuarter {
  const p = parseVatPeriod(key);
  if (!p || p.kind !== "quarter") throw new VatChoiceRefused("فترة غير صالحة");
  return p;
}

function labelOf(key: string): string {
  const p = parseVatPeriod(key);
  return p && p.kind === "quarter" ? quarterLabel(p) : key;
}

/** ما يُقرأ من حساب اليوم لربعٍ مقدَّم — بالمعرّفات كما تحفظها اللقطة. */
function nowOf(view: VatReturnView): QuarterNow {
  const r = view.result;
  return {
    outputVatMinor: r.output.vatMinor,
    inputVatMinor: r.input.totalMinor,
    inputBaseMinor: r.input.baseMinor,
    parts: { invoicesMinor: r.input.invoices.vatMinor, feesMinor: r.input.bankVat.vatMinor, selectedMinor: r.input.selected.vatMinor },
    invoices: view.invoices.filter((i) => i.included).map((i) => ({ id: i.id, vatMinor: i.vatUsedMinor })),
    txs: view.txs.filter((x) => x.included).map((x) => ({
      id: x.id, vatMinor: x.vatMinor, direction: x.direction, day: x.day,
      /* ضريبةُ الرسم اسمُها بابُها — «جهة بلا اسم» لا تقول للمحاسب شيئاً */
      label: x.category === "BANK_VAT" || x.category === "POS_VAT" ? x.categoryLabel : x.label,
    })),
  };
}

async function liveFilings(conn: Conn) {
  return conn.select().from(vatFilings).where(isNull(vatFilings.voidedAt));
}

interface SourceState {
  source: string;
  target: string;
  drift: QuarterDrift;
  live: VatCorrectionRow[];
  view: VatReturnView;
}

/** حالُ ربعٍ مقدَّم: فرقُه، وأسطرُ تصحيحه القائمة، والإقرارُ الذي يُصحَّح فيه. */
async function sourceState(filing: typeof vatFilings.$inferSelect, filedKeys: ReadonlySet<string>, conn: Conn): Promise<SourceState> {
  const q = quarterOrRefuse(filing.periodKey);
  const [view, live] = await Promise.all([loadVatReturn(q, conn), loadLiveCorrections({ source: filing.periodKey }, conn)]);
  const drift = quarterDrift({
    periodKey: filing.periodKey, filingId: filing.id, filedOn: filing.filedOn,
    outputVatMinor: filing.outputVatMinor, inputVatMinor: filing.inputVatMinor, snapshot: filing.snapshot,
  }, nowOf(view), live);
  return { source: filing.periodKey, target: periodKey(correctionTarget(q, filedKeys)), drift, live, view };
}

export interface CorrectionsPanel {
  target: string;
  /** إقرارُ هذا الربع قُدّم — فالأسطرُ مقفلة. */
  targetFiled: boolean;
  /** الأسطرُ القائمة المطبَّقة في هذا الإقرار. */
  lines: VatCorrectionRow[];
  /** فرقُ مدخلاتٍ يُقرّ بضغطة. */
  suggestions: CorrectionSuggestion[];
  /** فرقُ مخرجاتٍ باقٍ — يُعرض ولا يُقترح: سببُه يحكم فيه المحاسب. */
  outputDrifts: { source: string; residualMinor: number }[];
  /** نقدُ فودكس الذي لم يدخل إقراراً مقدَّماً — يكتبه صاحبُه بيده. */
  cash: CashCorrectionHint[];
  /** الأرباعُ المقدَّمة التي يُصحَّح خطؤها في هذا الإقرار — لنموذج «سجّل تصحيحاً». */
  sources: { key: string; netMinor: number }[];
  limitMinor: number;
}

/**
 * قسمُ «تصحيحات الفترات السابقة» لإقرار ربع: أسطرُه، وما يُقترح فيه من كلّ ربعٍ مقدَّم قبله
 * أوّلُ إقرارٍ مفتوحٍ بعده هو هذا.
 */
export async function loadCorrectionsPanel(quarter: VatQuarter, conn: Conn = db): Promise<CorrectionsPanel> {
  const key = periodKey(quarter);
  const [filings, lines] = await Promise.all([liveFilings(conn), loadLiveCorrections({ target: key }, conn)]);
  const filedKeys = new Set(filings.map((f) => f.periodKey));
  const targetFiled = filedKeys.has(key);
  const empty: CorrectionsPanel = { target: key, targetFiled, lines, suggestions: [], outputDrifts: [], cash: [], sources: [], limitMinor: CARRY_LIMIT_MINOR };
  if (targetFiled) return empty;

  const sources = filings
    .filter((f) => f.periodKey < key && periodKey(correctionTarget(quarterOrRefuse(f.periodKey), filedKeys)) === key)
    .sort((a, b) => a.periodKey.localeCompare(b.periodKey));
  if (sources.length === 0) return empty;

  const states = await Promise.all(sources.map((f) => sourceState(f, filedKeys, conn)));
  const foodics = await loadFoodicsCashByMonth(states.flatMap((s) => periodMonths(quarterOrRefuse(s.source))), conn);

  return {
    ...empty,
    suggestions: states.flatMap((s) => {
      const one = inputDriftSuggestion(s.drift, key, s.live);
      return one ? [one] : [];
    }),
    outputDrifts: states.filter((s) => s.drift.output.residualMinor !== 0).map((s) => ({ source: s.source, residualMinor: s.drift.output.residualMinor })),
    cash: states.flatMap((s) => {
      const hint = cashCorrectionHint(s.source, key, untypedFoodicsCash(s.view.cash, foodics), s.live);
      return hint ? [hint] : [];
    }),
    sources: states.map((s) => ({ key: s.source, netMinor: correctionTotals(s.live).netMinor })),
  };
}

/** خطأُ القاعدة تحت غلاف drizzle — رمزُه ونصُّه. */
function pgError(e: unknown): { code: string; message: string } | null {
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur; i++) {
    const c = cur as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof c.code === "string") return { code: c.code, message: String(c.message ?? "") };
    cur = c.cause;
  }
  return null;
}

/** رفضُ القاعدة يُقال بنصّه (مؤثِّر 122 يكتبه بالعربيّة)، والتكرارُ بجملةٍ تقول ما وقع. */
async function refusedByDb<T>(body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } catch (e) {
    const pg = pgError(e);
    if (pg?.code === "23505") throw new VatChoiceRefused("سُجّل هذا التصحيح من قبل. حدّث الصفحة");
    if (pg?.code === "P0001") throw new VatChoiceRefused(pg.message);
    throw e;
  }
}

async function lockSource(conn: Conn, source: string): Promise<void> {
  /* القفلُ نفسُه الذي يأخذه المؤثِّر — فالضغطةُ الثانية تنتظر الأولى ثمّ ترى ما كتبت */
  await conn.execute(sql`select pg_advisory_xact_lock(hashtext(${`vat_corrections:${source}`}))`);
}

function amendedMessage(source: string, netMinor: number): string {
  return `صافي تصحيح ${labelOf(source)} ${formatRiyalsDisplay(Math.abs(netMinor))} ريال، وهو 5,000 ريال أو أكثر. لا يُحمل إلى الإقرار التالي، بل يلزم إقرار معدّل للفترة نفسها في بوابة الهيئة.`;
}

/**
 * «أضِفه إلى هذا الإقرار»: يكتب تصحيحَ فرق المدخلات لربعٍ مقدَّم في أوّل إقرارٍ مفتوحٍ بعده.
 * المبلغُ يُحسب هنا من جديد — والضغطةُ الثانية تجد الفرقَ صُحّح فتُردّ.
 */
export async function confirmDriftCorrection(sourceKey: string, actorId: string, conn: Conn = db): Promise<VatCorrectionRow> {
  quarterOrRefuse(sourceKey);
  return refusedByDb(() => conn.transaction(async (t) => {
    await lockSource(t, sourceKey);
    const filings = await liveFilings(t);
    const filing = filings.find((f) => f.periodKey === sourceKey);
    if (!filing) throw new VatChoiceRefused(`تقديم إقرار ${labelOf(sourceKey)} غير مسجّل، فلا تصحيح له`);
    const state = await sourceState(filing, new Set(filings.map((f) => f.periodKey)), t);
    const s = inputDriftSuggestion(state.drift, state.target, state.live);
    if (!s) throw new VatChoiceRefused(`لا فرق باقٍ في ضريبة مدخلات ${labelOf(sourceKey)}، فقد سُجّل تصحيحه. حدّث الصفحة`);
    if (!s.carry) throw new VatChoiceRefused(amendedMessage(sourceKey, s.sourceNetAfterMinor));

    if (s.replacesId) {
      await t.update(vatCorrections)
        .set({ voidedAt: sql`now()`, voidedById: actorId, voidReason: "استُبدل بحساب أحدث للفرق" })
        .where(and(eq(vatCorrections.id, s.replacesId), isNull(vatCorrections.voidedAt)));
    }
    const [row] = await t.insert(vatCorrections).values({
      sourcePeriod: s.source, targetPeriod: s.target, side: "INPUT", origin: "DRIFT",
      vatMinor: s.vatMinor, baseMinor: s.baseMinor, reason: s.reason, evidence: s.evidence, createdById: actorId,
    }).returning();
    await recordAudit({
      actorId, action: "VAT_CORRECTION_CREATED", entityType: "vat_correction", entityId: row.id,
      after: {
        "من إقرار": row.sourcePeriod, "في إقرار": row.targetPeriod, الجانب: "مدخلات", الأصل: "فرق اللقطة عن حساب اليوم",
        "الضريبة (هللة)": row.vatMinor, "قبل الضريبة (هللة)": row.baseMinor, السبب: row.reason,
        ...(s.replacesId ? { "حلّ محلّ": s.replacesId } : {}),
      },
    }, t);
    const [view] = await loadLiveCorrections({ target: row.targetPeriod }, t).then((rows) => rows.filter((r) => r.id === row.id));
    return view;
  }));
}

export interface ManualCorrectionInput {
  sourceKey: string;
  side: CorrectionSide;
  /** المبلغُ شاملَ الضريبة بالهللات — والضريبةُ ١٥/١١٥ منه تُحسب هنا. */
  grossMinor: number;
  /** ينقص الجانبَ (خُصم زائداً، أو بيعٌ حُسب ولم يقع) لا يزيده. */
  decrease: boolean;
  reason: string;
  /** `FOODICS_CASH`: نقدُ فودكس — يُحفظ دليلُه من فودكس نفسه لحظةَ الكتابة. */
  basis: "FOODICS_CASH" | "OTHER";
}

/**
 * تصحيحٌ يكتبه صاحبُ المقهى بيده — نقدٌ لم يُدخَل، أو ما أقرّه المحاسب. المبلغُ رقمُه هو،
 * والضريبةُ تُحسب هنا منه، والإقرارُ الذي يُطبَّق فيه يُختار هنا لا في المتصفّح.
 */
export async function recordManualCorrection(input: ManualCorrectionInput, actorId: string, conn: Conn = db): Promise<VatCorrectionRow> {
  const q = quarterOrRefuse(input.sourceKey);
  if (!Number.isSafeInteger(input.grossMinor) || input.grossMinor <= 0) throw new VatChoiceRefused("اكتب المبلغ رقماً أكبر من صفر");
  const reason = input.reason.trim();
  if (reason.length < 3) throw new VatChoiceRefused("اكتب سبب التصحيح");
  const { vatMinor, baseMinor } = manualFromGross(input.grossMinor, input.decrease);
  if (vatMinor === 0) throw new VatChoiceRefused("المبلغ أصغر من أن تكون فيه ضريبة");

  return refusedByDb(() => conn.transaction(async (t) => {
    await lockSource(t, input.sourceKey);
    const filings = await liveFilings(t);
    if (!filings.some((f) => f.periodKey === input.sourceKey)) {
      throw new VatChoiceRefused(`تقديم إقرار ${labelOf(input.sourceKey)} غير مسجّل، فلا تصحيح له`);
    }
    const target = periodKey(correctionTarget(q, new Set(filings.map((f) => f.periodKey))));
    const live = await loadLiveCorrections({ source: input.sourceKey }, t);
    if (live.some((l) => l.targetPeriod === target && l.side === input.side && l.origin === "MANUAL")) {
      throw new VatChoiceRefused("سُجّل تصحيح يدويّ لهذا الجانب في هذا الإقرار. ألغِه ثم اكتب المجموع في سطر واحد");
    }
    const net = correctionTotals([...live, { side: input.side, vatMinor }]).netMinor;
    if (!carryAllowed(net)) throw new VatChoiceRefused(amendedMessage(input.sourceKey, net));

    const months = periodMonths(q);
    const evidence = input.basis === "FOODICS_CASH"
      ? {
          kind: "FOODICS_CASH",
          grossTypedMinor: input.grossMinor,
          /* ما قاله فودكس لحظةَ الكتابة — شاهدٌ بجانب الرقم، لا مصدرُه */
          foodicsCashByMonth: Object.fromEntries((await loadFoodicsCashByMonth(months, t)).entries()),
        }
      : { kind: "OTHER", grossTypedMinor: input.grossMinor };
    const [row] = await t.insert(vatCorrections).values({
      sourcePeriod: input.sourceKey, targetPeriod: target, side: input.side, origin: "MANUAL",
      vatMinor, baseMinor, reason, evidence, createdById: actorId,
    }).returning();
    await recordAudit({
      actorId, action: "VAT_CORRECTION_CREATED", entityType: "vat_correction", entityId: row.id,
      after: {
        "من إقرار": row.sourcePeriod, "في إقرار": row.targetPeriod, الجانب: row.side === "OUTPUT" ? "مخرجات" : "مدخلات",
        الأصل: input.basis === "FOODICS_CASH" ? "نقد فودكس كتبه صاحبه" : "كتبه صاحبه",
        "المبلغ شاملاً (هللة)": input.grossMinor, "الضريبة (هللة)": row.vatMinor, السبب: row.reason,
      },
    }, t);
    return (await loadLiveCorrections({ target }, t)).find((r) => r.id === row.id)!;
  }));
}

/** التراجعُ عن سطر تصحيح — إلغاءٌ بسببه، والسطرُ يبقى. وإقرارُ هدفه إن قُدّم لا يُلغى منه شيء. */
export async function voidCorrection(id: string, reason: string, actorId: string, conn: Conn = db): Promise<void> {
  const why = reason.trim();
  if (why.length < 3) throw new VatChoiceRefused("اكتب سبب الإلغاء");
  await refusedByDb(() => conn.transaction(async (t) => {
    const [row] = await t.select().from(vatCorrections).where(eq(vatCorrections.id, id)).for("update");
    if (!row) throw new VatChoiceRefused("التصحيح غير موجود. حدّث الصفحة");
    if (row.voidedAt) throw new VatChoiceRefused("أُلغي هذا التصحيح من قبل. حدّث الصفحة");
    await t.update(vatCorrections)
      .set({ voidedAt: sql`now()`, voidedById: actorId, voidReason: why })
      .where(and(eq(vatCorrections.id, id), isNull(vatCorrections.voidedAt)));
    await recordAudit({
      actorId, action: "VAT_CORRECTION_VOIDED", entityType: "vat_correction", entityId: id,
      before: { "من إقرار": row.sourcePeriod, "في إقرار": row.targetPeriod, الجانب: row.side, "الضريبة (هللة)": row.vatMinor },
      after: { السبب: why },
    }, t);
  }));
}
