/**
 * التشغيلُ المجدول لمزامنة فودكس — كلَّ ساعة (`schedules` في `vercel.json`).
 *
 * بسرّ `CRON_SECRET` وحده (`cronGuard`) وباسم المالك، وبالعقد نفسه الذي يأخذه «زامن الآن»:
 * إن كانت مزامنةٌ تجري ردّ هذا `200` بلا عمل. وجولاتٌ متتالية حتى يكتمل ما تغيّر أو يضيق العمر.
 */
import { cronGuard, cronRefused, defaultFoodicsDeps, foodicsCronJob, runCron } from "@/services/cron.service";
import { withDeadline } from "@/lib/ai/deadline";
import { checkAbsences } from "@/services/absence.service";
import { checkCountJumps } from "@/services/daily-checks.service";
import { runLeasedFoodicsSync } from "@/services/foodics-sync.service";

export const runtime = "nodejs";
export const maxDuration = 300;

/** ما يتغيّر مع كلّ مزامنة: عدٌّ صُحّح في فودكس، وصنفٌ غاب عن البيع أو عاد — ولا يُسقط أحدُهما الآخر. */
const afterSync = () => Promise.allSettled([
  withDeadline(45_000, () => checkCountJumps()),
  withDeadline(45_000, () => checkAbsences()),
]);

export async function POST(request: Request) {
  let actor;
  try {
    /* الصلاحيّةُ نفسُها التي يحرس بها `/api/foodics-sync` */
    actor = await cronGuard(request, "inventory:count");
  } catch (e) {
    const refused = cronRefused(e, "cron/foodics");
    if (refused) return refused;
    throw e;
  }
  return runCron("foodics", request, () => foodicsCronJob(actor, defaultFoodicsDeps((o) => runLeasedFoodicsSync(o), afterSync)));
}
