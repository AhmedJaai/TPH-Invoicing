/**
 * جوابُ السؤال بالكلمات — الرقمُ من القاعدة، بالقواعد القائمة نفسها:
 *
 *   - «دفعتُ»: ما خرج فعلاً للمورّد — الدفعاتُ القائمة ناقص رسومها، بلا الإشعارات
 *     الدائنة وبلا الملغى والمردود (تعريفُ `paidNetMinor` في `supplier-balance.service`).
 *   - «اشتريتُ»: مجموعُ فواتيره بشهرها المحاسبيّ.
 *   - «عليّ»: `owedMinor` من مصدر «كم أدين؟» الواحد — والشهرُ لا معنى له فيه.
 *
 * ومورّدٌ لم يُعرف أو احتمل اثنين لا يُجاب عنه برقم.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { invoices, payments, supplierAliases, suppliers } from "@/db/schema";
import { resolveAskedSupplier, type Question } from "@/lib/ask";
import { ORDER, countNoun } from "@/lib/arabic";
import type { Scope } from "@/lib/growth/experiment";
import { groupSales, matchSoldItems } from "@/lib/sales/item-question";
import { formatDay, formatMonth, monthEndDay } from "@/lib/riyadh-time";
import { listSoldItems, loadCafeCells, loadItemCells } from "./sales-question.service";
import { loadSupplierBalances } from "./supplier-balance.service";

export type Answer =
  | { state: "ANSWER"; label: string; amountMinor: number; basis: string; href: string; /** عددُ ما بيع بالمِلّي — لصنفٍ وحده، ويُقدَّم على المبلغ. */ quantityMilli?: number }
  | { state: "AMBIGUOUS"; names: string[] }
  | { state: "UNKNOWN_SUPPLIER"; text: string }
  | { state: "UNKNOWN_ITEM"; text: string }
  /** لا بيعَ مقروءاً في تلك المدّة — «غير معروف» لا «٠». */
  | { state: "NO_SALES"; text: string };

/**
 * «بعتُ»: صنفٌ باسمه من **كلّ** ما بيع بكمّيّته وقيمته بسعر القائمة، أو المقهى كلُّه بما دفعه الزبائن.
 * وصنفٌ بيع ولم يُبَع في ذلك الشهر جوابُه صفرٌ حقيقيّ — وما لم يُبَع قطّ «لا يوجد» لا صفر.
 */
async function answerSold(q: Question): Promise<Answer> {
  const when = q.days ? q.days.label : q.month ? `في ${formatMonth(q.month)}` : "منذ أول بيع";
  const range = q.days ? { from: q.days.from, to: q.days.to } : q.month ? { from: `${q.month}-01`, to: monthEndDay(q.month) } : {};
  const month = q.month ?? q.days?.from.slice(0, 7) ?? null;
  const all: Scope = { weekdays: [], hourFrom: null, hourTo: null };
  if (q.nameText === "") {
    const cells = await loadCafeCells(range, all);
    if (!cells || cells.length === 0) return { state: "NO_SALES", text: when };
    const [row] = groupSales(cells, "total");
    return {
      state: "ANSWER", label: `مبيعات المقهى ${when}`, amountMinor: row.minor,
      basis: `${countNoun(row.count, ORDER)}، ما دفعه الزبائن بعد المرتجع وشاملاً الضريبة`,
      href: month ? `/finance/sales?month=${month}` : "/finance/growth",
    };
  }
  const found = matchSoldItems(await listSoldItems(), q.nameText);
  if (found.length === 0) return { state: "UNKNOWN_ITEM", text: q.nameText };
  if (found.length > 1) return { state: "AMBIGUOUS", names: found.slice(0, 5).map((i) => i.name) };
  const [item] = found;
  const [row] = groupSales(await loadItemCells([item.key], range, all), "total");
  return {
    state: "ANSWER", label: `بعت من ${item.name} ${when}`, quantityMilli: row?.count ?? 0, amountMinor: row?.minor ?? 0,
    basis: `بسعر القائمة قبل الخصم. أول بيع ${formatDay(item.firstDay)}، وآخر بيع ${formatDay(item.lastDay)}`,
    href: month ? `/finance/sales?month=${month}` : "/finance/sales",
  };
}

export async function answerQuestion(q: Question): Promise<Answer> {
  if (q.kind === "SOLD") return answerSold(q);
  const [rows, aliases] = await Promise.all([
    db.select({ id: suppliers.id, nameAr: suppliers.nameAr, nameEn: suppliers.nameEn, slug: suppliers.slug }).from(suppliers),
    /* صيغُ الاسم وحدها — اسمُ المستفيد في البنك قد يكون اسمَ شخصٍ يحتمل غيرَه */
    db.select({ supplierId: supplierAliases.supplierId, alias: supplierAliases.value }).from(supplierAliases)
      .where(eq(supplierAliases.kind, "NAME_VARIANT")),
  ]);
  const found = resolveAskedSupplier(
    rows.map((s) => ({
      ...s,
      names: [s.nameAr, s.nameEn ?? "", ...aliases.filter((a) => a.supplierId === s.id).map((a) => a.alias)].filter(Boolean),
    })),
    q.nameText,
  );
  if (found.length === 0) return { state: "UNKNOWN_SUPPLIER", text: q.nameText };
  if (found.length > 1) return { state: "AMBIGUOUS", names: found.slice(0, 5).map((s) => s.nameAr) };
  const supplier = found[0];
  const when = q.month ? `في ${formatMonth(q.month)}` : "منذ البداية";

  if (q.kind === "OWED") {
    const balance = (await loadSupplierBalances()).find((b) => b.supplierId === supplier.id);
    return {
      state: "ANSWER",
      label: `عليك لـ${supplier.nameAr} الآن`,
      amountMinor: balance?.owedMinor ?? 0,
      basis: balance ? "الفواتير المفتوحة بعد خصم ما دفعته ولم يُوزَّع على فواتير" : "لا فواتير مفتوحة ولا دفعات لهذا المورّد",
      href: `/suppliers/${supplier.slug}`,
    };
  }

  if (q.kind === "PAID") {
    const [row] = await db
      .select({ sum: sql<string>`coalesce(sum(${payments.amountMinor} - ${payments.feeMinor}), 0)::bigint`, n: sql<number>`count(*)::int` })
      .from(payments)
      .where(and(
        eq(payments.supplierId, supplier.id),
        sql`${payments.status} not in ('REVERSED', 'VOID')`,
        sql`${payments.method} <> 'CREDIT_NOTE'`,
        q.month ? sql`to_char(${payments.paidAt} at time zone 'Asia/Riyadh', 'YYYY-MM') = ${q.month}` : undefined,
      ));
    return {
      state: "ANSWER",
      label: `دفعت لـ${supplier.nameAr} ${when}`,
      amountMinor: Number(row?.sum ?? 0),
      basis: `${row?.n ?? 0} دفعة سارية، دون الإشعارات الدائنة والدفعات الملغاة`,
      href: `/suppliers/${supplier.slug}?tab=payments#detail`,
    };
  }

  const [row] = await db
    .select({ sum: sql<string>`coalesce(sum(${invoices.totalMinor}), 0)::bigint`, n: sql<number>`count(*)::int` })
    .from(invoices)
    .where(and(eq(invoices.supplierId, supplier.id), q.month ? eq(invoices.periodMonth, q.month) : undefined));
  return {
    state: "ANSWER",
    label: `اشتريت من ${supplier.nameAr} ${when}`,
    amountMinor: Number(row?.sum ?? 0),
    basis: `${row?.n ?? 0} فاتورة مسجّلة في شهرها المحاسبي، شاملة الضريبة`,
    href: `/suppliers/${supplier.slug}?tab=invoices#detail`,
  };
}
