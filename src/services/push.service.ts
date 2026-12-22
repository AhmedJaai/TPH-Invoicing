/**
 * اشتراكاتُ إشعار الصباح وإرسالُه — خاملٌ كلُّه ما لم يوجد المفتاحان (`pushConfig`).
 *
 * الإشعارُ نداءٌ فارغ إلى مزوّد المتصفّح (`lib/push/web-push.ts`)، وعاملُ الخدمة يسأل
 * `/api/push/brief` بجلسة صاحبه عن نصّه. فلا رقمَ يمرّ بالمزوّد، ومن انتهت جلستُه يرى
 * «افتح التطبيق» لا أرقاماً قديمة.
 */
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { pushSubscriptions, users } from "@/db/schema";
import { can } from "@/lib/permissions";
import { deliverPush, isPushEndpoint, pushConfig, type PushDelivery } from "@/lib/push/web-push";

/** المفتاحُ العامّ للمتصفّح — `null`: الإشعارُ غير مفعّل على الخادم. */
export function pushPublicKey(): string | null {
  return pushConfig(process.env)?.publicKey ?? null;
}

export interface SubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export class PushUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PushUnavailableError";
  }
}

/** جهازٌ يشترك — والعنوانُ نفسُه من حسابٍ آخر (جهازٌ تبدّل صاحبه) ينتقل إليه. */
export async function saveSubscription(userId: string, sub: SubscriptionInput, userAgent: string | null): Promise<void> {
  if (!pushConfig(process.env)) throw new PushUnavailableError("إشعار الصباح غير مفعّل على الخادم بعد.");
  if (!isPushEndpoint(sub.endpoint)) throw new PushUnavailableError("هذا المتصفح يستعمل خدمة إشعارات غير معروفة، فلا يُشترك منه.");
  await db
    .insert(pushSubscriptions)
    .values({ userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, userAgent })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, p256dh: sub.p256dh, auth: sub.auth, userAgent, failures: 0, lastError: null },
    });
}

/** يوقفه صاحبُه — من جهازه، فلا يُمسّ اشتراكُ غيره. */
export async function removeSubscription(userId: string, endpoint: string): Promise<void> {
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

export type MorningPushResult = { enabled: false } | { enabled: true; sent: number; gone: number; failed: number; reasons: string[] };

/**
 * إحاطةُ الصباح إلى كلّ جهازٍ مشترك لمن يرى المبالغ وحسابُه فعّال — مرّةً، من التشغيل
 * اليوميّ (`dailyCronJob`). وما انتهى اشتراكُه (٤٠٤/٤١٠) يُمحى، وما تعذّر يُعدّ ويُعاد غداً.
 */
export async function sendMorningPush(fetchImpl: typeof fetch = fetch, now = new Date()): Promise<MorningPushResult> {
  const config = pushConfig(process.env);
  if (!config) return { enabled: false };

  const rows = await db
    .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, role: users.role })
    .from(pushSubscriptions)
    .innerJoin(users, eq(users.id, pushSubscriptions.userId))
    .where(eq(users.isActive, true));

  let sent = 0, gone = 0, failed = 0;
  const reasons = new Set<string>();
  for (const row of rows) {
    if (!can(row.role, "amounts:view") || !isPushEndpoint(row.endpoint)) continue;
    const result = await deliverPush(fetchImpl, row.endpoint, config, now);
    await recordDelivery(row.id, result, now);
    if (result.outcome === "sent") sent++;
    else if (result.outcome === "gone") gone++;
    else { failed++; reasons.add(result.error ?? "بلا سبب"); }
  }
  return { enabled: true, sent, gone, failed, reasons: [...reasons] };
}

/** ما وصل يصفّر العدّاد، وما انتهى اشتراكُه يُمحى، وما تعذّر يُعدّ بسببه. */
async function recordDelivery(id: string, result: PushDelivery, now: Date): Promise<void> {
  if (result.outcome === "sent") {
    await db.update(pushSubscriptions).set({ lastSentAt: now, failures: 0, lastError: null }).where(eq(pushSubscriptions.id, id));
  } else if (result.outcome === "gone") {
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
  } else {
    await db.update(pushSubscriptions)
      .set({ failures: sql`${pushSubscriptions.failures} + 1`, lastError: result.error })
      .where(eq(pushSubscriptions.id, id));
  }
}

/** حالُ هذا الجهاز كما يعرفها الخادم — `null`: لا يعرفه (انتهى اشتراكُه أو لم يُحفظ). */
export type DeviceStatus = { lastSentAt: Date | null; failures: number; lastError: string | null } | null;

export async function deviceStatus(userId: string, endpoint: string): Promise<DeviceStatus> {
  const [row] = await db
    .select({ lastSentAt: pushSubscriptions.lastSentAt, failures: pushSubscriptions.failures, lastError: pushSubscriptions.lastError })
    .from(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
    .limit(1);
  return row ?? null;
}

/** إشعارُ تجربةٍ إلى جهاز صاحبه وحده — يُعرف به الآن أيصل، لا بعد أيّام. `null`: الخادمُ لا يعرف هذا الجهاز. */
export async function sendTestPush(userId: string, endpoint: string, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<PushDelivery | null> {
  const config = pushConfig(process.env);
  if (!config) throw new PushUnavailableError("إشعار الصباح غير مفعّل على الخادم بعد.");
  const [row] = await db
    .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
    .limit(1);
  if (!row || !isPushEndpoint(row.endpoint)) return null;
  const result = await deliverPush(fetchImpl, row.endpoint, config, now);
  await recordDelivery(row.id, result, now);
  return result;
}

/** بعد كم صباحٍ بلا وصولٍ يُقال في «يحتاج قرارك» — مرّةٌ أو مرّتان عطلُ شبكة. */
const SILENT_AFTER = 3;

/** جوّالُ المالك فعّله ولا يصله — أسوأُ أجهزته حالاً. */
export async function loadSilentPush(): Promise<{ failures: number; lastSentAt: Date | null; lastError: string | null } | null> {
  if (!pushConfig(process.env)) return null;
  const [row] = await db
    .select({ failures: pushSubscriptions.failures, lastSentAt: pushSubscriptions.lastSentAt, lastError: pushSubscriptions.lastError })
    .from(pushSubscriptions)
    .innerJoin(users, eq(users.id, pushSubscriptions.userId))
    .where(and(eq(users.isActive, true), eq(users.role, "OWNER"), gte(pushSubscriptions.failures, SILENT_AFTER)))
    .orderBy(desc(pushSubscriptions.failures))
    .limit(1);
  return row ?? null;
}
