import { DocumentsBulk } from "@/components/documents-bulk";
import { Suspense, Fragment } from "react";
import { SavedViews } from "@/components/saved-views";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, asc, count, desc, eq, ilike, inArray, isNull, sql, type SQL } from "drizzle-orm";
import {
  Archive, ArrowLeft, ArrowRight, CircleCheck, ExternalLink, FileSearch, FolderSync, Search, Upload,
} from "lucide-react";
import { db } from "@/db";
import { captures, documents, invoices, payments, suppliers } from "@/db/schema";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { DOCUMENT, countNoun, timeAgo } from "@/lib/arabic";
import { ConfirmEligible } from "@/components/confirm-eligible";
import { RestoreDocument } from "@/components/restore-document";
import { FilterSelect } from "@/components/filter-select";
import { FilterDrawer } from "@/components/filter-drawer";
import { WaitingCard } from "@/components/document-waiting-card";
import {
  Badge, Callout, DataTable, EmptyState, LinkButton, LinkTabs, Monogram, buttonClass, type Tone,
} from "@/components/ui";
import { invoiceReasons } from "@/lib/invoice-findings";
import { invoiceHref } from "@/lib/invoice-profile";
import { escapeLike } from "@/lib/search";
import { loadPendingReview } from "@/services/document-review.service";
import { GAP_TEXT } from "@/lib/extraction/auto-archive";
import { companyConfig } from "@/config/drive";
import { formatDay, formatMonth } from "@/lib/riyadh-time";
import { loadDriveHeartbeat, type DriveHeartbeat } from "@/services/drive-status.service";

import { DOCUMENT_KIND_LABEL, DOCUMENT_STATUS_BADGE, documentHref, driveFileUrl } from "@/lib/document-labels";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

const KIND_LABEL = DOCUMENT_KIND_LABEL;
const STATUS_BADGE = DOCUMENT_STATUS_BADGE;

/** ما لم يُبتّ فيه — «ينتظر المراجعة» بأحواله الثلاث، كعدّاد الشريط. */
const WAITING = ["PENDING", "EXTRACTED", "NEEDS_REVIEW"] as const;
const isWaiting = (s: string) => (WAITING as readonly string[]).includes(s);


interface Params {
  month?: string;
  supplier?: string;
  kind?: string;
  status?: string;
  q?: string;
  page?: string;
}

/**
 * صندوق الوارد — لا متصفّح ملفات.
 *
 * صاحب العمل لا يحتاج تصفّح مئةٍ وثلاثةٍ وثمانين ملفاً، بل معرفةَ أيّها
 * ينتظره. فتُفتَح الصفحة على **ما ينتظر المراجعة** — وصندوقُ الوارد
 * الفارغ خبرٌ سارّ لا صفحةٌ فارغة. و«الكلّ» اختيارٌ صريح بـ`?status=ALL`
 * كي يبقى الفرق بين «لم يختر» و«اختار الكلّ» ظاهراً في المسار.
 *
 * و«ينتظر المراجعة» بطاقاتٌ لا صفوف: لكلّ مستندٍ سببُ انتظاره وما قرأه
 * النموذج وفعلُه في موضعه. وما فُرغ منه جدولٌ يُبحث فيه.
 */
export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/documents");

  const p = await searchParams;
  const showAmounts = can(user.role, "amounts:view");
  const canDecide = can(user.role, "document:upload");
  const page = Math.max(1, Number(p.page ?? "1") || 1);
  const q = p.q?.trim() || undefined;

  /*
    ── أيّ الأحوال؟ ──

    بلا اختيارٍ فالوجهةُ صندوقُ الوارد. إلّا حين يصل بحثٌ بلا حال — من
    البحث العامّ أو من «أكمِل الناقص» في التسمية — فالمطلوبُ ملفٌّ بعينه
    أينما كان: كان يُفتَح على «ينتظر» فلا يجد المؤرشَف ويقول «لا شيء».
  */
  const tab: "WAITING" | "ARCHIVED" | "REJECTED" | "ALL" =
    p.status === "ALL" || (!p.status && q) ? "ALL"
    : p.status === "ARCHIVED" ? "ARCHIVED"
    : p.status === "REJECTED" ? "REJECTED"
    : "WAITING";
  /* `PENDING` و`EXTRACTED` روابطُ قديمة — تُحترَم بعينها تحت لسان «ينتظر» */
  const exact = p.status === "PENDING" || p.status === "EXTRACTED" ? p.status : null;
  const statusFilter: SQL | undefined =
    tab === "ALL" ? undefined
    : exact ? sql`${documents.status}::text = ${exact}`
    : tab === "WAITING" ? inArray(documents.status, [...WAITING])
    : eq(documents.status, tab);

  /*
    الترشيحات بلا الحالة أوّلاً، ثمّ الحالة فوقها — فعددُ كلّ لسانٍ يُحسب
    تحت الترشيحات الأخرى. كان يُحسَب بالحالة المختارة فيقول «الكل (٠)»
    تحت «يحتاج مراجعة» والمؤرشف ١٦٥.
  */
  /*
    كلُّ ترشيحٍ باسمه — فعددُ كلّ خيارٍ في قائمته يُحسب تحت الترشيحات الأخرى
    واللسانِ المفتوح، لا تحتها هي. كانت قائمةُ المورّدين كلَّ مورّدٍ نشط بلا عدد،
    فيُختار مورّدٌ فيقول «لا شيء» — ثلاثون محاولةً لمعرفة من له مستندٌ ينتظر.
  */
  const NO_SUPPLIER = "none";
  const cond: Record<"month" | "supplier" | "kind" | "q", SQL | undefined> = {
    month: p.month ? eq(documents.periodMonth, p.month) : undefined,
    supplier: p.supplier === NO_SUPPLIER ? isNull(documents.supplierId) : p.supplier ? eq(documents.supplierId, p.supplier) : undefined,
    kind: p.kind ? sql`${documents.kind}::text = ${p.kind}` : undefined,
    // البحث في اسم الملف كما هو في الدرايف — وهو ما يتذكّره المستخدم عادةً
    q: q ? ilike(documents.fileName, `%${escapeLike(q)}%`) : undefined,
  };
  const FACETS = ["month", "supplier", "kind", "q"] as const;
  const isSql = (c: SQL | undefined): c is SQL => c !== undefined;
  const base: SQL[] = Object.values(cond).filter(isSql);
  const facetWhere = (except: keyof typeof cond) => and(
    ...FACETS.filter((k) => k !== except).map((k) => cond[k]).filter(isSql),
    ...(statusFilter ? [statusFilter] : []),
  );
  const where = and(...base, ...(statusFilter ? [statusFilter] : []));
  const whereBase = base.length ? and(...base) : undefined;

  /* استعلاماتٌ متوازية لا متسلسلة — لا يعتمد أيّها على الآخر */
  const [totalRows, rows, monthRows, supplierRows, statusRows, kindRows, anyDoc, pending, beat, teamCaptures] = await Promise.all([
    db.select({ total: count() }).from(documents).where(where),

    db
      .select({
        id: documents.id,
        fileName: documents.fileName,
        driveFileId: documents.driveFileId,
        kind: documents.kind,
        status: documents.status,
        periodMonth: documents.periodMonth,
        uploadedAt: documents.uploadedAt,
        textSource: documents.textSource,
        supplierName: suppliers.nameAr,
        invoiceNumber: invoices.invoiceNumber,
        invoiceDate: invoices.invoiceDate,
        totalMinor: invoices.totalMinor,
        taxStatus: invoices.taxStatus,
        /* ما يُبنى عليه «ما الذي يحتاج مراجعة؟» — يُشتقّ ولا يُخزَّن */
        invoiceId: invoices.id,
        sellerVat: invoices.sellerVat,
        buyerVat: invoices.buyerVat,
        subtotalMinor: invoices.subtotalMinor,
        discountMinor: invoices.discountMinor,
        chargesMinor: invoices.chargesMinor,
        vatMinor: invoices.vatMinor,
        issuesInvoices: suppliers.issuesInvoices,
        contractOnFile: suppliers.contractOnFile,
        lineCount: sql<number>`(
          select count(*)::int from invoice_lines l where l.invoice_id = ${invoices}.id
        )`,
      })
      .from(documents)
      .leftJoin(suppliers, eq(documents.supplierId, suppliers.id))
      .leftJoin(invoices, eq(invoices.documentId, documents.id))
      .where(where)
      .orderBy(desc(documents.periodMonth), desc(documents.uploadedAt))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),

    db
      .select({ month: documents.periodMonth, n: sql<number>`count(*)::int` })
      .from(documents)
      .where(facetWhere("month"))
      .groupBy(documents.periodMonth)
      .orderBy(desc(documents.periodMonth)),

    /* مَن له مستندٌ هنا وحده، بعدده — والمجهولُ خيارٌ باسمه (أكثرُ ما ينتظر بلا مورّد) */
    db
      .select({ id: documents.supplierId, nameAr: suppliers.nameAr, n: sql<number>`count(*)::int` })
      .from(documents)
      .leftJoin(suppliers, eq(suppliers.id, documents.supplierId))
      .where(facetWhere("supplier"))
      .groupBy(documents.supplierId, suppliers.nameAr)
      .orderBy(asc(suppliers.nameAr)),

    db
      .select({ status: documents.status, n: sql<number>`count(*)::int` })
      .from(documents)
      .where(whereBase)
      .groupBy(documents.status),

    db
      .select({ kind: documents.kind, n: sql<number>`count(*)::int` })
      .from(documents)
      .where(facetWhere("kind"))
      .groupBy(documents.kind)
      .orderBy(desc(sql`count(*)`)),

    db.select({ id: documents.id }).from(documents).limit(1),

    /*
      حكمُ الأرشفة الآليّة على ما ينتظر — ليُقال لماذا لم يدخل وحده بعينه،
      لا «لا ينقصها ركن» عن مستندٍ ينتظر بلا سببٍ ظاهر.
    */
    loadPendingReview(500),

    /* نبضُ الدرايف في الرأس — «هل تعمل المزامنة وحدها؟» جوابُه هنا لا في صفحةٍ أخرى */
    canDecide ? loadDriveHeartbeat(user.id).catch(() => null) : Promise.resolve(null),
    /* صورُ الفريق المعلّقة ليست مستنداتٍ بعد — لكنّها تنتظر القرارَ نفسَه («يحتاج قرارك» يعدّها) */
    canDecide
      ? db.select({ n: count() }).from(captures).where(eq(captures.status, "PENDING")).then((r) => Number(r[0]?.n ?? 0))
      : Promise.resolve(0),
  ]);

  const total = Number(totalRows[0].total);
  const byStatus = new Map(statusRows.map((r) => [r.status as string, Number(r.n)]));
  const nWaiting = WAITING.reduce((s, st) => s + (byStatus.get(st) ?? 0), 0);
  const nArchived = byStatus.get("ARCHIVED") ?? 0;
  const nRejected = byStatus.get("REJECTED") ?? 0;
  const nAll = [...byStatus.values()].reduce((s, n) => s + n, 0);
  const verdicts = new Map(pending.map((d) => [d.id, d] as const));
  const eligible = pending.filter((d) => d.verdict.auto || d.recordable).length;
  const freshDb = anyDoc.length === 0;

  /*
    ── لماذا رُفض؟ ──

    «في فاتورة مرفوضة مدري ليش» (أحمد). الرفضُ فعلُ إنسانٍ وحده، وسببُه
    ومن رفعه في سجلّ التدقيق — لا في الصفحة. فيُعرَض بجانب الشارة، ومعه
    «أعِده للمراجعة»: القراءةُ محفوظة، فيُقيَّد ويُحكَم عليه من جديد.
  */
  const rejectedIds = rows.filter((r) => r.status === "REJECTED").map((r) => r.id);
  const rejections = new Map<string, { at: Date; by: string | null; reason: string | null }>();
  if (rejectedIds.length > 0) {
    const found = await db.execute<{ entity_id: string; at: Date; by: string | null; reason: string | null }>(sql`
      select distinct on (a.entity_id) a.entity_id, a.at, u.name as by, a.after->>'السبب' as reason
      from audit_logs a left join users u on u.id = a.actor_id
      where a.action = 'DOCUMENT_REJECTED' and a.entity_id in (${sql.join(rejectedIds.map((id) => sql`${id}`), sql`, `)})
      order by a.entity_id, a.at desc
    `);
    for (const f of found.rows) rejections.set(f.entity_id, { at: new Date(f.at), by: f.by, reason: f.reason });
  }

  type Row = (typeof rows)[number];

  /*
    سببُ الانتظار — يُشتقّ من الصفّ نفسه بالدالّة التي يحكم بها مسارُ
    الأرشفة، ولا يُستعلَم له ثانية. وما لا فاتورة له لا سبب ضريبيّ له.
  */
  const reasonsOf = (r: Row) =>
    r.invoiceId
      ? invoiceReasons(
          {
            kind: r.kind,
            invoiceNumber: r.invoiceNumber,
            sellerVat: r.sellerVat,
            buyerVat: r.buyerVat,
            subtotalMinor: r.subtotalMinor,
            vatMinor: r.vatMinor,
            totalMinor: r.totalMinor,
            discountMinor: r.discountMinor,
            chargesMinor: r.chargesMinor,
            lineCount: Number(r.lineCount),
          },
          r.issuesInvoices === null
            ? null
            : { issuesInvoices: r.issuesInvoices, contractOnFile: r.contractOnFile ?? false },
          companyConfig.vatNumber,
        ).filter((x) => x.severity !== "INFO")
      : [];

  /** لماذا ينتظر — بالعبارة التي قرّرت، لا «راجعه» بلا سبب. */
  const whyWaiting = (r: Row): { tone: "warn" | "ok" | "muted"; lines: string[] } => {
    const reasons = reasonsOf(r);
    if (reasons.length > 0) return { tone: "warn", lines: reasons.map((x) => x.what) };
    const v = verdicts.get(r.id);
    if (!v) return { tone: "muted", lines: ["قرأه النموذج. افتح الملف وقارن، ثم اعتمد."] };
    if (v.verdict.auto || v.recordable) return { tone: "ok", lines: ["اجتمعت فيه الشروط، فسيُعتمد تلقائياً أو بزر «اعتمدها كلها» أعلاه."] };
    const texts = v.missing.length > 0 ? v.missing : v.verdict.gaps.map((g) => GAP_TEXT[g]);
    return { tone: "warn", lines: texts.length > 0 ? texts : ["قرأه النموذج. افتح الملف وقارن، ثم اعتمد."] };
  };

  /* ── الروابط: الترشيحُ في العنوان ── */
  const statusParam = tab === "WAITING" ? undefined : tab;
  const link = (patch: Partial<Params>) => {
    const next = new URLSearchParams();
    const merged: Params = { ...p, status: exact ?? statusParam, ...patch, page: undefined };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, String(v));
    const qs = next.toString();
    return qs ? `/documents?${qs}` : "/documents";
  };
  const pageLink = (n: number) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...p, page: String(n) })) if (v) next.set(k, String(v));
    return `/documents?${next.toString()}`;
  };

  /* الخيارُ المختار يبقى في قائمته ولو صار عددُه صفراً تحت اللسان الآخر — وإلّا ضاع اسمُ ما اخترته */
  const monthOptions = monthRows.flatMap((m) => (m.month ? [{ month: m.month, n: Number(m.n) }] : []));
  if (p.month && !monthOptions.some((m) => m.month === p.month)) monthOptions.unshift({ month: p.month, n: 0 });
  const supplierOptions = supplierRows
    .map((s) => ({ value: s.id ?? NO_SUPPLIER, label: s.id ? s.nameAr ?? "مورّد" : "مورّد غير معروف", n: Number(s.n) }))
    /* المجهولُ أوّلاً: هو ما ينتظر أكثرَ من غيره */
    .sort((a, b) => (a.value === NO_SUPPLIER ? -1 : b.value === NO_SUPPLIER ? 1 : 0));
  if (p.supplier && !supplierOptions.some((s) => s.value === p.supplier)) {
    const [chosen] = p.supplier === NO_SUPPLIER ? [] : await db.select({ nameAr: suppliers.nameAr }).from(suppliers).where(eq(suppliers.id, p.supplier)).limit(1);
    supplierOptions.unshift({ value: p.supplier, label: p.supplier === NO_SUPPLIER ? "مورّد غير معروف" : chosen?.nameAr ?? "مورّد", n: 0 });
  }

  const pages = Math.ceil(total / PAGE_SIZE);
  const filtered = Boolean(p.month || p.supplier || p.kind || q);

  /*
    صندوقُ الوارد الفارغ خبرٌ سارّ — ويبقى نافعاً: ما وصل مؤخّراً تحته،
    فمن فتح الصفحة يسأل «هل قُرئت فاتورةُ اليوم؟» يجد جوابه بلا لسانٍ آخر.
  */
  const recent = tab === "WAITING" && !filtered && rows.length === 0
    ? await db
        .select({
          id: documents.id, fileName: documents.fileName, status: documents.status, at: documents.uploadedAt, supplier: suppliers.nameAr,
          kind: documents.kind, number: invoices.invoiceNumber, totalMinor: sql<number | null>`coalesce(${invoices.totalMinor}, ${payments.amountMinor})`,
        })
        .from(documents)
        .leftJoin(suppliers, eq(suppliers.id, documents.supplierId))
        .leftJoin(invoices, eq(invoices.documentId, documents.id))
        .leftJoin(payments, eq(payments.documentId, documents.id))
        .orderBy(desc(documents.uploadedAt))
        .limit(6)
    : [];

  const tabs = [
    { id: "WAITING", label: "ينتظر المراجعة", count: nWaiting, href: link({ status: "NEEDS_REVIEW" }) },
    { id: "ARCHIVED", label: "المؤرشف", count: nArchived, href: link({ status: "ARCHIVED" }) },
    { id: "REJECTED", label: "المرفوض", count: nRejected, href: link({ status: "REJECTED" }) },
    { id: "ALL", label: "الكل", count: nAll, href: link({ status: "ALL" }) },
  ] as const;

  return (
    <PageShell
      user={user}
      width="wide"
      title="المستندات"
      intro="الفواتير والكشوف والإيصالات التي وصلتك. يظهر أولاً ما ينتظر قرارك، وكل مستند مرتبط بملفه في الدرايف."
      actions={beat ? <DrivePulse beat={beat} /> : undefined}
    >
      {freshDb ? (
        /* قاعدةٌ بلا مستند: لا ألسنة ولا أصفار — الخطوةُ الأولى وحدها */
        <EmptyState
          icon={Upload}
          title="لم يصل أي مستند بعد."
          hint="ارفع أول فاتورة بتصويرها بجوالك أو باختيار ملفها، أو زامن الدرايف ليقرأ النظام ما فيه، وسيظهر هنا كل ما يصل."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <LinkButton href="/upload" variant="primary" icon={Upload}>ارفع مستنداً</LinkButton>
              {canDecide && <LinkButton href="/documents/drive" variant="secondary" icon={FolderSync}>زامن الدرايف</LinkButton>}
            </div>
          }
        />
      ) : (
        <>
          {/* ── الحال أوّلاً، ثمّ البحث والترشيح في سطرٍ واحد ── */}
          <div className="space-y-3 border-b border-line pb-3">
            <LinkTabs
              label="حالة المستندات"
              items={tabs.map((t) => ({ href: t.href, label: t.label, count: t.count, active: tab === t.id }))}
            />
            {/*
              لسانٌ فارغٌ بلا تصفية لا يُعرض فوقه بحثٌ وثلاثةُ مرشِّحات — لا شيء فيه يُبحث.
              وعلى الجوّال تُطوى المرشِّحاتُ خلف زرٍّ بعددها (`FilterDrawer`) والبحثُ ظاهر.
            */}
            {(filtered || total > 0) && (
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <form action="/documents" className="relative flex min-w-0 items-center sm:w-72" role="search">
                <Search className="pointer-events-none absolute start-3 h-4 w-4 text-muted" strokeWidth={2} aria-hidden />
                <input
                  name="q"
                  type="search"
                  defaultValue={q ?? ""}
                  placeholder="ابحث باسم الملف…"
                  aria-label="ابحث باسم الملف"
                  dir="auto"
                  className="min-h-11 w-full rounded-lg border border-line-input bg-raised ps-9 pe-3 text-sm sm:min-h-9"
                />
                {p.month && <input type="hidden" name="month" value={p.month} />}
                {p.supplier && <input type="hidden" name="supplier" value={p.supplier} />}
                {p.kind && <input type="hidden" name="kind" value={p.kind} />}
                {/* البحثُ داخل اللسان المفتوح — و«الكلّ» لسانٌ لمن أراده */}
                <input type="hidden" name="status" value={exact ?? statusParam ?? "NEEDS_REVIEW"} />
              </form>
              <FilterDrawer active={[p.month, p.kind, p.supplier].filter(Boolean).length}>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:flex sm:flex-wrap sm:items-center">
              <FilterSelect
                label="الشهر"
                value={p.month ?? ""}
                options={[
                  { value: "", label: "كلّ الأشهر", href: link({ month: undefined }) },
                  ...monthOptions.map((m) => ({
                    value: m.month,
                    label: `${formatMonth(m.month)} (${m.n})`,
                    href: link({ month: m.month }),
                  })),
                ]}
              />
              <FilterSelect
                label="النوع"
                value={p.kind ?? ""}
                options={[
                  { value: "", label: "كلّ الأنواع", href: link({ kind: undefined }) },
                  ...kindRows.map((k) => ({
                    value: k.kind,
                    label: `${KIND_LABEL[k.kind] ?? k.kind} (${k.n})`,
                    href: link({ kind: k.kind }),
                  })),
                ]}
              />
              <FilterSelect
                label="المورّد"
                value={p.supplier ?? ""}
                options={[
                  { value: "", label: "كلّ المورّدين", href: link({ supplier: undefined }) },
                  ...supplierOptions.map((s) => ({ value: s.value, label: `${s.label} (${s.n})`, href: link({ supplier: s.value }) })),
                ]}
              />
              {filtered && (
                <Link href={link({ month: undefined, supplier: undefined, kind: undefined, q: undefined })} className={buttonClass("quiet", "sm")}>
                  امسح التصفية
                </Link>
              )}
              </div>
              </FilterDrawer>
            </div>
            )}
            {/* الترشيحُ الذي يُفتح كلَّ أسبوع يُحفَظ باسمه — على هذا الجهاز */}
            <Suspense fallback={null}>
              <SavedViews
                scope="documents"
                suggestedName={[
                  p.month ? formatMonth(p.month) : null,
                  p.kind ? KIND_LABEL[p.kind] ?? p.kind : null,
                  p.supplier ? supplierOptions.find((r) => r.value === p.supplier)?.label ?? null : null,
                  q ? `«${q}»` : null,
                ].filter(Boolean).join(" · ") || "طريقة العرض"}
              />
            </Suspense>
          </div>

          {tab === "WAITING" && teamCaptures > 0 && (
            /* كان الصندوقُ يقول «لا شيء ينتظر قرارك» و«يحتاج قرارك» يعدّ صورةً صوّرها الفريق — فالصورُ تُقال هنا */
            <Link href="/upload#team" className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-warn/30 bg-warn-bg px-4 py-3 text-[13px] font-bold text-warn hover:underline">
              <span>{teamCaptures === 1 ? "فاتورة صوّرها الفريق تنتظر اعتمادك" : teamCaptures === 2 ? "فاتورتان صوّرهما الفريق تنتظران اعتمادك" : <T s="{0} فواتير صوّرها الفريق تنتظر اعتمادك" a={[teamCaptures]} />}</span>
              <span className="shrink-0 text-xs">راجعها ←</span>
            </Link>
          )}

          {/* العدُّ فوق الفراغ يكرّر ما يقوله الفراغ نفسه */}
          {rows.length > 0 && (
            <p className="mt-4 text-xs text-muted">
              {countNoun(total, DOCUMENT)}
              {filtered ? " ضمن نتائج التصفية" : ""}
              {q ? <> <T s=" · نتائج البحث عن «{0}»" a={[<bdi key="0">{q}</bdi>]} /></> : null}
              {pages > 1 && <> <T s=" · صفحة {0} من {1}" a={[<span key="0" className="nums">{page}</span>, <span key="1" className="nums">{pages}</span>]} /></>}
            </p>
          )}

          <div className="mt-3">
            {rows.length === 0 ? (
              tab === "WAITING" && !filtered ? (
                /* صندوقُ الوارد الفارغ خبرٌ سارّ — ويُعرَض بابُ الأرشيف لمن جاء يبحث فيه */
                <>
                <EmptyState
                  compact
                  icon={CircleCheck}
                  title={teamCaptures > 0 ? "لا مستندات تنتظر قرارك غير صور الفريق أعلاه." : "لا توجد مستندات تنتظر قرارك."}
                  hint="تمّ اعتماد كل ما وصل أو رفضه. وما يصل لاحقاً بالرفع أو من الدرايف ويحتاج مراجعتك سيظهر هنا."
                  action={
                    <>
                      <LinkButton href={link({ status: "ARCHIVED" })} icon={Archive}>
                        <span><T s="اعرض المؤرشف ({0})" a={[nArchived]} /></span></LinkButton>
                      <LinkButton href="/upload" variant="primary" icon={Upload}>ارفع مستنداً</LinkButton>
                    </>
                  }
                />
                {recent.length > 0 && (
                  <section aria-labelledby="recent-docs" className="mt-8">
                    <h2 id="recent-docs" className="mb-3 text-[15px] font-bold">وصل مؤخراً</h2>
                    <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
                      {recent.map((d) => (
                        <li key={d.id}>
                          <Link
                            href={documentHref(d.id)}
                            className="flex min-h-12 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-hover"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block text-[13px] font-bold leading-snug [overflow-wrap:anywhere]" dir="auto">{d.supplier ?? d.fileName}</span>
                              {/* ما هو المستند لا اسمُ ملفّه: «فاتورة ضريبية · 26202601030» — واسمُ الملفّ لما لم يُعرف مورّدُه */}
                              <span className="block text-[11px] text-muted [overflow-wrap:anywhere]" title={d.fileName}>
                                {DOCUMENT_KIND_LABEL[d.kind] ?? DOCUMENT_KIND_LABEL.UNKNOWN}
                                {d.number && <> · <bdi dir="ltr">{d.number}</bdi></>}
                              </span>
                            </span>
                            {/* عرضٌ ثابت: الشارةُ بعده تختلف طولاً فكانت الفواصلُ العشريّة تتعرّج */}
                            {showAmounts && <span className="w-24 shrink-0 text-end text-[13px] font-bold">{d.totalMinor !== null && <Money minor={Number(d.totalMinor)} />}</span>}
                            <span className="w-24 shrink-0"><Badge tone={STATUS_BADGE[d.status]?.tone} dot>{STATUS_BADGE[d.status]?.text ?? d.status}</Badge></span>
                            <span className="hidden w-24 shrink-0 text-[11px] text-muted sm:block">{formatDay(d.at)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                </>
              ) : (
                <EmptyState
                  icon={FileSearch}
                  title={q ? `لا توجد هنا مستندات يحتوي اسمها على «${q}».` : "لا توجد مستندات تطابق هذه التصفية."}
                  hint={tab !== "ALL" ? "جرّب «الكل»، فقد تكون حالة المستند مختلفة، أو امسح التصفية." : "جرّب توسيع التصفية أو امسحها."}
                  action={
                    <>
                      {tab !== "ALL" && <LinkButton href={link({ status: "ALL" })}>ابحث في الكل</LinkButton>}
                      <LinkButton href={link({ month: undefined, supplier: undefined, kind: undefined, q: undefined })} variant="primary">
                        امسح التصفية
                      </LinkButton>
                    </>
                  }
                />
              )
            ) : tab === "WAITING" ? (
              <>
                {eligible > 0 && canDecide && showAmounts && (
                  <Callout
                    tone="ok"
                    icon={CircleCheck}
                    className="mb-4"
                    title={`${countNoun(eligible, DOCUMENT)} يمكن اعتمادها الآن دون مراجعة`}
                    action={<ConfirmEligible count={eligible} />}
                  >
                    هذه المستندات اجتمعت فيها الشروط، أو قُرئت كاملة ولم تُسجَّل فاتورتها بعد. بالضغط تُسجَّل وتُعتمد، وما لا يصح منها يبقى هنا مع سببه.
                  </Callout>
                )}
                <ul className="space-y-3" aria-label="مستندات تنتظر المراجعة">
                  {rows.map((r) => (
                    <WaitingCard
                      key={r.id}
                      row={r}
                      kindLabel={KIND_LABEL[r.kind] ?? r.kind}
                      why={whyWaiting(r)}
                      showAmounts={showAmounts}
                      canDecide={canDecide}
                    />
                  ))}
                </ul>
              </>
            ) : (
              <DataTable
                rows={rows}
                keyOf={(r) => r.id}
                /* كلُّ صفٍّ يفتح ملفًّا: فاتورتَه إن قُيِّدت، وإلّا ملفَّ المستند — لا صفَّ ميّتاً */
                hrefOf={(r) => (r.invoiceId && showAmounts ? invoiceHref(r.invoiceId) : documentHref(r.id))}
                /* ما ينتظر يُحدَّد ويُعتمَد جماعةً — لمن يعتمد ويرى المبالغ، كالاعتماد صفّاً صفّاً */
                selectable={canDecide && showAmounts
                  ? { label: (r) => r.invoiceNumber ? `${r.supplierName ?? "مستند"} ${r.invoiceNumber}` : r.fileName, when: (r) => isWaiting(r.status) }
                  : undefined}
                bulk={canDecide && showAmounts ? <DocumentsBulk /> : undefined}
                columns={[
                  {
                    key: "doc",
                    header: "المستند",
                    primary: true,
                    cell: (r) => (
                      <span className="flex min-w-0 items-center gap-3" title={r.fileName}>
                        <Monogram name={r.supplierName ?? KIND_LABEL[r.kind] ?? "م"} />
                        <span className="min-w-0">
                          <span className="block line-clamp-2 break-words font-bold">{r.supplierName ?? "مورّد غير معروف"}</span>
                          <span className="block truncate text-[11px] font-normal text-muted">
                            {r.invoiceNumber
                              ? <bdi className="nums">{r.invoiceNumber}</bdi>
                              : <span dir="ltr">{r.fileName}</span>}
                          </span>
                        </span>
                      </span>
                    ),
                  },
                  { key: "kind", header: "النوع", secondary: true, cell: (r) => <span className="text-ink-soft">{KIND_LABEL[r.kind] ?? r.kind}</span> },
                  { key: "month", header: "الشهر", cell: (r) => <span className="text-ink-soft">{r.periodMonth ? formatMonth(r.periodMonth) : "غير معروف"}</span> },
                  ...(showAmounts
                    ? [{
                        key: "amount", header: "المبلغ", numeric: true,
                        /* بلا فاتورةٍ لا مبلغ مقيَّد — «—» لا «0.00» */
                        cell: (r: Row) => r.totalMinor !== null ? <Money minor={r.totalMinor} /> : <span className="text-muted">لم يُقرأ</span>,
                      }]
                    : []),
                  {
                    key: "status",
                    header: "الحالة",
                    wrap: true,
                    cell: (r) => {
                      const st = STATUS_BADGE[r.status] ?? { text: r.status, tone: "muted" as Tone };
                      const j = rejections.get(r.id);
                      /* مؤرشفٌ فاتورةً أو «غير محدّد» ولا فاتورةَ قُيِّدت له: ليس «مؤرشفاً» بالأخضر — لا يراه المورّدُ ولا المستحقّات */
                      const unrecorded = r.status === "ARCHIVED" && !r.invoiceId
                        && (r.kind === "TAX_INVOICE" || r.kind === "SIMPLIFIED_INVOICE" || r.kind === "UNKNOWN");
                      return (
                        <span className="block space-y-1.5">
                          <Badge tone={unrecorded ? "warn" : st.tone} dot>{unrecorded ? "مؤرشف بلا فاتورة" : st.text}</Badge>
                          {unrecorded && (
                            <Link href={documentHref(r.id, "fix")} className="relative block text-[11px] font-bold text-accent hover:underline">
                              سجّلها ←
                            </Link>
                          )}
                          {r.status === "ARCHIVED" && r.taxStatus === "INVALID" && (
                            <span className="block text-[11px] text-danger">لا يصلح لخصم الضريبة</span>
                          )}
                          {r.status === "REJECTED" && (
                            <span className="block text-[11px] leading-relaxed text-muted [overflow-wrap:anywhere]">
                              {j
                                ? <><T s="رُفض في {0}{1}: {2}" a={[formatDay(j.at), j.by ? <Fragment key="1"> <T s=" بواسطة {0}" a={[<bdi key="0">{j.by}</bdi>]} /></Fragment> : null, j.reason ?? "بلا سبب مكتوب"]} /></>
                                : "مرفوض، ولا يوجد سبب مسجّل."}
                            </span>
                          )}
                          {r.status === "REJECTED" && canDecide && showAmounts && <RestoreDocument documentId={r.id} />}
                          {isWaiting(r.status) && (
                            <Link href={link({ status: "NEEDS_REVIEW", q: r.fileName })} className="relative block text-[11px] font-bold text-accent hover:underline">
                              راجعه ←
                            </Link>
                          )}
                        </span>
                      );
                    },
                  },
                  {
                    key: "drive",
                    header: "الملف",
                    cell: (r) =>
                      r.driveFileId ? (
                        <a
                          href={driveFileUrl(r.driveFileId)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-11 sm:min-h-8 items-center gap-1 text-xs font-bold text-ink-soft hover:text-accent"
                        >
                          <T s="{0}الدرايف" a={[<ExternalLink key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></a>
                      ) : (
                        <span className="text-xs text-muted">لا يوجد ملف</span>
                      ),
                  },
                ]}
              />
            )}
          </div>

          {pages > 1 && (
            <nav className="mt-5 flex items-center justify-between gap-3" aria-label="الصفحات">
              {page > 1 ? (
                <LinkButton href={pageLink(page - 1)} size="sm" icon={ArrowRight}>الأحدث</LinkButton>
              ) : <span />}
              <span className="text-xs text-muted">
                <T s="صفحة {0} من {1}" a={[<span key="0" className="nums">{page}</span>, <span key="1" className="nums">{pages}</span>]} /></span>
              {page < pages ? (
                <Link href={pageLink(page + 1)} className={buttonClass("secondary", "sm")}>
                  <T s="الأقدم{0}" a={[<ArrowLeft key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></Link>
              ) : <span />}
            </nav>
          )}
        </>
      )}
    </PageShell>
  );
}

/**
 * نبضُ الدرايف في رأس «المستندات»: آخرُ فحصٍ وحاله بلونٍ وكلمة، ويفتح لسان
 * «الدرايف». التعثّرُ أحمرُ بكلمته، والجهلُ «لم يُفحص بعد» — لا «يعمل» عن غير علم.
 */
function DrivePulse({ beat }: { beat: DriveHeartbeat }) {
  const state =
    beat.state === "preview" ? { dot: "bg-muted", text: "الدرايف: غير مربوط في نسخة التجربة" }
    : beat.state === "disconnected" ? { dot: "bg-danger", text: "الدرايف: غير مربوط بحسابك" }
    : beat.state === "failing" && beat.failure ? { dot: "bg-danger", text: `الدرايف: فشلت المزامنة ${timeAgo(beat.failure.at)}` }
    : beat.state === "ok" && beat.checkedAt ? { dot: "bg-ok", text: `الدرايف: آخر فحص ${timeAgo(beat.checkedAt)}` }
    : { dot: "bg-warn", text: "الدرايف: لم يُفحص بعد" };
  return (
    <Link href="/documents/drive" className={buttonClass("secondary", "sm")}>
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${state.dot}`} />
      {state.text}
    </Link>
  );
}
