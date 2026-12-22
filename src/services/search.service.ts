/**
 * البحث عبر الكيانات.
 *
 * كل استعلام يقتصر على ما تقول الخطّة إنّه محتمل، ويحدّ نتائجه — فالبحث
 * الذي يجلب كل شيء يكلّف كثيراً ولا يُقرأ.
 *
 * وكل نتيجة تحمل **وجهة تفتح السجلّ نفسه** لا صفحةً عامّة يبحث فيها
 * المستخدم من جديد.
 */
import { and, asc, desc, eq, gte, ilike, lt, lte, or, sql, type AnyColumn } from "drizzle-orm";
import { db } from "@/db";
import { TOTAL_ROUNDING_TOLERANCE_MINOR } from "@/lib/money";
import {
  bankTransactions, documents, invoices, products, supplierProducts, suppliers,
} from "@/db/schema";
import {
  amountRange, escapeLike, parseSearch, rankHits, utcRange,
  type SearchHit, type SearchIntent,
} from "@/lib/search";
import { invoiceHref } from "@/lib/invoice-profile";
import { txHref } from "@/lib/inspector";
import { documentHref } from "@/lib/document-labels";
import { isoDay } from "@/lib/riyadh-time";

/** أقصى ما يُرجَع من كل نوع — الشاشة لا تسع أكثر، والقاعدة لا تُتعب. */
export const PER_KIND = 6;

export interface SearchResult {
  intent: SearchIntent | null;
  hits: SearchHit[];
}

/**
 * ما يُسمح لقارئ النتائج أن يراه.
 *
 * كان البحث محروساً بـ`document:view` وحدها ثمّ يُرجع حركات البنك
 * ومبالغ الفواتير لكلّ دور — فمدير المشتريات، وقد مُنع من الأرقام ومن
 * البنك في كلّ شاشة، يجدها كلّها من خانة البحث.
 */
export interface SearchAccess {
  amounts: boolean;
  bank: boolean;
  /** حوالاتُ «راتب أو أجر» — لمن يملك `payroll:view` وحده. وغيابُه = لا تُبحث. */
  salaries?: boolean;
}

/*
  أسماء الملفّات القياسيّة تحمل المبلغ («…_SAR4151.50.pdf»). وكان يُنزع
  `amountMinor` ويبقى المبلغ في العنوان — فالحجب عن المشتريات شكليّ.
*/
export function stripAmount(text: string): string {
  return text.replace(/[_\s-]?SAR\s?[\d.,]+/gi, "").replace(/[_\s-]?[\d.,]+\s?(?:SAR|ريال)/gi, "");
}

export async function search(
  raw: string,
  access: SearchAccess = { amounts: true, bank: true, salaries: true },
): Promise<SearchResult> {
  const intent = parseSearch(raw);
  if (!intent) return { intent: null, hits: [] };

  /* رموز LIKE في نصّ المستخدم تُطابَق حرفاً — «50%» ليست بدلاً عامّاً */
  const like = `%${escapeLike(intent.term)}%`;
  const jobs: Promise<SearchHit[]>[] = [];

  if (intent.targets.includes("invoices")) jobs.push(findInvoices(intent, like, access.amounts));
  if (intent.targets.includes("suppliers")) jobs.push(findSuppliers(intent, like, access.amounts));
  if (intent.targets.includes("products")) jobs.push(findProducts(like));
  if (access.bank && intent.targets.includes("bankTransactions")) jobs.push(findBankTx(intent, like, access.salaries === true));
  if (intent.targets.includes("documents")) jobs.push(findDocuments(intent, like));

  const hits = (await Promise.all(jobs)).flat()
    .map((h) => (access.amounts ? h : {
      ...h,
      amountMinor: undefined,
      title: stripAmount(h.title),
      subtitle: h.subtitle && stripAmount(h.subtitle),
    }));
  return { intent, hits: rankHits(hits, intent.kind) };
}

/**
 * مقارنةٌ توحّد الطرفين — لا الطرفَ الواحد.
 *
 * `parseSearch` يوحّد ما يكتبه المستخدم: يُسقط التشكيل ويردّ الهمزات
 * إلى ألف والتاء المربوطة إلى هاء. ثمّ كان يُقارَن الموحَّدُ بالعمود
 * **الخام** — فمن كتب «أوراق» صار بحثُه «اوراق»، والمخزَّن «أوراق
 * الزيتون» بهمزته، فلا يلتقيان.
 *
 * والأثر أنّ كلّ مورّدٍ في اسمه همزةٌ أو تاءٌ مربوطة كان لا يُوجَد
 * باسمه العربيّ — وهو الاسم الذي يراه أحمد في كلّ شاشة. قِيس على
 * بياناته: «أوراق الزيتون» و«أفال» و«أوسكا» و«محمصة أطلس» و«ملتقى
 * الأواني» — خمسةٌ من اثنين وعشرين، ولا يُوجَد واحدٌ منها بصدر اسمه.
 *
 * فالتوحيد يقع على العمود أيضاً، بالتحويل نفسه وفي القاعدة:
 * `translate` أسرع من دالّة، ولا تحتاج امتداداً ولا فهرساً جديداً.
 */
function likeNormalized(col: AnyColumn, like: string) {
  return sql`translate(${col}, 'إأآٱىة', 'اااايه') ilike ${like}`;
}

async function findInvoices(intent: SearchIntent, like: string, amounts: boolean): Promise<SearchHit[]> {
  const clauses = [];

  if (intent.kind === "NUMBER") clauses.push(ilike(invoices.invoiceNumber, like));
  if (intent.kind === "TEXT") clauses.push(likeNormalized(suppliers.nameAr, like));
  if (intent.kind === "MONTH") clauses.push(eq(invoices.periodMonth, intent.term));
  if (intent.kind === "DATE") {
    /* نطاقٌ يُخدَم من `invoices_date_idx` ولا يتبع منطقة الجلسة */
    const day = utcRange(intent.term);
    if (day) clauses.push(and(gte(invoices.invoiceDate, day.from), lt(invoices.invoiceDate, day.until)));
  }
  if (intent.amountMinor !== undefined) {
    const { min, max } = amountRange(intent.amountMinor);
    clauses.push(and(gte(invoices.totalMinor, min), lte(invoices.totalMinor, max)));
  }
  if (clauses.length === 0) return [];

  const rows = await db
    .select({
      id: invoices.id,
      number: invoices.invoiceNumber,
      date: invoices.invoiceDate,
      month: invoices.periodMonth,
      total: invoices.totalMinor,
      taxStatus: invoices.taxStatus,
      supplier: suppliers.nameAr,
      supplierSlug: suppliers.slug,
      /* `${invoices}.id` لا `${invoices.id}` — الثاني يصيّر العمودَ مجرّداً فيُرجع صفراً */
      paid: sql<number>`(select coalesce(sum(pa.amount_minor), 0)::int from payment_allocations pa where pa.invoice_id = ${invoices}.id)`,
    })
    .from(invoices)
    .leftJoin(suppliers, eq(invoices.supplierId, suppliers.id))
    .where(or(...clauses))
    /*
      الترتيبُ قبل القطع: كان `limit` بلا `order by` فيختار المخطِّطُ أيَّ
      ستّةٍ شاء — قد يُخفي الأحدث ويتبدّل الجواب بين مرّتين.
    */
    .orderBy(desc(invoices.invoiceDate), asc(invoices.id))
    .limit(PER_KIND);

  return rows.map((r) => ({
    kind: "invoice" as const,
    id: r.id,
    title: `فاتورة ${r.number ?? "بلا رقم"}`,
    subtitle: `${r.supplier ?? "بلا مورّد"} · ${isoDay(r.date)}${
      r.taxStatus === "INVALID" ? " · ضريبتها ناقصة" : ""
    }`,
    amountMinor: r.total,
    /*
      ملفُّ الفاتورة كلُّه مال — ومن لا يرى المبالغ يُفتح له ملفُّ مورّدها
      (فواتيرُه بلا مبالغ) لا صفحةٌ تقول «خارج صلاحيتك».
    */
    href: amounts || !r.supplierSlug ? invoiceHref(r.id) : `/suppliers/${r.supplierSlug}`,
    /* «سجّل سدادها» لما بقي عليه أكثرُ من ريال — والتسجيلُ نفسُه في ملفّها، بخطوته وتراجعه */
    verbs: amounts && r.total - Number(r.paid ?? 0) > TOTAL_ROUNDING_TOLERANCE_MINOR
      ? [{ label: "سجّل سدادها", href: `/purchases/invoices/${encodeURIComponent(r.id)}?act=pay` }]
      : undefined,
  }));
}

async function findSuppliers(intent: SearchIntent, like: string, amounts: boolean): Promise<SearchHit[]> {
  const clauses = [];
  if (intent.kind === "VAT") clauses.push(eq(suppliers.vatNumber, intent.term));
  if (intent.kind === "TEXT") {
    clauses.push(likeNormalized(suppliers.nameAr, like));
    clauses.push(ilike(suppliers.slug, like));
    clauses.push(likeNormalized(suppliers.driveFolderName, like));
  }
  if (clauses.length === 0) return [];

  const rows = await db
    .select({
      id: suppliers.id,
      nameAr: suppliers.nameAr,
      slug: suppliers.slug,
      vatNumber: suppliers.vatNumber,
      isActive: suppliers.isActive,
    })
    .from(suppliers)
    .where(or(...clauses))
    /* العاملُ قبل المعطَّل، ثمّ بالاسم — ترتيبٌ ثابت قبل القطع */
    .orderBy(desc(suppliers.isActive), asc(suppliers.nameAr), asc(suppliers.id))
    .limit(PER_KIND);

  return rows.map((r) => ({
    kind: "supplier" as const,
    id: r.id,
    title: r.nameAr,
    subtitle: `${r.slug}${r.vatNumber ? "" : " · بلا رقم ضريبي"}${r.isActive ? "" : " · معطّل"}`,
    href: `/suppliers/${r.slug}`,
    verbs: amounts
      ? [
          { label: "كشف حسابه", href: `/suppliers/${r.slug}/statement` },
          { label: "دفعاته", href: `/suppliers/${r.slug}?tab=payments` },
        ]
      : undefined,
  }));
}

async function findProducts(like: string): Promise<SearchHit[]> {
  const rows = await db
    .select({
      id: supplierProducts.id,
      name: supplierProducts.displayName,
      supplier: suppliers.nameAr,
      supplierSlug: suppliers.slug,
      canonical: products.nameAr,
    })
    .from(supplierProducts)
    .leftJoin(suppliers, eq(supplierProducts.supplierId, suppliers.id))
    .leftJoin(products, eq(supplierProducts.productId, products.id))
    .where(or(
      likeNormalized(supplierProducts.displayName, like),
      likeNormalized(supplierProducts.normalizedDescription, like),
    ))
    .orderBy(asc(supplierProducts.displayName), asc(supplierProducts.id))
    .limit(PER_KIND);

  return rows.map((r) => ({
    kind: "product" as const,
    id: r.id,
    title: r.name,
    subtitle: `${r.supplier ?? "بلا مورّد"}${r.canonical ? ` · ${r.canonical}` : " · غير مربوط"}`,
    /* أصنافُ مورّده لا الصفحةُ الجامعة: من بحث عنه لا يبحث ثانيةً */
    href: r.supplierSlug ? `/suppliers/${r.supplierSlug}?tab=prices` : "/analysis",
  }));
}

async function findBankTx(intent: SearchIntent, like: string, salaries: boolean): Promise<SearchHit[]> {
  const clauses = [];
  if (intent.kind === "TEXT" || intent.kind === "NUMBER") {
    clauses.push(likeNormalized(bankTransactions.description, like));
    clauses.push(likeNormalized(bankTransactions.beneficiaryRaw, like));
    clauses.push(ilike(bankTransactions.ref, like));
  }
  if (intent.kind === "DATE" || intent.kind === "MONTH") {
    const span = utcRange(intent.term);
    if (span) clauses.push(and(gte(bankTransactions.valueDate, span.from), lt(bankTransactions.valueDate, span.until)));
  }
  if (intent.amountMinor !== undefined) {
    const { min, max } = amountRange(intent.amountMinor);
    clauses.push(and(gte(bankTransactions.amountMinor, min), lte(bankTransactions.amountMinor, max)));
  }
  if (clauses.length === 0) return [];

  const rows = await db
    .select({
      id: bankTransactions.id,
      description: bankTransactions.description,
      beneficiary: bankTransactions.beneficiaryRaw,
      amount: bankTransactions.amountMinor,
      date: bankTransactions.valueDate,
      category: bankTransactions.category,
      direction: bankTransactions.direction,
    })
    .from(bankTransactions)
    .where(salaries ? or(...clauses) : and(or(...clauses), sql`${bankTransactions.category} <> 'SALARY'`))
    .orderBy(desc(bankTransactions.valueDate), asc(bankTransactions.id))
    .limit(PER_KIND);

  return rows.map((r) => ({
    kind: "bankTransaction" as const,
    id: r.id,
    title: (r.beneficiary ?? r.description ?? "حركة بنكية").slice(0, 60),
    subtitle: `${isoDay(r.date)} · ${
      r.direction === "DEBIT" ? "صادر" : "وارد"
    }${r.category === "UNKNOWN" ? " · غير مصنّفة" : ""}`,
    amountMinor: r.amount,
    href: txHref(r.id),
  }));
}

async function findDocuments(intent: SearchIntent, like: string): Promise<SearchHit[]> {
  const clauses = [];
  if (intent.kind === "TEXT" || intent.kind === "NUMBER") {
    clauses.push(ilike(documents.fileName, like));
  }
  if (intent.kind === "MONTH") clauses.push(eq(documents.periodMonth, intent.term));
  if (clauses.length === 0) return [];

  const rows = await db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      status: documents.status,
      month: documents.periodMonth,
    })
    .from(documents)
    .where(or(...clauses))
    .orderBy(sql`${documents.periodMonth} desc nulls last`, desc(documents.uploadedAt), asc(documents.id))
    .limit(PER_KIND);

  return rows.map((r) => ({
    kind: "document" as const,
    id: r.id,
    title: r.fileName,
    subtitle: `${r.month ?? "بلا شهر"} · ${r.status}`,
    href: documentHref(r.id),
  }));
}
