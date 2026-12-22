/**
 * اشتراكُ هذا الجهاز في إشعار الصباح، وإيقافُه.
 *
 *   POST { action: "subscribe", subscription: { endpoint, keys: { p256dh, auth } } }
 *   POST { action: "unsubscribe", endpoint }
 *   POST { action: "status", endpoint }   → أيعرف الخادمُ هذا الجهاز، ومتى وصله آخرُ إشعار
 *   POST { action: "test", endpoint }     → إشعارُ تجربةٍ الآن، ونتيجتُه بسببها
 *
 * بصلاحية `amounts:view` — الإحاطةُ لمن يرى «اليوم». وخاملٌ بلا مفاتيح VAPID: يُردّ
 * ٤٠٩ بسببه ولا يُكتب شيء (`saveSubscription`).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { guard, respondTo } from "@/services/guard";
import { deviceStatus, PushUnavailableError, removeSubscription, saveSubscription, sendTestPush } from "@/services/push.service";
import { pushFailureText } from "@/lib/push/web-push";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("subscribe"),
    subscription: z.object({
      endpoint: z.string().url().max(1000),
      keys: z.object({ p256dh: z.string().min(16).max(200), auth: z.string().min(8).max(100) }),
    }),
  }),
  z.object({ action: z.enum(["unsubscribe", "status", "test"]), endpoint: z.string().url().max(1000) }),
]);

export async function POST(request: Request) {
  /* الطلبُ كلُّه لا الحارسُ وحده: خطأُ عملٍ معروف (شهرٌ مقفل، قيدٌ في القاعدة) يُقال بنصّه لا ٥٠٠ */
  try {
    return await handle(request);
  } catch (e) {
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}

async function handle(request: Request) {
  const user = await guard("push", "amounts:view");

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "تعذّرت قراءة طلب الإشعار. حدّث الصفحة وأعد المحاولة." }, { status: 400 });
  const body = parsed.data;

  if (body.action === "unsubscribe") {
    await removeSubscription(user.id, body.endpoint);
    return NextResponse.json({ ok: true, message: "أُوقف إشعار الصباح على هذا الجهاز." });
  }
  if (body.action === "status") {
    const s = await deviceStatus(user.id, body.endpoint);
    return NextResponse.json({ status: s && { lastSentAt: s.lastSentAt, failure: s.failures > 0 ? pushFailureText(s.lastError) : null } });
  }
  try {
    if (body.action === "subscribe") {
      await saveSubscription(
        user.id,
        { endpoint: body.subscription.endpoint, p256dh: body.subscription.keys.p256dh, auth: body.subscription.keys.auth },
        request.headers.get("user-agent")?.slice(0, 300) ?? null,
      );
      return NextResponse.json({ ok: true, message: "فُعّل إشعار الصباح على هذا الجهاز." });
    }
    const r = await sendTestPush(user.id, body.endpoint);
    if (r?.outcome === "sent") return NextResponse.json({ ok: true, message: "أُرسل إشعار التجربة." });
    return NextResponse.json({ error: r?.outcome === "failed" ? pushFailureText(r.error) : "انتهى اشتراك هذا الجهاز. أعد التفعيل ليصلك." }, { status: 409 });
  } catch (e) {
    if (e instanceof PushUnavailableError) return NextResponse.json({ error: e.message }, { status: 409 });
    throw e;
  }
}
