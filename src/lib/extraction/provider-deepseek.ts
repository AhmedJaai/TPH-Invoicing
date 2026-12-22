/**
 * مزوّد DeepSeek — قراءة المستندات.
 *
 * ── المخطّط في الموجِّه، لا في الطلب ──
 *
 * جيميني يقبل `responseSchema`، وكلود يقبل `zodOutputFormat` — كلاهما
 * **يفرض** البنية فرضاً. وDeepSeek لا يقبل `json_schema`؛ جرّبناه فردّ
 * ٤٠٠: «This response_format type is unavailable now». المتاح
 * `json_object` وحده: JSON صالح، بلا ضمانٍ لحقوله.
 *
 * وهذا تراجعٌ في الضمان يجب أن يُقال صراحةً لا أن يُغطّى. وأثره أنّ
 * **التحقّق بعد القراءة صار حاملاً للصحّة لا تحسيناً لها**: يُوصَف
 * المخطّط في الموجِّه، ثمّ يُتحقَّق بـzod، ثمّ يُعاد السؤال موجَّهاً
 * إن اختلّ. الطبقات الثلاث تُعوّض ما لا تفرضه الواجهة.
 *
 * ── والقراءة على مرحلتين ──
 *
 * يُصنَّف المستند بسؤالٍ رخيص، ثمّ يُطلَب مخطّط نوعه وحده. وهذا ليس
 * جديداً: `schemas-by-kind.ts` مبنيٌّ ومختبَر، وكان **مزوّد كلود وحده**
 * يستعمله — بينما جيميني (وهو ما يعمل في الإنتاج) يطلب المخطّط الضخم
 * لكلّ شيء: ثلاثون حقلاً يُسأل عنها النموذج وهو يقرأ فاتورةً فيها ستّة.
 *
 * فالانتقال إلى DeepSeek ينقل الإنتاج إلى المسار الأفضل أيضاً — وهذا
 * كسبٌ من المعمارية لا من النموذج، ويجب ألّا يُنسب إلى النموذج عند
 * القياس.
 */
import { z } from "zod";
import {
  classifierSchema, hasInvoiceLines, readingFrom, schemaFor, unclassifiedExtractionSchema, type DocumentKind,
} from "./schemas-by-kind";
import {
  closeUpParts, documentParts, memoryParts, ocrParts, pagePictureParts, vocabularyParts,
} from "./document-parts";
import { memoryPrompt, vatNumbersIn, type SupplierHint, type SupplierMemory } from "./supplier-memory";
import {
  buildInstructions,
  type ExtractionFailureKind,
  type ExtractionOutcome,
  type ExtractionProvider,
  type ExtractionRequest,
} from "./provider";
import { callDeepseek, parseJsonLoose, type DeepseekFailureKind, type ContentPart, type DeepseekMessage } from "@/lib/ai/deepseek";
import { isDeepseekConfigured } from "@/lib/ai/models";
import { PDF_TYPE, normalizeImage, renderPdfPages, resolveDocumentInput, type DocumentInput } from "@/lib/ai/document-input";
import { closeUps } from "@/lib/ai/closeups";
import { ocrDocument } from "@/lib/ai/ocr";
import { describeConflicts, findConflicts, type ExtractionConflict } from "./validate-extraction";
import { nameLines } from "./item-identity";
import { emptyEvidence } from "./evidence";
import { PROMPT_VERSION, SCHEMA_VERSION } from "./versions";
import { todayInRiyadh } from "@/lib/riyadh-time";
import type { ExtractionResult } from "./schema";

/**
 * يصف المخطّط للنموذج.
 *
 * مولَّدٌ من zod لا مكتوبٌ بيد: النسختان تفترقان حتماً إن كُتبتا
 * مرّتين، وحين تفترقان يُطلَب من النموذج شكلٌ ويُتحقَّق من شكلٍ آخر —
 * فتُرفَض قراءاتٌ صحيحة ولا يُعرَف السبب.
 */
function schemaPrompt(schema: z.ZodType): string {
  const json = z.toJSONSchema(schema, { io: "output" });
  return JSON.stringify(json);
}

const JSON_RULE =
  "أجب بكائن JSON واحد يطابق هذا المخطّط حرفياً، بلا أيّ نصّ قبله أو بعده وبلا سياج شيفرة. " +
  "كلّ حقلٍ في المخطّط مطلوب: الحقل النصّيّ الذي لم يظهر في المستند اتركه \"\"، والقائمة التي لم تُقرأ []، " +
  "والثقة رقمٌ بين 0 و1 دائماً. ولا تخترع قيمة.";

/**
 * سقفُ المخرَج يتبع ما يُقرأ.
 *
 * كان ١٦٠٠٠ لكلّ شيء. والفاتورة من ثلاثة بنود مخرَجُها أربعُ مئة رمز،
 * والكشفُ ذو الستّين سطراً يحتاج آلافاً. فسقفٌ واحد إمّا ضيّقٌ على
 * الكشف أو واسعٌ بلا معنى على الفاتورة.
 *
 * والسقف لا يُدفَع ثمنُه إن لم يُستهلَك — لكنّه يُخفي الانقطاع: مخرَجٌ
 * ينقطع عند ١٦٠٠٠ لا يُعرَف أطال المستندُ أم ضلّ النموذج.
 *
 * والأرقام من القياس على الأرشيف لا من التخمين: خاناتُ السطر الثماني تضاعف
 * المخرَج، وأطولُ فاتورةٍ في ٤٩٨ بقيت دون الثمانية آلاف.
 */
function ceilingFor(kind: DocumentKind | null): number {
  return kind === "STATEMENT" ? 16000 : 8000;
}

/** أيّ نموذج يقرأ هذا المستند: نصّيٌّ رخيص أم رؤية. والنصّيُّ ببنودٍ تصحبه صورةُ صفحته. */
function taskFor(input: DocumentInput, withPicture = false): "TEXT" | "VISION" {
  return input.mode === "TEXT" && !withPicture ? "TEXT" : "VISION";
}

/** نوعُ عطب النداء إلى نوع فشل القراءة — به يُعرف أالعطبُ في القارئ أم في الملفّ. */
export function failureKindOf(kind: DeepseekFailureKind): ExtractionFailureKind {
  switch (kind) {
    case "NO_BALANCE": return "NO_BALANCE";
    case "NOT_CONFIGURED": return "NOT_CONFIGURED";
    case "AI_UNAVAILABLE": return "TRANSIENT";
    default: return "INVALID";
  }
}

const MONEY_KEYS = ["subtotalAmount", "vatAmount", "totalAmount", "discountAmount", "chargesAmount"] as const;

/**
 * الحقول الماليّة التي تبدّلت بين جوابين.
 *
 * عند «الإجماليّ لا يساوي الصافي + الضريبة» يُعاد السؤال، والنموذج تحت ذلك
 * يميل إلى تغيير رقمٍ ليستقيم الجمع لا إلى إعادة القراءة — فيخرج حسابٌ مستقيم
 * برقمٍ لم يُطبع. فما تبدّل يُعلَّم، ولا يدخل آلياً بلا شاهدٍ من خارج النموذج.
 * (الفراغ الذي مُلئ ليس تبدّلاً: قراءةٌ أُكملت.)
 */
export function changedMoneyFields(first: ExtractionResult, second: ExtractionResult): string[] {
  const out: string[] = [];
  for (const key of MONEY_KEYS) {
    const a = (first[key] ?? "").trim();
    const b = (second[key] ?? "").trim();
    if (a !== "" && a !== b) out.push(key);
  }
  return out;
}

/** أيّهما يُقدَّم: ما بقي فيه تعارضٌ أقلّ. والتساوي للثاني — قرأ وهو يعرف ما اختلّ. */
interface Reading { value: ExtractionResult; conflicts: ExtractionConflict[]; model: string }
const better = (first: Reading, second: Reading): Reading =>
  (second.conflicts.length <= first.conflicts.length ? second : first);

/** يقرأ الملفَّ قارئُ الحروف: الـPDF كما هو، والصورةُ بدقّتها الأصليّة مستقيمةً. لا يرمي. */
async function readLetters(input: Extract<DocumentInput, { mode: "IMAGE" }>, request: ExtractionRequest): Promise<string | null> {
  try {
    const source = request.mimeType === PDF_TYPE
      ? { data: request.data, mimeType: PDF_TYPE }
      : await normalizeImage(input.originals[0], "image/jpeg", OCR_IMAGE_SIDE);
    const read = await ocrDocument(source.data, source.mimeType);
    if (!read.ok) console.warn("[extraction] بلا قارئ حروف:", read.reason);
    return read.ok ? read.text : null;
  } catch (e) {
    console.warn("[extraction] بلا قارئ حروف:", e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** أطولُ ضلعٍ يُرسَل إلى قارئ الحروف — يقبل ما لا يقبله نموذجُ الرؤية من دقّة */
const OCR_IMAGE_SIDE = 3500;

/** ما نعرفه عن البائع — عونٌ لا شرط: تعذُّرُه لا يُسقط القراءة. */
async function recallSupplier(request: ExtractionRequest, hint: SupplierHint): Promise<SupplierMemory | null> {
  try {
    return (await request.recall?.(hint)) ?? null;
  } catch (e) {
    console.warn("[extraction] تعذّر استحضارُ المورّد:", e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** ما يوضع أمام النموذج ليستخرج — وما لا بنودَ فيه لا تُحمَّل عليه مقاطعُ ولا مفردات. */
async function evidenceParts(
  input: DocumentInput,
  request: ExtractionRequest,
  withLines: boolean,
  memory: SupplierMemory | null,
  letters: string | null,
): Promise<{ document: ContentPart[]; closeUps: ContentPart[]; context: ContentPart[] }> {
  const known = memory ? memoryParts(memoryPrompt(memory)) : [];
  if (input.mode === "IMAGE") {
    const enlarged = withLines ? (await Promise.all(input.originals.map(closeUps))).flat().slice(0, MAX_CLOSEUPS) : [];
    return {
      document: documentParts(input),
      closeUps: closeUpParts(enlarged),
      context: [...ocrParts(letters), ...(withLines ? vocabularyParts() : []), ...known],
    };
  }
  const pages = withLines ? await renderPdfPages(request.data).catch(() => null) : null;
  return { document: documentParts(input), closeUps: [], context: [...pagePictureParts(pages?.images ?? []), ...known] };
}

/** البنودُ لم تكتمل — والرأسُ سليم. تُدخَل البنودُ بيد من يراجع، ولا يُخمَّن عددُها. */
const LINES_CUT: ExtractionConflict = {
  code: "LINES_CUT", fields: ["lines"],
  message: "لم تكتمل قراءة البنود: في الورقة سطورٌ كثيرة متشابهة. أدخلها من الورقة",
};

const BREAK_LOOP =
  "تنبيه: لا تُعِد حرفاً ولا سطراً بلا نهاية. ما لا يُقرأ من اسم الصنف فاكتب منه ما يُقرأ وقف. "
  + "وإن طُبع السطرُ نفسُه مرّاتٍ كثيرة فاكتبه مرّةً واحدة: كمّيّتُه عددُ مرّاته، ومجموعُه مجموعُها.";

/** انتهى الجوابُ بمقطعٍ يتكرّر: «د.د.د.د…» من اسمٍ باهت، أو السطرُ نفسُه بعد السطر. */
export function endsInLoop(text: string): boolean {
  const tail = text.slice(-1500);
  for (let period = 1; period <= tail.length / 4; period++) {
    const span = Math.max(period * 3, 60);
    let i = tail.length - 1;
    while (i - period >= 0 && tail[i] === tail[i - period] && tail.length - i <= span) i--;
    if (tail.length - 1 - i >= span) return true;
  }
  return false;
}

/** ما قبل `"lines"` من جوابٍ انقطع: حقولُ الرأس مكتملةٌ بأقواسها. */
function headBeforeLines(partial: string | undefined): Record<string, unknown> | null {
  const at = partial?.search(/,\s*"(?:tableColumns|lines)"\s*:/) ?? -1;
  if (!partial || at < 0) return null;
  const parsed = parseJsonLoose(`${partial.slice(0, at)}}`);
  return parsed.ok && typeof parsed.value === "object" ? (parsed.value as Record<string, unknown>) : null;
}

/**
 * مهلةُ كلّ نداء — نداءٌ علق لا يأكل عمرَ الطلب كلَّه فلا تبقى لإعادته ثوانٍ.
 * والمقيس: التصنيفُ ثانيتان، والقراءةُ دون العشرين، وكشفٌ من ٨٦ سطراً إحدى عشرة.
 */
const CLASSIFY_TIMEOUT_MS = 12_000;
const READ_TIMEOUT_MS = 32_000;
const LONG_TIMEOUT_MS = 45_000;

/** صورُ الطلب الواحد: فاتورةٌ من ثلاث صفحات لا تُرسَل بخمس عشرة صورة */
const MAX_CLOSEUPS = 6;

async function extractWithDeepseek(request: ExtractionRequest): Promise<ExtractionOutcome> {
  if (!isDeepseekConfigured()) {
    /*
      الرسالةُ لمن رفع الملفّ لا لمن بنى النظام: اسمُ المتغيّر لا يفعل به
      صاحبُ المقهى شيئاً. فيُقال له ما وقع وما يفعله، والاسمُ في السجلّ.
    */
    console.error("[extraction] DEEPSEEK_API_KEY غير مضبوط — لا قراءة للمستندات");
    return {
      ok: false,
      provider: "deepseek",
      kind: "NOT_CONFIGURED",
      reason: "قراءةُ المستندات متوقّفة: القارئ غير مهيّأ في الخادم. لم يُحفَظ شيء — أبلِغ مالك الحساب ثمّ أعد المحاولة.",
    };
  }

  const input = await resolveDocumentInput(request.data, request.mimeType);
  if (input.mode === "UNREADABLE") {
    return { ok: false, provider: "deepseek", kind: "UNREADABLE", reason: input.reason };
  }

  const instructions = buildInstructions(
    request.companyVat,
    request.companyName,
    request.supplierNames,
  );

  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;

  /* قارئُ الحروف يعمل والنموذجُ يصنّف — فلا يزيد على القراءة إلّا ما جاوز به التصنيفَ */
  const lettersPending = input.mode === "IMAGE" ? readLetters(input, request) : Promise.resolve(null);

  /* ── المرحلة الأولى: ما هذا المستند، وممّن؟ ── */
  const classified = await callDeepseek({
    task: taskFor(input),
    maxTokens: 600,
    timeoutMs: CLASSIFY_TIMEOUT_MS,
    json: true,
    messages: [
      { role: "system", content: instructions },
      {
        role: "user",
        content: [
          ...documentParts(input),
          {
            type: "text",
            text:
              "ما نوع هذا المستند، ومن بائعه؟ صنّفه ولا تستخرج سائر حقوله.\n" +
              JSON_RULE +
              "\nالمخطّط: " +
              schemaPrompt(classifierSchema),
          },
        ],
      },
    ],
  });

  let kind: DocumentKind | null = null;
  let kindConfidence = 0;
  let seller: Omit<SupplierHint, "printedVatNumbers"> | null = null;

  if (classified.ok) {
    inputTokens += classified.usage.inputTokens;
    outputTokens += classified.usage.outputTokens;
    cachedTokens += classified.usage.cachedTokens;
    const parsed = parseJsonLoose(classified.text);
    if (parsed.ok) {
      const c = classifierSchema.safeParse(parsed.value);
      if (c.success) {
        kind = c.data.documentKind;
        kindConfidence = c.data.confidence;
        seller = c.data;
      }
    }
  } else if (classified.kind !== "INVALID_RESPONSE") {
    /*
      عطبٌ لا يزول بالمضيّ — لا يُكمَل إلى المرحلة الثانية. ومنه انقطاعُ
      المزوّد (AI_UNAVAILABLE): كان يُكمَل فتصير المحاولات ستّاً للمستند
      الواحد ويضيع السبب. أمّا الجوابُ غير الصالح فيمضي بالمخطّط الكامل.
      وإكمالُها يعني نداءً ثانياً يفشل بالسبب نفسه ويُضاعف الانتظار.
    */
    return { ok: false, provider: "deepseek", kind: failureKindOf(classified.kind), reason: classified.reason };
  }

  /*
    وإن تعذّر التصنيف مضى المسار بالمخطّط الكامل — ولا يُفترَض نوع.
    وافتراضُ «فاتورة» هنا يعني ألّا يُسأل عن أرصدة كشفٍ في كشف حساب.
  */
  const targetSchema = kind ? schemaFor(kind) : unclassifiedExtractionSchema;
  const withLines = hasInvoiceLines(kind);
  const letters = await lettersPending;
  const documentText = input.mode === "TEXT" ? input.text : letters;
  const memory = withLines && seller
    ? await recallSupplier(request, { ...seller, printedVatNumbers: vatNumbersIn(documentText, request.companyVat) })
    : null;
  const evidenceShown = await evidenceParts(input, request, withLines, memory, letters);

  const question = (parts: ContentPart[]): DeepseekMessage[] => [
    { role: "system", content: instructions },
    {
      role: "user",
      content: [
        ...parts,
        {
          type: "text",
          text:
            (kind
              ? `هذا المستند مصنَّفٌ ${kind}. استخرج حقوله.`
              : "استخرج حقول هذا المستند.") +
            "\n" +
            JSON_RULE +
            "\nالمخطّط: " +
            schemaPrompt(targetSchema),
        },
      ],
    },
  ];
  let askMessages = question([...evidenceShown.document, ...evidenceShown.closeUps, ...evidenceShown.context]);

  /* ── المرحلة الثانية، ومعها إعادةٌ موجَّهة عند الاختلال ── */
  let lastReason = classified.ok ? "" : classified.reason;
  let lastKind: ExtractionFailureKind = "INVALID";
  let ceiling = ceilingFor(kind);
  /** أوّلُ جوابٍ استقام شكلُه — يُقابَل به ما بعد إعادة السؤال */
  let first: Reading | null = null;
  let headOnly: Reading | null = null;
  let loopBroken = false;
  const conflictContext = {
    today: todayInRiyadh(), companyVat: request.companyVat,
    memory, documentText,
  };

  /**
   * أصنافُ البائع — ومن لم يُعرف قبل القراءة يُعرف بعدها: التصنيفُ يرى الصفحةَ كلَّها فيفوته
   * اسمُه أحياناً، والقراءةُ تنسخ رقمَه الضريبيّ. فاته في ١٧ من ٢٨٢، وكلُّ سطرٍ فيها بلا صنف.
   */
  const catalogFor = async (value: ExtractionResult) => {
    if (memory || value.lines.length === 0) return memory?.catalog ?? [];
    const { sellerVatNumber, supplierNameAr, supplierNameEn } = value;
    const late = await recallSupplier(request, { sellerVatNumber, supplierNameAr, supplierNameEn, printedVatNumbers: vatNumbersIn(documentText, request.companyVat) });
    return late?.catalog ?? [];
  };

  const finish = async (chosen: Reading): Promise<ExtractionOutcome> => {
    const evidence = emptyEvidence();
    evidence.promptVersion = PROMPT_VERSION;
    evidence.schemaVersion = SCHEMA_VERSION;
    evidence.provider = "deepseek";
    /* ما بقي متعارضاً يُحفظ بنصّه ويُعرض لمن يراجع — كان يُرمى فتعود القراءة «ناجحة» بلا أثر */
    evidence.unresolvedConflicts = chosen.conflicts.map((c) => c.message);
    evidence.reaskChanged = first && first !== chosen ? changedMoneyFields(first.value, chosen.value) : [];
    evidence.pages =
      input.mode === "TEXT"
        ? { read: input.pagesRead, total: input.pageCount }
        : input.pagesTotal !== null
          ? { read: input.pagesRead, total: input.pagesTotal }
          : null;
    /* الصنفُ المعروف يُكتب باسمه عندنا لا بما بان من حروفه: عليه يقوم تتبّعُ السعر والجرد */
    const value = { ...chosen.value, lines: nameLines(chosen.value.lines, await catalogFor(chosen.value)) };
    return {
      ok: true,
      textSource: input.mode === "TEXT" ? "TEXT" : input.source,
      provider: "deepseek",
      value,
      model: chosen.model,
      usage: { inputTokens, outputTokens, cachedTokens },
      evidence,
    };
  };

  for (let pass = 1; pass <= 3; pass++) {
    /*
      سقفٌ سخيّ عمداً.

      نماذج DeepSeek تُفكّر قبل أن تجيب، و**رموز التفكير تُحسَب من
      `max_tokens` نفسه**. فسقفُ ٨٠٠٠ كان يكفي الجواب ولا يكفي التفكير
      قبله: انقطع مخرَجُ فاتورةٍ من ثلاثة بنود عند الحدّ فرُدَّت القراءة
      كلّها. والانقطاع لا يُرى في الجواب — يُرى في `finish_reason`.
    */
    const response = await callDeepseek({
      task: taskFor(input, withLines), maxTokens: ceiling, json: true, messages: askMessages,
      timeoutMs: ceiling > 8000 ? LONG_TIMEOUT_MS : READ_TIMEOUT_MS,
      ...(loopBroken ? { temperature: 0.4 } : {}),
    });

    if (!response.ok) {
      /*
        الانقطاع وحده يُعاد عليه بسقفٍ أعلى — مرّةً واحدة.

        ولا يُرفَع السقف عالمياً: مستندٌ واحد طويل لا يجعل كلّ فاتورةٍ
        تحتاج ستّةَ عشر ألفاً. ومرّةً واحدة لأنّ الرفع بلا حدّ يُنفق
        على مخرَجٍ لا يكتمل مهما رُفع.
      */
      if (response.truncated && kind && !first) {
        const head = headBeforeLines(response.partialText);
        if (head) {
          const value = readingFrom(kind, head, kindConfidence);
          headOnly = { value, conflicts: [...findConflicts(value, conflictContext), LINES_CUT], model: response.model };
        }
      }
      if (response.truncated && ceiling < 16000 && !first) {
        lastReason = response.reason;
        /* والدائرُ لا ينفعه سقفٌ أعلى — يُكسَر دورانُه بسؤالٍ يسمّيه وبحرارةٍ فوق الصفر */
        if (endsInLoop(response.partialText ?? "")) {
          if (loopBroken) {
            lastKind = failureKindOf(response.kind);
            break;
          }
          loopBroken = true;
          askMessages = question([...evidenceShown.document, ...evidenceShown.context, { type: "text", text: BREAK_LOOP }]);
          continue;
        }
        ceiling = 16000;
        /* إيصالٌ طويل تتداخل مقاطعُه فيدور النموذجُ على بنودٍ يكرّرها حتّى السقف: يُعاد بالصفحة وحدها */
        if (evidenceShown.closeUps.length > 0) askMessages = question([...evidenceShown.document, ...evidenceShown.context]);
        continue;
      }
      /* وفي اليد قراءةٌ سابقة تعارض فيها شيء: تُسلَّم بتعارضها، ولا تُرمى لأنّ إعادةَ السؤال لم تكتمل */
      if (first) return finish(first);
      /* والبنودُ دارت حتّى السقف، ثمّ دارت ثانيةً أو نفد الوقت: الرأسُ اكتمل قبلها فلا يُرمى معها */
      if (headOnly) return finish(headOnly);
      lastReason = response.reason;
      lastKind = failureKindOf(response.kind);
      break;
    }

    inputTokens += response.usage.inputTokens;
    outputTokens += response.usage.outputTokens;
    cachedTokens += response.usage.cachedTokens;

    const parsed = parseJsonLoose(response.text);
    if (!parsed.ok) {
      lastReason = "مخرَج النموذج ليس JSON صالحاً";
      askMessages.push(
        { role: "assistant", content: response.text.slice(0, 400) },
        { role: "user", content: `${lastReason}. أعد الجواب بكائن JSON واحد فقط.` },
      );
      continue;
    }

    const shaped = targetSchema.safeParse(parsed.value);
    if (!shaped.success) {
      const missing = shaped.error.issues.slice(0, 6).map((i) => i.path.join(".")).join("، ");
      lastReason = `مخرَج ناقص: ${missing}`;
      askMessages.push(
        { role: "assistant", content: response.text.slice(0, 400) },
        {
          role: "user",
          content:
            `نقصت حقول أو خالفت أنواعها: ${missing}. ` +
            "أعد الجواب كاملاً بالمخطّط نفسه، واترك ما لم يظهر في المستند فارغاً.",
        },
      );
      continue;
    }

    /*
      ── التحقّق الحسابيّ، وإعادةُ سؤالٍ موجَّهة ──

      §١١: لا يُستدعى نموذجٌ أقوى لكلّ فشل. يُقال للنموذج **ما اختلّ
      بعينه** ويُطلَب منه إعادةُ قراءة تلك الحقول وحدها. وأكثر الاختلال
      خطأُ قراءةٍ في رقم واحد، لا عجزٌ عن الفهم.
    */
    const value = readingFrom(kind, shaped.data as Record<string, unknown>, kindConfidence);
    const reading: Reading = { value, conflicts: findConflicts(value, conflictContext), model: response.model };
    /*
      يُعاد السؤال مرّةً واحدة عن التعارض. وكان الشرط `pass === 2` — فجوابٌ أوّل
      انقطع (فرُفع سقفُه) يجعل أوّلَ جوابٍ سليمٍ «المحاولة الثانية» ويُحرَم الإعادة.
    */
    if (first) return finish(better(first, reading));
    if (reading.conflicts.length === 0 || pass === 3) return finish(reading);

    first = reading;
    askMessages.push(
      { role: "assistant", content: response.text.slice(0, 600) },
      { role: "user", content: describeConflicts(reading.conflicts) },
    );
  }

  /* إعادةُ السؤال عادت بما لا يُقرأ — والقراءةُ الأولى سليمةُ الشكل */
  if (first ?? headOnly) return finish((first ?? headOnly)!);
  return {
    ok: false,
    provider: "deepseek",
    kind: lastKind,
    reason: lastReason || "تعذّر استخراج حقول هذا المستند",
  };
}

export const deepseekExtractionProvider: ExtractionProvider = {
  name: "deepseek",
  isConfigured: isDeepseekConfigured,
  extract: extractWithDeepseek,
};
