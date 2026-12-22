/**
 * إشعارُ الصباح (Web Push) — توقيعُ VAPID بـ`node:crypto` وحده، **وبلا محتوى**.
 *
 * - **خاملٌ بلا مفتاحين:** `pushConfig` يردّ `null` ما لم يوجد `VAPID_PUBLIC_KEY`
 *   و`VAPID_PRIVATE_KEY` صالحين (`npx web-push generate-vapid-keys`) — فلا زرَّ يُعرض
 *   ولا اشتراكَ يُكتب ولا نداء.
 * - **بلا محتوى:** الإشعارُ نداءٌ فارغ، وعاملُ الخدمة يسأل الخادمَ بجلسة صاحبه عن
 *   نصّه (`/api/push/brief`). فلا يمرّ رقمٌ بخوادم جوجل وأبل، ولا يلزم تشفيرُ المحتوى
 *   (RFC 8291) — والتوقيعُ (RFC 8292) وحده يكفي، فلا حزمةَ تُضاف.
 * - **إلى مزوّدي الإشعار المعروفين وحدهم:** العنوانُ يأتي من المتصفّح، والخادمُ يرسل
 *   إليه — فلا يُقبل إلّا مضيفٌ معروف، وإلّا صار الخادمُ يطرق أيَّ عنوانٍ يُعطاه.
 */
import { createECDH, createPrivateKey, sign, type KeyObject } from "node:crypto";
import { ITEM, countNoun } from "@/lib/arabic";

export interface PushConfig {
  publicKey: string;
  key: KeyObject;
  /** `mailto:` أو `https:` — يطلبه مزوّدُ أبل ليعرف من يراسله. */
  subject: string;
}

/** `VAPID_PUBLIC_KEY` · `VAPID_PRIVATE_KEY` · `VAPID_SUBJECT` (اختياريّ) · `VERCEL_PROJECT_PRODUCTION_URL`. */
type PushEnv = Readonly<Record<string, string | undefined>>;

function fromB64url(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}
const b64url = (b: Buffer | Uint8Array | string) => Buffer.from(b).toString("base64url");

/** المفتاحان صالحان أو لا إشعار — مفتاحٌ مقطوعٌ في اللصق يُردّ هنا لا عند أوّل صباح. */
export function pushConfig(env: PushEnv): PushConfig | null {
  const pub = env.VAPID_PUBLIC_KEY?.trim();
  const priv = env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) return null;
  const point = fromB64url(pub);
  const d = fromB64url(priv);
  if (point.length !== 65 || point[0] !== 0x04 || d.length !== 32) return null;
  const subject = env.VAPID_SUBJECT?.trim()
    || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  if (!/^(mailto:|https:\/\/)/.test(subject)) return null;
  try {
    /* السرُّ يشتقّ نقطتَه — وإن لم تطابق المعلنةَ فالزوجان من توليدين مختلفين */
    const derived = createECDH("prime256v1");
    derived.setPrivateKey(d);
    if (!derived.getPublicKey().equals(point)) return null;
    const key = createPrivateKey({
      key: { kty: "EC", crv: "P-256", d: b64url(d), x: b64url(point.subarray(1, 33)), y: b64url(point.subarray(33, 65)) },
      format: "jwk",
    });
    return { publicKey: pub, key, subject };
  } catch {
    /* سرٌّ خارج المنحنى */
    return null;
  }
}

/** مزوّدو الإشعار في المتصفّحات — وما سواهم يُردّ عند الاشتراك. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];

export function isPushEndpoint(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return url.protocol === "https:" && !url.port && !url.username && PUSH_HOSTS.some((h) => h.test(url.hostname));
}

/** رمزُ VAPID (ES256) لمزوّدٍ بعينه — صالحٌ اثنتي عشرة ساعة. */
export function vapidJwt(endpoint: string, config: PushConfig, now: Date): string {
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64url(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
    sub: config.subject,
  }));
  const input = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(input), { key: config.key, dsaEncoding: "ieee-p1363" });
  return `${input}.${b64url(signature)}`;
}

/**
 * وسمُ الإشعار: إحاطةٌ أحدث تحلّ محلّ أقدم لم تصل. **وطولُه من مضاعفات الأربعة**: المعيارُ يقيّد
 * الحروف وحدها، ومن يفكّه base64url يردّ «morning-brief» (ثلاثةَ عشر حرفاً) لأنّه ليس ترميزاً صحيحاً.
 */
export const PUSH_TOPIC = "morningbrief";

/** النداءُ الفارغ — يبقى في المزوّد اثنتي عشرة ساعة. */
export function pushRequest(endpoint: string, config: PushConfig, now: Date): RequestInit {
  return {
    method: "POST",
    headers: {
      TTL: String(12 * 3600),
      Urgency: "normal",
      Topic: PUSH_TOPIC,
      "Content-Length": "0",
      Authorization: `vapid t=${vapidJwt(endpoint, config, now)}, k=${config.publicKey}`,
    },
  };
}

/** ما يعنيه ردُّ المزوّد: وصل · انتهى الاشتراك (يُمحى) · تعذّر (يُعاد غداً). */
export function pushOutcome(status: number): "sent" | "gone" | "failed" {
  if (status >= 200 && status < 300) return "sent";
  if (status === 404 || status === 410) return "gone";
  return "failed";
}

/** سببُ الرفض كما يسمّيه المزوّد: أبل تردّه `{"reason":"BadWebPushTopic"}` — والاسمُ وحده يُقبل. */
export function pushReason(body: string): string | null {
  try {
    const reason: unknown = (JSON.parse(body) as { reason?: unknown } | null)?.reason;
    return typeof reason === "string" && /^[A-Za-z]{3,40}$/.test(reason) ? reason : null;
  } catch {
    return null;
  }
}

/** اشتراكٌ لا يصلح بإعادة الإرسال — يُصلحه صاحبُه من جهازه بإعادة التفعيل. */
const NEEDS_RESUBSCRIBE: ReadonlySet<string> = new Set(["VapidPkHashMismatch", "BadDeviceToken", "Unregistered", "ExpiredToken"]);

export interface PushDelivery {
  outcome: "sent" | "gone" | "failed";
  /** ما يُحفظ مع الاشتراك: الرمزُ والسببُ كما قالهما المزوّد — `null` حين وصل. */
  error: string | null;
}

/**
 * إرسالٌ واحد إلى جهازٍ واحد — لإشعار الصباح ولتنبيه الفريق.
 *
 * كان الردُّ «٤٠٠» يُكتب بلا سببه، ففشل إشعارُ المالك خمسين صباحاً متتالياً ولم يُعرف لماذا. فصار السببُ
 * يُقرأ ويُحفظ، والرفضُ الذي سببُه الصيغة يُعاد مرّةً بالترويسات اللازمة وحدها (`TTL` والتوقيع).
 */
export async function deliverPush(fetchImpl: typeof fetch, endpoint: string, config: PushConfig, now: Date): Promise<PushDelivery> {
  const full = pushRequest(endpoint, config, now);
  const headers = new Headers(full.headers);
  const minimal: RequestInit = { method: "POST", headers: { TTL: headers.get("TTL") ?? "0", "Content-Length": "0", Authorization: headers.get("Authorization") ?? "" } };
  let error: string | null = null;
  for (const init of [full, minimal]) {
    let res: Response;
    try {
      res = await fetchImpl(endpoint, { ...init, signal: AbortSignal.timeout(10_000) });
    } catch (e) {
      return { outcome: "failed", error: e instanceof Error ? e.message.slice(0, 160) : "لا اتصال" };
    }
    const outcome = pushOutcome(res.status);
    if (outcome !== "failed") return { outcome, error: null };
    const reason = pushReason(await res.text().catch(() => ""));
    error = reason ? `${res.status} ${reason}` : String(res.status);
    if (res.status !== 400 || (reason !== null && NEEDS_RESUBSCRIBE.has(reason))) break;
  }
  return { outcome: "failed", error };
}

/** السببُ المحفوظ جملةً يفهمها صاحبُ الجهاز، وما الذي يفعله. */
export function pushFailureText(error: string | null): string {
  const reason = error?.split(" ")[1] ?? "";
  if (reason === "VapidPkHashMismatch") return "تغيّر مفتاح الإشعار في الخادم بعد أن فعّلته على هذا الجهاز. أعد التفعيل ليصلك.";
  if (NEEDS_RESUBSCRIBE.has(reason)) return "اشتراك هذا الجهاز لم يعد صالحاً. أعد التفعيل ليصلك.";
  /* لا رمزَ (انقطاع) أو ٥٠٠ فما فوق: عطلٌ عندهم لا رفض — و«ردّ مزوّد الإشعار 400» صيغةُ ما حُفظ قبل السبب */
  const status = Number(/^(?:ردّ مزوّد الإشعار )?(\d{3})\b/.exec(error ?? "")?.[1] ?? 0);
  if (status < 400 || status >= 500) return "لم تستجب خدمة الإشعارات عند شركة الجوال أو المتصفح. جرّبه بعد قليل.";
  return "رفضت شركة الجوال أو المتصفح تسليم الإشعار. أعد التفعيل ليصلك.";
}

/**
 * نصُّ الإشعار — **بلا مبالغ**: يظهر على شاشة القفل، ويراه من يمسك الجوّال.
 * فيقول ما ينتظر ويدعو إلى «اليوم»؛ والأرقامُ هناك بعد الدخول.
 */
export function pushBriefText(f: {
  knowsNothing: boolean; pending: number; runReady: boolean; tasksDue?: number; attendanceWeek?: { late: number; early: number; absent: number } | null;
  /** فرقُ مبيعات أمس عن معتاد يومها بنقاط الأساس — نسبةٌ بلا مبلغ، فشاشةُ القفل لا تحمل مالاً. */
  salesVsUsualBp?: number | null;
}): { title: string; body: string } {
  const title = "إحاطة الصباح";
  if (f.knowsNothing) return { title, body: "لم يقرأ النظام بعد أي مستند أو كشف. افتح التطبيق لتبدأ." };
  const sales = f.salesVsUsualBp === undefined || f.salesVsUsualBp === null ? null
    : Math.abs(f.salesVsUsualBp) < 300 ? "مبيعات أمس قريبة من معتادها."
    : `مبيعات أمس ${f.salesVsUsualBp > 0 ? "أعلى" : "أقل"} من معتادها بـ${Math.abs(Math.round(f.salesVsUsualBp / 100))}٪.`;
  const parts = [
    sales,
    /* الجملةُ نفسُها التي على «اليوم» */
    f.pending === 0 ? "لا شيء يحتاج قرارك اليوم." : `${countNoun(f.pending, ITEM)} بانتظار قرارك.`,
    f.runReady ? "ودفعة المورّدين جاهزة للتحويل." : null,
    /* بند المهامّ واحدٌ في العدد أعلاه؛ هذا السطرُ يقول كم مهمّةً فيه */
    f.tasksDue ? `وفي قائمة مهامّك ${countNoun(f.tasksDue, { one: "مهمّة", two: "مهمّتان", few: "مهامّ", many: "مهمّةً" })} تنتظر.` : null,
    /* ملخّصُ حضور الأسبوع الماضي — صباحَ الأحد وحده، بلا أسماءٍ ولا مبالغ على شاشة القفل */
    f.attendanceWeek ? attendanceLine(f.attendanceWeek) : null,
  ];
  return { title, body: parts.filter(Boolean).join(" ") };
}

const TIMES = { one: "مرّة", two: "مرّتين", few: "مرّات", many: "مرّة" } as const;

/** «حضور الأسبوع الماضي: تأخير ٣ مرّات، وغياب يوم.» — أو «بلا تأخير ولا غياب». */
export function attendanceLine(w: { late: number; early: number; absent: number }): string {
  const bits = [
    w.late > 0 ? `تأخير ${countNoun(w.late, TIMES)}` : null,
    w.early > 0 ? `انصراف مبكر ${countNoun(w.early, TIMES)}` : null,
    w.absent > 0 ? `غياب ${countNoun(w.absent, { one: "يوم", two: "يومين", few: "أيام", many: "يوماً" })}` : null,
  ].filter(Boolean);
  return bits.length === 0 ? "وحضور الأسبوع الماضي بلا تأخير ولا غياب." : `وحضور الأسبوع الماضي: ${bits.join("، و")}.`;
}
