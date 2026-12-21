/**
 * ذاكرة المستفيدين: تُقرأ وتُبنى.
 *
 * الفكرة كلّها في جملة: **يؤكّد الإنسان مرّةً، فيعمّ على أمثاله.**
 *
 * وحين يؤكّد أنّ حركةً بعينها لجهةٍ بعينها، لا يُحفَظ نصّ الوصف قاعدةً،
 * بل تُستخرَج من الحركة كلُّ الأدلّة الصالحة — الاسم والحساب والآيبان
 * ورقم الهوية ورقم التاجر — وتُنسَب إلى الجهة. فالمرّة القادمة تُعرَف
 * وإن تغيّرت صيغة الاسم، ما دام حسابها أو هويّتها هي.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { bankRules, counterparties, counterpartyEvidence } from "@/db/schema";
import { createId } from "@/lib/id";
import { recordAudit } from "@/lib/audit";
import type { CanonicalTransaction } from "@/lib/bank/canonical";
import { identitiesOf, memoryKeyFor, type IdentityKind } from "@/lib/bank/pattern";
import type { MerchantMemory } from "@/lib/bank/classification";
import type { BankRule, TxCategory } from "@/lib/bank/rules";
import { fromCategory } from "@/lib/bank/apply";
import { isConflict, isExclusive } from "@/lib/bank/evidence-uniqueness";


/** اسمٌ مؤقّت لجهةٍ لم يُقرأ اسمُها بعد — يُرقّى حين يظهر الاسم في حركةٍ لاحقة. */
export const UNNAMED_COUNTERPARTY = "جهة بلا اسم";

export type { EvidenceKind } from "@/lib/bank/evidence-uniqueness";
import type { EvidenceKind } from "@/lib/bank/evidence-uniqueness";

export interface EvidenceItem {
  kind: EvidenceKind;
  value: string;
  normalized: string;
}

/**
 * كل ما يصلح دليلاً على الجهة في هذه الحركة.
 *
 * ولا يُؤخَذ المرجع البنكيّ دليلاً: هو رقم عمليةٍ يتغيّر كل مرّة، فحفظه
 * يُنتج ذاكرةً لا تُطابِق شيئاً بعده.
 *
 * والقائمة هي `identitiesOf` نفسها التي يقرأ بها المصنِّف — تمثيلٌ
 * واحد يُكتَب به ويُبحَث به. وكان الكاتب يوحّد الاسم والقارئ يأخذه
 * خاماً، فلا يلتقيان في اسمٍ فيه همزة.
 */
export function evidenceFrom(tx: CanonicalTransaction): EvidenceItem[] {
  return identitiesOf(tx).map((i) => ({
    kind: i.kind,
    value: i.value,
    normalized: i.normalized,
  }));
}

/**
 * مقبضُ الكتابة — القاعدة نفسها أو معاملةٌ جارية.
 *
 * تأكيدُ الجهة قرارٌ **واحد** يُطبَّق على ثلاث وثلاثين حركة، فلا يصحّ
 * أن يقع نصفُه: جهةٌ محفوظة بلا أدلّتها، أو أدلّةٌ بلا الحركات التي
 * ولّدتها. وكان كلُّ سطرٍ يُكتَب وحده.
 */
export type Writer = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface ConfirmInput {
  userId: string;
  /** الجهة القائمة، أو اسمٌ لجهةٍ جديدة. */
  counterpartyId?: string;
  displayName?: string;
  kind: TxCategory;
  supplierId?: string | null;
  /**
   * الحركات التي أكّدها الإنسان — تُستخرَج أدلّتها من **كلّها**.
   *
   * جمعٌ لا مفرد، لأنّ الإنسان يؤكّد مجموعةً متشابهة دفعةً واحدة.
   * وأدلّتها تتكامل: حركةٌ حملت رقم حسابٍ وأختُها حملت الاسم — فحفظُ
   * الاتحاد يجعل الجهة تُعرَف من أيّهما ورد بعد.
   */
  transactions: readonly CanonicalTransaction[];
  /** يُمرَّر حين يكون التأكيد جزءاً من معاملةٍ أوسع. */
  writer?: Writer;
}

export interface ConfirmResult {
  counterpartyId: string;
  created: boolean;
  /** الأدلّة التي أُضيفت الآن. */
  added: EvidenceItem[];
  /** أدلّة تدلّ على جهةٍ أخرى — تُعرَض ولا تُسحَب بصمت. */
  conflicts: { evidence: EvidenceItem; ownedBy: string }[];
}

/**
 * يؤكّد أنّ هذه الحركة لهذه الجهة، ويحفظ أدلّتها.
 *
 * والتضارب لا يُحسَم بصمت: دليلٌ يدلّ على جهةٍ أخرى يُعرَض على صاحب
 * العمل — قد يكون خطأً سابقاً، وقد يكون حسابين لشخصٍ واحد.
 */
export async function confirmCounterparty(input: ConfirmInput): Promise<ConfirmResult> {
  const first = input.transactions[0];
  if (!first) throw new Error("لا حركة للتأكيد");

  /*
    اتحاد الأدلّة لا أدلّة واحدة.

    الحركات المتشابهة يكمل بعضها بعضاً: هذه حملت رقم الحساب وتلك حملت
    الاسم، وثالثةٌ لا تحمل إلّا نمطها. فمن حفظ أدلّة واحدةٍ منها ترك
    الجهة تُعرَف من وجهٍ واحد وتغيب من الوجوه الأخرى.
  */
  const merged = new Map<string, EvidenceItem>();
  for (const tx of input.transactions) {
    for (const e of evidenceFrom(tx)) merged.set(`${e.kind}:${e.normalized}`, e);
  }
  const evidence = [...merged.values()];

  const w: Writer = input.writer ?? db;

  /* يُقرأ بمقبض المعاملة: اتّصالٌ ثانٍ من داخلها ينتظر اتّصالاً محجوزاً */
  const existingOwners = evidence.length > 0
    ? await w
        .select({
          kind: counterpartyEvidence.kind,
          normalized: counterpartyEvidence.normalized,
          counterpartyId: counterpartyEvidence.counterpartyId,
          displayName: counterparties.displayName,
        })
        .from(counterpartyEvidence)
        .innerJoin(counterparties, eq(counterparties.id, counterpartyEvidence.counterpartyId))
        .where(inArray(counterpartyEvidence.normalized, evidence.map((e) => e.normalized)))
    : [];

  let counterpartyId = input.counterpartyId;
  let created = false;

  /*
    ── جهةٌ قائمة تُعرَف بدليلها قبل أن تُنشأ أخرى ──

    كان كلُّ تعريفٍ بلا معرّف يُنشئ جهةً جديدة — والشاشات لا ترسل
    المعرّف — فمن عرّف «الفلاح» مرّتين صار في النظام فلاحان، ودليلُهما
    الظنّيّ المشترك يسقط من الذاكرة فيضعف التعميم بدل أن يقوى.

    فإن ملكَ الدليلَ **القاطع** جهةٌ واحدة لا غير، أو ملكَ **النمطَ**
    جهةٌ واحدة لا غير، فهي هي. والاسم وحده لا يكفي: الاسم ليس هويّة.
  */
  if (!counterpartyId) {
    const decisive = (k: EvidenceKind) => isExclusive(k) || k === "PATTERN";
    const owners = new Set(
      existingOwners.filter((o) => decisive(o.kind as EvidenceKind)).map((o) => o.counterpartyId),
    );
    if (owners.size === 1) counterpartyId = [...owners][0];
  }
  const reused = Boolean(counterpartyId) && !input.counterpartyId;

  if (!counterpartyId) {
    counterpartyId = createId();
    created = true;
    await w.insert(counterparties).values({
      id: counterpartyId,
      displayName: input.displayName?.trim()
        || first.beneficiary?.trim()
        || UNNAMED_COUNTERPARTY,
      kind: input.kind,
      supplierId: input.supplierId ?? null,
      createdById: input.userId,
    });
  } else {
    /*
      الاسمُ يُكتب عند الإنشاء من أوّل حركة، وقد لا تحمل اسماً (رسومٌ، أو كشفٌ قديم بلا عمود المستفيد)
      ثمّ يُقرأ الاسم في حركةٍ لاحقة. كان يبقى «جهة بلا اسم» أبداً — فظهر عمّالٌ
      في الرواتب بلا اسم وهو مكتوبٌ في الكشف. فالمؤقّتُ وحده يُرقّى؛ الاسمُ الذي كتبه إنسانٌ لا يُمسّ.
    */
    const named = input.displayName?.trim() || input.transactions.map((t) => t.beneficiary?.trim()).find(Boolean) || null;
    await w
      .update(counterparties)
      .set({
        kind: input.kind,
        supplierId: input.supplierId ?? null,
        updatedAt: new Date(),
        ...(named ? { displayName: sql`case when ${counterparties.displayName} = ${UNNAMED_COUNTERPARTY} then ${named} else ${counterparties.displayName} end` } : {}),
      })
      .where(eq(counterparties.id, counterpartyId));
  }

  const conflicts: ConfirmResult["conflicts"] = [];
  const added: EvidenceItem[] = [];

  for (const e of evidence) {
    const owners = existingOwners.filter(
      (o) => o.kind === e.kind && o.normalized === e.normalized,
    );
    const mine = owners.find((o) => o.counterpartyId === counterpartyId);
    const others = owners.filter((o) => o.counterpartyId !== counterpartyId);

    /*
      التضارب يُعلَن في القاطع وحده.

      كان يُعلَن في كل نوع — فمن أكّد جهةً اسمها «مؤسسة الرياض للتجارة»
      وفي النظام أخرى بالاسم نفسه، رُدّ دليلُه وقيل له «الاسم لجهة
      أخرى». وليس تضارباً: هما مؤسّستان، والاسم لا يدلّ على واحدة.
    */
    if (others.length > 0 && isConflict(e.kind, false)) {
      conflicts.push({ evidence: e, ownedBy: others[0].displayName });
      continue;
    }

    if (mine) {
      // الدليل المتكرّر أوثق — يُعدّ ولا يُكرَّر
      await w
        .update(counterpartyEvidence)
        .set({ confirmations: sql`${counterpartyEvidence.confirmations} + 1` })
        .where(and(
          eq(counterpartyEvidence.counterpartyId, counterpartyId),
          eq(counterpartyEvidence.kind, e.kind),
          eq(counterpartyEvidence.normalized, e.normalized),
        ));
      continue;
    }

    /*
      الظنّي المشترك يُحفَظ للجهتين معاً — ثمّ يُسقطه القارئ من الذاكرة
      لأنّه لم يعد يدلّ على واحدة. حفظُه ليس عبثاً: هو يوثّق أنّ الاسم
      مشترَك، وبه يُعرَف سببُ سقوطه.
    */
    await w.insert(counterpartyEvidence).values({
      id: createId(),
      counterpartyId,
      kind: e.kind,
      value: e.value,
      normalized: e.normalized,
      confirmedById: input.userId,
    }).onConflictDoNothing();
    added.push(e);
  }

  await recordAudit({
    actorId: input.userId,
    action: "COUNTERPARTY_CONFIRMED",
    entityType: "counterparty",
    entityId: counterpartyId,
    after: {
      الجهة: input.displayName ?? first.beneficiary ?? "—",
      "حركات أكّدت": input.transactions.length,
      الباب: input.kind,
      "أدلّة أضيفت": added.map((a) => `${a.kind}:${a.value}`),
      تضارب: conflicts.map((c) => `${c.evidence.kind}:${c.evidence.value} → ${c.ownedBy}`),
      ...(reused ? { "عرفت بدليلها": true } : {}),
    },
  }, w);

  return { counterpartyId, created, added, conflicts };
}

/**
 * يبني الذاكرة التي يستعملها المصنِّف.
 *
 * ومفاتيحها بصيغة `merchantKey` نفسها كي يجدها المصنِّف بلا ترجمة.
 */
/** القواعدُ التي كتبها صاحبُ العمل عند الاستيراد — تجيب عمّا لا تعرفه الذاكرة (`classify` §٥). */
export async function loadBankRules(writer?: Writer): Promise<BankRule[]> {
  return (writer ?? db)
    .select({
      id: bankRules.id, pattern: bankRules.pattern, normalized: bankRules.normalized,
      category: bankRules.category, supplierId: bankRules.supplierId,
    })
    .from(bankRules);
}

/**
 * الذاكرة المحفوظة.
 *
 * ويُقبَل مقبضُ معاملةٍ كي **تُقرأ الذاكرة داخل المعاملة التي كتبتها** —
 * وبدونه لا يمكن إثبات «يتعلّم مرّةً فيعرف بعدها»: الكتابة غير مودَعة
 * فلا تراها قراءةٌ من اتّصالٍ آخر، فيبدو التعلّم فاشلاً وهو ناجح.
 */
export async function loadMerchantMemory(writer?: Writer): Promise<Map<string, MerchantMemory>> {
  const rows = await (writer ?? db)
    .select({
      kind: counterpartyEvidence.kind,
      normalized: counterpartyEvidence.normalized,
      confirmations: counterpartyEvidence.confirmations,
      counterpartyId: counterparties.id,
      txKind: counterparties.kind,
      supplierId: counterparties.supplierId,
    })
    .from(counterpartyEvidence)
    .innerJoin(counterparties, eq(counterparties.id, counterpartyEvidence.counterpartyId))
    .where(eq(counterparties.isActive, true));

  const memory = new Map<string, MerchantMemory>();

  /*
    الدليل الظنّي المشترك يُسقَط، لا يُرجَّح أحدُ صاحبيه.

    كان `memory.set` يكتب فوق سابقه، فإن حمل الاسمَ نفسه جهتان فازت
    آخرُ صفٍّ قرأته القاعدة — بلا ترتيبٍ مضمون. فتُصنَّف حركةُ هذه
    باسم تلك، ويُنسَب سدادٌ إلى مورّدٍ لم يُدفَع له. والصمت هنا أسوأ من
    الجهل: الجهل يُعرَض ويُراجَع.
  */
  const ambiguous = new Set<string>();
  for (const r of rows) {
    const key = memoryKey(r.kind, r.normalized);
    if (!key || isExclusive(r.kind)) continue;
    const prior = memory.get(key);
    if (prior && prior.counterpartyId !== r.counterpartyId) ambiguous.add(key);
    memory.set(key, {
      key,
      kind: fromCategory(r.txKind),
      supplierId: r.supplierId,
      confirmations: r.confirmations,
      counterpartyId: r.counterpartyId,
    });
  }
  for (const key of ambiguous) memory.delete(key);

  for (const r of rows) {
    const key = memoryKey(r.kind, r.normalized);
    if (!key || !isExclusive(r.kind)) continue;
    memory.set(key, {
      key,
      /*
        تُترجَم لا تُسنَد: العمود من `TxCategory` والمحرّك يتكلّم
        `TxKind`. وكانت `as` تُسكت المترجم فتخرج كل جهةٍ متعلَّمة من
        مطابقة الفواتير صامتةً.
      */
      kind: fromCategory(r.txKind),
      supplierId: r.supplierId,
      confirmations: r.confirmations,
      counterpartyId: r.counterpartyId,
    });
  }

  return memory;
}

/** يترجم نوع الدليل إلى المفتاح الذي يبحث به المصنِّف. */
function memoryKey(kind: string, normalized: string): string | null {
  /*
    المرجع البنكيّ ليس هويّة: رقم عمليةٍ يتغيّر كل مرّة. يُحفَظ إن
    حُفظ، ولا يُبنى عليه تعرّف.
  */
  if (kind === "REFERENCE") return null;
  return memoryKeyFor(kind as IdentityKind, normalized);
}
