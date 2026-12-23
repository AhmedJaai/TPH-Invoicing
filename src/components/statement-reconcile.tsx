"use client";

import Link from "next/link";
import { useCallback, useRef, useState, Fragment } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck, Copy, FileSearch, GitCompareArrows, MessageCircle, ScrollText, Upload } from "lucide-react";
import { postJson, request } from "@/lib/http-client";
import { INVOICE, LINE, countNoun } from "@/lib/arabic";
import { formatDay, formatRange } from "@/lib/riyadh-time";
import { whatsappHref } from "@/lib/supplier-edit";
import { Money } from "./money";
import { Badge, Callout, DataTable, EmptyState, Monogram, Section } from "./ui";
import { Sheet, toast } from "./ui-client";
import { StatementCreditAction } from "./statement-credit-action";
import { buttonClass } from "./ui-tokens";
import { T } from "@/components/i18n/t";
import { invoiceHref } from "@/lib/invoice-profile";

export interface ArchivedStatement {
  id: string;
  supplierName: string;
  supplierSlug: string | null;
  periodStart: string;
  periodEnd: string;
  fileName: string;
  /** `null` تعني «لم يُقرأ» — وتُعرَض «غير معروف» لا صفراً. */
  closingBalanceMinor: number | null;
  lineCount: number;
  /**
   * أسطرُ الفواتير وحدها (المدينة) — مقامُ «طُوبق». كان المقامُ كلَّ الأسطر، فكشفُ بيكوف
   * بسبع عشرة فاتورةً مطابَقةً كلَّها وخمسةِ أسطر سدادٍ يُقرأ «١٧ من ٢٢» كأنّ خمساً غابت.
   */
  invoiceLineCount: number;
  matchedCount: number;
  /** فواتيرُ يذكرها الكشفُ ولا ملفَّ لها عندنا — ومبلغُها */
  missingCount: number;
  missingMinor: number;
  /**
   * إشعاراتُ كشفه مقابلَ ما قيّدناه (`matchCreditNotes`). `unrecorded` «دائنٌ في الكشف بلا إشعار
   * مسجَّل» بمعرّف سطره — يُقيَّد منه بضغطة.
   */
  credits: {
    matched: number;
    suggested: number;
    unrecorded: { lineId: string; date: string; ref: string | null; amountMinor: number }[];
    notInStatement: number;
  };
}

export interface SupplierOption {
  id: string;
  nameAr: string;
}

interface Result {
  persisted: boolean;
  fileName: string;
  supplier: { id: string; nameAr: string; phoneE164?: string | null };
  period: { start: string; end: string };
  summary: {
    statementLines: number; ourInvoices: number; matched: number;
    missingFromArchive: number; amountMismatches: number; notInStatement: number;
    theirBilledMinor: number; theirPaidMinor: number; ourBilledMinor: number;
    billedDifferenceMinor: number; balanceArithmeticOk: boolean | null;
  };
  missing: { date: string; ref: string; amountMinor: number; unclear?: boolean }[];
  /** مرجعُه لا يطابق ولنا أكثرُ من فاتورةٍ باليوم والمبلغ — ليس ناقصاً */
  ambiguous?: { date: string; ref: string; amountMinor: number; candidates: string[] }[];
  /** طوبقت بالمبلغ واليوم لأنّ مرجعها مقروءٌ خطأً */
  misread?: { date: string; ref: string; invoiceNumber: string; amountMinor: number }[];
  mismatches: { invoiceNumber: string; theirsMinor: number; oursMinor: number; differenceMinor: number }[];
  extra: { invoiceNumber: string; date: string; amountMinor: number }[];
  /** أسطرٌ لم يُقرأ مبلغها أو تاريخها — لم تُطابَق ولم تُحذف. */
  unreadLines?: { date: string; description: string; amountText: string }[];
  /** إشعاراتُ كشفه مقابلَ ما قيّدناه — بالرقم ثمّ بالمبلغ بالهللة، والالتباسُ اقتراح */
  credits?: {
    matched: { date: string; ref: string; amountMinor: number; noteDate: string; by: "REF" | "AMOUNT" }[];
    suggested: { date: string; ref: string; amountMinor: number; why: string; candidates: { date: string; amountMinor: number; reference: string | null }[] }[];
    /** `lineId` في الكشف المحفوظ وحده — الفحصُ الذي لم يُحفظ لا يُقيَّد منه */
    unrecorded: { lineId: string | null; date: string; ref: string; amountMinor: number }[];
    reversesUnknown: { date: string; ref: string; amountMinor: number; invoiceNumber: string }[];
    notInStatement: { date: string; amountMinor: number; reference: string | null }[];
  };
  memo: string;
}

/** الطلبُ والنتيجةُ المشتركان: زرٌّ يُرسل، وحالُ انتظاره، وخطؤه بجانبه، ولوحُ النتيجة. */
function useReconcile() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);

  const send = useCallback(
    async (body: FormData, key: string) => {
      setBusy(key);
      setError(null);
      try {
        const r = await request<Result & { persisted?: boolean }>("/api/statement-reconcile", { method: "POST", body });
        if (!r.ok) {
          setError({ key, text: r.error });
          return;
        }
        setResult(r.data);
        if (r.data.persisted) router.refresh();
      } finally {
        setBusy(null);
      }
    },
    [router],
  );

  const sheet = (
    <Sheet
      open={result !== null}
      onClose={() => setResult(null)}
      size="lg"
      title={result ? `${result.supplier.nameAr} · ${formatRange(result.period.start, result.period.end)}` : "نتيجة المطابقة"}
      description={result ? (result.persisted ? "حُفظت النتيجة مع الكشف." : "هذا فحص فقط، ولم يُحفظ منه شيء.") : undefined}
      footer={<button type="button" onClick={() => setResult(null)} className={buttonClass("secondary")}>أغلق</button>}
    >
      {result && <ResultView result={result} />}
    </Sheet>
  );

  return { busy, error, send, sheet };
}

/**
 * الكشوفُ المؤرشفة ومطابقتُها.
 *
 * ما ينتظر أوّلاً: كشوفٌ أُرشفت ولم تُقرأ أسطرُها — والمطابقةُ هي التي
 * تقرؤها. ثمّ كلُّ الكشوف في جدولٍ يُبحث فيه. والنتيجةُ في لوحٍ فوق
 * الصفحة حيث ضُغط الزرّ — كانت تُلحَق بذيل الصفحة بعد قائمةٍ طويلة فلا
 * يُرى أنّ شيئاً حدث.
 */
export function StatementReconcile({ archived, canApprove = false }: { archived: ArchivedStatement[]; canApprove?: boolean }) {
  const { busy, error, send, sheet } = useReconcile();

  const match = (id: string) => {
    const f = new FormData();
    f.append("statementId", id);
    void send(f, id);
  };

  const pending = archived.filter((a) => a.lineCount === 0);

  return (
    <div className="min-w-0 space-y-10">
      {/* ── ما ينتظر: كشوفٌ بلا أسطرٍ مقروءة ── */}
      {pending.length > 0 && (
        <Section
          title="تنتظر المطابقة"
          icon={GitCompareArrows}
          count={pending.length}
          className="mt-0"
          hint="كشوف أُرشفت ولم تُقرأ أسطرها بعد. المطابقة تقرأ الأسطر وتقابل كل سطر بفواتيرك، فتكشف الفواتير التي سجّلها المورّد عليك ولم تصلك."
        >
          <ul className="space-y-2">
            {pending.map((a) => (
              <li key={a.id} className="rounded-xl border border-line bg-raised shadow-raised">
                <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                  <Monogram name={a.supplierName} className="h-9 w-9 text-sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block line-clamp-2 break-words text-[14px] font-bold">{a.supplierName}</span>
                    <span className="block text-[11px] text-muted">{formatRange(a.periodStart, a.periodEnd)}</span>
                  </span>
                  <span className="text-end">
                    <span className="block text-[11px] text-muted">رصيده الختامي</span>
                    <Closing minor={a.closingBalanceMinor} />
                  </span>
                  <button type="button" onClick={() => match(a.id)} disabled={busy !== null} className={buttonClass("primary", "sm")}>
                    <GitCompareArrows className="h-4 w-4" strokeWidth={2} aria-hidden />
                    {busy === a.id ? "يقرأ ويطابق…" : "طابق"}
                  </button>
                </div>
                {error?.key === a.id && <p role="alert" className="border-t border-line-soft bg-danger-bg px-4 py-2 text-xs text-danger sm:px-5">{error.text}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* ── كلُّ الكشوف ── */}
      <Section
        title="كل الكشوف المؤرشفة"
        icon={ScrollText}
        count={archived.length}
        className={pending.length > 0 ? "" : "mt-0"}
      >
        <DataTable
          rows={archived}
          keyOf={(a) => a.id}
          searchOf={(a) => `${a.supplierName} ${a.fileName}`}
          searchLabel="ابحث باسم المورّد"
          empty={
            <EmptyState
              compact
              icon={ScrollText}
              title="لا كشوف مؤرشفة بعد."
              hint="ارفع كشف المورّد من «الرفع» ليُؤرشف، ثم طابقه هنا. ويمكنك أيضاً فحصه قبل الأرشفة من الجانب."
            />
          }
          columns={[
            {
              key: "supplier",
              header: "المورّد والفترة",
              primary: true,
              cell: (a) => (
                <span className="flex min-w-0 items-center gap-2.5">
                  <Monogram name={a.supplierName} />
                  <span className="min-w-0">
                    {a.supplierSlug ? (
                      <Link href={`/suppliers/${a.supplierSlug}?tab=statements#detail`} className="relative block line-clamp-2 break-words font-bold hover:text-accent">{a.supplierName}</Link>
                    ) : (
                      <span className="block line-clamp-2 break-words font-bold">{a.supplierName}</span>
                    )}
                    <span className="block text-[11px] font-normal text-muted">{formatRange(a.periodStart, a.periodEnd)}</span>
                  </span>
                </span>
              ),
            },
            {
              key: "lines",
              header: "فواتيره",
              cell: (a) =>
                a.lineCount === 0 ? (
                  <Badge tone="warn" dot>لم تُقرأ</Badge>
                ) : a.invoiceLineCount === 0 ? (
                  <span className="whitespace-nowrap text-xs text-ink-soft">لا فواتير فيه</span>
                ) : (
                  <span className="whitespace-nowrap text-xs text-ink-soft">
                    <T s="طُوبق {0} من {1}" a={[<span key="0" className="nums">{a.matchedCount}</span>, <span key="1" className="nums">{a.invoiceLineCount}</span>]} /></span>
                ),
            },
            { key: "closing", header: "الرصيد الختامي", numeric: true, cell: (a) => <Closing minor={a.closingBalanceMinor} /> },
            {
              key: "act",
              header: "",
              align: "end",
              wrap: true,
              cell: (a) => (
                <span className="flex flex-col items-end gap-1">
                  <button type="button" onClick={() => match(a.id)} disabled={busy !== null} className={`${buttonClass(a.lineCount === 0 ? "primary" : "quiet", "sm")} relative whitespace-nowrap`}>
                    {busy === a.id ? "يقرأ ويطابق…" : a.lineCount > 0 ? "أعد المطابقة" : "طابق"}
                  </button>
                  {a.missingCount > 0 && (
                    <RecordMissing statementId={a.id} count={a.missingCount} minor={a.missingMinor} />
                  )}
                  {a.credits.unrecorded.length > 0 && <UnrecordedCredits lines={a.credits.unrecorded} canApprove={canApprove} />}
                  {error?.key === a.id && <span role="alert" className="max-w-56 text-[11px] text-danger">{error.text}</span>}
                </span>
              ),
            },
          ]}
        />
      </Section>
      {sheet}
    </div>
  );
}

/**
 * فحصُ كشفٍ وصل الآن قبل أرشفته — يُقرأ ويُطابَق ويُعرض ولا يُحفظ.
 */
export function StatementQuickCheck({
  suppliers,
  initialSupplierId,
}: {
  suppliers: SupplierOption[];
  /** المورّد الذي فُتحت الصفحة عليه من ملفّه — يُختار سلفاً. */
  initialSupplierId?: string;
}) {
  const { busy, error, send, sheet } = useReconcile();
  const inputRef = useRef<HTMLInputElement>(null);
  const [supplierId, setSupplierId] = useState(initialSupplierId ?? "");

  return (
    <>
      {/* ── فحصٌ سريع لكشفٍ وصل الآن ── */}
      <div className="rounded-xl border border-accent-line bg-accent-soft/50 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          <T s="{0}افحص كشفاً وصلك الآن" a={[<FileSearch key="0" className="h-4 w-4 text-accent" strokeWidth={2} aria-hidden />]} /></h2>
        <p className="mt-1 text-xs leading-relaxed text-ink-soft">
          يقرأ الكشف ويطابقه ويعرض النتيجة، ولا يحفظ منه شيئاً. لأرشفته ارفعه من «الرفع».
        </p>
        <label className="mt-3 block text-[11px] text-muted">
          <T s="المورّد{0}" a={[<select key="0"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className="mt-1 block min-h-11 w-full rounded-lg border border-line-input bg-raised px-2.5 text-sm sm:min-h-9"
          >
            <option value="">يحدّده النظام من الكشف</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>{x.nameAr}</option>
            ))}
          </select>]} /></label>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy !== null}
          className={`${buttonClass("primary", "sm")} mt-3 w-full`}
        >
          <Upload className="h-4 w-4" strokeWidth={2} aria-hidden />
          {busy === "upload" ? "يقرأ…" : "اختر ملف الكشف"}
        </button>
        <input
          ref={inputRef}
          aria-label="ملف كشف المورّد"
          type="file"
          accept=".pdf,image/*"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const body = new FormData();
            body.append("file", f);
            if (supplierId) body.append("supplierId", supplierId);
            void send(body, "upload");
          }}
        />
        {error?.key === "upload" && <p role="alert" className="mt-2 text-xs text-danger">{error.text}</p>}
      </div>
      {sheet}
    </>
  );
}

function Closing({ minor }: { minor: number | null }) {
  return minor === null
    ? <span className="text-[13px] font-medium text-muted">غير معروف</span>
    : <span className="text-[13px] font-bold"><Money minor={minor} /></span>;
}

/* ───────────────────── النتيجة ───────────────────── */

function Count({ label, value, tone }: { label: string; value: number; tone?: "ok" | "warn" | "danger" }) {
  const ink = tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : tone === "danger" ? "text-danger" : "";
  return (
    <div className="rounded-lg border border-line-soft bg-raised px-3 py-2.5">
      <p className="text-[11px] text-muted">{label}</p>
      <p className={`nums mt-1 text-lg font-bold leading-none ${ink}`}>{value}</p>
    </div>
  );
}

function ResultView({ result }: { result: Result }) {
  const s = result.summary;
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");
  /* العنوانُ يقول العددَ كاملاً — فالقائمةُ تُوسَّع إليه ولا تقف دونه بلا سبيل */
  const [allExtra, setAllExtra] = useState(false);
  const [allUnread, setAllUnread] = useState(false);
  const credits = result.credits;
  const creditOpen = (credits?.unrecorded.length ?? 0) + (credits?.suggested.length ?? 0) + (credits?.notInStatement.length ?? 0);
  const clean = s.missingFromArchive === 0 && s.amountMismatches === 0 && s.billedDifferenceMinor === 0 && creditOpen === 0;

  return (
    <div className="space-y-5">
      {clean ? (
        <Callout tone="ok" icon={CircleCheck} title="كشفه يطابق فواتيرك">
          لا فاتورة سجّلها عليك وليست عندك، ولا فروق في المبالغ.
        </Callout>
      ) : (
        <Callout tone={s.missingFromArchive > 0 ? "danger" : "warn"} icon={CircleAlert} title="كشفه يختلف عن فواتيرك">
          <T s="{0}{1}{2}المذكرة أسفله جاهزة لإرسالها إلى المورّد." a={[s.missingFromArchive > 0 && <Fragment key="0"><T s="{0} سجّلها عليك وليس لها ملف عندك. " a={[countNoun(s.missingFromArchive, INVOICE)]} /></Fragment>, s.amountMismatches > 0 && <Fragment key="1"><T s="و{0} فيها فرق في المبلغ. " a={[s.amountMismatches]} /></Fragment>, creditOpen > 0 && <Fragment key="2">وفي الإشعارات الدائنة ما يحتاج قرارك. </Fragment>]} /></Callout>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Count label="أسطر الكشف" value={s.statementLines} />
        <Count label="طُوبقت" value={s.matched} tone="ok" />
        <Count label="سجّلها عليك وليس لها ملف" value={s.missingFromArchive} tone={s.missingFromArchive ? "danger" : "ok"} />
        <Count label="فروق مبالغ" value={s.amountMismatches} tone={s.amountMismatches ? "warn" : "ok"} />
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-line-soft bg-sunken/50 p-3 text-xs sm:grid-cols-4">
        <div><dt className="text-[11px] text-muted">ما سجّله علينا</dt><dd className="mt-1 font-bold"><Money minor={s.theirBilledMinor} /></dd></div>
        <div><dt className="text-[11px] text-muted">فواتيره عندنا</dt><dd className="mt-1 font-bold"><Money minor={s.ourBilledMinor} /></dd></div>
        <div>
          <dt className="text-[11px] text-muted">الفرق</dt>
          <dd className={`mt-1 font-bold ${s.billedDifferenceMinor === 0 ? "text-ok" : "text-warn"}`}><Money minor={Math.abs(s.billedDifferenceMinor)} /></dd>
        </div>
        <div><dt className="text-[11px] text-muted">ما سدّدناه بحسب كشفه</dt><dd className="mt-1 font-bold"><Money minor={s.theirPaidMinor} /></dd></div>
      </dl>

      {result.unreadLines && result.unreadLines.length > 0 && (
        <Callout tone="warn" icon={CircleAlert} title={`${countNoun(result.unreadLines.length, LINE)} لم يُقرأ مبلغه أو تاريخه`}>
          <T s="لم تُطابَق ولم تُحذف، فراجعها في الكشف نفسه.{0}{1}" a={[<ul key="0" className="mt-1.5 space-y-0.5">
            {(allUnread ? result.unreadLines : result.unreadLines.slice(0, 12)).map((u, i) => (
              <li key={i} className="text-[11px]" dir="auto">
                <bdi className="nums">{u.date || "بلا تاريخ"}</bdi> · {u.description || "بلا وصف"} · <bdi className="nums">{u.amountText || "بلا مبلغ"}</bdi>
              </li>
            ))}
          </ul>, !allUnread && result.unreadLines.length > 12 && (
            <button key="1" type="button" onClick={() => setAllUnread(true)} className="mt-1.5 min-h-11 sm:min-h-8 text-[11px] font-bold text-accent hover:underline">
              <T s="اعرض الباقي ({0})" a={[<span key="0" className="nums">{result.unreadLines.length - 12}</span>]} /></button>
          )]} /></Callout>
      )}

      {s.balanceArithmeticOk === false && (
        <Callout tone="warn" icon={CircleAlert}>
          حساب الكشف نفسه غير صحيح: الرصيد الافتتاحي مع الحركات لا يساوي الرصيد الختامي المكتوب فيه.
        </Callout>
      )}

      {result.missing.length > 0 && (
        <section>
          <h3 className="text-sm font-bold text-danger"><T s="سجّلها عليك وليس لها ملف عندك: {0}" a={[result.missing.length]} /></h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">فاتورة ناقصة لن تراها حين تراجع أرشيفك، لأنها ليست فيه.</p>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-danger/25">
            {result.missing.map((m, i) => (
              <li key={i} className="flex items-center justify-between gap-3 bg-danger-bg px-3 py-2 text-xs">
                <bdi className="nums shrink-0 text-muted">{m.date}</bdi>
                <span className="min-w-0 flex-1 truncate" dir="auto">{m.ref}</span>
                {m.unclear && <Badge tone="warn">مرجع مقروء ملتبس</Badge>}
                <span className="shrink-0 font-bold"><Money minor={m.amountMinor} tone="danger" /></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(result.ambiguous?.length ?? 0) > 0 && (
        <section>
          <h3 className="text-sm font-bold text-warn"><T s="مرجعها لا يطابق، ولها عندك أكثر من فاتورة باليوم والمبلغ نفسيهما: {0}" a={[result.ambiguous!.length]} /></h3>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">ربما قُرئ المرجع خطأً. قارنها بورقة الكشف، ولا تسجّلها فاتورة جديدة.</p>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-warn/25">
            {result.ambiguous!.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-xs">
                <bdi className="nums shrink-0 text-muted">{m.date}</bdi>
                <span className="min-w-0 flex-1 truncate" dir="auto">{m.ref}</span>
                <span className="text-ink-soft"><T s="المرشّحة: {0}" a={[<bdi key="0" className="nums">{m.candidates.join("، ")}</bdi>]} /></span>
                <span className="shrink-0 font-bold"><Money minor={m.amountMinor} /></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(result.misread?.length ?? 0) > 0 && (
        <section>
          <h3 className="text-sm font-bold"><T s="مرجعها مقروء خطأً فطوبقت بالمبلغ واليوم: {0}" a={[result.misread!.length]} /></h3>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-line">
            {result.misread!.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <bdi className="nums shrink-0 text-muted">{m.date}</bdi>
                <span className="min-w-0 flex-1 truncate" dir="auto">{m.ref}</span>
                <span className="text-ink-soft"><T s="فاتورتنا {0}" a={[<bdi key="0" className="nums">{m.invoiceNumber}</bdi>]} /></span>
                <span className="shrink-0 font-bold"><Money minor={m.amountMinor} /></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {result.mismatches.length > 0 && (
        <section>
          <h3 className="text-sm font-bold text-warn">فروق في المبالغ</h3>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-warn/25">
            {result.mismatches.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-xs">
                <bdi dir="ltr" className="font-mono">{m.invoiceNumber}</bdi>
                <span className="text-ink-soft"><T s="عنده {0} · عندنا {1}" a={[<Money key="0" minor={m.theirsMinor} />, <Money key="1" minor={m.oursMinor} />]} /></span>
                <span dir="ltr" className="font-bold text-warn">{m.differenceMinor > 0 ? "+" : "−"}<Money minor={Math.abs(m.differenceMinor)} /></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {result.extra.length > 0 && (
        <section>
          <h3 className="text-sm font-bold"><T s="عندك ولم ترد في كشفه: {0}" a={[result.extra.length]} /></h3>
          <p className="mt-0.5 text-[11px] text-muted">تأكد أنها ليست مكررة عندك، وأنها لا تخص مورّداً آخر.</p>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-line">
            {(allExtra ? result.extra : result.extra.slice(0, 15)).map((m, i) => (
              <li key={i} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                <bdi dir="ltr" className="font-mono">{m.invoiceNumber}</bdi>
                <bdi className="nums text-muted">{m.date}</bdi>
                <span className="font-medium"><Money minor={m.amountMinor} /></span>
              </li>
            ))}
          </ul>
          {!allExtra && result.extra.length > 15 && (
            <button type="button" onClick={() => setAllExtra(true)} className={`${buttonClass("quiet", "sm")} mt-2`}>
              <T s="اعرض الباقي ({0})" a={[<span key="0" className="nums">{result.extra.length - 15}</span>]} /></button>
          )}
        </section>
      )}

      {credits && <CreditsView credits={credits} />}

      {/* ── مذكّرة الفروق ── */}
      <section>
        <h3 className="text-sm font-bold">مذكرة جاهزة للمورّد</h3>
        <pre dir="rtl" className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-sunken p-3 font-sans text-[11px] leading-relaxed">
          {result.memo}
        </pre>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              /* رفضُ إذن الحافظة يُسمَع ولا يمرّ صامتاً */
              try {
                await navigator.clipboard.writeText(result.memo);
                setCopied("ok");
                setTimeout(() => setCopied("idle"), 2000);
              } catch {
                setCopied("fail");
              }
            }}
            className={buttonClass("secondary", "sm")}
          >
            <Copy className="h-4 w-4" strokeWidth={2} aria-hidden />
            {copied === "ok" ? "✓ نُسخت" : "انسخ المذكرة"}
          </button>
          <a href={whatsappHref(result.supplier.phoneE164, result.memo)} target="_blank" rel="noreferrer" className={buttonClass("secondary", "sm")}>
            <T s="{0}أرسلها عبر واتساب" a={[<MessageCircle key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></a>
          {copied === "fail" && (
            <span role="alert" className="text-[11px] text-danger">المتصفح منع النسخ. حدّد نص المذكرة وانسخه بنفسك.</span>
          )}
        </div>
      </section>
    </div>
  );
}


/**
 * «قيّد الناقصة من الكشف» — فواتيرُ يذكرها كشفُ المورّد ولا ملفَّ لها: كانت خارج المستحقّ،
 * فبدت حوالتُه سداداً زائداً (غاناش). تُقيَّد بإقرار، ولا تُخصم ضريبتُها حتى يصل ملفُّها.
 */
function RecordMissing({ statementId, count, minor }: { statementId: string; count: number; minor: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* قد تكون بديلةً عن فاتورةٍ عندنا — يُسأل قبل أن يُحسب الشراءُ مرّتين */
  const [asked, setAsked] = useState<{ oldInvoiceId: string; oldNumber: string; text: string }[]>([]);
  async function run(acceptReissued = false) {
    setBusy(true);
    setError(null);
    const r = await postJson<{ message: string; created: number; reissued?: { oldInvoiceId: string; oldNumber: string; text: string }[] }>(
      "/api/statement-invoices", { statementId, ...(acceptReissued ? { acceptReissued } : {}) });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setAsked(r.data.reissued ?? []);
    if (r.data.message) toast({ tone: "ok", title: r.data.created > 0 ? "سُجّلت الفواتير الناقصة من الكشف" : "لم تُسجَّل فاتورة جديدة", body: r.data.message });
    if (r.data.created > 0 || !r.data.reissued?.length) router.refresh();
  }
  return (
    <span className="relative z-10 flex max-w-64 flex-col items-end gap-1 text-end">
      <span className="text-[11px] text-warn">
        <T s="{0} في الكشف ليس لها ملف ({1})" a={[count === 1 ? "فاتورة" : countNoun(count, INVOICE), <Money key="1" minor={minor} />]} /></span>
      {asked.length > 0 ? (
        <span className="flex flex-col items-end gap-1.5" role="alert">
          {asked.map((a) => (
            <span key={a.oldInvoiceId} className="text-[11px] leading-relaxed text-ink-soft">
              {a.text} <Link href={invoiceHref(a.oldInvoiceId)} className="font-bold text-accent hover:underline"><T s="افتح {0}" a={[<bdi key="0" className="nums">{a.oldNumber}</bdi>]} /></Link>
            </span>
          ))}
          <button type="button" onClick={() => void run(true)} disabled={busy} aria-busy={busy} className={`${buttonClass("secondary", "sm")} whitespace-nowrap`}>
            {busy ? "يسجّل…" : "شراء آخر، سجّلها"}
          </button>
        </span>
      ) : (
        <button type="button" onClick={() => void run()} disabled={busy} aria-busy={busy} className={`${buttonClass("secondary", "sm")} whitespace-nowrap`}>
          {busy ? "يسجّل…" : "سجّلها من الكشف"}
        </button>
      )}
      {error && <span role="alert" className="text-[11px] text-danger">{error}</span>}
    </span>
  );
}


/**
 * دائنٌ في الكشف بلا إشعار مسجَّل — في صفّ الكشف، بزرٍّ يقيّده من سطره. كان الإشعارُ يُذكر في كشف
 * المورّد ولا يقابله شيء، فيبقى ما عندنا له أكبرَ ممّا يطالب به.
 */
function UnrecordedCredits({ lines, canApprove }: { lines: { lineId: string; date: string; ref: string | null; amountMinor: number }[]; canApprove: boolean }) {
  return (
    <span className="relative z-10 flex max-w-72 flex-col items-end gap-1.5 text-end">
      <span className="text-[11px] text-warn">
        {lines.length === 1 ? "دائنٌ في الكشف بلا إشعار مسجَّل" : <T s="{0} أسطر دائنة في الكشف بلا إشعار مسجَّل" a={[<span key="0" className="nums">{lines.length}</span>]} />}
      </span>
      {lines.map((l) => (
        <span key={l.lineId} className="flex flex-col items-end gap-1">
          <span className="text-[11px] text-ink-soft">
            <bdi className="nums">{formatDay(l.date)}</bdi>{l.ref && <> · <bdi dir="auto">{l.ref}</bdi></>} · <Money minor={l.amountMinor} />
          </span>
          {canApprove && <StatementCreditAction statementLineId={l.lineId} />}
        </span>
      ))}
    </span>
  );
}

/** إشعاراتُ الكشف في لوح النتيجة: ما طوبق، وما يُقترح، وما لا يقابله شيء من الطرفين. */
function CreditsView({ credits }: { credits: NonNullable<Result["credits"]> }) {
  const any = credits.matched.length + credits.suggested.length + credits.unrecorded.length + credits.reversesUnknown.length + credits.notInStatement.length;
  if (any === 0) return null;
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-bold">الإشعارات الدائنة</h3>

      {credits.unrecorded.length > 0 && (
        <div>
          <p className="text-xs font-bold text-warn"><T s="دائنٌ في الكشف بلا إشعار مسجَّل: {0}" a={[<span key="0" className="nums">{credits.unrecorded.length}</span>]} /></p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">المورّد خصم هذا من حسابك ولم نسجّله، فما تدين له به عندنا أكبر من الحقيقة.</p>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-warn/25">
            {credits.unrecorded.map((m, i) => (
              <li key={m.lineId ?? i} className="flex flex-wrap items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-xs">
                <bdi className="nums shrink-0 text-muted">{m.date}</bdi>
                <span className="min-w-0 flex-1 truncate" dir="auto">{m.ref}</span>
                <span className="shrink-0 font-bold"><Money minor={m.amountMinor} /></span>
                {m.lineId
                  ? <StatementCreditAction statementLineId={m.lineId} />
                  : <span className="w-full text-[11px] text-muted sm:w-auto">أرشف الكشف ليُسجَّل الإشعار من سطره.</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {credits.suggested.length > 0 && (
        <div>
          <p className="text-xs font-bold text-warn"><T s="يشبه إشعاراً مسجّلاً ولم يُحسم: {0}" a={[<span key="0" className="nums">{credits.suggested.length}</span>]} /></p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">قارنه بورقة الإشعار، ولا تسجّله مرة ثانية إن كان هو نفسه.</p>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-warn/25">
            {credits.suggested.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-xs">
                <bdi className="nums shrink-0 text-muted">{m.date}</bdi>
                <span className="min-w-0 flex-1 truncate" dir="auto">{m.ref}</span>
                <span className="shrink-0 font-bold"><Money minor={m.amountMinor} /></span>
                <span className="w-full text-[11px] text-ink-soft">
                  {m.why} · <T s="المسجَّل: {0}" a={[m.candidates.map((c, j) => (
                    <span key={j}>{j > 0 && "، "}<Money minor={c.amountMinor} /> <bdi className="nums">{formatDay(c.date)}</bdi>{c.reference && <> <bdi dir="auto">{c.reference}</bdi></>}</span>
                  ))]} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {credits.notInStatement.length > 0 && (
        <div>
          <p className="text-xs font-bold text-warn"><T s="إشعار سجّلناه ولم يرد في كشفه: {0}" a={[<span key="0" className="nums">{credits.notInStatement.length}</span>]} /></p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">خصمناه من حسابه ولم يخصمه هو، فسيطالبك به. المذكرة أسفله تطلب منه قيده.</p>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-warn/25">
            {credits.notInStatement.map((n, i) => (
              <li key={i} className="flex items-center justify-between gap-3 bg-warn-bg px-3 py-2 text-xs">
                <bdi className="nums shrink-0 text-muted">{n.date}</bdi>
                <span className="min-w-0 flex-1 truncate" dir="auto">{n.reference ?? "بلا رقم"}</span>
                <span className="shrink-0 font-bold"><Money minor={n.amountMinor} /></span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {credits.reversesUnknown.length > 0 && (
        <div>
          <p className="text-xs font-bold">يلغي فاتورة ليست في سجلاتك</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">المورّد سجّل الفاتورة ثم ألغاها، فلا أثر لها على ما تدين له به، ولا تسجّلها إشعاراً.</p>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-line">
            {credits.reversesUnknown.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <bdi className="nums shrink-0 text-muted">{m.date}</bdi>
                <span className="min-w-0 flex-1 truncate" dir="auto">{m.ref}</span>
                <span className="shrink-0 font-bold"><Money minor={m.amountMinor} /></span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {credits.matched.length > 0 && (
        <div>
          <p className="flex items-center gap-1.5 text-xs font-bold text-ok">
            <CircleCheck className="h-4 w-4" strokeWidth={2} aria-hidden />
            <T s="يقابل إشعاراً مسجّلاً: {0}" a={[<span key="0" className="nums">{credits.matched.length}</span>]} />
          </p>
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-lg border border-line">
            {credits.matched.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <bdi className="nums shrink-0 text-muted">{m.date}</bdi>
                <span className="min-w-0 flex-1 truncate" dir="auto">{m.ref}</span>
                <span className="text-ink-soft">{m.by === "REF" ? "بالرقم والمبلغ" : "بالمبلغ"} · <T s="سجّلناه {0}" a={[<bdi key="0" className="nums">{formatDay(m.noteDate)}</bdi>]} /></span>
                <span className="shrink-0 font-bold"><Money minor={m.amountMinor} /></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
