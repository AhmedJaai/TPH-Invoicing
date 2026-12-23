/**
 * ما يكتبه صاحبُ المقهى في إقرار الضريبة غيرَ الاختيار: مبيعاتُ النقد غير المودَع (`cash`)،
 * وتسجيلُ أنّ الإقرار قُدِّم (`file`)، والتراجعُ عن التسجيل (`void`)، وتصحيحاتُ الفترات
 * السابقة (`correction-*`: إقرارُ المقترح، وما يكتبه بيده، والإلغاءُ بسببه).
 *
 * المتصفّحُ يرسل الفترة وما كُتب بيد؛ وأرقامُ الإقرار تُحسب في الخادم لحظةَ الحفظ
 * (`fileVatReturn`)، ولا يُؤخَذ منه رقمٌ محسوب. والنقدُ يصل نصّاً ويُحوَّل هللاتٍ هنا.
 */
import { z } from "zod";
import { NextResponse } from "next/server";
import { readJson } from "@/lib/request-body";
import { formatRiyalsDisplay, parseRiyals } from "@/lib/money";
import { formatMonth } from "@/lib/riyadh-time";
import { guard, respondTo } from "@/services/guard";
import { fileVatReturn, setVatCashSales, VatChoiceRefused, voidVatFiling } from "@/services/vat-return.service";
import { enterFoodicsCash } from "@/services/vat-cash.service";
import { confirmDriftCorrection, recordManualCorrection, voidCorrection } from "@/services/vat-correction.service";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("cash"),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    /** المبلغُ شاملَ الضريبة نصّاً — `null` أو فارغٌ يمحوه («لم يُكتب») */
    amount: z.string().trim().max(32).nullable(),
  }),
  /* نقدُ فودكس لشهرٍ منقضٍ بضغطة — الشهرُ وحده، والمبلغُ يقرؤه الخادم */
  z.object({
    action: z.literal("cash-foodics"),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  }),
  z.object({
    action: z.literal("file"),
    period: z.string().regex(/^\d{4}-Q[1-4]$/),
    filedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reference: z.string().trim().max(64).nullable(),
    creditDisposition: z.enum(["CARRY", "REFUND"]).nullable(),
  }),
  /* تصحيحُ فرق المدخلات المقترح — المعرّفُ الربعُ المصدر وحده، والمبلغُ يحسبه الخادم */
  z.object({
    action: z.literal("correction-confirm"),
    source: z.string().regex(/^\d{4}-Q[1-4]$/),
  }),
  /* تصحيحٌ يكتبه صاحبُه: المبلغُ شاملَ الضريبة نصّاً، والضريبةُ تُحسب في الخادم */
  z.object({
    action: z.literal("correction-record"),
    source: z.string().regex(/^\d{4}-Q[1-4]$/),
    side: z.enum(["OUTPUT", "INPUT"]),
    decrease: z.boolean(),
    gross: z.string().trim().min(1, "اكتب المبلغ").max(32),
    reason: z.string().trim().min(3, "اكتب سبب التصحيح").max(300),
    basis: z.enum(["FOODICS_CASH", "OTHER"]),
  }),
  z.object({
    action: z.literal("correction-void"),
    id: z.string().min(1).max(64),
    reason: z.string().trim().min(3, "اكتب سبب الإلغاء").max(300),
  }),
  z.object({
    action: z.literal("void"),
    period: z.string().regex(/^\d{4}-Q[1-4]$/),
    reason: z.string().trim().min(3, "اكتب سبب التراجع").max(300),
  }),
]);

export async function POST(request: Request) {
  let user;
  try {
    user = await guard("vat-return", "month:close");
  } catch (e) {
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }

  const read = await readJson(request, Body);
  if (!read.ok) return read.response;
  const body = read.body;

  try {
    if (body.action === "cash") {
      const raw = body.amount ?? "";
      const minor = raw === "" ? null : parseRiyals(raw);
      if (raw !== "" && (minor === null || minor < 0)) {
        return NextResponse.json({ error: "تعذّرت قراءة مبلغ النقد. اكتبه رقماً، مثل 1250.50" }, { status: 400 });
      }
      await setVatCashSales(body.month, minor, user.id);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "cash-foodics") {
      const minor = await enterFoodicsCash(body.month, user.id);
      return NextResponse.json({ ok: true, message: `أُدخل نقد ${formatMonth(body.month)}: ${formatRiyalsDisplay(minor)} ريال` });
    }
    if (body.action === "file") {
      const filing = await fileVatReturn({
        periodKey: body.period, filedOn: body.filedOn, reference: body.reference || null,
        creditDisposition: body.creditDisposition,
      }, user.id);
      return NextResponse.json({ ok: true, filing });
    }
    if (body.action === "correction-confirm") {
      const correction = await confirmDriftCorrection(body.source, user.id);
      return NextResponse.json({ ok: true, correction });
    }
    if (body.action === "correction-record") {
      const minor = parseRiyals(body.gross);
      if (minor === null || minor <= 0) {
        return NextResponse.json({ error: "تعذّرت قراءة المبلغ. اكتبه رقماً موجباً، مثل 18612.53" }, { status: 400 });
      }
      const correction = await recordManualCorrection({
        sourceKey: body.source, side: body.side, grossMinor: minor, decrease: body.decrease, reason: body.reason, basis: body.basis,
      }, user.id);
      return NextResponse.json({ ok: true, correction });
    }
    if (body.action === "correction-void") {
      await voidCorrection(body.id, body.reason, user.id);
      return NextResponse.json({ ok: true });
    }
    await voidVatFiling(body.period, body.reason, user.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof VatChoiceRefused) return NextResponse.json({ error: e.message }, { status: 409 });
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
