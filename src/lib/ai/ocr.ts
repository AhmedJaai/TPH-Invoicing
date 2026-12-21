/**
 * القارئُ الثاني: خدمةُ OCR عند المزوّد نفسِه (`/v1/tools/ocr`).
 *
 * نموذجُ الرؤية يفهم الورقة ويخطئ في رقمٍ باهت أو يخلط عموداً بعمود، وقارئُ الحروف لا
 * يفهم شيئاً لكنّه ينقل الأرقامَ وأعمدتها بأمانة. فتُعطى قراءتُه للنموذج مع الصورة: الأرقامُ
 * والأعمدةُ منها، والكلماتُ العربيّة من الصورة. قيس على ١٩٩ فاتورةً مصوَّرة: السطورُ
 * الصحيحة كلُّها من ٩١٫٩٪ إلى ٩٣٫٩٪ به وحده.
 *
 * **عونٌ لا شرط**: لا يرمي، ولا تنتظره القراءةُ فوق مهلته، وتعذُّرُه لا يُسقطها. والملفّ لا
 * يبلغ جهةً جديدة — هو المزوّدُ الذي تُرسَل إليه الصورةُ أصلاً.
 */
import { aiBudgetVerdict, recordAiUsage } from "@/services/ai-usage.service";
import { attemptTimeout, currentDeadline } from "./deadline";
import { deepseekBaseUrl, deepseekKey, OCR_MODEL, OCR_USD_PER_PAGE } from "./models";

export type OcrResult = { ok: true; text: string; pages: number } | { ok: false; reason: string };

/** أقصى ما تنتظره القراءةُ — المعتادُ دون ستّ ثوانٍ */
const OCR_TIMEOUT_MS = 18_000;
/** أطولُ ما يُعطى للنموذج: فاتورةٌ من ستّين بنداً دونه */
const MAX_OCR_CHARS = 14_000;
/** «ضغطٌ لحظيّ» عند المزوّد — تُعاد مرّةً واحدة إن بقي وقت */
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const RETRY_WAIT_MS = 1_200;

interface OcrReply {
  pages?: { text?: string | null }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string } | string | null;
}

/** نصُّ الصفحات بلا علامات المواضع — والجداولُ تبقى HTML بصفوفها وخاناتها. */
export function cleanOcrText(pages: readonly string[]): string {
  return pages
    .map((p) => p
      .replace(/<｜(ref|box)｜>.*?<｜\/\1｜>/g, "")
      .replace(/<\/?u>/g, "")
      .replace(/\n{2,}/g, "\n")
      .trim())
    .filter((p) => p !== "")
    .join("\n--- صفحة ---\n");
}

async function attempt(form: FormData, key: string, timeoutMs: number): Promise<{ result: OcrResult; retry: boolean; reply?: OcrReply }> {
  const response = await fetch(`${deepseekBaseUrl()}/v1/tools/ocr`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await response.text();
  if (!response.ok) {
    console.warn(`[ocr] ردّ ${response.status} — ${body.slice(0, 200)}`);
    return { result: { ok: false, reason: `ردّ المزوّد ${response.status}` }, retry: RETRYABLE.has(response.status) };
  }
  /* يسبق الجوابَ أسطرٌ فارغة تُبقي الاتّصال حيّاً، والخطأُ قد يأتي برمز ٢٠٠ */
  let reply: OcrReply;
  try {
    reply = JSON.parse(body.trim()) as OcrReply;
  } catch {
    return { result: { ok: false, reason: "ردّ المزوّد ليس JSON" }, retry: false };
  }
  if (reply.error || !Array.isArray(reply.pages)) {
    console.warn("[ocr] تعذّرت القراءة:", JSON.stringify(reply.error ?? "بلا صفحات").slice(0, 200));
    return { result: { ok: false, reason: "لم يقرأه قارئ الحروف" }, retry: false };
  }
  const text = cleanOcrText(reply.pages.map((p) => (typeof p.text === "string" ? p.text : "")));
  return {
    result: text === "" ? { ok: false, reason: "لا نصَّ في الصورة" } : { ok: true, text: text.slice(0, MAX_OCR_CHARS), pages: reply.pages.length },
    retry: false,
    reply,
  };
}

export async function ocrDocument(data: Buffer, mimeType: string): Promise<OcrResult> {
  const key = deepseekKey();
  if (!key) return { ok: false, reason: "القارئ غير مهيّأ" };
  const budget = await aiBudgetVerdict();
  if (!budget.allowed) return { ok: false, reason: budget.reason };

  const until = Date.now() + OCR_TIMEOUT_MS;
  let last: OcrResult = { ok: false, reason: "لم يُقرأ" };
  for (let n = 1; n <= 2; n++) {
    const left = attemptTimeout(until - Date.now(), currentDeadline());
    if (left === null || left < 2_000) return last;
    const form = new FormData();
    form.set("purpose", "text_recognition");
    /* الاسمُ عامٌّ عمداً: اسمُ الملفّ عندنا يحمل المورّدَ والمبلغ */
    form.set("file", new Blob([new Uint8Array(data)], { type: mimeType }), mimeType === "application/pdf" ? "document.pdf" : "document.jpg");
    try {
      const { result, retry, reply } = await attempt(form, key, left);
      if (reply) {
        await recordAiUsage({
          task: "OCR", model: OCR_MODEL,
          inputTokens: reply.usage?.input_tokens ?? 0, outputTokens: reply.usage?.output_tokens ?? 0, cachedTokens: 0,
          estimatedCostUsd: (reply.pages?.length ?? 0) * OCR_USD_PER_PAGE,
        });
      }
      last = result;
      if (!retry) return result;
    } catch (e) {
      last = { ok: false, reason: e instanceof Error && e.name === "TimeoutError" ? "لم يردّ قارئ الحروف في وقته" : "تعذّر الوصول إلى قارئ الحروف" };
      if (e instanceof Error && e.name === "TimeoutError") return last;
    }
    await new Promise((r) => setTimeout(r, RETRY_WAIT_MS));
  }
  return last;
}
