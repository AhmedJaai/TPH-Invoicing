/**
 * نسبُ دفعات المرافق إلى أشهر استهلاكها (أحمد، ٦ ديسمبر ٢٠٢٦: «الكهرباء بشهر استهلاكها» ثمّ
 * «نعم، نفّذها» على الجدول المعروض عليه).
 *
 * يفتح الأشهرَ المقفلة المعنيّة بسببٍ مكتوب، وينسب كلَّ دفعةٍ إلى شهرها المقترَح (`createDeclaration` —
 * الخدمةُ نفسُها التي يضغطها صاحبُ المقهى)، ثمّ يقفلها بالترتيب كما يقفلها `/api/month-close`:
 * اشتقاقٌ فإقفالٌ فتجميدُ الربح فالختم. ويقول ما تغيّر في قائمة دخل كلّ شهر، ويقابله بالفرق المحسوب.
 *
 * يرفض إن لم تكن الدفعاتُ هي ما عُرض على أحمد: عشرون دفعةً بمجاميع أشهرها. وبلا العلم يقرأ ولا يكتب.
 * والتشغيلُ الثاني لا يجد ما يُنسب فلا يكتب.
 *
 *   قراءةٌ:  npx tsx --env-file=.env scripts/repair-2026-12-06-utility-months.ts
 *   كتابةٌ:  … --i-know-this-is-production
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { monthCloses } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { buildMonthClose } from "@/lib/month-close";
import { gatherMonthFacts } from "@/lib/month-close-facts";
import { formatMonth } from "@/lib/riyadh-time";
import { deriveExpensesFromBank } from "@/services/expense.service";
import { lockMonthForClose } from "@/services/month-guard";
import { sealMonth } from "@/services/month-seal.service";
import { createDeclaration, freezePnl, loadLivePnl, loadPnl, loadUnassignedUtilityBills } from "@/services/profit.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const REASON = "نسبُ دفعات الكهرباء والاتصالات إلى أشهر استهلاكها، بإقرار أحمد (٦ ديسمبر ٢٠٢٦، نفّذه Claude)";

/** ما عُرض على أحمد: مجموعُ الدفعات في شهر استهلاكها المقترَح، بالهللات. */
const SHOWN: Record<string, number> = {
  "2026-05": 175_830, "2026-06": 235_077, "2026-07": 261_305, "2026-08": 243_240, "2026-09": 229_640, "2026-10": 220_774,
};
const SHOWN_COUNT = 20;

const r2 = (minor: number | null | undefined) => (minor == null ? "—" : (minor / 100).toFixed(2));

async function snapshot(month: string, live: boolean) {
  const v = live ? await loadLivePnl(month) : await loadPnl(month);
  const utility = v.pnl.opexByCategory.find((o) => o.category === "UTILITY")?.amountMinor ?? 0;
  return { profit: v.pnl.profitMinor, label: v.pnl.profitLabel, utility, gaps: v.pnl.gaps.map((g) => g.id) };
}

async function closeMonth(month: string) {
  await deriveExpensesFromBank(OWNER);
  const facts = await gatherMonthFacts(month);
  const report = buildMonthClose(facts);
  if (!report.canClose) throw new Error(`تعذّر إقفال ${month}: ${report.blockers.map((b) => b.detail).join(" · ")}`);
  const checklist = {
    بنود: report.items.map((i) => ({ البند: i.label, الحالة: i.state, التفصيل: i.detail })),
    تنبيهات_أُقرَّت: report.warnings.length,
    ملاحظة: `أُعيد الإقفال بعد: ${REASON}`,
  };
  await db.transaction(async (t) => {
    await lockMonthForClose(t, month);
    await t.update(monthCloses).set({ status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() })
      .where(eq(monthCloses.month, month));
    await recordAudit({ actorId: OWNER, action: "MONTH_CLOSED", entityType: "month_close", entityId: month, after: { ...checklist, حقائق: facts } }, t);
  });
  await freezePnl(month, OWNER);
  await sealMonth(month, { actorId: OWNER, origin: "CLOSE" });
  console.log(`  أُقفل ${month} (تنبيهات: ${report.warnings.length})`);
}

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "").host);
  const write = writeAllowed();

  const bills = await loadUnassignedUtilityBills();
  if (bills.length === 0) { console.log("لا دفعةَ تنتظر نسباً — لا شيء يُكتب."); return; }

  const sum = new Map<string, number>();
  for (const b of bills) sum.set(b.suggested, (sum.get(b.suggested) ?? 0) + b.amountMinor);
  for (const b of bills) console.log(`${b.day} · ${r2(b.amountMinor).padStart(9)} · ${b.account.padEnd(32)} ← ${b.suggested}${b.twin ? " (مكرَّرة)" : ""}`);
  console.log("مجاميع الأشهر:", [...sum].sort().map(([m, v]) => `${m} ${r2(v)}`).join(" · "));

  const shown = Object.entries(SHOWN).every(([m, v]) => sum.get(m) === v) && sum.size === Object.keys(SHOWN).length && bills.length === SHOWN_COUNT;
  if (!shown) {
    console.error("\n✕ الدفعاتُ ليست ما عُرض على أحمد (عشرون دفعةً بمجاميع أشهرها) — لا يُكتب شيءٌ بلا نظر.");
    process.exit(1);
  }

  /* الأشهرُ التي ستُلمَس: شهرُ كلّ دفعةٍ وشهرُها المقترَح، والمقفلُ منها يُفتح */
  const touched = [...new Set(bills.flatMap((b) => [b.day.slice(0, 7), b.suggested]))].sort();
  const closed = (await db.select({ month: monthCloses.month }).from(monthCloses).where(eq(monthCloses.status, "CLOSED")))
    .map((r) => r.month).filter((m) => touched.includes(m)).sort();
  console.log("الأشهر المعنيّة:", touched.join(" "), "· المقفل منها:", closed.join(" ") || "لا شيء");

  /* لا يُفتح شهرٌ لا يمكن إقفالُه بعدُ: يُفحص قبل الفتح لا بعده */
  for (const month of closed) {
    const report = buildMonthClose(await gatherMonthFacts(month));
    if (!report.canClose) throw new Error(`${month} لا يُعاد إقفالُه اليوم: ${report.blockers.map((b) => b.detail).join(" · ")}`);
  }

  if (!write) { console.log("\nقراءةٌ وحدها. للكتابة أضف --i-know-this-is-production"); return; }

  const before = new Map<string, Awaited<ReturnType<typeof snapshot>>>();
  const frozenBefore = new Map<string, Awaited<ReturnType<typeof snapshot>>>();
  for (const m of touched) { before.set(m, await snapshot(m, true)); frozenBefore.set(m, await snapshot(m, false)); }

  for (const month of closed) {
    await db.transaction(async (t) => {
      await lockMonthForClose(t, month);
      await t.update(monthCloses).set({ status: "OPEN", closedAt: null, closedById: null }).where(eq(monthCloses.month, month));
      await recordAudit({ actorId: OWNER, action: "MONTH_REOPENED", entityType: "month_close", entityId: month,
        before: { الحالة: "CLOSED" }, after: { الحالة: "OPEN", السبب: REASON } }, t);
    });
    console.log("فُتح", month);
  }

  try {
    /* النسبُ كلُّه معاملةٌ واحدة: إمّا يقع جميعاً أو لا يقع منه شيء */
    await db.transaction(async (t) => {
      for (const b of bills) {
        await createDeclaration({
          kind: "SPREAD", category: "UTILITY", label: `${b.account} — ${formatMonth(b.suggested)}`, amountMinor: 0,
          fromMonth: b.suggested, toMonth: b.suggested, bankTransactionId: b.id, note: REASON,
        }, OWNER, t);
      }
    });
    console.log(`نُسبت ${bills.length} دفعةً`);
  } finally {
    for (const month of closed) await closeMonth(month);
  }

  console.log("\nقائمةُ الدخل: قبل (حيٌّ) ← بعد، والفرقُ مقابل المتوقَّع:");
  let ok = true;
  for (const month of touched) {
    const a = before.get(month)!, b = await snapshot(month, false);
    const cash = a.utility, accrual = b.utility;
    const wantedDelta = -(accrual - cash);
    const gotDelta = (b.profit ?? 0) - (a.profit ?? 0);
    const same = gotDelta === wantedDelta;
    if (!same) ok = false;
    console.log(`  ${month}  مرافق ${r2(cash)} ← ${r2(accrual)} · ربح ${r2(a.profit)} ← ${r2(b.profit)} (فرق ${r2(gotDelta)}، متوقَّع ${r2(wantedDelta)}) ${same ? "✓" : "✗"} · «${b.label}»${b.gaps.length ? ` [${b.gaps.join(",")}]` : ""} · المجمَّد قبلاً ${r2(frozenBefore.get(month)!.profit)}`);
  }
  console.log(ok ? "\nكلُّ فرقٍ يساوي فرقَ المرافق وحده." : "\n✗ فرقٌ لا يفسّره المرافق — راجع قبل أن يُعتمد.");
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
