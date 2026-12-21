/**
 * التجارب — ما غيّره صاحبُ المقهى ومتى. الكتابةُ هنا، والقياسُ في `lib/growth/experiment.ts` من
 * طلبات فودكس عند كلّ قراءة: لا أثرَ يُحفظ في الجدول فيشيخ. تُوقَف وتُحسم وتُلغى ولا تُحذف.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { experiments } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { DECISION_LABEL, type Decision, type ExperimentFields } from "@/lib/growth/experiment";
import { scopeLabel } from "@/lib/growth/words";
import { pgErrorCode } from "@/lib/pg-error";
import { todayInRiyadh } from "@/lib/riyadh-time";
import type { Conn } from "./types";

type Row = typeof experiments.$inferSelect;

export interface Experiment extends ExperimentFields {
  id: string;
  decision: Decision | null;
}

const toExperiment = (r: Row): Experiment => ({
  id: r.id, title: r.title, note: r.note, startedOn: r.startedOn, endedOn: r.endedOn,
  weekdays: r.weekdays, hourFrom: r.hourFrom, hourTo: r.hourTo, decision: r.decision,
});

const shape = (e: ExperimentFields) => ({
  العنوان: e.title, ملاحظة: e.note, البداية: e.startedOn, التوقّف: e.endedOn, الوقت: scopeLabel(e),
});

/** جدولٌ لم تُطبَّق هجرتُه (`42P01`) يُقرأ «لا تجارب» — فالرئيسيّةُ والعدّادُ يمرّان به ولا يسقطان. */
export async function listExperiments(conn: Conn = db): Promise<Experiment[]> {
  try {
    const rows = await conn.select().from(experiments).where(isNull(experiments.voidedAt)).orderBy(desc(experiments.startedOn), desc(experiments.createdAt)).limit(40);
    return rows.map(toExperiment);
  } catch (e) {
    if (pgErrorCode(e) === "42P01") return [];
    throw e;
  }
}

/** الاثنتان المتطابقتان عنواناً ويوماً نقرتان لا تجربتان — تُعاد الأولى. */
export async function createExperiment(input: ExperimentFields, actorId: string, conn: Conn = db): Promise<string> {
  return conn.transaction(async (t) => {
    const [twin] = await t.select({ id: experiments.id }).from(experiments)
      .where(and(eq(experiments.title, input.title), eq(experiments.startedOn, input.startedOn), isNull(experiments.voidedAt))).limit(1);
    if (twin) return twin.id;
    const [row] = await t.insert(experiments).values({ ...input, weekdays: [...input.weekdays], createdById: actorId }).returning({ id: experiments.id });
    await recordAudit({ actorId, action: "EXPERIMENT_SAVED", entityType: "experiment", entityId: row.id, after: shape(input) }, t);
    return row.id;
  });
}

export async function updateExperiment(id: string, input: ExperimentFields, actorId: string, conn: Conn = db): Promise<boolean> {
  return conn.transaction(async (t) => {
    const [before] = await t.select().from(experiments).where(eq(experiments.id, id)).for("update");
    if (!before || before.voidedAt) return false;
    await t.update(experiments).set({ ...input, weekdays: [...input.weekdays], updatedAt: new Date() }).where(eq(experiments.id, id));
    await recordAudit({ actorId, action: "EXPERIMENT_SAVED", entityType: "experiment", entityId: id, before: shape(toExperiment(before)), after: shape(input) }, t);
    return true;
  });
}

/** أبقِها أو أوقفها. والإيقافُ يكتب يومَه إن لم يُكتب، فلا يُنسب إليها ما بعدها. و`null` يعيد فتحَها. */
export async function decideExperiment(id: string, decision: Decision | null, actorId: string, today = todayInRiyadh(), conn: Conn = db): Promise<boolean> {
  return conn.transaction(async (t) => {
    const [row] = await t.select().from(experiments).where(eq(experiments.id, id)).for("update");
    if (!row || row.voidedAt) return false;
    if (row.decision === decision) return true;
    const endedOn = decision === "STOP" ? row.endedOn ?? today : row.decision === "STOP" ? null : row.endedOn;
    await t.update(experiments)
      .set({ decision, decidedAt: decision ? new Date() : null, decidedById: decision ? actorId : null, endedOn, updatedAt: new Date() })
      .where(eq(experiments.id, id));
    await recordAudit({
      actorId, action: "EXPERIMENT_DECIDED", entityType: "experiment", entityId: id,
      after: { العنوان: row.title, الحال: decision ? DECISION_LABEL[decision] : "أُعيد فتحها", التوقّف: endedOn },
    }, t);
    return true;
  });
}

/** سُجّلت خطأً — تُخفى ويبقى صفُّها وأثرُها في السجلّ. */
export async function voidExperiment(id: string, actorId: string, conn: Conn = db): Promise<boolean> {
  return conn.transaction(async (t) => {
    const [row] = await t.select().from(experiments).where(eq(experiments.id, id)).for("update");
    if (!row) return false;
    if (row.voidedAt) return true;
    await t.update(experiments).set({ voidedAt: new Date(), updatedAt: new Date() }).where(eq(experiments.id, id));
    await recordAudit({ actorId, action: "EXPERIMENT_DECIDED", entityType: "experiment", entityId: id, after: { العنوان: row.title, الحال: "أُلغيت" } }, t);
    return true;
  });
}
