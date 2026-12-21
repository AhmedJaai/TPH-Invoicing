import { redirect } from "next/navigation";
import { desc, eq, ne } from "drizzle-orm";
import { BookOpen, FileSpreadsheet, History, Link2 } from "lucide-react";
import { db } from "@/db";
import { salesImports } from "@/db/schema";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Badge, DataTable, EmptyState, LinkButton, LinkTabs, NoAccess, Section, type Column, type Tone } from "@/components/ui";
import { FoodicsStatusBar } from "@/components/foodics-status";
import { loadFoodicsStatus } from "@/services/foodics-sync.service";
import { FOODICS_API_ADAPTER } from "@/lib/foodics/orders";
import { InventoryImport } from "@/components/inventory-import";
import { CatalogImport } from "@/components/catalog-import";
import { RECIPE, SetupJourney, formatWeek } from "@/components/inventory-ui";
import { loadInventorySetup, setupProgress } from "@/services/inventory-overview.service";
import { PRODUCT, countNoun } from "@/lib/arabic";
import { addDays, formatDay, todayInRiyadh } from "@/lib/riyadh-time";
import { lastCompleteWeek, nextWeek } from "@/lib/inventory/week";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; tone: Tone }> = {
  IMPORTED: { label: "مكتمل", tone: "ok" },
  PARTIAL: { label: "جزئي", tone: "warn" },
  FAILED: { label: "فشل الاستيراد", tone: "danger" },
  DUPLICATE: { label: "مكرر", tone: "muted" },
  PENDING: { label: "لم يكتمل", tone: "warn" },
};

interface ImportRow {
  id: string;
  fileName: string;
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
  totalRows: number;
  importedRows: number;
  errorRows: number;
  createdAt: Date;
}

/**
 * الاستيراد — ملفّان يدخلان من هنا: الكتالوجُ مرّةً وعند تغيّره، ومبيعاتُ
 * الأسبوع كلَّ أحد.
 *
 * ── والترتيبُ يتبع الخطوة التالية ──
 *
 * بلا كتالوجٍ يُحسَب البيعُ بلا وصفة فيخرج الاستهلاكُ مجهولاً كلُّه. فمن لم
 * يرفع كتالوجاً بعد يرى الكتالوجَ أوّلاً، ومن رفعه يرى المبيعاتِ أوّلاً —
 * فعلَ كلِّ أحد.
 *
 * ── ولماذا سجلُّ الاستيرادات معروض ──
 *
 * «استوردتُ الملفّ» ليست «غُطّيت الفترة». والسجلُّ يقول أيّ فتراتٍ عندنا
 * وأيُّها لم يصل.
 */
export default async function SalesImportPage({
  searchParams,
}: {
  searchParams: Promise<{ src?: string }>;
}) {
  const { src } = await searchParams;
  const user = await currentUser();
  if (!user) redirect("/login?from=/inventory/import");
  if (!can(user.role, "inventory:view")) {
    return (
      <PageShell user={user} width="page" title="الاستيراد">
        <NoAccess what="الجرد" />
      </PageShell>
    );
  }

  /*
    سجلُّ الاستيراد كان ثلاثين سطراً أكثرُها «واجهة فودكس» كلَّ ساعة (٠ / ١ ، ٤ / ٨…)
    تدفن الملفّاتِ التي رفعها إنسان. فصار لسانين: الملفّاتُ المرفوعة، وقراءاتُ الواجهة.
  */
  const fromApi = src === "api";
  const [rows, setup, status, apiCount] = await Promise.all([
    db.select({
      id: salesImports.id,
      fileName: salesImports.fileName,
      status: salesImports.status,
      periodStart: salesImports.periodStart,
      periodEnd: salesImports.periodEnd,
      totalRows: salesImports.totalRows,
      importedRows: salesImports.importedRows,
      errorRows: salesImports.errorRows,
      createdAt: salesImports.createdAt,
    })
      .from(salesImports)
      .where(fromApi ? eq(salesImports.adapter, FOODICS_API_ADAPTER) : ne(salesImports.adapter, FOODICS_API_ADAPTER))
      .orderBy(desc(salesImports.createdAt))
      .limit(30),
    loadInventorySetup(),
    loadFoodicsStatus(),
    db.$count(salesImports, eq(salesImports.adapter, FOODICS_API_ADAPTER)),
  ]);
  /* الواجهةُ تعمل حين نجحت مزامنةٌ وآخرُ يومٍ قُرئ منها في اليومين الأخيرين (بتوقيت الرياض) */
  const apiLive = status.configured && status.lastOkAt !== null && status.lastDay !== null
    && status.lastDay >= addDays(todayInRiyadh(), -2);

  const progress = setupProgress(setup);
  const hasCatalog = progress.done.catalog;

  const columns: readonly Column<ImportRow>[] = [
    {
      key: "file", header: fromApi ? "القراءة" : "الملف", primary: true,
      cell: (r) => <span className="break-all font-bold">{r.fileName}</span>,
    },
    {
      key: "status", header: "الحالة",
      cell: (r) => <Badge tone={STATUS[r.status]?.tone} dot>{STATUS[r.status]?.label ?? r.status}</Badge>,
    },
    {
      key: "period", header: "الفترة",
      cell: (r) => r.periodStart && r.periodEnd
        ? formatWeek(r.periodStart, r.periodEnd)
        : <span className="text-muted">غير مقروءة</span>,
    },
    {
      key: "rows", header: "الصفوف", numeric: true,
      cell: (r) => (
        <span className="nums">
          {r.importedRows} / {r.totalRows}
          {r.errorRows > 0 && <span className="text-danger"> <T s=" · {0} لم تُقرأ" a={[r.errorRows]} /></span>}
        </span>
      ),
    },
    { key: "at", header: "تاريخ الرفع", secondary: true, cell: (r) => formatDay(r.createdAt) },
  ];

  return (
    <PageShell
      user={user}
      width="page"
      title="الاستيراد"
      intro={apiLive
        ? "المبيعات والكتالوج يُقرآن من فودكس مباشرة. الملفات هنا طريق بديل حين تتعطل الواجهة أو لفترة لم تُقرأ."
        : "من هنا ترفع ملفين من فودكس: كتالوج المقهى (مرة واحدة، ثم كلما تغيّر)، ومبيعات الأسبوع (كل يوم أحد). ارفعهما كما صدّرتهما من فودكس."}
      actions={setup.unmapped > 0
        ? <LinkButton href="/inventory/mapping" size="sm" icon={Link2}>{`${countNoun(setup.unmapped, PRODUCT)} تحتاج إلى ربط`}</LinkButton>
        : undefined}
    >
      {/* الجوابُ أوّلاً: هل تصل المبيعات وحدها؟ — فلا يُرفع ملفٌ لا حاجة إليه */}
      {status.configured && (
        <div className="mb-6">
          <FoodicsStatusBar status={status} canSync={can(user.role, "inventory:count")} />
        </div>
      )}

      {!progress.complete ? (
        <section aria-label="خطوات البداية" className="mb-10">
          <SetupJourney facts={setup} countHref="/inventory#start" />
        </section>
      ) : (
        <p className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-line bg-raised px-4 py-3 text-xs text-ink-soft shadow-raised">
          <span className="flex items-center gap-1.5"><T s="{0}الكتالوج: {1}" a={[<BookOpen key="0" className="h-3.5 w-3.5 text-muted" strokeWidth={2} aria-hidden />, <strong key="1" className="text-ink">{countNoun(setup.recipes, RECIPE)}</strong>]} /></span>
          <span className="flex items-center gap-1.5"><T s="{0}المبيعات حتى {1}" a={[<FileSpreadsheet key="0" className="h-3.5 w-3.5 text-muted" strokeWidth={2} aria-hidden />, <strong key="1" className="text-ink">{formatDay(setup.salesThrough)}</strong>]} /></span>
        </p>
      )}

      {/*
        الترتيبُ بـ`order` لا بموضعين في الشجرة: لو انتقل المكوّنُ من موضعٍ
        إلى آخر حين يُكتَب أوّلُ كتالوج لأعاد React تركيبَه، فتضيع نتيجةُ
        الاستيراد التي يعرضها — ويُكتَب الكتالوجُ ولا يُقال شيء.
      */}
      <div className="flex flex-col gap-10">
        <section id="sales" aria-labelledby="sales-title" className="scroll-mt-24">
          <SectionHead
            id="sales-title"
            n={hasCatalog ? undefined : 2}
            icon={FileSpreadsheet}
            title="مبيعات الأسبوع"
            hint="ملف Excel كما صدّرته من فودكس، من تقرير الطلبات أو تقرير مزيج الأصناف. منه يعرف النظام ما كان يُفترض أن يُصرف من المخزون."
          />
          {apiLive ? (
            <details className="group rounded-2xl border border-line bg-raised shadow-raised">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-bold text-ink-soft hover:text-ink">
                <span aria-hidden className="transition-transform group-open:-rotate-90">‹</span>
                المبيعات تصل من فودكس كل ساعة. ارفع ملفاً فقط لفترة لم تُقرأ
              </summary>
              <div className="border-t border-line p-4">
                <InventoryImport canImport={can(user.role, "inventory:count")} hasCatalog={hasCatalog} />
              </div>
            </details>
          ) : (
            <InventoryImport canImport={can(user.role, "inventory:count")} hasCatalog={hasCatalog} />
          )}
        </section>
        <section id="catalog" aria-labelledby="catalog-title" className={`scroll-mt-24 ${hasCatalog ? "" : "order-first"}`}>
          <SectionHead
            id="catalog-title"
            n={hasCatalog ? undefined : 1}
            icon={BookOpen}
            title={hasCatalog ? "الكتالوج: الأصناف والعبوات والوصفات" : "ابدأ بالكتالوج: الأصناف والعبوات والوصفات"}
            hint={hasCatalog
              ? "يحدد ما يُباع وما يُخزَّن وكم يدخل في كل مشروب. ارفعه من جديد كلما تغيّر، ولن يُستبدل ما كتبته بيدك."
              : "بدون الوصفات لا يعرف النظام ما استهلكته المبيعات، لذلك يأتي الكتالوج أولاً، ثم ملف المبيعات."}
          />
          <CatalogImport
            canEdit={can(user.role, "recipe:edit")}
            defaultFrom={nextWeek(lastCompleteWeek()).start}
          />
        </section>
      </div>

      <Section id="history" title="سجل الاستيراد" icon={History}>
        {apiCount > 0 && (
          <div className="mb-3">
            <LinkTabs
              label="مصدر الاستيراد"
              items={[
                { href: "/inventory/import#history", label: "ملفات مرفوعة", active: !fromApi },
                { href: "/inventory/import?src=api#history", label: "قراءات الواجهة", count: apiCount, active: fromApi },
              ]}
            />
          </div>
        )}
        <DataTable
          columns={columns}
          rows={rows}
          keyOf={(r) => r.id}
          searchOf={(r) => `${r.fileName} ${r.periodStart ?? ""} ${r.periodEnd ?? ""}`}
          searchLabel="ابحث باسم الملف أو التاريخ"
          empty={
            <EmptyState
              compact
              icon={FileSpreadsheet}
              title={fromApi ? "لم تُقرأ مبيعات من واجهة فودكس بعد." : apiCount > 0 ? "لم يُرفع ملف مبيعات بيد، فكلها من واجهة فودكس." : "لم يُستورد أي ملف مبيعات بعد."}
              hint="هنا يظهر كل ملف ترفعه، والفترة التي يغطيها، وما تعذّرت قراءته منه، لتعرف أي الأسابيع وصلت وأيها لم يصل."
            />
          }
        />
      </Section>
    </PageShell>
  );
}

function SectionHead({
  id, n, icon: Icon, title, hint,
}: {
  id: string;
  /** رقمُ الخطوة عند الإعداد وحده — وبعده كان «2» يسبق «1». */
  n?: number;
  icon: typeof BookOpen;
  title: string;
  hint: string;
}) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
        <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden />
        {n !== undefined && <span className="nums absolute -bottom-1 -start-1 grid h-5 w-5 place-items-center rounded-full border-2 border-surface bg-accent text-[10px] font-bold text-accent-ink">{n}</span>}
      </span>
      <div className="min-w-0">
        <h2 id={id} className="text-base font-bold">{title}</h2>
        <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted">{hint}</p>
      </div>
    </div>
  );
}
