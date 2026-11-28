/**
 * تأكيدٌ جماعيّ لاقتراحات المطابقة — بابُه `/api/match-confirm-bulk`.
 *
 * الحاجة واقعية: كشفٌ فيه ثلاثمئة حركة يُنتج عشرات الاقتراحات، وإقرارُ
 * كلٍّ منها بضغطتين يجعل المراجعة عملاً لا يُنجَز — فتُترَك، وتبقى
 * الحركات معلّقةً إلى الأبد. والنظام الذي لا يُستعمَل لا يحمي شيئاً.
 *
 * **والخطر أنّ الجماعيّ يُغري بالثقة.** فالقاعدة هنا: الخادم لا يصدّق
 * المتصفّح في شيء. لا يأخذ منه فواتير، ولا مبالغ، ولا مورّداً — يأخذ
 * **معرّفات حركات** فقط، ثمّ يُعيد الحساب من جديد على الفواتير كما هي
 * الآن.
 *
 * ولماذا يُعاد الحساب: الاقتراح حُسب لحظةَ الاستيراد. وقد تكون فاتورته
 * سُدّدت بعده من دفعةٍ أخرى، أو أُلغيت، أو عُدّل مبلغها. فإقرارُ اقتراحٍ
 * قديم يُخصّص مالاً على فاتورةٍ لم تعد مستحقّة — وهذا يخلق مالاً من
 * العدم كما يفعل التخصيص الزائد تماماً.
 *
 * وما لم يعد يصلح لا يُقرَّ ولا يُرَدّ صامتاً: يُعاد في القائمة بسببه.
 *
 * نُقل من المسار كما هو (أكتوبر ٢٠٢٦): معاملةٌ لكلّ حركة، والنصوصُ والرموز نفسها.
 */
import { z } from "zod";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { bankTransactions, decisionHistory } from "@/db/schema";
import { allocate, recordBankPayment, claimBankTransaction, AlreadyMatchedError } from "./payment.service";
import { MonthClosedError } from "./validation.service";
import { recordAudit } from "@/lib/audit";
import { planFor, type PlannedPayment } from "./reconcile.service";
import type { Candidate } from "@/lib/bank/candidates";
import { pickCandidate, recomputeMatches } from "./match-recompute.service";
import { INVOICE, TRANSACTION, countNoun, countNounGen } from "@/lib/arabic";
import { formatRiyalsDisplay } from "@/lib/money";
import { Refused } from "@/lib/domain-error";
import type { Conn } from "./types";

/**
 * حدّ الدفعة الواحدة.
 *
 * لا لأنّ الأكثر خطأ، بل لأنّ ما يُقرّ في ضغطةٍ واحدة يجب أن يبقى
 * قابلاً للمراجعة بعين واحدة — ولأنّ التراجع عن خمسين أسهل من التراجع
 * عن خمسمئة.
 */
const MAX_BULK = 50;

export const MatchConfirmBulkBody = z.object({
  /** معرّفات الحركات وحدها — ولا شيء غيرها يُؤخَذ من المتصفّح. */
  transactionIds: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
  /**
   * لحركةٍ واحدة: المرشّحُ الذي اختاره صاحبُ العمل من القائمة التي عرضها
   * الخادم — **بمعرّفات فواتيره وحدها**. يُتحقَّق أنّه ممّا يحسبه الخادم
   * الآن، والمبلغُ والتخصيصُ يحسبهما الخادم.
   */
  candidateInvoiceIds: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
});
export type MatchConfirmBulkBody = z.infer<typeof MatchConfirmBulkBody>;

interface Outcome {
  transactionId: string;
  ok: boolean;
  reason: string;
  paymentId?: string;
  invoiceIds?: string[];
}

export interface BulkConfirmed {
  ok: true;
  confirmed: number;
  rejected: number;
  outcomes: Outcome[];
  message: string;
}

export async function confirmMatchesBulk(
  userId: string,
  body: MatchConfirmBulkBody,
  conn: Conn = db,
): Promise<BulkConfirmed> {
  const ids = [...new Set(body.transactionIds ?? [])];
  if (ids.length === 0) throw new Refused("لم تحدّد أي حركة");
  if (ids.length > MAX_BULK) {
    throw new Refused(`الحد الأقصى للتأكيد دفعة واحدة ${countNoun(MAX_BULK, TRANSACTION)}`);
  }

  const rows = await conn
    .select()
    .from(bankTransactions)
    .where(inArray(bankTransactions.id, ids));

  const outcomes: Outcome[] = [];

  /* ما لا يصلح للإقرار أصلاً يُفرَز قبل أي حساب */
  const eligible = rows.filter((tx) => {
    if (tx.matchedPaymentId) {
      outcomes.push({ transactionId: tx.id, ok: false, reason: "مطابَقة من قبل" });
      return false;
    }
    /* ومن اختار فاتورةً بعينها لحركةٍ في «يُراجَع» فقد قرّر — يُتحقَّق من اختياره أدناه */
    const pickedByHand = (body.candidateInvoiceIds?.length ?? 0) > 0 && tx.matchDisposition === "REVIEW";
    if (tx.matchDisposition !== "SUGGEST" && !pickedByHand) {
      outcomes.push({
        transactionId: tx.id, ok: false,
        reason: "ليست اقتراحاً، والتأكيد الجماعي للاقتراحات فقط.",
      });
      return false;
    }
    return true;
  });

  for (const missing of ids.filter((id) => !rows.some((r) => r.id === id))) {
    outcomes.push({ transactionId: missing, ok: false, reason: "هذه الحركة غير موجودة" });
  }

  if (eligible.length === 0) {
    /*
      لا شيء صالح — والردّ يقول ذلك بنصّه.
      كان يخرج بلا `message`، فتقرؤه الواجهة نجاحاً بلا خبر وتُظهر
      نصّها الاحتياطيّ «أُكِّدت». والردّ الذي لا يحمل خبر الرفض يجعل
      كلّ قارئٍ له يخترع خبراً.
    */
    return {
      ok: true,
      confirmed: 0,
      rejected: outcomes.length,
      outcomes,
      message:
        outcomes.length === 1
          ? `لم يُحفظ شيء. ${outcomes[0].reason}`
          : `لم يُحفظ شيء. رُدّت ${countNoun(outcomes.length, TRANSACTION)}`,
    };
  }

  /* اختيارُ مرشّحٍ بعينه لحركةٍ واحدة — لا يُعمَّم على دفعة */
  const chosenInvoiceIds = body.candidateInvoiceIds ?? [];
  if (chosenInvoiceIds.length > 0 && ids.length !== 1) {
    throw new Refused("اختيار الفاتورة يكون لحركة واحدة في كل مرة");
  }

  /* ── الحقائق كما هي الآن، لا كما كانت لحظة الاستيراد ── */
  const { engine, invoiceById } = await recomputeMatches(eligible, {}, conn);

  const plannedByKey = new Map(engine.planned.map((p) => [p.transactionKey, p]));
  const resultByKey = new Map(engine.results.map((r) => [r.key, r]));
  /*
    إقرارُ حركةٍ واحدة بيدٍ غيرُ الإقرار الجماعيّ.

    الجماعيّ يُغري بالثقة، فلا يكتب إلّا ما بلغ الحسمَ في إعادة الحساب.
    أمّا من فتح حركةً واحدة وضغط «قيّدها على هذه الفاتورة» فقد **أقرّ**
    اقتراحاً — وكان يُردّ دائماً: الاقتراحُ الذي سببُه درجةٌ دون الحدّ أو
    مرشّحٌ قريب أو سدادٌ جزئيّ يعود اقتراحاً في كلّ إعادة حساب، فلا يُقَرّ
    من أيّ شاشة، ولا يبقى إلّا «قيّد على حسابه» وهو قد يسدّد غير المقصودة.
    فيُكتب مرشّحُ المحرّك (أو الذي اختاره من قائمته) ما دام صالحاً الآن:
    فواتيرُه مفتوحة، ولمورّد الحركة، والتخصيصُ يحسبه الخادم.
  */
  const single = ids.length === 1;
  let confirmed = 0;

  for (const tx of eligible) {
    const result = resultByKey.get(tx.id);
    let plan: PlannedPayment | undefined = chosenInvoiceIds.length > 0 ? undefined : plannedByKey.get(tx.id);
    let byHand = false;
    let candidate: Candidate | null = result?.candidate ?? null;

    /* بلا اختيارٍ صريح لا يُقَرّ ما نزل دون الاقتراح — الضعيفُ يُختار بعينه أو يُترَك */
    const confirmableByHand = chosenInvoiceIds.length > 0 || result?.decision?.disposition !== "REVIEW";
    if (!plan && single && result?.supplierId && confirmableByHand) {
      candidate = pickCandidate(engine, tx.id, chosenInvoiceIds);
      if (chosenInvoiceIds.length > 0 && !candidate) {
        outcomes.push({
          transactionId: tx.id, ok: false,
          reason: "الفاتورة المختارة لم تعد مرشّحة لهذه الحركة، فقد سُدّدت أو تغيّرت. حدّث القائمة واختر من جديد.",
        });
        continue;
      }
      const made = candidate
        ? planFor(
            { key: tx.id, supplierId: result.supplierId, amountMinor: tx.amountMinor, paidAt: tx.valueDate },
            candidate, invoiceById, { fullAmount: true },
          )
        : null;
      if (made) {
        plan = made;
        byHand = true;
      }
    }

    /*
      لا يُقَرّ جماعةً إلّا ما بلغ الحسمَ في إعادة الحساب.

      واقتراحٌ لم يعد يبلغه ليس خطأً في المستخدم: هو تغيّرٌ في الواقع —
      سُدّدت فاتورته، أو ظهر مرشّحٌ ينافسها. فيُعاد بسببه ليُقرَّر بيدٍ
      لا بضغطةٍ جماعية.
    */
    if (!plan) {
      const last = result?.decision?.reasons?.[result.decision.reasons.length - 1];
      outcomes.push({
        transactionId: tx.id,
        ok: false,
        reason: !single && candidate
          ? `${last ?? "لم تعد تبلغ حد القرار التلقائي"}. أكّدها وحدها من صفها.`
          : last ?? "لم تعد تبلغ حد القرار التلقائي، فراجعها وحدها.",
      });
      continue;
    }

    /*
      الأدلّةُ التي يُبنى عليها القيدُ تُحفَظ معه — لا أدلّةُ لحظة الاستيراد
      وقد تخالف ما كُتب فعلاً.
    */
    const evidence = {
      تصنيف: result?.classificationReason ?? null,
      مستفيد: result?.supplierEvidence ?? [],
      مطابقة: [
        ...(byHand ? (candidate?.evidence ?? []) : (result?.decision?.reasons ?? [])),
        byHand ? "أقرّها إنسان على هذا المرشّح بعد إعادة الحساب" : "أقرّت بعد إعادة الحساب",
      ],
      درجةالمستفيد: Math.round((result?.supplierScore ?? 0) * 100),
      فواتير: plan.allocations.map((a) => a.invoiceId),
    };
    const decided = plan;

    /*
      ══ لماذا معاملةٌ لكلّ حركة، لا معاملةٌ للجميع ══

      كلُّ حركةٍ هنا **قرارٌ ماليّ مستقلّ**: دفعتُها الخاصّة على فواتيرها،
      ولها شرطُ سباقها (`matched_payment_id is null`) يمنع كتابتها مرّتين.
      فجمعُ الخمس عشرة في معاملةٍ واحدة يجعل سقوطَ واحدةٍ يُلغي أربع عشرة
      صحيحة — وذلك أسوأ لصاحب العمل، لا أسلم.

      والمطلوب ليس «الكلّ أو لا شيء» بل **أن يُعرَف ما وقع بالضبط**.
      وكان الخلل أنّ استثناءً في العاشرة يُسقط الطلب كلَّه بـ٥٠٠، فتُكتَب
      تسعٌ في القاعدة ولا يعلم بها أحد — لا الشاشة ولا السجلّ. فصار كلُّ
      سقوطٍ يُقيَّد نتيجةً لصاحبه، ويمضي الباقي.
    */
    /*
      الخبرُ والأثرُ بما كتبه `allocate` لا بما خُطّط: الدفعةُ المتبنّاة من إيصالها
      قد تكون مخصَّصةً بعضُها، فكان الردُّ يقول «خُصّص ١٠٠٠» والقاعدةُ كتبت ٦٠٠.
    */
    let written: Awaited<ReturnType<typeof allocate>>;
    let paymentId: string;
    try {
      ({ paymentId, written } = await conn.transaction(async (t) => {
        const { id } = await recordBankPayment(t, {
          supplierId: decided.supplierId,
          paidAt: decided.paidAt,
          amountMinor: decided.amountMinor,
          method: "BANK_TRANSFER",
          beneficiaryNameRaw: (tx.beneficiaryRaw ?? tx.description ?? "").slice(0, 200),
          appliesToMonth: decided.primaryMonth,
          feeMinor: decided.feeMinor,
        });

        const outcome = await allocate(t, id, decided.allocations);

        /*
          شرطُ السباق، ويُفحَص أثرُه: كان الشرط في `where` ولا يُعدّ ما
          كُتب، فتُودَع الدفعة وتخصيصها ولو خسرت السباق. `claim` يرمي
          عند صفر صفوف فتُلغى المعاملة كلّها.
        */
        await claimBankTransaction(t, tx.id, {
          matchedPaymentId: id,
          matchStatus: "MATCHED",
          /*
            قرارٌ أقرّه إنسان ليس «طُوبقت تلقائياً»: كان يُكتب `AUTO`
            فتعرضه الشاشةُ كذلك ويدخل مقياسَ الحسم التلقائيّ. `null` كما
            يكتب «قيّد على حسابه» — و«سُجّلت سداداً» شارتُه.
          */
          matchDisposition: null,
          matchOutcome: candidate?.outcome ?? tx.matchOutcome,
          matchScore: candidate ? Math.round(candidate.score * 100) : tx.matchScore,
          matchEvidence: evidence,
          lifecycle: "POSTED",
          supplierId: decided.supplierId,
          category: "SUPPLIER",
          /* بابٌ أقرّه إنسانٌ بضغطته — ولا يبقى مصدرُه «مجهولاً» بجانبه */
          classificationSource: "HUMAN",
        });

        await t.insert(decisionHistory).values({
          bankTransactionId: tx.id,
          event: "MATCH_CONFIRMED",
          actor: "HUMAN",
          actorId: userId,
          detail: `${byHand ? "إقرار اقتراح بيد" : "إقرار"} بعد إعادة الحساب — ${countNoun(outcome.allocations.length, INVOICE)}`,
          payload: {
            الدفعة: id,
            الفواتير: outcome.allocations.map((a) => a.invoiceId),
            الرسم: outcome.feeMinor,
            "خصّص من قبل": outcome.previouslyAllocatedMinor,
            "بقي غير مخصّص": outcome.remainingMinor,
            "أعيد الحساب": true,
            "اختيار بيد": byHand,
            النتيجة: candidate?.outcome ?? null,
          },
        });

        /*
          أثرُ التدقيق داخل معاملة المال: كان يُكتب بعد الإيداع وبلا مقبض،
          فإن سقط بقي المالُ مكتوباً بلا أثر.
        */
        await recordAudit({
          actorId: userId,
          action: "MATCH_CONFIRMED",
          entityType: "bank_transaction",
          entityId: tx.id,
          before: { القرار: tx.matchDisposition, النتيجة: tx.matchOutcome, الدرجة: tx.matchScore },
          after: {
            الفعل: byHand ? "إقرار اقتراح بيد بعد إعادة الحساب" : "إقرار اقتراح بعد إعادة الحساب",
            الدفعة: id,
            المبلغ_بالهللات: decided.amountMinor,
            الرسم_بالهللات: outcome.feeMinor,
            التخصيصات: outcome.allocations,
            "خصّص من قبل": outcome.previouslyAllocatedMinor,
            "بقي غير مخصّص": outcome.remainingMinor,
          },
        }, t);

        return { paymentId: id, written: outcome };
      }));
    } catch (e) {
      outcomes.push({
        transactionId: tx.id,
        ok: false,
        reason: e instanceof AlreadyMatchedError || e instanceof MonthClosedError
          ? e.message
          : "تعذّر التسجيل، ولم يُحفظ شيء. أعد المحاولة، وإن تكرر فأبلغ مالك الحساب.",
      });
      continue;
    }

    confirmed++;
    outcomes.push({
      transactionId: tx.id,
      ok: true,
      reason: `أُكّد على ${countNounGen(written.allocations.length, INVOICE)}`
        + (written.previouslyAllocatedMinor > 0
          ? ` · وكان ${formatRiyalsDisplay(written.previouslyAllocatedMinor)} منها مخصّصاً من قبل من إيصالها`
          : "")
        + (written.remainingMinor > 0 ? ` · ويبقى ${formatRiyalsDisplay(written.remainingMinor)} غير مخصّص في حساب المورّد` : ""),
      paymentId,
      invoiceIds: written.allocations.map((a) => a.invoiceId),
    });
  }

  return {
    ok: true,
    confirmed,
    rejected: outcomes.filter((o) => !o.ok).length,
    outcomes,
    message:
      confirmed === ids.length
        ? single
          ? outcomes.find((o) => o.ok)?.reason ?? `أُكّد ${countNoun(confirmed, TRANSACTION)}`
          : `أُكّد ${countNoun(confirmed, TRANSACTION)}`
        : `أُكّد ${confirmed} من ${ids.length}. تغيّرت حالة الباقي، فراجعه وحده.`,
  };
}
