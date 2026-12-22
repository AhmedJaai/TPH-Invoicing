/**
 * إشعارُ الصباح — العاشرةُ بتوقيت الرياض (`schedules` في `vercel.json`): نداءٌ فارغ إلى كلّ
 * جهازٍ مشترك، مرّةً في اليوم. ومعه جديدُ تنبيهات المشتريات لمسؤولها. خاملٌ بلا مفاتيح VAPID. بسرّ `CRON_SECRET` وحده.
 */
import { briefCronJob, cronGuard, cronRefused, runCron } from "@/services/cron.service";
import { loadCronRun } from "@/services/job-state.service";
import { sendMorningPush } from "@/services/push.service";
import { announcePurchaseAlerts } from "@/services/purchase-announce.service";
import { withDeadline } from "@/lib/ai/deadline";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    /* النصُّ نفسُه يسأله الجهازُ بجلسة صاحبه — وهنا نداءٌ بلا رقم */
    await cronGuard(request, "amounts:view");
  } catch (e) {
    const refused = cronRefused(e, "cron/brief");
    if (refused) return refused;
    throw e;
  }
  return runCron("brief", request, () => briefCronJob({
    last: () => loadCronRun("brief"),
    push: () => withDeadline(45_000, () => sendMorningPush()),
    purchases: () => announcePurchaseAlerts(),
    now: () => new Date(),
  }));
}
