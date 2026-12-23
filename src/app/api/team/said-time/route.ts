/**
 * وقتٌ نسي الموظّفُ تسجيلَه، يقوله حين يسأله «TPH Team» — بلا جلسة، ورمزُه إذنُه.
 *
 *   POST { token, day, kind: IN|OUT, clock: "HH:MM" } → { ok, message }
 *
 * الخادمُ يعيد اشتقاقَ النقص: لا يُكتب وقتٌ لِما سُجّل، ولا ليومٍ مضى عليه أسبوع (`sayMissing`).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson } from "@/lib/request-body";
import { Day } from "@/lib/payroll/request";
import { clock12, riyadhClock } from "@/lib/payroll/attendance";
import { failWith } from "@/services/guard";
import { consume } from "@/services/rate-limit.service";
import { SaidRefused } from "@/services/attendance-day.service";
import { resolveCheckinToken, sayMissing } from "@/services/payroll.service";

export const runtime = "nodejs";

const Body = z.object({
  token: z.string().trim().min(24).max(64),
  day: Day,
  kind: z.enum(["IN", "OUT"]),
  clock: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "اكتب الوقت"),
}).strict();

export async function POST(request: Request) {
  try {
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const b = read.body;
    const employee = await resolveCheckinToken(b.token);
    if (!employee) return NextResponse.json({ error: "هذا الرابط لم يعد يعمل. اطلب رابطاً جديداً من الإدارة." }, { status: 404 });
    await consume("team-request", employee.id);
    const said = await sayMissing({ employee, day: b.day, kind: b.kind, clock: b.clock });
    const clock = clock12(riyadhClock(said.at));
    return NextResponse.json({ ok: true, message: said.waits ? `حُفظ حضورك ${clock}، ويراجعه المدير` : `حُفظ انصرافك ${clock}` });
  } catch (e) {
    if (e instanceof SaidRefused) return NextResponse.json({ error: e.message }, { status: 409 });
    return failWith(e, "team-said-time");
  }
}
