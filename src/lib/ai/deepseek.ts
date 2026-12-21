/**
 * نداء DeepSeek — الطبقة الدنيا، ولا منطق عمل فيها.
 *
 * واجهةٌ متوافقة مع OpenAI، فلا تُضاف حزمة: `fetch` يكفي. وهذا مقصود —
 * الحزمة تُضيف سطح هجومٍ وتحديثاتٍ وحجماً في حزمة النشر، مقابل ما
 * نكتبه هنا في مئة سطر ونفهمه كلّه.
 *
 * ── لماذا الفشل مصنَّف ولا يُرمى نصّاً ──
 *
 * «تعذّر الاتصال» تُقال حين لا يصل الطلب، لا حين يردّ الخادم بخطأ —
 * وإلّا أُرسل صاحب العمل يفحص شبكةً سليمة. فيُفصَل هنا:
 *
 *   NOT_CONFIGURED  — لا مفتاح. خبرٌ يُصلَح في دقيقة.
 *   NO_BALANCE      — المفتاح صحيح والرصيد صفر. وقد وقعت فعلاً.
 *   AI_UNAVAILABLE  — الخادم لم يردّ، أو ردّ بعطبٍ عنده.
 *   INVALID_RESPONSE— ردّ بما لا يُقرأ. عطبٌ في المخرَج لا في الشبكة.
 *
 * والفرق ليس تجميلاً: الثلاثة الأخيرة تُوقف المستند إلى مراجعةٍ بشرية،
 * والأوّل يُصلحه أحمد بنفسه ولا ينتظر أحداً.
 */
import { attemptTimeout, currentDeadline } from "./deadline";
import {
  deepseekBaseUrl,
  deepseekKey,
  estimateCostUsd,
  modelFor,
  type AiTask,
} from "./models";
import { aiBudgetVerdict, recordAiUsage } from "@/services/ai-usage.service";
import { createRedactor } from "./redact";
import { parseBalanceReply, type AiBalance } from "./balance";

export type DeepseekFailureKind =
  | "NOT_CONFIGURED"
  | "NO_BALANCE"
  | "AI_UNAVAILABLE"
  | "INVALID_RESPONSE";

export interface DeepseekUsage {
  inputTokens: number;
  outputTokens: number;
  /** رموز التفكير — يفصلها المزوّد، وهي محسوبة في الكلفة. */
  reasoningTokens: number;
  /** ما قُرئ من الخزين — يخفض الكلفة فعلاً، فيُسجَّل. */
  cachedTokens: number;
}

export interface DeepseekSuccess {
  ok: true;
  text: string;
  /** ما طلبه من أدوات — فارغٌ لجوابٍ نهائيّ. */
  toolCalls: DeepseekToolCall[];
  reasoning: string;
  model: string;
  task: AiTask;
  durationMs: number;
  usage: DeepseekUsage;
  estimatedCostUsd: number;
  attempts: number;
}

export interface DeepseekFailure {
  ok: false;
  kind: DeepseekFailureKind;
  /**
   * انقطع المخرَج عند السقف.
   *
   * يُميَّز عن سائر `INVALID_RESPONSE` لأنّ علاجه مختلف: هذا يُعاد عليه
   * **بسقفٍ أعلى** وقد ينجح، وذاك مخرَجٌ فاسد لا يُصلحه التكرار. وكان
   * الاثنان يخرجان بالوصف نفسه، فلا يستطيع المستدعي أن يفرّق.
   */
  truncated?: boolean;
  /** ما وصل قبل الانقطاع — مبتورٌ لا يُقرأ كما هو؛ يؤخَذ منه ما اكتمل وحده */
  partialText?: string;
  reason: string;
  model: string;
  task: AiTask;
  durationMs: number;
  attempts: number;
  status?: number;
}

export type DeepseekResult = DeepseekSuccess | DeepseekFailure;

/** جزءٌ من رسالة: نصّ أو صورة. */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } };

export interface DeepseekToolCall {
  id: string;
  name: string;
  /** نصُّ JSON كما كتبه النموذج — يُفحَص بـzod عند المستدعي. */
  arguments: string;
}

export interface DeepseekMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ContentPart[];
  /** للمساعد: أدواتٌ طلبها في هذه الخطوة — تُعاد كما هي في المحادثة. */
  toolCalls?: DeepseekToolCall[];
  /** تفكيرُه في خطوة الأداة — المزوّدُ يطلبه معها في وضع التفكير. */
  reasoning?: string;
  /** للأداة: أيّ طلبٍ تجيب. */
  toolCallId?: string;
}

/** أداةٌ يناديها النموذج — بلا مخطّطٍ صارم (المزوّد لا يقبله)، فالمعاملاتُ تُفحَص بعد. */
export interface DeepseekTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface DeepseekCall {
  task: AiTask;
  messages: DeepseekMessage[];
  maxTokens: number;
  /** يُطلَب JSON. والمخطّط الصارم غير متاح عند هذا المزوّد، فيُوصَف في الموجِّه ويُتحقَّق بعدُ. */
  json?: boolean;
  /** سقفُ انتظارٍ لكلّ محاولة. المزوّد قد يصمت، والصمت أسوأ من الخطأ. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** موعدٌ لا يُتجاوَز (ms منذ epoch) — وإن غاب يُقرأ من `withDeadline` في المسار. */
  deadlineAt?: number;
  /**
   * أيفكّر النموذج قبل أن يجيب؟
   *
   * وبلا تصريحٍ يُقرَّر بالمهمّة، وهو الصواب في أكثر المواضع — انظر
   * `thinkingFor`.
   */
  thinking?: boolean;
  /** أدواتٌ يطلبها النموذج بدل الجواب — الجوابُ حينها `toolCalls` ونصٌّ قد يكون فارغاً. */
  tools?: DeepseekTool[];
  /** الافتراضيّ صفر (قراءةٌ لا إبداع)؛ والمشورةُ تحتمل أكثر. */
  temperature?: number;
}

/**
 * التفكير يتبع المهمّة.
 *
 * ── ولماذا يُطفَأ في القراءة ──
 *
 * قراءةُ الفاتورة **نقلٌ لا استدلال**: يُنسَخ ما هو مطبوع. والتعليمات
 * تقول ذلك صراحةً — «انسخ الأرقام كما هي حرفياً، لا تحسب ولا تصحّح ولا
 * تستنتج مبلغاً غائباً». فالتفكير فيها لا يضيف صواباً، وقد يُنقصه:
 * نموذجٌ يُطيل النظر في رقمٍ مطبوع قد يُقنع نفسه بغيره.
 *
 * وكلفتُه قيست: فاتورةٌ من ٢٨٢ كلمة استغرقت ١١١ ثانية ثمّ **انقطع
 * مخرَجُها عند ١٦٠٠٠ رمز** — لأنّ رموز التفكير تُحسَب من السقف نفسه.
 * أي أنّ التفكير لم يُبطئ القراءة فحسب، بل منعها.
 *
 * ── ويُشعَل في التحكيم ──
 *
 * الترجيح بين مرشّحين استدلالٌ فعلاً: أيّ فاتورةٍ تفسّر هذه الحوالة،
 * وهل يفسّرها مجموعُ اثنتين. وهناك يُدفَع ثمنُ التفكير عن حقّ.
 */
export function thinkingFor(task: AiTask): boolean {
  return task === "REASONING";
}

/**
 * ما يستحقّ إعادة المحاولة.
 *
 * ٤٢٩ ضغطٌ لحظيّ، والخمسمئة عطبٌ عند المزوّد — كلاهما يزول. وما عداها
 * لا يزول بالتكرار: ٤٠٠ طلبٌ خاطئ، و٤٠١ مفتاحٌ باطل، و**٤٠٢ رصيدٌ
 * نفد** — وإعادة المحاولة عليها تُضيّع الوقت وتُخفي السبب.
 */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;
const DEFAULT_TIMEOUT_MS = 90_000;

function retryBaseMs(): number {
  const raw = Number(process.env.DEEPSEEK_RETRY_BASE_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 800;
}

const wait = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

interface RawResponse {
  choices?: {
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason?: string;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
    prompt_cache_hit_tokens?: number;
  };
  error?: { message?: string };
}

/**
 * ينادي المزوّد ويردّ نتيجةً مصنَّفة.
 *
 * ولا يرمي أبداً: كلّ عطبٍ يعود قيمةً. لأنّ المستدعي مسارٌ ماليّ، ورميُ
 * استثناءٍ فيه يعني إمّا `try` في كل موضع أو سقوطَ الطلب كلّه — وكلاهما
 * يُنتج حالاً لا يعرف أحدٌ فيها أوقع المال أم لا.
 */
export async function callDeepseek(call: DeepseekCall): Promise<DeepseekResult> {
  const model = modelFor(call.task);
  const started = Date.now();
  const key = deepseekKey();

  if (!key) {
    return {
      ok: false,
      kind: "NOT_CONFIGURED",
      reason: "مفتاح DEEPSEEK_API_KEY غير مضبوط",
      model,
      task: call.task,
      durationMs: 0,
      attempts: 0,
    };
  }

  /* السقفُ اليوميّ إن ضبطه صاحبُ النظام (`AI_DAILY_BUDGET_USD`) — وبلا ضبطٍ لا يُسأل شيء */
  const budget = await aiBudgetVerdict();
  if (!budget.allowed) {
    return {
      ok: false, kind: "AI_UNAVAILABLE", reason: budget.reason,
      model, task: call.task, durationMs: 0, attempts: 0,
    };
  }

  const thinking = call.thinking ?? thinkingFor(call.task);

  /* الآيبانُ والجوّال لا يغادران: رموزٌ ثابتة داخل النداء تُعاد في الجواب (`redact.ts`) */
  const redactor = createRedactor();

  const body = JSON.stringify({
    model,
    temperature: call.temperature ?? 0,
    max_tokens: call.maxTokens,
    ...(call.json ? { response_format: { type: "json_object" } } : {}),
    ...(thinking ? {} : { thinking: { type: "disabled" } }),
    ...(call.tools && call.tools.length > 0
      ? { tools: call.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) }
      : {}),
    messages: call.messages.map((m) => ({
      role: m.role,
      content: typeof m.content === "string"
        ? redactor.redact(m.content)
        : m.content.map((part) => (part.type === "text" ? { ...part, text: redactor.redact(part.text) } : part)),
      ...(m.toolCalls && m.toolCalls.length > 0
        ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })) }
        : {}),
      ...(m.reasoning ? { reasoning_content: m.reasoning } : {}),
      ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
    })),
  });

  let lastReason = "";
  let lastStatus: number | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    /*
      إشارةُ المستدعي التي انقضت لا تُطلق حدثها ثانيةً — فكانت المحاولة
      التالية تعيش مهلتها كاملة: تحليلُ مورّدٍ بمهلة ٤٨ ثانية عاش ١٤٤ ثانية
      (ثلاث محاولات) والمسار يُقتَل عند ٦٠. فالإشارة تُفحَص قبل كلّ محاولة.
    */
    if (call.signal?.aborted) {
      return {
        ok: false, kind: "AI_UNAVAILABLE",
        reason: lastReason || "أُلغي النداء قبل أن يكتمل",
        model, task: call.task, durationMs: Date.now() - started, attempts: attempt - 1,
        ...(lastStatus !== undefined ? { status: lastStatus } : {}),
      };
    }
    /*
      مهلةٌ لكلّ محاولة على حدة.

      ووصلُ إشارة المستدعي بإشارتنا مقصود: إن ألغى الطلبَ من فوقنا
      وجب أن ينقطع النداء، وإلّا بقي معلَّقاً يستهلك اتصالاً بعد أن
      انصرف صاحبه.
    */
    const budget = attemptTimeout(call.timeoutMs ?? DEFAULT_TIMEOUT_MS, call.deadlineAt ?? currentDeadline());
    if (budget === null) {
      return {
        ok: false, kind: "AI_UNAVAILABLE",
        reason: lastReason
          ? `${lastReason} — ولم يبقَ من عمر الطلب ما يكفي لمحاولةٍ أخرى`
          : "لم يبقَ من عمر الطلب ما يكفي لنداء القارئ — أُوقف بمهلةٍ معلَنة، أعد المحاولة",
        model, task: call.task, durationMs: Date.now() - started, attempts: attempt - 1,
        ...(lastStatus !== undefined ? { status: lastStatus } : {}),
      };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    const onAbort = () => controller.abort();
    call.signal?.addEventListener("abort", onAbort);
    if (call.signal?.aborted) controller.abort();

    let response: Response;
    try {
      response = await fetch(`${deepseekBaseUrl()}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body,
        signal: controller.signal,
      });
    } catch (e) {
      lastReason =
        (e as Error).name === "AbortError"
          ? `تجاوز النداء المهلة (${Math.round(budget / 1000)} ثانية)`
          : "تعذّر الوصول إلى المزوّد";
      if ((e as Error).name !== "AbortError") console.error(`[deepseek] ${call.task}: تعذّر الوصول —`, (e as Error).message);
      if (attempt < MAX_ATTEMPTS) {
        await wait(retryBaseMs() * 2 ** (attempt - 1));
        continue;
      }
      return {
        ok: false, kind: "AI_UNAVAILABLE", reason: lastReason,
        model, task: call.task, durationMs: Date.now() - started, attempts: attempt,
      };
    } finally {
      clearTimeout(timer);
      call.signal?.removeEventListener("abort", onAbort);
    }

    if (!response.ok) {
      lastStatus = response.status;
      const text = await response.text().catch(() => "");

      if (response.status === 402) {
        return {
          ok: false, kind: "NO_BALANCE",
          reason: "رصيد حساب DeepSeek نفد — يُشحَن الحساب ثمّ تُعاد المحاولة",
          model, task: call.task, durationMs: Date.now() - started, attempts: attempt,
          status: 402,
        };
      }
      if (response.status === 401) {
        return {
          ok: false, kind: "NOT_CONFIGURED", reason: "مفتاح DeepSeek غير صالح",
          model, task: call.task, durationMs: Date.now() - started, attempts: attempt,
          status: 401,
        };
      }
      if (response.status === 404) {
        return {
          ok: false, kind: "AI_UNAVAILABLE",
          reason: `النموذج ${model} غير متاح لهذا المفتاح`,
          model, task: call.task, durationMs: Date.now() - started, attempts: attempt,
          status: 404,
        };
      }

      /*
        جسمُ ردّ المزوّد لسجلّ الخادم لا للشاشة: قد يحمل معرّفَ الحساب أو الطلب عنده،
        وكان أوّلُ ١٦٠ حرفاً منه يبلغ المستخدمَ في رسالة الخطأ. فيُقال له الرمزُ ومعناه.
      */
      console.error(`[deepseek] ${call.task}: ردّ ${response.status} — ${text.slice(0, 400)}`);
      lastReason = `المزوّد ردّ ${response.status}${
        response.status === 429 ? " (حدّ الطلبات عنده)" : response.status >= 500 ? " (عطبٌ عنده)" : ""
      }`;
      if (RETRYABLE_STATUS.has(response.status) && attempt < MAX_ATTEMPTS) {
        await wait(retryBaseMs() * 2 ** (attempt - 1));
        continue;
      }
      return {
        ok: false, kind: "AI_UNAVAILABLE", reason: lastReason,
        model, task: call.task, durationMs: Date.now() - started, attempts: attempt,
        status: response.status,
      };
    }

    let payload: RawResponse;
    try {
      payload = (await response.json()) as RawResponse;
    } catch {
      return {
        ok: false, kind: "INVALID_RESPONSE", reason: "ردّ المزوّد ليس JSON",
        model, task: call.task, durationMs: Date.now() - started, attempts: attempt,
      };
    }

    const choice = payload.choices?.[0];
    const text = choice?.message?.content?.trim() ?? "";
    const toolCalls: DeepseekToolCall[] = (choice?.message?.tool_calls ?? []).flatMap((c) =>
      c.id && c.function?.name ? [{ id: c.id, name: c.function.name, arguments: redactor.restore(c.function.arguments ?? "{}") }] : []);

    /*
      الانقطاع عند السقف ليس نجاحاً ناقصاً — هو فشل.

      المخرَج المقطوع JSON غير مكتمل، وقبولُه يعني حقولاً تُقرأ نصفها.
      وفي مستندٍ ماليّ نصفُ الرقم أسوأ من لا رقم.
    */
    if (choice?.finish_reason === "length") {
      return {
        ok: false, kind: "INVALID_RESPONSE",
        reason: "انقطع المخرَج عند سقف الرموز قبل أن يكتمل",
        truncated: true, partialText: text,
        model, task: call.task, durationMs: Date.now() - started, attempts: attempt,
      };
    }
    if (!text && toolCalls.length === 0) {
      return {
        ok: false, kind: "INVALID_RESPONSE", reason: "لم يُرجع المزوّد محتوى",
        model, task: call.task, durationMs: Date.now() - started, attempts: attempt,
      };
    }

    const usage: DeepseekUsage = {
      inputTokens: payload.usage?.prompt_tokens ?? 0,
      outputTokens: payload.usage?.completion_tokens ?? 0,
      reasoningTokens: payload.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
      cachedTokens: payload.usage?.prompt_cache_hit_tokens ?? 0,
    };

    const estimatedCostUsd = estimateCostUsd(call.task, usage);
    /* كلُّ نداءٍ نجح يُقيَّد في الدفتر — ولا يُسقط القراءةَ إن تعذّر القيد */
    await recordAiUsage({
      task: call.task, model,
      inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cachedTokens: usage.cachedTokens ?? 0,
      estimatedCostUsd,
    });

    return {
      ok: true,
      text: redactor.restore(text),
      toolCalls,
      reasoning: choice?.message?.reasoning_content ?? "",
      model,
      task: call.task,
      durationMs: Date.now() - started,
      usage,
      estimatedCostUsd,
      attempts: attempt,
    };
  }

  return {
    ok: false, kind: "AI_UNAVAILABLE", reason: lastReason || "نفدت المحاولات",
    model, task: call.task, durationMs: Date.now() - started, attempts: MAX_ATTEMPTS,
    status: lastStatus,
  };
}

/**
 * يقشّر سياج الشيفرة ثمّ يحلّل.
 *
 * `json_object` يعد بـJSON ولا يضمن خلوّه من ```json — والوعد الذي لا
 * يُفرَض يُتحقَّق منه.
 */
export function parseJsonLoose(text: string): { ok: true; value: unknown } | { ok: false } {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  try {
    return { ok: true, value: JSON.parse(cleaned) };
  } catch {
    /*
      محاولةٌ أخيرة: يلتقط أوّل كائنٍ متوازن الأقواس.

      بعض المخرَجات تسبقها جملةٌ تفسيرية رغم الطلب. وهذا ليس تساهلاً
      في الصحّة — ما يُلتقَط يمرّ على zod بعدُ كأيّ مخرَجٍ آخر.
    */
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return { ok: true, value: JSON.parse(cleaned.slice(start, end + 1)) };
      } catch {
        return { ok: false };
      }
    }
    return { ok: false };
  }
}

/**
 * يشتغل على دفعةٍ بتزامنٍ محدود.
 *
 * و`Promise.all` على مئة مستند يفتح مئة اتصال، فيردّ المزوّد ٤٢٩ على
 * أكثرها — فيبدو العطب «حدّ طلبات» وهو في الحقيقة سوء إدارةٍ عندنا.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  });

  await Promise.all(workers);
  return results;
}

/**
 * رصيدُ الحساب عند المزوّد (`GET /user/balance`) — بالمفتاح نفسه، وتحت موعد المسار
 * (`withDeadline`). لا يرمي: ما تعذّر «غير معروف» بسببه، لا صفر.
 */
export async function fetchDeepseekBalance(): Promise<AiBalance> {
  const key = deepseekKey();
  if (!key) return { known: false, reason: "مفتاح DEEPSEEK_API_KEY غير مضبوط" };
  const timeout = attemptTimeout(8_000, currentDeadline());
  if (timeout === null) return { known: false, reason: "لم يبقَ من وقت الطلب ما يكفي لسؤال المزوّد" };
  try {
    const res = await fetch(`${deepseekBaseUrl()}/user/balance`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) return { known: false, reason: `ردّ المزوّد ${res.status}` };
    let data: unknown = null;
    try { data = JSON.parse(await res.text()); } catch { return { known: false, reason: "ردّ المزوّد بما لا يُقرأ" }; }
    return parseBalanceReply(data);
  } catch (e) {
    return { known: false, reason: e instanceof Error && e.name === "TimeoutError" ? "لم يردّ المزوّد في وقته" : "تعذّر الاتصال بالمزوّد" };
  }
}
