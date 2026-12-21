/**
 * خدمة المصروف الفعلي.
 *
 * تُقيّد ما صُرف فعلاً، وتقابله بما كان متوقَّعاً. وأخطر ما تحرسه أن
 * يُقيَّد سداد المورّد مصروفاً — فيصير محسوباً مرّتين: في المشتريات
 * وفي المصروفات. القرار في `lib/expenses.ts` مختبَراً، وهذه تُنفّذه.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { bankTransactions, expenses, recurringExpenses } from "@/db/schema";
import { createId } from "@/lib/id";
import { asCadence } from "@/lib/cadence";
import { expenseEventKey } from "@/lib/expenses";
import { recordAudit } from "@/lib/audit";
import type { Conn, Tx } from "./types";
import { assertMonthsOpen, closedMonthsAmong, firstClosedMonth } from "./month-guard";
import {
  deriveFromBank,
  bankExpenseLabel,
  isExpenseCategory,
  excludedAsGoodsPurchase,
  matchRecurring,
  unrecordedFromBank,
  type BankTx,
  type Expense,
  type RecurringExpense,
} from "@/lib/expenses";
import { daysBetween } from "@/lib/riyadh-time";

export interface DeriveResult {
  scanned: number;
  created: number;
  skippedAlreadyRecorded: number;
  skippedNotExpense: number;
  /** حركات وصفها يقول شراء بضاعة وإن صنّفتها القاعدة غير ذلك. */
  skippedGoodsPurchase: number;
  goodsPurchaseMinor: number;
  linkedToRecurring: number;
  /** ما تغيّر بابُه بعد إعادة تصنيف حركته. */
  updated: number;
  /** ما لم يعد مصروفاً — حُذف صفُّه المشتقّ وحُفظ نصُّه في التدقيق. */
  removed: number;
  /** مصروفٌ قُيِّد بيدٍ من قبل ووجدنا حركتَه — رُبط بها ولم يُكتب ثانية. */
  adopted: number;
  /** حركاتُ مصروفٍ في شهرٍ مقفل لم تُقيَّد — الإقفالُ ختمٌ، وتُقيَّد إن أُعيد فتحُه. */
  skippedClosedMonth: number;
}

/**
 * يقيّد المصروفات الفعلية من حركات البنك المصنَّفة.
 *
 * قابل لإعادة التشغيل: الحركة المقيَّدة لا تُقيَّد ثانيةً — يحرسه فهرس
 * فريد في القاعدة، لا الشيفرة وحدها.
 */
/**
 * حركاتُ الكشف وما قُيّد منها — القراءةُ التي يبني عليها الاشتقاق وعدّادُ
 * ما لم يُقيَّد معاً، فلا يعدّ العدّادُ شيئاً لا يقيّده الزرّ.
 */
async function loadBankForExpenses(month?: string, conn: Conn = db): Promise<{ txs: BankTx[]; already: Set<string> }> {
  const rows = await conn
    .select({
      id: bankTransactions.id,
      valueDate: bankTransactions.valueDate,
      description: bankTransactions.description,
      beneficiaryRaw: bankTransactions.beneficiaryRaw,
      amountMinor: bankTransactions.amountMinor,
      direction: bankTransactions.direction,
      category: bankTransactions.category,
      classificationSource: bankTransactions.classificationSource,
    })
    .from(bankTransactions)
    .where(
      month
        ? sql`to_char(${bankTransactions.valueDate}, 'YYYY-MM') = ${month}`
        : sql`true`,
    );

  const recorded = await conn
    .select({ id: expenses.bankTransactionId })
    .from(expenses)
    .where(sql`${expenses.bankTransactionId} is not null`);
  const already = new Set(recorded.map((r) => r.id as string));

  const txs: BankTx[] = rows.map((r) => ({
    id: r.id,
    valueDate: r.valueDate,
    description: r.description,
    beneficiaryRaw: r.beneficiaryRaw,
    amountMinor: r.amountMinor,
    direction: r.direction as "DEBIT" | "CREDIT",
    category: r.category,
    classificationSource: r.classificationSource,
  }));
  return { txs, already };
}

/** مصروفٌ يدويٌّ بلا حركة، بمبلغ الحركة نفسه وفي هذه الأيّام منها: هو هو — يُتبنّى ولا يُكرَّر. */
const MANUAL_ADOPTION_WINDOW_DAYS = 3;

/** حركاتُ مصروفٍ في الكشف لم تُقيَّد بعد — لشهرٍ أو للكلّ. */
export async function countUnrecordedBankExpenses(month?: string): Promise<{ count: number; amountMinor: number }> {
  const { txs, already } = await loadBankForExpenses(month);
  return unrecordedFromBank(deriveFromBank(txs, already));
}

/**
 * ما سبق حركتَه من مصروفٍ يدويّ بالمبلغ نفسه في نافذة الأيّام يُتبنّى ولا يُكرَّر —
 * في كلّ بابٍ يُشتقّ منه المصروف: الاشتقاقُ بعد الكشف، والتصنيفُ بعده (`resyncBankExpenses`).
 * كان التصنيفُ يُدرج مصروفاً بنكيّاً بجانب اليدويّ فيُعدّ المالُ مرّتين.
 */
async function adoptManualExpenses<C extends { periodMonth: string; amountMinor: number; occurredOn: string; bankTransactionId: string }>(
  conn: Conn,
  candidates: readonly C[],
): Promise<{ toInsert: C[]; adoptions: { expenseId: string; bankTransactionId: string }[] }> {
  if (candidates.length === 0) return { toInsert: [], adoptions: [] };
  const manual = await conn
    .select({ id: expenses.id, amountMinor: expenses.amountMinor, occurredOn: expenses.occurredOn })
    .from(expenses)
    .where(and(eq(expenses.source, "MANUAL"), sql`${expenses.bankTransactionId} is null`,
      inArray(expenses.periodMonth, [...new Set(candidates.map((c) => c.periodMonth))])));
  const adoptions: { expenseId: string; bankTransactionId: string }[] = [];
  const toInsert = candidates.filter((c) => {
    const i = manual.findIndex((m) => m.amountMinor === c.amountMinor && Math.abs(daysBetween(m.occurredOn, c.occurredOn)) <= MANUAL_ADOPTION_WINDOW_DAYS);
    if (i < 0) return true;
    adoptions.push({ expenseId: manual[i].id, bankTransactionId: c.bankTransactionId });
    manual.splice(i, 1);
    return false;
  });
  return { toInsert, adoptions };
}

export async function deriveExpensesFromBank(
  /** `null` حين يُشتقّ آلياً لا بطلب مستخدم. */
  userId: string | null,
  month?: string,
  conn: Conn = db,
): Promise<DeriveResult> {
  const { txs, already } = await loadBankForExpenses(month, conn);
  const derived = deriveFromBank(txs, already);
  const { goodsPurchases } = derived;
  /*
    الشهرُ المقفل لا يُقيَّد فيه مصروف — وفي القاعدة مؤثِّرٌ يرفضه. فاشتقاقُ «كلّ
    الأشهر» كان سيسقط كلُّه بحركةٍ واحدة في شهرٍ مقفل؛ فيُتخطّى المقفل ويُعدّ.
  */
  const closed = await closedMonthsAmong(conn, derived.candidates.map((c) => c.periodMonth));
  const candidates = derived.candidates.filter((c) => !closed.has(c.periodMonth));
  const skippedClosedMonth = derived.candidates.length - candidates.length;
  const recurring = await activeRecurring(conn);

  /*
    إدخالٌ واحد لكل الصفوف داخل معاملة، لا صفٌّ صفّاً.

    كانت ألفٌ وأربعمئة حركة تُنتج ألفاً وأربعمئة رحلة إلى القاعدة،
    ويترك الفشل في المنتصف اشتقاقاً جزئياً لا يُعرف مداه. والمعاملة
    تجعله كلّه أو لا شيء منه، والدفعة تجعله رحلةً واحدة.
  */
  /*
    ── المصروفُ اليدويّ الذي سبق حركتَه يُتبنّى لا يُكرَّر ──

    قيّد صاحبُ المقهى «إيجار ٨٬٠٠٠» بيده، ثمّ جاء الكشفُ بالحوالة. وبصمةُ الحدث
    لا تجمعهما (وصفُه بيده غيرُ نصّ البنك)، فكان يُقيَّد مصروفان — وصار الاشتقاقُ
    آلياً فيقع وحده. فالمبلغُ نفسُه في ثلاثة أيّام لمصروفٍ يدويٍّ بلا حركة: هو هو،
    تُربط به الحركة («الريال يأتي من بابين» كما في الدفعات).
  */
  const { toInsert, adoptions } = await adoptManualExpenses(conn, candidates);

  let linked = 0;
  const values = toInsert.map((c) => {
    const match = matchRecurring(c, recurring);
    if (match) linked++;
    return {
      id: createId(),
      periodMonth: c.periodMonth,
      occurredOn: c.occurredOn,
      category: c.category,
      label: c.label,
      amountMinor: c.amountMinor,
      source: "BANK" as const,
      bankTransactionId: c.bankTransactionId,
      recurringExpenseId: match?.id ?? null,
      /*
        بصمة الحدث لا بصمة السجلّ: القيد على الحركة وحدها لا يمنع أن
        يصل الحدث نفسه من مستندٍ رُفع، فيُقيَّد مصروفان عن دفعةٍ واحدة.
      */
      eventKey: expenseEventKey(c),
      createdById: userId ?? null,
    };
  });

  let sync = { updated: 0, removed: 0 };
  let inserted = 0;
  // تُقسَّم دفعاتٍ كي لا يتجاوز الاستعلام حدّ المعاملات في بروتوكول pg
  const CHUNK = 500;
  await conn.transaction(async (tx) => {
    for (let i = 0; i < values.length; i += CHUNK) {
      /* ما كُتب فعلاً — لا ما رُشّح: القيدُ الفريد يتخطّى ما قُيِّد في نافذةٍ أخرى */
      inserted += (await tx.insert(expenses).values(values.slice(i, i + CHUNK)).onConflictDoNothing()
        .returning({ id: expenses.id })).length;
    }
    for (const a of adoptions) {
      await tx.update(expenses).set({ bankTransactionId: a.bankTransactionId })
        .where(and(eq(expenses.id, a.expenseId), sql`${expenses.bankTransactionId} is null`));
    }
    /* وما قُيّد من قبل يتبع التصنيف الحاليّ — لا يبقى على ما كان */
    sync = await resyncBankExpenses(tx, userId, { month });

    /* ألفُ مصروفٍ قُيّد بلا أثر في التدقيق — صار له قيدٌ واحد بعدده */
    if (inserted > 0 || adoptions.length > 0 || sync.updated > 0 || sync.removed > 0) {
      await recordAudit({
        actorId: userId,
        action: "EXPENSES_DERIVED",
        entityType: "expense",
        entityId: month ?? "all",
        after: {
          قُيّدت: inserted, "ربطت بمصروف قيّد بيد": adoptions.length,
          "تغيّر بابها": sync.updated, "لم تعد مصروفاً": sync.removed,
        },
      }, tx);
    }
  });

  const debits = txs.filter((t) => t.direction === "DEBIT");
  const alreadyCount = debits.filter((t) => already.has(t.id)).length;
  return {
    scanned: txs.length,
    created: inserted,
    adopted: adoptions.length,
    skippedAlreadyRecorded: alreadyCount,
    skippedNotExpense:
      debits.length - derived.candidates.length - alreadyCount - goodsPurchases.length,
    skippedClosedMonth,
    skippedGoodsPurchase: goodsPurchases.length,
    goodsPurchaseMinor: goodsPurchases.reduce((s, g) => s + g.amountMinor, 0),
    linkedToRecurring: linked,
    updated: sync.updated,
    removed: sync.removed,
  };
}

/**
 * المصروف المقيَّد من البنك يتبع تصنيف حركته — لا يبقى على ما كان.
 *
 * كان الاشتقاق يُدرج ولا يحدّث ولا يحذف. فحركةٌ قُيّدت «راتباً» ثمّ
 * عرّفها أحمد «تحويلاً شخصيّاً» بقيت مصروفاً (٢٢٬٧٢٤ ريالاً)، وحركةٌ
 * صار بابُها «ضريبة رسم» بقيت «رسماً»، وشاشة المصروفات تخالف قائمة
 * الدخل لنفس الشهر.
 *
 * يُمرَّر مقبض المعاملة كي يقع مع القرار الذي غيّر التصنيف أو لا يقع.
 * والحذف هنا حذفُ صفٍّ **مشتقّ** يُعاد اشتقاقه، ويُحفَظ ما حُذف في
 * سجلّ التدقيق بنصّه.
 */
export async function resyncBankExpenses(
  tx: Tx,
  userId: string | null,
  scope: { month?: string; transactionIds?: readonly string[]; insertMissing?: boolean } = {},
): Promise<{ updated: number; removed: number; created: number }> {
  const where = scope.transactionIds
    ? inArray(expenses.bankTransactionId, [...scope.transactionIds])
    : scope.month
      ? and(eq(expenses.periodMonth, scope.month), sql`${expenses.bankTransactionId} is not null`)
      : sql`${expenses.bankTransactionId} is not null`;

  if (scope.transactionIds && scope.transactionIds.length === 0) return { updated: 0, removed: 0, created: 0 };

  const rows = await tx
    .select({
      expenseId: expenses.id,
      expenseCategory: expenses.category,
      periodMonth: expenses.periodMonth,
      label: expenses.label,
      amountMinor: expenses.amountMinor,
      occurredOn: expenses.occurredOn,
      txId: bankTransactions.id,
      category: bankTransactions.category,
      classificationSource: bankTransactions.classificationSource,
      direction: bankTransactions.direction,
      description: bankTransactions.description,
      beneficiaryRaw: bankTransactions.beneficiaryRaw,
    })
    .from(expenses)
    .innerJoin(bankTransactions, eq(bankTransactions.id, expenses.bankTransactionId))
    .where(and(where, eq(expenses.source, "BANK")));

  /*
    المصروفُ في شهرٍ مقفل يبقى كما خُتم ولو تغيّر تصنيفُ حركته بعد الإقفال —
    والمؤثِّرُ يرفض تعديلَه. ويتبع التصنيفَ حين يُعاد فتحُ شهره ويُشتقّ.
  */
  const closed = await closedMonthsAmong(tx, rows.map((r) => r.periodMonth));
  const open = rows.filter((r) => !closed.has(r.periodMonth));
  const remove = open.filter((r) =>
    r.direction !== "DEBIT"
    || !isExpenseCategory(r.category)
    || excludedAsGoodsPurchase(r));
  const removeIds = new Set(remove.map((r) => r.expenseId));
  /* البابُ والاسمُ يتبعان الحركة — والاسمُ لا يكتبه أحدٌ بيده للمصروف البنكيّ */
  const update = open
    .filter((r) => !removeIds.has(r.expenseId))
    .map((r) => ({ ...r, nextLabel: bankExpenseLabel({ beneficiaryRaw: r.beneficiaryRaw, description: r.description, category: r.category }) }))
    .filter((r) => r.expenseCategory !== r.category || r.label !== r.nextLabel);

  if (remove.length > 0) {
    await tx.delete(expenses).where(inArray(expenses.id, remove.map((r) => r.expenseId)));
    await recordAudit({
      actorId: userId,
      action: "EXPENSE_RECLASSIFIED",
      entityType: "expense",
      entityId: scope.month ?? "reclassification",
      before: remove.map((r) => ({
        المصروف: r.expenseId, الحركة: r.txId, كان: r.expenseCategory, صار: r.category,
        المبلغ_بالهللات: r.amountMinor, التاريخ: r.occurredOn,
      })),
      after: { الفعل: "لم تعد مصروفاً بعد إعادة تصنيف حركتها", العدد: remove.length },
    }, tx);
  }

  for (const r of update) {
    await tx.update(expenses).set({ category: r.category, label: r.nextLabel }).where(eq(expenses.id, r.expenseId));
  }

  let created = 0;
  if (scope.insertMissing && scope.transactionIds) {
    const txs = await tx
      .select({
        id: bankTransactions.id, valueDate: bankTransactions.valueDate,
        description: bankTransactions.description, beneficiaryRaw: bankTransactions.beneficiaryRaw,
        amountMinor: bankTransactions.amountMinor, direction: bankTransactions.direction,
        category: bankTransactions.category,
        classificationSource: bankTransactions.classificationSource,
      })
      .from(bankTransactions)
      .where(inArray(bankTransactions.id, [...scope.transactionIds]));
    /* ما رُبط بالحركة من قبل — بنكيّاً أو يدويّاً تبنّته — لا يُقيَّد ثانيةً */
    const linkedAny = await tx
      .select({ txId: expenses.bankTransactionId })
      .from(expenses)
      .where(and(inArray(expenses.bankTransactionId, [...scope.transactionIds]), sql`${expenses.source} <> 'BANK'`));
    const already = new Set([
      ...rows.filter((r) => !removeIds.has(r.expenseId)).map((r) => r.txId),
      ...linkedAny.flatMap((r) => (r.txId ? [r.txId] : [])),
    ]);
    const derivedNow = deriveFromBank(
      txs.map((t) => ({ ...t, direction: t.direction as "DEBIT" | "CREDIT" })),
      already,
    ).candidates;
    const closedNow = await closedMonthsAmong(tx, derivedNow.map((c) => c.periodMonth));
    const { toInsert: candidates, adoptions } = await adoptManualExpenses(tx, derivedNow.filter((c) => !closedNow.has(c.periodMonth)));
    for (const a of adoptions) {
      await tx.update(expenses).set({ bankTransactionId: a.bankTransactionId })
        .where(and(eq(expenses.id, a.expenseId), sql`${expenses.bankTransactionId} is null`));
    }
    if (adoptions.length > 0) {
      await recordAudit({
        actorId: userId,
        action: "EXPENSES_DERIVED",
        entityType: "expense",
        entityId: "reclassification",
        after: { "ربطت بمصروف قيّد بيد": adoptions.length, الحركات: adoptions.map((a) => a.bankTransactionId) },
      }, tx);
    }
    if (candidates.length > 0) {
      await tx.insert(expenses).values(candidates.map((c) => ({
        id: createId(),
        periodMonth: c.periodMonth,
        occurredOn: c.occurredOn,
        category: c.category,
        label: c.label,
        amountMinor: c.amountMinor,
        source: "BANK" as const,
        bankTransactionId: c.bankTransactionId,
        eventKey: expenseEventKey(c),
        createdById: userId,
      }))).onConflictDoNothing();
      created = candidates.length;
    }
  }

  return { updated: update.length, removed: remove.length, created };
}

export async function activeRecurring(conn: Conn = db): Promise<RecurringExpense[]> {
  const rows = await conn
    .select()
    .from(recurringExpenses)
    .where(eq(recurringExpenses.isActive, true));

  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    category: r.category,
    amountMinor: r.amountMinor,
    cadence: asCadence(r.cadence),
    isActive: r.isActive,
    startsOn: r.startsOn,
    endsOn: r.endsOn,
  }));
}

/** مصروف يدويّ — نقداً أو بغير كشف البنك. */
export async function recordManualExpense(
  userId: string,
  input: {
    occurredOn: string;
    category: Expense["category"];
    label: string;
    amountMinor: number;
    note?: string;
    /** من أين دُفع — نقدُ الصندوق يُطرح ممّا سجّله فودكس نقداً (110). */
    paidFrom?: "TILL" | "OWNER" | "OTHER" | null;
  },
  conn: Conn = db,
): Promise<string> {
  if (input.amountMinor <= 0) throw new Error("يجب أن يكون المبلغ أكبر من صفر");

  const id = createId();
  const recurring = await activeRecurring(conn);
  const match = matchRecurring(input, recurring);
  const periodMonth = input.occurredOn.slice(0, 7);

  /* الشهرُ المقفل يُقال بجملته (409) قبل أن يردّه مؤثِّرُ القاعدة — والقيدُ وأثرُه معاً أو لا شيء */
  await conn.transaction(async (t) => {
    await assertMonthsOpen(t, [periodMonth]);
    await t.insert(expenses).values({
      id,
      periodMonth,
      occurredOn: input.occurredOn,
      category: input.category,
      label: input.label,
      amountMinor: input.amountMinor,
      source: "MANUAL",
      recurringExpenseId: match?.id ?? null,
      /*
        وتُحفَظ للقيد اليدويّ أيضاً — لا ليمنعه قيد، بل ليُعرَض تكرارُه.
        فقيدُ الإنسان مرّتين قد يكون قصداً، والقرار له.
      */
      eventKey: expenseEventKey({
        category: input.category,
        occurredOn: input.occurredOn,
        amountMinor: input.amountMinor,
        label: input.label,
      }),
      note: input.note,
      paidFrom: input.paidFrom ?? null,
      createdById: userId,
    });

    await recordAudit({
      actorId: userId,
      action: "EXPENSE_ADDED",
      entityType: "expense",
      entityId: id,
      after: { ...input, source: "MANUAL" },
    }, t);
  });

  return id;
}

export type DeleteExpenseOutcome = "DELETED" | "NOT_FOUND" | "BANK_DERIVED";

/**
 * حذف قيد مصروف — في معاملةٍ مع أثره في سجلّ التدقيق (BTN-111).
 *
 * كان الحذف ثمّ التدقيق كتابتين منفصلتين، فيُحذف القيد ويسقط أثره إن
 * فشلت الثانية. والمشتقّ من حركة بنك يُردّ: الاشتقاق يعيده، فحذفُه
 * يُوهم بإصلاحٍ لا يبقى — يُصحَّح تصنيف حركته بدلاً منه.
 */
export async function deleteExpense(userId: string, id: string, conn: Conn = db): Promise<DeleteExpenseOutcome> {
  return conn.transaction(async (t) => {
    const [row] = await t.select().from(expenses).where(eq(expenses.id, id)).for("update");
    if (!row) return "NOT_FOUND";
    if (row.source === "BANK") return "BANK_DERIVED";
    /* مصروفُ الشهر المقفل لا يُحذف — يُقال بجملته (409) لا بنصّ المؤثِّر */
    await assertMonthsOpen(t, [row.periodMonth]);

    await t.delete(expenses).where(eq(expenses.id, id));
    await recordAudit({
      actorId: userId,
      action: "EXPENSE_REMOVED",
      entityType: "expense",
      entityId: id,
      before: row,
      after: { الفعل: "حذف المصروف", المصدر: row.source },
    }, t);
    return "DELETED";
  });
}

/**
 * يُشتقّ المصروفُ وحده حين يتغيّر ما يُشتقّ منه — بعد استيراد كشفٍ، وبعد
 * تصنيف حركة. كان زرّاً في صفحة المصروفات وحدها: ٢٨٩ حركةً من سبتمبر
 * (٣٬٥٥٩ ريالاً) صنّفها صاحبها ولم تدخل المصروف، فتقريرُ الشهر ناقص.
 *
 * والاشتقاقُ حتميٌّ من تصنيفٍ أقرّه إنسان، وإعادتُه لا تُكرّر (`eventKey`)،
 * ويتبع التصنيفَ إن تغيّر (`resyncBankExpenses`). والشهرُ المقفل لا يُمسّ،
 * وتعثّرُه لا يُسقط ما قبله: يُقال ولا يُرمى.
 */
export async function deriveOpenMonths(
  months: readonly string[],
  userId: string | null,
  conn: Conn = db,
): Promise<{ created: number; notes: string[] }> {
  let created = 0;
  const notes: string[] = [];
  for (const month of [...new Set(months)].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort()) {
    if (await firstClosedMonth(conn, [month])) continue;
    try {
      created += (await deriveExpensesFromBank(userId, month, conn)).created;
    } catch (e) {
      notes.push(`تعذّر اشتقاق مصروفات ${month}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return { created, notes };
}
