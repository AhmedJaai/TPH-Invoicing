/**
 * تصحيحاتُ المراجعة البصريّة (`docs/research/2026-12-reading-audit.md`)، بإقرار أحمد
 * «Apply all» (٥ ديسمبر ٢٠٢٦) على القائمة المعروضة عليه.
 *
 * يفتح الأشهرَ المقفلة المعنيّة بسببٍ مكتوب، ويصحّح، ثمّ يقفلها بالترتيب كما يقفلها مسارُ
 * `/api/month-close`، ويقول ما تغيّر في قائمة دخل كلّ شهر. رأسُ الفاتورة بخدمة التطبيق
 * (`correctInvoice`)، والبنودُ تُكتب هنا لأنّ خدمتَها لا تحذف بنداً ولا تقبل مبلغاً سالباً —
 * وكلُّ سطرٍ في سجلّ التدقيق بحاله قبلُ وبعدُ. التشغيلُ الثاني لا يغيّر شيئاً.
 *
 *   قراءةٌ:  tsx --env-file=.env scripts/repair-2026-12-05-invoice-audit.ts
 *   كتابةٌ:  … --i-know-this-is-production
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { invoiceLines, invoices, monthCloses, paymentAllocations } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { buildMonthClose } from "@/lib/month-close";
import { gatherMonthFacts } from "@/lib/month-close-facts";
import { netInsideGross } from "@/lib/vat";
import { deriveExpensesFromBank } from "@/services/expense.service";
import { correctInvoice, type InvoiceCorrection } from "@/services/invoice-correction.service";
import { lockMonthForClose } from "@/services/month-guard";
import { sealMonth } from "@/services/month-seal.service";
import { refreshPaymentStatus } from "@/services/payment.service";
import { buildSupplierProducts } from "@/services/product.service";
import { freezePnl, loadPnl } from "@/services/profit.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const REASON = "تصحيح أخطاء قراءة ظهرت في المراجعة البصريّة للفواتير (٥ ديسمبر ٢٠٢٦)، بإقرار أحمد";

/** الفاتورةُ برقمها **أو** رقمِها بعد التصحيح، وبتاريخها — فلا تلتبس أرقامُ الحشو. */
type Ref = { nums: string[]; dates: string[] };
const HEADERS: (Ref & { set: Omit<InvoiceCorrection, "invoiceId"> })[] = [
  { nums: ["1111"], dates: ["2026-11-14"], set: { vatMinor: 2140, subtotalMinor: 14270, totalMinor: 16410 } },
  { nums: ["V405523"], dates: ["2026-08-19"], set: { totalMinor: 67800 } },
  { nums: ["INV-2026-00016"], dates: ["2026-06-13", "2026-06-18"], set: { invoiceDate: "2026-06-18" } },
  { nums: ["1", "WCL017316"], dates: ["2026-05-12"], set: { invoiceNumber: "WCL017316" } },
  { nums: ["10bottles", "TPH-20260523"], dates: ["2026-05-23"], set: { invoiceNumber: "TPH-20260523" } },
];

/** بندٌ يُعرف بمجموعه القديم (وكمّيّتِه حين يتكرّر المجموع). `drop` يحذفه. */
type Edit = { was: number; wasQty?: number | null; total?: number; qty?: number | null; desc?: string; drop?: true };
const LINES: (Ref & { edits: Edit[]; done: number })[] = [
  { nums: ["1", "WCL017316"], dates: ["2026-05-12"], done: 47302, edits: [
    { was: 2800, total: 2435 }, { was: 2100, total: 1826 }, { was: 4500, total: 3913 },
    { was: 1200, total: 1043 }, { was: 1200, total: 1043 }, { was: 3000, wasQty: 2, total: 2609 },
    { was: 13400, total: 11652 }, { was: 8500, total: 7391 }, { was: 3400, total: 2956 },
  ] },
  { nums: ["WJDSA092297"], dates: ["2026-07-07"], done: 69739, edits: [
    { was: 19500, total: 16957 }, { was: 3600, total: 3130 }, { was: 18000, total: 15652 },
  ] },
  { nums: ["WJDSA094327"], dates: ["2026-07-21"], done: 89132, edits: [{ was: 33000, total: 28696 }, { was: 33000, total: 28696 }] },
  { nums: ["V405669"], dates: ["2026-09-08"], done: 55540, edits: [
    { was: 33120, total: 28800 }, { was: 20700, total: 18000 }, { was: 4173, total: 4174 },
  ] },
  { nums: ["3473"], dates: ["2026-10-27"], done: 90400, edits: [{ was: 17250, total: 15000 }, { was: 19550, total: 17000 }] },
  { nums: ["INV/2026/025705"], dates: ["2026-10-15"], done: 178435, edits: [
    { was: 216000, total: 187826 }, { was: 10800, total: -9391 },
  ] },
  { nums: ["80595"], dates: ["2026-10-25"], done: 13851, edits: [{ was: 1539, total: 13851 }] },
  { nums: ["2601005303"], dates: ["2026-11-02"], done: 59478, edits: [{ was: 4957, total: 59478, qty: 12 }] },
  { nums: ["0055-003-08302"], dates: ["2026-05-20"], done: 16000, edits: [{ was: 15400, total: 16000, qty: 2 }, { was: 16000, drop: true }] },
  { nums: ["3"], dates: ["2026-06-19"], done: 146087, edits: [
    { was: 19100, total: 16609, qty: 10, desc: "فلاتر ترشيح هاريو 02 (100 فلتر)" }, { was: 145000, total: 129478, qty: 1 },
  ] },
];

async function findInvoice(ref: Ref) {
  const rows = await db.select({ id: invoices.id, num: invoices.invoiceNumber, date: invoices.invoiceDate, month: invoices.periodMonth,
    sub: invoices.subtotalMinor, vat: invoices.vatMinor, total: invoices.totalMinor })
    .from(invoices)
    .where(sql`${invoices.invoiceNumber} in (${sql.join(ref.nums.map((n) => sql`${n}`), sql`, `)})
      and ${invoices.invoiceDate}::date::text in (${sql.join(ref.dates.map((d) => sql`${d}`), sql`, `)})`);
  if (rows.length !== 1) throw new Error(`الفاتورة ${ref.nums[0]} (${ref.dates[0]}): وُجد ${rows.length} لا واحدة`);
  return rows[0];
}

const linesOf = (invoiceId: string) => db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId)).orderBy(asc(invoiceLines.id));
type Line = Awaited<ReturnType<typeof linesOf>>[number];
type Planned = { line: Line; next: { description: string; qty: string | null; total: number } | null };

async function planLines(): Promise<{ invoiceId: string; month: string; label: string; changes: Planned[] }[]> {
  const out = [];
  for (const spec of LINES) {
    const inv = await findInvoice(spec);
    const current = await linesOf(inv.id);
    if (current.reduce((s, l) => s + l.lineTotalMinor, 0) === spec.done) continue;
    const used = new Set<string>();
    const changes: Planned[] = spec.edits.map((e) => {
      const line = current.find((l) => !used.has(l.id) && l.lineTotalMinor === e.was
        && (e.wasQty === undefined || Number(l.qty) === e.wasQty));
      if (!line) throw new Error(`${spec.nums[0]}: لا بندَ بمجموع ${e.was}`);
      used.add(line.id);
      return { line, next: e.drop ? null : {
        description: e.desc ?? line.description,
        qty: e.qty === undefined ? line.qty : e.qty === null ? null : String(e.qty),
        total: e.total!,
      } };
    });
    const after = current.reduce((s, l) => {
      const c = changes.find((x) => x.line.id === l.id);
      return s + (c ? c.next?.total ?? 0 : l.lineTotalMinor);
    }, 0);
    if (after !== spec.done) throw new Error(`${spec.nums[0]}: المجموع بعد التصحيح ${after} لا ${spec.done}`);
    out.push({ invoiceId: inv.id, month: inv.month!, label: spec.nums[0], changes });
  }

  /* بنده ١٢٢٣: الإيصالُ ألغى كلَّ شيءٍ إلّا رقائق «البطل» الثلاث (٢٩٫٩٧ شاملاً) */
  const p1223 = await findInvoice({ nums: ["1223"], dates: ["2026-11-07"] });
  const l1223 = await linesOf(p1223.id);
  if (l1223.length > 1) {
    const keep = l1223.find((l) => l.description.startsWith("البطل"));
    if (!keep) throw new Error("1223: لا بندَ «البطل»");
    out.push({ invoiceId: p1223.id, month: p1223.month!, label: "1223", changes: l1223.map((line): Planned => ({
      line, next: line.id === keep.id ? { description: line.description, qty: "3", total: 2606 } : null,
    })) });
  }

  /* بنده ١١١١: البنودُ شاملةٌ ضريبتَها — تُقيَّد صافيةً ومجموعُها صافي الفاتورة بالهللة */
  const p1111 = await findInvoice({ nums: ["1111"], dates: ["2026-11-14"] });
  const l1111 = await linesOf(p1111.id);
  if (l1111.reduce((s, l) => s + l.lineTotalMinor, 0) === 16410) {
    const nets = l1111.map((l) => netInsideGross(l.lineTotalMinor));
    nets[nets.indexOf(Math.max(...nets))] += 14270 - nets.reduce((a, b) => a + b, 0);
    out.push({ invoiceId: p1111.id, month: p1111.month!, label: "1111", changes: l1111.map((line, i): Planned => ({
      line, next: { description: line.description, qty: line.qty, total: nets[i] },
    })) });
  }
  return out;
}

async function pnlOf(months: string[]) {
  const out = new Map<string, Record<string, unknown>>();
  for (const m of months) {
    const view = await loadPnl(m);
    const flat: Record<string, unknown> = {};
    const walk = (v: unknown, path: string) => {
      if (typeof v === "number") flat[path] = v;
      else if (v && typeof v === "object" && !(v instanceof Date)) for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
    };
    walk(view, "");
    out.set(m, flat);
  }
  return out;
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

  const headers: { id: string; month: string; label: string; set: Omit<InvoiceCorrection, "invoiceId"> }[] = [];
  for (const h of HEADERS) {
    const inv = await findInvoice(h);
    const now: Record<string, unknown> = { invoiceNumber: inv.num, invoiceDate: inv.date.toISOString().slice(0, 10), subtotalMinor: inv.sub, vatMinor: inv.vat, totalMinor: inv.total };
    if (Object.entries(h.set).some(([k, v]) => now[k] !== v)) headers.push({ id: inv.id, month: inv.month!, label: h.nums[0], set: h.set });
  }
  const lines = await planLines();

  for (const h of headers) console.log("رأس", h.label, h.month, h.set);
  for (const p of lines) {
    console.log("بنود", p.label, p.month);
    for (const c of p.changes) console.log("   ", c.line.description.slice(0, 30), c.line.qty, c.line.lineTotalMinor, "←", c.next ? `${c.next.qty} · ${c.next.total}` : "يُحذف");
  }

  /* بندٌ يُحذَف وعليه استلامٌ مخزنيّ يُوقف كلَّ شيء: الحذفُ يفكّ الربطَ صامتاً */
  for (const p of lines) {
    for (const c of p.changes.filter((x) => !x.next)) {
      const r = await db.execute(sql`select count(*)::int as n from inventory_receipts where invoice_line_id = ${c.line.id}`);
      if (Number((r.rows[0] as { n: number }).n) > 0) throw new Error(`${p.label}: بندٌ يُحذف وعليه استلامٌ مخزنيّ`);
    }
  }

  const touched = [...new Set([...headers, ...lines].map((x) => x.month))].sort();
  const closed = (await db.select({ month: monthCloses.month }).from(monthCloses).where(eq(monthCloses.status, "CLOSED")))
    .map((r) => r.month).filter((m) => touched.includes(m)).sort();
  console.log("الأشهر المعنيّة:", touched.join(" "), "· المقفل منها:", closed.join(" ") || "لا شيء");
  if (!write || touched.length === 0) {
    if (!write) console.log("\nقراءةٌ وحدها. للكتابة أضف --i-know-this-is-production");
    return;
  }

  const before = await pnlOf(touched);

  /* لا يُفتح شهرٌ لا يمكن إقفالُه بعدُ: يُفحص قبل الفتح لا بعده */
  for (const month of closed) {
    const report = buildMonthClose(await gatherMonthFacts(month));
    if (!report.canClose) throw new Error(`${month} لا يُعاد إقفالُه اليوم: ${report.blockers.map((b) => b.detail).join(" · ")}`);
  }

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
    /* التصحيحُ كلُّه معاملةٌ واحدة: إمّا يقع جميعاً أو لا يقع منه شيء */
    await db.transaction(async (t) => {
      for (const h of headers) {
        if (h.set.totalMinor !== undefined && h.set.totalMinor !== null) {
          const allocations = await t.select().from(paymentAllocations).where(eq(paymentAllocations.invoiceId, h.id));
          let excess = allocations.reduce((s, a) => s + a.amountMinor, 0) - h.set.totalMinor;
          for (const a of allocations) {
            if (excess <= 0) break;
            if (a.amountMinor <= excess) continue;
            await t.update(paymentAllocations).set({ amountMinor: a.amountMinor - excess })
              .where(and(eq(paymentAllocations.invoiceId, h.id), eq(paymentAllocations.paymentId, a.paymentId)));
            await refreshPaymentStatus(t, a.paymentId);
            await recordAudit({ actorId: OWNER, action: "INVOICE_FIELDS_CORRECTED", entityType: "invoice", entityId: h.id,
              before: { paymentId: a.paymentId, المخصَّص: a.amountMinor }, after: { paymentId: a.paymentId, المخصَّص: a.amountMinor - excess, السبب: REASON } }, t);
            excess = 0;
          }
        }
        await correctInvoice(t, { invoiceId: h.id, ...h.set }, OWNER);
      }

      for (const p of lines) {
        for (const { line, next } of p.changes) {
          const before = { بند: line.description, lineId: line.id, qty: line.qty, unitPriceMinor: line.unitPriceMinor,
            listUnitPriceMinor: line.listUnitPriceMinor, discountMinor: line.discountMinor, pricingBasis: line.pricingBasis, lineTotalMinor: line.lineTotalMinor };
          if (!next) {
            await t.delete(invoiceLines).where(eq(invoiceLines.id, line.id));
            await recordAudit({ actorId: OWNER, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: p.invoiceId,
              before, after: { lineId: line.id, حُذف: true, السبب: REASON } }, t);
            continue;
          }
          const values = {
            description: next.description, qty: next.qty, lineTotalMinor: next.total,
            unitPriceMinor: next.qty === null ? next.total : Math.round(next.total / Number(next.qty)),
            listUnitPriceMinor: null, discountMinor: 0, pricingBasis: next.qty === null ? "QTY_UNREAD" : "CONSISTENT",
          };
          await t.update(invoiceLines).set(values).where(eq(invoiceLines.id, line.id));
          await recordAudit({ actorId: OWNER, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: p.invoiceId,
            before, after: { lineId: line.id, بند: next.description, ...values, السبب: REASON } }, t);
        }
        await buildSupplierProducts(t, p.invoiceId);
      }
    });
    console.log("صُحّح");
  } finally {
    for (const month of closed) await closeMonth(month);
  }

  const after = await pnlOf(touched);
  for (const month of touched) {
    const a = before.get(month)!, b = after.get(month)!;
    const diff = Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]).map((k) => `${k}: ${a[k] ?? "—"} ← ${b[k] ?? "—"}`);
    console.log(`قائمة الدخل ${month}:`, diff.length ? `\n    ${diff.join("\n    ")}` : "لم تتغيّر");
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
