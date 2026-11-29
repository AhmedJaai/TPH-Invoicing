"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/lib/http-client";
import { Check, ChevronDown, CircleCheck, CircleHelp, Equal, TriangleAlert } from "lucide-react";
import { buttonClass } from "./ui";
import { ReceiptForm } from "./inventory-receipt-form";
import { OpeningGrid } from "./inventory-opening-grid";
import type { StepRow } from "./inventory-count-steps";
import { Toolbar } from "./inventory-toolbar";
import { INVOICE, PRODUCT, countNoun } from "@/lib/arabic";
import { FLOW_ISSUES, triageFlow, type FlowGroup, type FlowIssue, type FlowTriage } from "@/lib/inventory/flow-triage";
import { T } from "@/components/i18n/t";

/**
 * ‏٢ · ما الذي دخل وما الذي خرج؟
 *
 * المعادلةُ التي ستُحاسِب، مكتوبةً لكلّ صنفٍ **قبل** أن يُعَدّ الرفّ:
 *
 *   افتتاحيّ + مشتريات ± إضافات − استهلاكٌ متوقَّع − هدر = المتوقَّع
 *
 * ── وكلُّ مجهولٍ فيها معه فعلُه ──
 *
 * «الرصيد الافتتاحيّ غير معروف» بلا زرٍّ جملةٌ صادقةٌ لا تنفع — وكانت
 * الشاشةُ تقولها ثمّ تترك صاحبَها يبحث عن صفحة إعداداتٍ ليُصلحه. فصار
 * بجانب كلّ مجهولٍ فعلُه: **أدخل الرصيد** · **أدخل الكمّيّة المستلَمة**،
 * ويُفتَح المحرِّرُ في السطر نفسه، ويعود بعد الحفظ إلى الجرد.
 *
 * ── و«لا مشتريات» غيرُ «مشترياتٌ مجهولة» ──
 *
 * الأولى صفرٌ بدليل: قرأنا الفواتيرَ والاستلاماتِ كلَّها ولم نجد شيئاً.
 * والثانيةُ بندٌ لا تُعرَف كمّيّتُه أو استلامٌ لم يُحسَم أهو فاتورة.
 * وخلطُهما يجعل كلَّ ما دخل «فرقاً».
 */
export interface ReceiptRow {
  id: string;
  productId: string;
  receivedOn: string;
  quantityText: string;
  costMinor: number | null;
  supplierName: string | null;
  documentRef: string | null;
  linkedInvoiceNumber: string | null;
  confirmedSeparate: boolean;
}

export interface DuplicateRow {
  receiptId: string;
  productId: string;
  invoiceLineId: string;
  invoiceNumber: string;
  supplierName: string;
  effectiveDate: string;
  basis: "SAME_QUANTITY" | "UNKNOWN_QUANTITY";
}

type Editor = { productId: string; kind: "opening" | "receipt" } | null;

export function FlowStep({
  countId,
  branchId,
  periodStart,
  periodEnd,
  defaultReceiptDate,
  rows,
  categories,
  receipts,
  duplicates,
  suppliers,
  purchaseLinks,
  outside = { links: 0, late: 0 },
  canEdit,
  canRecipes = false,
}: {
  countId: string;
  branchId: string | null;
  periodStart: string;
  periodEnd: string;
  defaultReceiptDate: string;
  rows: StepRow[];
  categories: { key: string; label: string }[];
  receipts: ReceiptRow[];
  duplicates: DuplicateRow[];
  suppliers: { id: string; name: string }[];
  purchaseLinks: ReactNode;
  /** ما ينتظره خارج الأصناف: بنودُ فواتيرٍ لا تدخل الجرد، وفواتيرُ متأخّرة بلا قرار. */
  outside?: { links: number; late: number };
  canEdit: boolean;
  canRecipes?: boolean;
}) {
  const [editor, setEditor] = useState<Editor>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [grid, setGrid] = useState(false);

  const receiptsBy = useMemo(() => group(receipts, (r) => r.productId), [receipts]);
  const duplicatesBy = useMemo(() => group(duplicates, (d) => d.productId), [duplicates]);
  const duplicateIds = useMemo(() => new Set(duplicatesBy.keys()), [duplicatesBy]);

  /* الجوابُ على الأصناف كلّها، لا على ما بقي بعد البحث */
  const all = useMemo(() => triageFlow(rows, duplicateIds, categories), [rows, duplicateIds, categories]);

  const q = query.trim().toLowerCase();
  const filtering = q !== "" || category !== "";
  const visible = useMemo(() => rows.filter((r) => {
    if (category && r.category !== category) return false;
    return q === "" || r.productName.toLowerCase().includes(q);
  }), [rows, category, q]);
  const shown = useMemo(() => triageFlow(visible, duplicateIds, categories), [visible, duplicateIds, categories]);

  const ctx: RowContext = {
    countId, branchId, periodStart, periodEnd, defaultReceiptDate, suppliers, canEdit, canRecipes,
    editor, setEditor, receiptsBy, duplicatesBy, linksWaiting: outside.links > 0,
  };

  return (
    <div className="space-y-6">
      <FlowAnswer
        triage={all}
        outside={outside}
        bulk={canEdit && all.byIssue.OPENING > 0 ? (
          <button type="button" onClick={() => setGrid((v) => !v)} aria-expanded={grid} className={buttonClass(grid ? "quiet" : "secondary", "sm")}>
            {grid ? "أغلق الجدول" : "أدخل الأرصدة دفعة واحدة"}
          </button>
        ) : null}
      />

      {grid && canEdit && (
        <OpeningGrid countId={countId} rows={rows} categories={categories} onDone={() => setGrid(false)} />
      )}

      {purchaseLinks}

      {rows.length > 0 && (
        <div>
          <Toolbar query={query} setQuery={setQuery} category={category} setCategory={setCategory} categories={categories} />

          {shown.total === 0 ? (
            <p className="rounded-xl border border-dashed border-line px-5 py-10 text-center text-sm text-muted">
              لا صنف يطابق هذه التصفية.
            </p>
          ) : (
            <div className="space-y-3">
              {shown.groups.map((g) => (
                <CategorySection key={`${g.key}:${filtering}`} group={g} openAll={filtering} ctx={ctx} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─────────────── الجوابُ أوّلاً: ما الجاهز، وما يحتاجك ─────────────── */

const ISSUE_CHIP: Record<FlowIssue, string> = {
  OPENING: "الرصيد الافتتاحي غير معروف",
  PURCHASES: "كمية المشتريات غير معروفة",
  DUPLICATE: "استلام ينتظر قرارك",
  RECIPE: "لا وصفة تستخدمه",
  BELOW_ZERO: "المتوقع تحت الصفر",
};

function FlowAnswer({ triage, outside, bulk }: {
  triage: FlowTriage<StepRow>;
  outside: { links: number; late: number };
  bulk: ReactNode;
}) {
  const clear = triage.total > 0 && triage.needs === 0;
  const Icon = clear ? CircleCheck : TriangleAlert;
  return (
    <section aria-labelledby="flow-answer" className="rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-5">
      <div className="flex items-start gap-3">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${clear ? "bg-ok-bg text-ok" : triage.total === 0 ? "bg-sunken text-muted" : "bg-warn-bg text-warn"}`}>
          <Icon className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="flow-answer" className="text-base font-bold leading-snug sm:text-lg">
            {triage.total === 0
              ? "لا صنف في نطاق هذا الجرد"
              : clear
                ? "كل الأصناف جاهزة للعدّ"
                : <T s="{0} يحتاجك قبل العدّ" a={[<span key="0" className="nums">{countNoun(triage.needs, PRODUCT)}</span>]} />}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
            {triage.total === 0
              ? "اختر الأصناف التي ستعدّها في الخطوة الأولى."
              : <T s="جاهز للعدّ {0} من {1}: متوقعه على الرف معروف." a={[<span key="0" className="nums font-bold text-ink">{triage.settled}</span>, <span key="1" className="nums">{triage.total}</span>]} />}
          </p>
        </div>
      </div>

      {(triage.needs > 0 || outside.links > 0 || outside.late > 0) && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="ما يحتاجك">
          {FLOW_ISSUES.filter((i) => triage.byIssue[i] > 0).map((i) => (
            <li key={i} className="rounded-lg bg-warn-bg px-2.5 py-1 text-[12px] leading-relaxed text-ink-soft">
              <T s="{0}: {1}" a={[<span key="0" className="nums font-bold text-warn">{countNoun(triage.byIssue[i], PRODUCT)}</span>, ISSUE_CHIP[i]]} />
            </li>
          ))}
          {outside.late > 0 && (
            <li className="rounded-lg bg-warn-bg px-2.5 py-1 text-[12px] leading-relaxed text-ink-soft">
              <T s="{0} جاءت بعد نهاية الجرد" a={[<span key="0" className="nums font-bold text-warn">{countNoun(outside.late, INVOICE)}</span>]} />
            </li>
          )}
          {outside.links > 0 && (
            <li className="rounded-lg bg-warn-bg px-2.5 py-1 text-[12px] leading-relaxed text-ink-soft">
              <T s="{0} من فواتير الأسبوع لا يدخل في الجرد" a={[<span key="0" className="nums font-bold text-warn">{countNoun(outside.links, PRODUCT)}</span>]} />
            </li>
          )}
        </ul>
      )}

      {bulk && <div className="mt-3">{bulk}</div>}

      <details className="group mt-3 border-t border-line-soft">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-xs font-medium text-ink-soft [&::-webkit-details-marker]:hidden">
          <CircleHelp className="h-4 w-4 text-muted" strokeWidth={2} aria-hidden />
          كيف يُحسب المتوقع على الرف؟
          <ChevronDown className="ms-auto h-3.5 w-3.5 transition-transform group-open:rotate-180" strokeWidth={2} aria-hidden />
        </summary>
        <p className="pb-1 text-xs leading-relaxed text-ink-soft">
          <T s="لكل صنف: ما كان على الرف، وما دخل، وما صُرف للمبيعات بحسب الوصفة السارية {0}. والناتج هو ما يُتوقع أن تجده. وما لا يُعرف يبقى «غير معروف» ولا يُحسب صفراً، {1} من خانته." a={[<strong key="0">وقت كل عملية بيع</strong>, <strong key="1">ويمكنك إدخاله</strong>]} />
        </p>
        <p className="pb-2 text-[11px] leading-relaxed text-muted">
          الرصيد الافتتاحي + المشتريات ± الإضافات − الاستهلاك المتوقع − الهدر = المتوقع
        </p>
      </details>
    </section>
  );
}

/* ─────────────── بابٌ بابٌ: ملخّصُه، وما يحتاجك مفتوحاً، والجاهزُ مطويّاً ─────────────── */

interface RowContext {
  countId: string;
  branchId: string | null;
  periodStart: string;
  periodEnd: string;
  defaultReceiptDate: string;
  suppliers: { id: string; name: string }[];
  canEdit: boolean;
  canRecipes: boolean;
  editor: Editor;
  setEditor: (e: Editor) => void;
  receiptsBy: Map<string, ReceiptRow[]>;
  duplicatesBy: Map<string, DuplicateRow[]>;
  /** في فواتير الأسبوع بنودٌ لم تُربط — فالمشترياتُ المجهولة قد تُحَلّ بالربط أعلاه */
  linksWaiting: boolean;
}

function CategorySection({ group: g, openAll, ctx }: { group: FlowGroup<StepRow>; openAll: boolean; ctx: RowContext }) {
  const total = g.needs.length + g.settled.length;
  return (
    <details open={openAll || g.needs.length > 0} className="group/cat rounded-2xl border border-line bg-raised shadow-raised">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden sm:px-5">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold leading-snug">{g.label}</span>
          <span className="mt-0.5 block text-[12px] text-muted">{countNoun(total, PRODUCT)}</span>
        </span>
        {g.needs.length > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-warn-bg px-2.5 py-1 text-[12px] font-bold text-warn">
            <TriangleAlert className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            <span><T s="{0} يحتاجك" a={[<span key="0" className="nums">{g.needs.length}</span>]} /></span>
          </span>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-ok-bg px-2.5 py-1 text-[12px] font-bold text-ok">
            <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
            كلها جاهزة
          </span>
        )}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform group-open/cat:rotate-180" strokeWidth={2} aria-hidden />
      </summary>

      <div className="border-t border-line-soft">
        {g.needs.length > 0 && (
          <ul className="divide-y divide-line-soft">
            {g.needs.map(({ row, issues }) => (
              <li key={row.productId} className="px-4 py-3.5 sm:px-5">
                <NeedRow row={row} issues={issues} ctx={ctx} />
              </li>
            ))}
          </ul>
        )}

        {g.settled.length > 0 && (
          <details open={openAll || g.needs.length === 0} className={`group/ready ${g.needs.length > 0 ? "border-t border-line-soft" : ""}`}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-xs font-bold text-ink-soft [&::-webkit-details-marker]:hidden sm:px-5">
              <Check className="h-3.5 w-3.5 text-ok" strokeWidth={2.5} aria-hidden />
              <span><T s="جاهز للعدّ ({0})" a={[<span key="0" className="nums">{g.settled.length}</span>]} /></span>
              <ChevronDown className="ms-auto h-3.5 w-3.5 transition-transform group-open/ready:rotate-180" strokeWidth={2} aria-hidden />
            </summary>
            <ul className="divide-y divide-line-soft border-t border-line-soft">
              {g.settled.map((row) => (
                <li key={row.productId}>
                  <SettledRow row={row} ctx={ctx} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </details>
  );
}

/** اسمُ الصنف كاملاً لا مقصوصاً، ووحدتُه، ومتوقَّعُه. */
function RowTitle({ row }: { row: StepRow }) {
  const bad = row.expected === null || row.expectedBelowZero;
  return (
    <div>
      <p className="text-[14px] font-bold leading-snug [overflow-wrap:anywhere]">{row.productName}</p>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-[11px] font-medium text-muted"><T s="بوحدة {0}" a={[row.unitLabel]} /></span>
        <p className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ${bad ? "bg-warn-bg text-warn" : "bg-accent-soft text-accent"}`}>
          <T s="{0}المتوقع على الرف:{1}" a={[<Equal key="0" className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />, row.expected === null ? <span key="1">غير معروف</span> : <bdi key="1" dir="ltr" className="nums">{row.expected}</bdi>]} />
        </p>
      </div>
    </div>
  );
}

/** صنفٌ يحتاجك: كلُّ ما ينقصه سطرٌ وبجانبه فعلُه، والمعادلةُ كاملةً مطويّةٌ تحته. */
function NeedRow({ row, issues, ctx }: { row: StepRow; issues: FlowIssue[]; ctx: RowContext }) {
  const { canEdit, canRecipes, setEditor } = ctx;
  const openOpening = () => setEditor({ productId: row.productId, kind: "opening" });
  const openReceipt = () => setEditor({ productId: row.productId, kind: "receipt" });
  return (
    <div>
      <RowTitle row={row} />
      <ul className="mt-3 space-y-2.5">
        {issues.map((i) => {
          if (i === "DUPLICATE") {
            return (
              <li key={i}>
                <DuplicateQuestion duplicates={ctx.duplicatesBy.get(row.productId) ?? []} canEdit={canEdit} />
              </li>
            );
          }
          const line = issueLine(i, row);
          const action = i === "OPENING" || i === "BELOW_ZERO"
            ? canEdit && <button type="button" onClick={openOpening} className={buttonClass("primary", "sm")}>{i === "OPENING" ? "أدخل الرصيد" : "صحّح الرصيد"}</button>
            : i === "PURCHASES"
              ? canEdit && <button type="button" onClick={openReceipt} className={buttonClass("primary", "sm")}>أدخل الكمية</button>
              : canRecipes && (
                /* المجهولُ هنا وصفةٌ غائبة — وموضعُ كتابتها الوصفات، بلا بحثٍ عنه */
                <Link href="/inventory/recipes" className={buttonClass("secondary", "sm")}>اكتب وصفة</Link>
              );
          return (
            <li key={i} className="flex items-center gap-3 border-s-2 border-warn/60 ps-3">
              <p className="min-w-0 flex-1 text-xs leading-relaxed">
                <span className="font-bold text-ink">{line.title}</span>
                <span className="block text-[11px] text-ink-soft">{line.hint}</span>
                {i === "PURCHASES" && ctx.linksWaiting && (
                  <a href="#purchase-links-title" className="mt-0.5 inline-flex min-h-11 items-center text-[11px] font-medium text-accent underline-offset-2 hover:underline sm:min-h-0">
                    أو اربط بنده في فواتير الأسبوع أعلاه
                  </a>
                )}
              </p>
              {action}
            </li>
          );
        })}
      </ul>
      <EquationFold row={row} ctx={ctx} />
      <RowEditors row={row} ctx={ctx} />
    </div>
  );
}

function issueLine(i: Exclude<FlowIssue, "DUPLICATE">, row: StepRow): { title: ReactNode; hint: string } {
  switch (i) {
    case "OPENING":
      return { title: "الرصيد الافتتاحي غير معروف", hint: "لا جرد سابق ولا رصيد مُدخل" };
    case "PURCHASES":
      return { title: "المشتريات غير معروفة", hint: "بند كميته غير معروفة، أو استلام لم يُقرَّر فيه" };
    case "RECIPE":
      return { title: "الاستهلاك المتوقع غير معروف", hint: "لا توجد وصفة تستخدمه" };
    case "BELOW_ZERO":
      return {
        title: <T s="المتوقع تحت الصفر: {0}" a={[<bdi key="0" dir="ltr" className="nums">{row.expected}</bdi>]} />,
        hint: "وهذا لا يكون: صُرف أكثر مما كان على الرف ودخل. غالباً رصيد افتتاحي أو شراء لم يُسجَّل، فصحّحه في خانته قبل العدّ",
      };
  }
}

/** صنفٌ جاهز: سطرٌ واحد يُفتح على معادلته. */
function SettledRow({ row, ctx }: { row: StepRow; ctx: RowContext }) {
  const editing = ctx.editor?.productId === row.productId;
  return (
    <details open={editing} className="group/row">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden sm:px-5">
        <span className="min-w-0 flex-1 text-[13px] font-medium leading-snug [overflow-wrap:anywhere]">{row.productName}</span>
        <bdi dir="ltr" className="nums shrink-0 text-[13px] font-bold text-ink">{row.expected}</bdi>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted transition-transform group-open/row:rotate-180" strokeWidth={2} aria-hidden />
      </summary>
      <div className="px-4 pb-3.5 sm:px-5">
        <p className="text-[11px] font-medium text-muted"><T s="{0} · بوحدة {1}" a={[row.categoryLabel, row.unitLabel]} /></p>
        <EquationTerms row={row} ctx={ctx} />
        {(ctx.receiptsBy.get(row.productId) ?? []).length > 0 && (
          <ReceiptList receipts={ctx.receiptsBy.get(row.productId)!} canEdit={ctx.canEdit} />
        )}
        <RowEditors row={row} ctx={ctx} />
      </div>
    </details>
  );
}

function EquationFold({ row, ctx }: { row: StepRow; ctx: RowContext }) {
  const receipts = ctx.receiptsBy.get(row.productId) ?? [];
  return (
    <details className="group/eq mt-2">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-ink-soft hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronDown className="h-3.5 w-3.5 transition-transform group-open/eq:rotate-180" strokeWidth={2} aria-hidden />
        <span>المعادلة كاملة{receipts.length > 0 ? <T s=" والاستلامات ({0})" a={[<span key="0" className="nums">{receipts.length}</span>]} /> : null}</span>
      </summary>
      <EquationTerms row={row} ctx={ctx} />
      {receipts.length > 0 && <ReceiptList receipts={receipts} canEdit={ctx.canEdit} />}
    </details>
  );
}

/* ─────────────── حدودُ المعادلة: كلُّ حدٍّ بقيمته ومصدرِه، والمجهولُ بفعله ─────────────── */

function EquationTerms({ row, ctx }: { row: StepRow; ctx: RowContext }) {
  const { canEdit, canRecipes, setEditor } = ctx;
  return (
    <dl className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Term
        op={null}
        label="الرصيد الافتتاحي"
        value={row.openingText}
        source={row.openingText === null ? "لا جرد سابق ولا رصيد مُدخل" : row.openingSourceLabel}
        action={canEdit ? (
          <button
            type="button"
            onClick={() => setEditor({ productId: row.productId, kind: "opening" })}
            className={buttonClass(row.openingText === null ? "primary" : "quiet", "sm")}
          >
            {row.openingText === null ? "أدخل الرصيد" : row.openingManual ? "عدّله" : "استبدله بنفسك"}
          </button>
        ) : undefined}
      />
      <Term
        op="+"
        label="المشتريات"
        value={row.purchasesText === null ? null : row.purchasesZero ? "لا مشتريات" : row.purchasesText}
        plain={row.purchasesZero}
        source={row.purchasesText === null
          ? "بند كميته غير معروفة، أو استلام لم يُقرَّر فيه"
          : `${row.manualReceiptsText !== null ? `منها ${row.manualReceiptsText} أُدخلت يدوياً` : "من الفواتير"}${row.supplierReturn ? " · وطُرح منها مرتجع للمورّد" : ""}`}
        action={canEdit ? (
          <button
            type="button"
            onClick={() => setEditor({ productId: row.productId, kind: "receipt" })}
            className={buttonClass(row.purchasesText === null ? "primary" : "quiet", "sm")}
          >
            أدخل كمية مستلمة
          </button>
        ) : undefined}
        extra={row.adjustmentsText !== null ? <><T s="± إضافات {0}" a={[<span key="0" className="nums">{row.adjustmentsText}</span>]} /></> : undefined}
      />
      <Term
        op="−"
        label="الاستهلاك المتوقع"
        value={row.consumptionText}
        source={row.consumptionText === null ? "لا توجد وصفة تستخدمه" : "من المبيعات حسب وصفاتها"}
        action={row.consumptionText === null && canRecipes ? (
          <Link href="/inventory/recipes" className={buttonClass("secondary", "sm")}>
            اكتب وصفة تستخدمه
          </Link>
        ) : undefined}
        extra={row.wasteText !== null ? <><T s="− هدر مسجّل {0}" a={[<span key="0" className="nums">{row.wasteText}</span>]} /></> : undefined}
      />
      <Term
        op="="
        label="المتوقع"
        value={row.expected}
        strong
        source={row.expected === null
          ? `غير معروف لأن ${[row.openingText === null && "الرصيد", row.purchasesText === null && "المشتريات", row.consumptionText === null && "الاستهلاك"].filter(Boolean).join(" و") || "أحد بنود المعادلة"} غير معروف. أكمله في خانته`
          /* رفٌّ تحت الصفر لا يكون — صُرف أكثرُ ممّا كان ودخل، فالناقصُ رصيدٌ أو شراء */
          : row.expectedBelowZero
            ? "تحت الصفر، وهذا لا يكون: صُرف أكثر مما كان على الرف ودخل. غالباً رصيد افتتاحي أو شراء لم يُسجَّل، فصحّحه في خانته قبل العدّ"
            : "يُقارن بما تعدّه"}
      />
    </dl>
  );
}

function RowEditors({ row, ctx }: { row: StepRow; ctx: RowContext }) {
  const { editor, setEditor } = ctx;
  if (editor?.productId !== row.productId) return null;
  return editor.kind === "opening" ? (
    <OpeningEditor countId={ctx.countId} row={row} onDone={() => setEditor(null)} />
  ) : (
    <ReceiptForm
      productId={row.productId}
      productName={row.productName}
      branchId={ctx.branchId}
      unitChoices={row.unitChoices}
      defaultUnit={row.unitChoices[row.unitChoices.length - 1]?.value ?? row.baseUnit}
      defaultDate={ctx.defaultReceiptDate}
      periodStart={ctx.periodStart}
      periodEnd={ctx.periodEnd}
      suppliers={ctx.suppliers}
      onDone={() => setEditor(null)}
    />
  );
}
/** حدٌّ في المعادلة — قيمتُه أو «غير معروف»، ومصدرُه، وفعلُه إن جُهل. */
function Term({
  op, label, value, source, action, extra, strong = false, plain = false,
}: {
  op: "+" | "−" | "=" | null;
  label: string;
  value: string | null;
  source: string;
  action?: React.ReactNode;
  extra?: React.ReactNode;
  strong?: boolean;
  /** قيمةٌ جملةٌ لا رقم — «لا مشتريات». */
  plain?: boolean;
}) {
  const unknown = value === null;
  return (
    <div className={`flex min-w-0 flex-col rounded-lg border px-3 py-2.5 ${
      unknown ? "border-warn/30 bg-warn-bg" : strong ? "border-accent-line bg-accent-soft/50" : "border-line-soft bg-sunken/60"
    }`}>
      <dt className="flex items-center gap-1 text-[11px] font-medium text-muted">
        {op && <span aria-hidden className="text-[13px] font-bold text-ink-soft">{op}</span>}
        {label}
      </dt>
      <dd className={`mt-1 text-[15px] font-bold leading-tight ${unknown ? "text-warn" : ""}`}>
        {unknown ? "غير معروف" : <span className={plain ? "text-[13px]" : "nums"}>{value}</span>}
      </dd>
      <dd className="mt-0.5 text-[11px] leading-relaxed text-muted">{source}</dd>
      {extra && <dd className="mt-0.5 text-[11px] text-ink-soft">{extra}</dd>}
      {action && <dd className="mt-auto pt-2">{action}</dd>}
    </div>
  );
}

/* ─────────────── محرِّرُ الرصيد الافتتاحيّ في سطره ─────────────── */

function OpeningEditor({ countId, row, onDone }: { countId: string; row: StepRow; onDone: () => void }) {
  const router = useRouter();
  const [value, setValue] = useState(row.openingManual && row.openingEntered ? row.openingEntered : "");
  const [unit, setUnit] = useState(
    row.openingManual && row.openingEnteredUnit ? row.openingEnteredUnit : row.unitChoices[row.unitChoices.length - 1]?.value ?? row.baseUnit,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(quantity: string | null) {
    setBusy(true);
    setError(null);
    const r = await postJson("/api/inventory/count", {
      action: "opening", countId, entries: [{ productId: row.productId, quantity, unit }],
    });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
    onDone();
  }

  return (
    <div className="mt-3 animate-rise rounded-xl border border-accent-line bg-accent-soft/40 p-4">
      <p className="text-[13px] font-bold"><T s="ما كان على الرف أول الأسبوع: {0}" a={[row.productName]} /></p>
      {row.openingText !== null && !row.openingManual && (
        <p className="mt-1 text-[11px] text-muted">
          <T s="الرصيد الحالي {0} {1}. ما تدخله يحل محله، ويُسجَّل مصدره «يدوي»." a={[row.openingText, row.openingSourceLabel]} /></p>
      )}
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-[11px] text-muted">
          <T s="الرصيد{0}" a={[<input key="0"
            type="text" inputMode="decimal" dir="ltr" autoFocus value={value}
            onChange={(e) => setValue(e.target.value)} disabled={busy} placeholder="5.2"
            className="nums mt-1 block min-h-11 w-24 rounded-lg border border-line-input bg-raised px-2 text-center text-base"
          />]} /></label>
        <label className="text-[11px] text-muted">
          <T s="الوحدة{0}" a={[<select key="0"
            value={unit} onChange={(e) => setUnit(e.target.value)} disabled={busy || row.unitChoices.length < 2}
            className="mt-1 block min-h-11 rounded-lg border border-line-input bg-raised px-2 text-sm"
          >
            {row.unitChoices.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
          </select>]} /></label>
        <button aria-busy={busy} type="button" disabled={busy || value.trim() === ""} onClick={() => void save(value.trim())} className={buttonClass("primary", "sm")}>
          احفظ الرصيد
        </button>
        {row.openingManual && (
          <button type="button" disabled={busy} onClick={() => void save(null)} className={buttonClass("secondary", "sm")}>
            احذف الرصيد المُدخل وأعده كما كان
          </button>
        )}
        <button type="button" disabled={busy} onClick={onDone} className={buttonClass("quiet", "sm")}>إلغاء</button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    </div>
  );
}

/* ─────────────── الاستلاماتُ المقيَّدة لهذا الصنف ─────────────── */

function ReceiptList({ receipts, canEdit }: { receipts: ReceiptRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [voiding, setVoiding] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function voidIt(id: string) {
    setBusy(true);
    setError(null);
    const r = await postJson("/api/inventory/receipt", { action: "void", receiptId: id, reason });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setVoiding(null);
    setReason("");
    router.refresh();
  }

  return (
    <ul className="mt-3 space-y-1.5 rounded-lg border border-line-soft bg-sunken/60 px-3 py-2.5 text-xs">
      {receipts.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="nums">{r.receivedOn}</span>
          <span className="nums font-bold">{r.quantityText}</span>
          <span className="text-muted">
            <T s="أُدخل يدوياً{0}{1}{2}{3}" a={[r.supplierName && ` · ${r.supplierName}`, r.documentRef && ` · ${r.documentRef}`, r.linkedInvoiceNumber && ` · هو نفسه فاتورة ${r.linkedInvoiceNumber}`, r.confirmedSeparate && " · شحنة منفصلة"]} /></span>
          {canEdit && voiding !== r.id && (
            <button type="button" onClick={() => setVoiding(r.id)} className={buttonClass("quiet", "sm")}>ألغِ الاستلام</button>
          )}
          {voiding === r.id && (
            <span className="flex w-full flex-wrap items-center gap-2">
              <input
                type="text" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
                placeholder="سبب الإلغاء" aria-label="سبب الإلغاء"
                className="min-h-11 min-w-0 flex-1 rounded-lg border border-line-input bg-raised px-3 text-sm"
              />
              <button
                type="button" disabled={busy || reason.trim().length < 3}
                onClick={() => void voidIt(r.id)} className={buttonClass("danger", "sm")}
              >
                ألغِ الاستلام (يبقى في السجل)
              </button>
              <button type="button" onClick={() => setVoiding(null)} className={buttonClass("quiet", "sm")}>إلغاء</button>
            </span>
          )}
        </li>
      ))}
      {error && <li className="text-danger">{error}</li>}
    </ul>
  );
}

/* ─────── استلامٌ قد يكون هو الفاتورة التي وصلت بعده ─────── */

function DuplicateQuestion({ duplicates, canEdit }: { duplicates: DuplicateRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resolve(receiptId: string, resolution: { kind: "LINK"; invoiceLineId: string } | { kind: "SEPARATE" }) {
    setBusy(true);
    setError(null);
    const r = await postJson("/api/inventory/receipt", { action: "resolve", receiptId, resolution });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
  }

  return (
    <div className="mt-3 rounded-xl border border-warn/25 bg-warn-bg p-3.5 text-xs">
      <p className="font-bold text-warn">
        كمية أدخلتها يدوياً قد تكون هي نفسها بنداً في فاتورة وصلت لاحقاً، فالمشتريات غير معروفة حتى تختار.
      </p>
      <ul className="mt-2 space-y-1.5">
        {duplicates.map((d) => (
          <li key={`${d.receiptId}:${d.invoiceLineId}`} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1">
              {d.supplierName} · {d.invoiceNumber} · <span className="nums">{d.effectiveDate}</span>
              <span className="text-muted">{d.basis === "SAME_QUANTITY" ? " (بالكمية نفسها)" : " (كميتها غير معروفة)"}</span>
            </span>
            {canEdit && (
              <>
                <button type="button" disabled={busy} onClick={() => void resolve(d.receiptId, { kind: "LINK", invoiceLineId: d.invoiceLineId })} className={buttonClass("primary", "sm")}>
                  هما شحنة واحدة، فاربطهما
                </button>
                <button type="button" disabled={busy} onClick={() => void resolve(d.receiptId, { kind: "SEPARATE" })} className={buttonClass("secondary", "sm")}>
                  شحنتان مختلفتان
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-danger">{error}</p>}
    </div>
  );
}

function group<T>(items: readonly T[], key: (t: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const list = out.get(k);
    if (list) list.push(it);
    else out.set(k, [it]);
  }
  return out;
}
