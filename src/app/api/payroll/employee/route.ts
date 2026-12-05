/**
 * الموظّف: إضافتُه وتعديلُه، وراتبُه من شهرٍ يبدأ منه، ورابطُ حضوره.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson } from "@/lib/request-body";
import { Amount, Day, Id, Month, positiveMinor } from "@/lib/payroll/request";
import { failWith, guard } from "@/services/guard";
import {
  deleteEmployee, issueCheckinLink, PayrollRefused, removeRate, revokeCheckinLink, removeDayShift, removeShiftPlan, setInvoiceReceiver, setTracksAttendance, saveEmployee, saveShift, setDayShift, setRate,
} from "@/services/payroll.service";
import { shiftLength, WEEKDAY_LABEL } from "@/lib/payroll/attendance";
import { countNoun, DAY } from "@/lib/arabic";
import { formatDay, todayInRiyadh } from "@/lib/riyadh-time";

export const runtime = "nodejs";

const Clock = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "اكتب الوقت مثل 16:00");
const DaysOff = z.string().regex(/^[0-6]{0,7}$/).default("");
const Grace = z.number().int().min(0).max(120).default(0);
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : null));
const Fields = z.object({
  name: z.string().trim().min(2, "اكتب الاسم").max(120),
  kind: z.enum(["MONTHLY", "PART_TIME"]),
  jobTitle: optionalText(60),
  phone: optionalText(20).refine((v) => v === null || /^\+?[0-9 ]{7,20}$/.test(v), "رقم الجوال أرقام فقط"),
  nationalId: optionalText(20).refine((v) => v === null || /^[0-9]{6,20}$/.test(v), "رقم الهوية أو الإقامة أرقام فقط"),
  bankBeneficiaryId: optionalText(20).refine((v) => v === null || /^[0-9]{4,20}$/.test(v), "رقم المستفيد أرقام فقط"),
  iban: optionalText(34).transform((v) => (v ? v.replace(/\s+/g, "").toUpperCase() : null)).refine((v) => v === null || /^SA[0-9]{22}$/.test(v), "الآيبان يبدأ بـ SA ثم 22 رقماً"),
  hiredOn: Day,
  leftOn: Day.nullable().optional().transform((v) => v ?? null),
  shiftStart: Clock.nullable().optional().transform((v) => v ?? null),
  /** نهايةُ الدوام «HH:MM» — والطولُ يُحسب منها ومن البداية (`shiftLength`). */
  shiftEnd: Clock.nullable().optional(),
  /** الطولُ بالساعات — للنموذج القديم في نافذة النشر. */
  shiftHours: z.string().trim().max(5).optional(),
  lateGraceMinutes: Grace,
  daysOff: DaysOff,
  note: optionalText(300),
});

const Body = z.discriminatedUnion("action", [
  Fields.extend({ action: z.literal("create"), salary: z.string().trim().max(20).optional() }).strict(),
  Fields.extend({ action: z.literal("update"), id: Id }).strict(),
  z.object({ action: z.literal("rate"), id: Id, fromMonth: Month, amount: Amount }).strict(),
  z.object({ action: z.literal("rate-remove"), rateId: Id }).strict(),
  z.object({ action: z.literal("link-issue"), id: Id }).strict(),
  z.object({ action: z.literal("link-revoke"), id: Id }).strict(),
  z.object({ action: z.literal("invoice-receiver"), id: Id, on: z.boolean() }).strict(),
  z.object({ action: z.literal("tracks-attendance"), id: Id, on: z.boolean() }).strict(),
  z.object({ action: z.literal("delete"), id: Id }).strict(),
  /* جدولُ الدوام: من كم إلى كم، والسماح، وأيّامُ الراحة — لموظّفٍ واحد */
  z.object({
    action: z.literal("shift"), id: Id, shiftStart: Clock.nullable(), shiftEnd: Clock.nullable(), lateGraceMinutes: Grace, daysOff: DaysOff,
    /* وقتٌ مخصَّص لأيّامٍ من الأسبوع — يحلّ محلّ ما قبله */
    week: z.array(z.object({ weekday: z.number().int().min(0).max(6), shiftStart: Clock, shiftEnd: Clock }).strict()).max(7).optional(),
    /* يسري من هذا اليوم — بلاه من اليوم */
    fromDay: Day.optional(),
  }).strict(),
  z.object({ action: z.literal("shift-plan-remove"), id: Id, fromDay: Day }).strict(),
  /* يومٌ بعينه: وقتٌ غيرُ المعتاد أو راحة */
  z.object({ action: z.literal("shift-day"), id: Id, day: Day, off: z.boolean(), shiftStart: Clock.nullable().optional(), shiftEnd: Clock.nullable().optional(), note: z.string().trim().max(200).optional() }).strict(),
  z.object({ action: z.literal("shift-day-remove"), id: Id, day: Day }).strict(),
]);

/** «HH:MM» → «HH:MM»: طولُ الدوام بالدقائق، أو رسالةٌ تقول لماذا. بلا بدايةٍ يبقى الطولُ الافتراضيّ. */
function shiftFrom(start: string | null, end: string | null | undefined, hours: string | undefined): { ok: true; minutes: number } | { ok: false; error: string } {
  if (start && end) {
    const minutes = shiftLength(start, end);
    return minutes === null ? { ok: false, error: "نهاية الدوام يجب أن تكون بعد بدايته بساعة على الأقل و16 ساعة على الأكثر." } : { ok: true, minutes };
  }
  const minutes = shiftMinutes(hours);
  return minutes === null ? { ok: false, error: "طول الدوام بالساعات بين 1 و16، مثل 8 أو 7:30" } : { ok: true, minutes };
}

const normDaysOff = (d: string) => [...new Set(d.split(""))].sort().join("");

function shiftMinutes(text: string | undefined): number | null {
  if (!text) return 480;
  const m = /^(\d{1,2})(?::([0-5]\d))?$/.exec(text.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2] ?? 0);
  return minutes >= 60 && minutes <= 960 ? minutes : null;
}

export async function POST(request: Request) {
  try {
    const user = await guard("payroll-employee", "payroll:edit");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const b = read.body;

    if (b.action === "rate") {
      const amount = positiveMinor(b.amount);
      if (!amount.ok) return NextResponse.json({ error: amount.error }, { status: 400 });
      await setRate(b.id, b.fromMonth, amount.minor, user.id);
      return NextResponse.json({ ok: true, message: "حُفظ الراتب، ويسري من الشهر الذي اخترته" });
    }
    if (b.action === "rate-remove") {
      const done = await removeRate(b.rateId, user.id);
      return NextResponse.json({ ok: true, message: done ? "حُذف هذا التغيير، وعاد الراتب السابق" : "حُذف من قبل" });
    }
    if (b.action === "link-issue") {
      const token = await issueCheckinLink(b.id, user.id);
      return NextResponse.json({ ok: true, token, message: "أُنشئ رابط TPH Team. أرسله للموظف، والرابط القديم لم يعد يعمل" });
    }
    if (b.action === "delete") {
      const done = await deleteEmployee(b.id, user.id);
      return NextResponse.json({ ok: true, message: done ? "حُذف الموظف" : "حُذف من قبل" });
    }
    if (b.action === "invoice-receiver") {
      const done = await setInvoiceReceiver(b.id, b.on, user.id);
      return NextResponse.json({ ok: true, message: !done ? "لا تغيير" : b.on ? "تصله كل فاتورة يصوّرها الفريق، ويُنبَّه بها" : "لم تعد تصله الفواتير" });
    }
    if (b.action === "tracks-attendance") {
      const done = await setTracksAttendance(b.id, b.on, user.id);
      return NextResponse.json({ ok: true, message: !done ? "لا تغيير" : b.on ? "صار يظهر في الحضور" : "لم يعد يظهر في الحضور، ولا يُحسب له تأخير" });
    }
    if (b.action === "link-revoke") {
      const done = await revokeCheckinLink(b.id, user.id);
      return NextResponse.json({ ok: true, message: done ? "أُلغي رابط الحضور" : "لا رابط له" });
    }

    if (b.action === "shift") {
      if (Boolean(b.shiftStart) !== Boolean(b.shiftEnd)) return NextResponse.json({ error: b.shiftStart ? "اكتب نهاية الدوام مع بدايته." : "اكتب بداية الدوام مع نهايته." }, { status: 400 });
      const shift = shiftFrom(b.shiftStart, b.shiftEnd, undefined);
      if (!shift.ok) return NextResponse.json({ error: shift.error }, { status: 400 });
      let week: { weekday: number; shiftStart: string; shiftMinutes: number }[] | undefined;
      if (b.week) {
        if (!b.shiftStart) return NextResponse.json({ error: "اكتب الدوام المعتاد أولاً، ثم خصّص الأيام." }, { status: 400 });
        week = [];
        for (const w of b.week) {
          const minutes = shiftLength(w.shiftStart, w.shiftEnd);
          if (minutes === null) return NextResponse.json({ error: `دوام يوم ${WEEKDAY_LABEL[w.weekday]}: النهاية بعد البداية بساعة إلى 16 ساعة.` }, { status: 400 });
          week.push({ weekday: w.weekday, shiftStart: w.shiftStart, shiftMinutes: minutes });
        }
      }
      const today = todayInRiyadh();
      const fromDay = b.fromDay ?? today;
      const saved = await saveShift(b.id, { shiftStart: b.shiftStart, shiftMinutes: shift.minutes, lateGraceMinutes: b.lateGraceMinutes, daysOff: normDaysOff(b.daysOff), week, fromDay }, user.id, today);
      const found = [
        saved.late > 0 ? `تأخير ${countNoun(saved.late, DAY)}` : null,
        saved.early > 0 ? `انصراف مبكر ${countNoun(saved.early, DAY)}` : null,
        saved.recalculated > 0 ? `وأُعيد حساب ${countNoun(saved.recalculated, DAY)} بالدوام الجديد` : null,
      ].filter(Boolean);
      const when = fromDay > today ? `حُفظ الدوام، ويبدأ ${formatDay(fromDay)}. وإلى ذلك اليوم يبقى دوامه الحالي` : fromDay < today ? `حُفظ الدوام من ${formatDay(fromDay)}` : "حُفظ الدوام من اليوم";
      return NextResponse.json({ ok: true, message: found.length > 0 ? `${when}. ومن تسجيلات هذه الفترة: ${found.join("، ")}` : when });
    }
    if (b.action === "shift-plan-remove") {
      const done = await removeShiftPlan(b.id, b.fromDay, user.id);
      return NextResponse.json({ ok: true, message: done ? "أُلغي التغيير القادم، ويبقى دوامه الحالي" : "أُلغي من قبل" });
    }

    if (b.action === "shift-day") {
      let minutes: number | null = null;
      if (!b.off) {
        if (!b.shiftStart || !b.shiftEnd) return NextResponse.json({ error: "اكتب بداية الدوام ونهايته لهذا اليوم، أو اجعله راحة." }, { status: 400 });
        minutes = shiftLength(b.shiftStart, b.shiftEnd);
        if (minutes === null) return NextResponse.json({ error: "النهاية بعد البداية بساعة إلى 16 ساعة." }, { status: 400 });
      }
      await setDayShift(b.id, { day: b.day, off: b.off, shiftStart: b.off ? null : b.shiftStart ?? null, shiftMinutes: minutes, note: b.note || null }, user.id);
      return NextResponse.json({ ok: true, message: b.off ? "صار هذا اليوم راحة له" : "حُفظ دوام هذا اليوم" });
    }
    if (b.action === "shift-day-remove") {
      const done = await removeDayShift(b.id, b.day, user.id);
      return NextResponse.json({ ok: true, message: done ? "عاد اليوم إلى جدوله المعتاد" : "لا تغيير" });
    }

    const shift = shiftFrom(b.shiftStart, b.shiftEnd, b.shiftHours);
    if (!shift.ok) return NextResponse.json({ error: shift.error }, { status: 400 });
    const input = {
      name: b.name, kind: b.kind, jobTitle: b.jobTitle, phone: b.phone, nationalId: b.nationalId,
      bankBeneficiaryId: b.bankBeneficiaryId, iban: b.iban, hiredOn: b.hiredOn, leftOn: b.leftOn,
      shiftStart: b.shiftStart, shiftMinutes: shift.minutes, lateGraceMinutes: b.lateGraceMinutes,
      daysOff: normDaysOff(b.daysOff), note: b.note,
    };
    if (b.action === "create") {
      let rate: number | null = null;
      if (b.salary) {
        const amount = positiveMinor(b.salary);
        if (!amount.ok) return NextResponse.json({ error: amount.error }, { status: 400 });
        rate = amount.minor;
      }
      const id = await saveEmployee(null, input, rate, user.id);
      return NextResponse.json({ ok: true, id, message: `أُضيف ${b.name}` });
    }
    await saveEmployee(b.id, input, null, user.id);
    return NextResponse.json({ ok: true, id: b.id, message: "حُفظت بيانات الموظف" });
  } catch (e) {
    if (e instanceof PayrollRefused) return NextResponse.json({ error: e.message }, { status: 409 });
    return failWith(e, "payroll-employee");
  }
}
