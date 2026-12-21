/**
 * تجربةٌ في «النموّ» — تسجيلٌ وتعديلٌ وحسمٌ وإلغاء.
 *
 * لا مالَ يُكتب هنا ولا يُؤخذ رقمٌ من المتصفّح: يُسجَّل ما غُيّر ومتى، والأثرُ يحسبه الخادمُ من طلبات
 * فودكس عند القراءة. وتاريخٌ لم يأتِ يُردّ، فلا تُقاس تجربةٌ لم تبدأ.
 */
import { z } from "zod";
import { NextResponse } from "next/server";
import { readJson } from "@/lib/request-body";
import { guard, respondTo } from "@/services/guard";
import { DECISIONS, experimentProblem, type ExperimentFields } from "@/lib/growth/experiment";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { isRealDay } from "@/lib/tasks";
import { createExperiment, decideExperiment, updateExperiment, voidExperiment } from "@/services/experiment.service";

export const runtime = "nodejs";

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "المعرّف غير صالح");
const Day = z.string().refine(isRealDay, "التاريخ غير صالح");
const Hour = z.number().int().min(0).max(23).nullable();

const Fields = z.object({
  title: z.string().trim().min(2, "اكتب ما الذي غيّرته").max(120),
  note: z.string().max(1000).nullish(),
  startedOn: Day,
  endedOn: Day.nullish(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7),
  hourFrom: Hour,
  hourTo: Hour,
});

const Body = z.discriminatedUnion("action", [
  Fields.extend({ action: z.literal("create") }),
  Fields.extend({ action: z.literal("update"), id: Id }),
  z.object({ action: z.literal("decide"), id: Id, decision: z.enum(DECISIONS).nullable() }),
  z.object({ action: z.literal("void"), id: Id }),
]);

function toInput(f: z.infer<typeof Fields>): ExperimentFields {
  const weekdays = [...new Set(f.weekdays)].sort((a, b) => a - b);
  return {
    title: f.title, note: f.note?.trim() || null, startedOn: f.startedOn, endedOn: f.endedOn || null,
    /* السبعةُ كلُّها هي «كلُّ الأيّام» — صيغةٌ واحدة للمعنى الواحد */
    weekdays: weekdays.length === 7 ? [] : weekdays,
    hourFrom: f.hourFrom, hourTo: f.hourTo,
  };
}

const GONE = "التجربة غير موجودة أو أُلغيت. حدّث الصفحة.";

export async function POST(request: Request) {
  try {
    const user = await guard("experiment", "growth:edit");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const body = read.body;

    if (body.action === "create" || body.action === "update") {
      const input = toInput(body);
      const problem = experimentProblem(input, todayInRiyadh());
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      if (body.action === "create") {
        const id = await createExperiment(input, user.id);
        return NextResponse.json({ ok: true, id, message: `سُجّلت «${input.title}»، وسيقيس النظام أثرها.` });
      }
      if (!(await updateExperiment(body.id, input, user.id))) return NextResponse.json({ error: GONE }, { status: 404 });
      return NextResponse.json({ ok: true, message: "حُفظ التعديل" });
    }

    if (body.action === "decide") {
      if (!(await decideExperiment(body.id, body.decision, user.id))) return NextResponse.json({ error: GONE }, { status: 404 });
      return NextResponse.json({ ok: true, message: body.decision === "KEEP" ? "أُبقيت التجربة" : body.decision === "STOP" ? "أُوقفت التجربة" : "أُعيد فتح التجربة" });
    }

    if (!(await voidExperiment(body.id, user.id))) return NextResponse.json({ error: GONE }, { status: 404 });
    return NextResponse.json({ ok: true, message: "أُلغيت التجربة" });
  } catch (e) {
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
