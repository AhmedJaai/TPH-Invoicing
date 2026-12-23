import { PRICE_GAP_LABEL } from "@/lib/price-watch";
import { Fragment } from "react";
import { and, asc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { issues, suppliers } from "@/db/schema";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { CreditNoteForm } from "@/components/credit-note-form";
import { returnableProducts } from "@/services/credit-note.service";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Ban, CircleAlert, CircleCheck, Copy, FileText, History, Landmark, ListOrdered,
  Receipt, ScanText, ShieldCheck, Trash2, TrendingUp, TriangleAlert, Wallet,
} from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { DetailFrame, type DetailMode } from "@/components/detail-frame";
import { RecordHistory } from "@/components/record-history";
import { Money } from "@/components/money";
import { LiveMoney } from "@/components/live-money";
import {
  Badge, DataTable, EmptyState, LinkButton, Meter, Monogram, NoAccess, Section, Timeline,
  type TimelineItem, type Tone, Fold,
} from "@/components/ui";
import { MarkInvoicePaid } from "@/components/mark-invoice-paid";
import { VoidHandPayment } from "@/components/void-hand-payment";
import { InvoiceFix } from "@/components/invoice-fix";
import { InvoiceLineQty } from "@/components/invoice-line-qty";
import { groupSameLines, trimQty } from "@/lib/invoice-lines-view";
import { InvoiceLinesFix } from "@/components/invoice-lines-fix";
import { DocumentReread } from "@/components/document-reread";
import { DocumentPaper } from "@/components/document-paper";
import { RejectDocument } from "@/components/reject-document";
import { loadInvoiceProfile, neighbours, type InvoiceProfile } from "@/services/invoice-profile.service";
import { evaluateInvoice, missingPillars } from "@/lib/invoice-findings";
import { InvoiceRejudge } from "@/components/invoice-rejudge";
import { InvoiceMerge } from "@/components/invoice-merge";
import { InvoiceRemoval } from "@/components/invoice-removal";
import { previewInvoiceRemoval } from "@/services/invoice-removal.service";
import { firstClosedMonth } from "@/services/month-guard";
import { ISSUE } from "@/lib/issue-codes";
import { FIELD_LABEL, LOW_CONFIDENCE, amountsAddUp, invoiceHref, weakFields } from "@/lib/invoice-profile";
import { TAX_LABEL } from "@/lib/invoice-filter";
import { isUntaxedInvoice, UNTAXED_LABEL } from "@/lib/invoice-tax-display";
import { companyConfig } from "@/config/drive";
import { formatRiyals, formatRiyalsDisplay, TOTAL_ROUNDING_TOLERANCE_MINOR } from "@/lib/money";
import { formatDay, formatMonth } from "@/lib/riyadh-time";
import { METHOD_LABEL, paymentStatusLabel } from "@/lib/payment-state";
import { actionLabel } from "@/lib/audit-labels";
import { ITEM, LINE, PAYMENT_RECORD, REASON, countNoun, countNounGen } from "@/lib/arabic";
import { txHref } from "@/lib/inspector";
import { monthOf } from "@/lib/filing";
import { T } from "@/components/i18n/t";
import { InvoiceKindChoice } from "@/components/invoice-kind-choice";
import { ITEM_KIND_LABEL } from "@/lib/finance/item-kind";
import { ItemKindPicker } from "@/components/item-kind-picker";
import { INVOICE_KIND_LABEL, kindEffect } from "@/lib/finance/invoice-kind";


/**
 * ملفّ الفاتورة.
 *
 * كانت الفاتورة — وهي ما يدور عليه النظام كلُّه — بلا صفحة. فصار لها ملفٌّ
 * واحد يجيب بالترتيب الذي يُسأل به:
 *   كم بقي عليها، وما الخطوةُ التالية؟ ← ما الذي فيها غير سليم؟ ← ممّ
 *   تكوّنت، وأتغيّر سعرٌ فيها؟ ← من أين دُفعت؟ ← من أين جاءت، ومن قرأها
 *   وبأيّ ثقة؟ ← ما الذي وقع عليها؟
 *
 * والرقمُ الأوّل «بقي عليها» لا «الإجمالي»: السؤالُ حين تُفتَح الفاتورة
 * «أعليّ شيء؟»، والإجمالي تحته بشريطٍ يقول كم سُدّد منه.
 */
export async function InvoiceView({
  params,
  searchParams,
  mode,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ act?: string }>;
  mode: DetailMode;
}) {
  const { id } = await params;
  /* «سجّل سدادها» من لوحة الأوامر يفتح الملفَّ والسؤالُ مطروح — لا «افتح ثمّ ابحث عن الزرّ» */
  const act = (await searchParams)?.act;
  const fullHref = invoiceHref(id);
  const user = await currentUser();
  if (!user) redirect(`/login?from=${encodeURIComponent(invoiceHref(id))}`);
  if (!can(user.role, "amounts:view")) {
    return (
      <DetailFrame mode={mode} fullHref={fullHref} width="page" user={user} title="فاتورة">
        <NoAccess what="الفواتير" />
      </DetailFrame>
    );
  }

  const p = await loadInvoiceProfile(id);
  if (!p) {
    /*
      رابطٌ إلى فاتورةٍ لم تعد: أُلغيت أو أُسقط مستندُها. «لم نجد الصفحة»
      العامّة لا تقول ذلك، وصاحبُ المقهى يظنّ العطبَ في النظام.
    */
    return (
      <DetailFrame mode={mode} fullHref={fullHref} width="page" user={user} title="فاتورة غير موجودة">
        <EmptyState
          icon={Receipt}
          title="هذه الفاتورة لم تعد في النظام."
          hint="ربما أُلغيت الفاتورة أو رُفض مستندها. يبقى أثر ذلك في سجل التدقيق، ولا يُمسّ ملفها في الدرايف."
          action={
            <>
              <LinkButton href="/purchases/invoices" variant="primary">كل الفواتير</LinkButton>
              <LinkButton href="/documents?status=REJECTED">المستندات المرفوضة</LinkButton>
              {can(user.role, "audit:view") && <LinkButton href="/settings/audit">سجل التدقيق</LinkButton>}
            </>
          }
        />
      </DetailFrame>
    );
  }

  const { invoice: inv, supplier, document: doc } = p;
  const { kind } = inv;
  const canEdit = can(user.role, "document:upload");
  /* مجموعُ البنود مبلغ — فتصحيحُه لمن يصحّح المبالغ */
  const canEditMoney = can(user.role, "invoice:edit");
  const canPay = can(user.role, "payment:approve");
  const canRemove = can(user.role, "invoice:remove");
  /* ملفُّها حُذف من الدرايف أو صار في سلّته (`FILE_MISSING_IN_DRIVE`) — فحذفُ القيد سؤالٌ مطروح */
  const [fileGone] = await db.select({ id: issues.id }).from(issues)
    .where(and(eq(issues.code, ISSUE.FILE_MISSING_IN_DRIVE), eq(issues.status, "OPEN"), eq(issues.entityId, doc.id))).limit(1);
  /* من «يحتاج قرارك» (`?act=remove`) تُفتح «حذف القيد» ومعاينتُها محسوبة — التنفيذُ نفسُه في معاملةٍ تُلغى */
  const removalPreview = canRemove && act === "remove"
    ? await previewInvoiceRemoval(inv.id, { mode: "release", reallocate: false }, user.id).catch(() => null)
    : null;
  /* الجارتان وقائمةُ المورّدين لا يعتمد أحدُهما على الآخر — يُطلَبان معاً */
  const [nav, supplierOptions, returnables] = await Promise.all([
    neighbours(supplier.id, inv.date, inv.id),
    canEdit
      ? db.select({ id: suppliers.id, name: suppliers.nameAr }).from(suppliers)
        .where(or(eq(suppliers.isActive, true), eq(suppliers.id, supplier.id))).orderBy(asc(suppliers.nameAr))
      : Promise.resolve([]),
    canPay ? returnableProducts(supplier.id) : Promise.resolve([]),
  ]);

  const verdict = evaluateInvoice(
    {
      kind: doc.kind,
      invoiceNumber: inv.number,
      sellerVat: inv.sellerVat,
      buyerVat: inv.buyerVat,
      subtotalMinor: inv.subtotalMinor,
      vatMinor: inv.vatMinor,
      totalMinor: inv.totalMinor,
      discountMinor: inv.discountMinor,
      chargesMinor: inv.chargesMinor,
      lineCount: p.lines.length,
    },
    { issuesInvoices: supplier.issuesInvoices, contractOnFile: supplier.contractOnFile },
    companyConfig.vatNumber,
  );
  const reasons = verdict.reasons;
  /*
    التاريخُ بعد اليوم ليس ركناً ضريبيّاً — لكنّه سببُ وصوله من «يحتاج قرارك». كان اللوحُ يقول
    «مستوفية، ولا ينقصها شيء» تحت بندٍ يقول «صحّح التاريخ»، فيُطلب ضغطتان للتصحيح.
  */
  const futureDated = todayInRiyadh(inv.date) > todayInRiyadh();
  const fixReasons = futureDated
    ? [{ code: "FUTURE_DATE", severity: "WARN" as const, what: `تاريخها ${formatDay(todayInRiyadh(inv.date))} بعد اليوم`, fix: "الأرجح أن القراءة أخطأت اليوم والشهر. صحّحه كما على الورقة." }, ...reasons]
    : reasons;
  /* الركنُ الناقص باسمه — يُقال بجانب «غير صالحة» */
  /* مورّدٌ بلا شهادةٍ ضريبيّة: لا يُسمّى ما ليس عنده «ناقصاً» (`invoice-tax-display.ts`) */
  const untaxed = isUntaxedInvoice({ vatMinor: inv.vatMinor, sellerVat: inv.sellerVat, supplierVat: p.supplier.vatNumber });
  const gaps = verdict.taxStatus === "VALID" || untaxed ? [] : missingPillars(reasons);
  /*
    الحالُ المحفوظة قديمة: حُسبت على قراءةٍ غيرِ ما في الصفّ اليوم. كانت الصفحةُ تقول
    «غير صالحة» وقائمةُ ما ينقص فارغة — تناقضٌ لا يُفهم. فيُقال، ويُعاد الحكمُ بضغطة.
  */
  const stale = verdict.taxStatus !== inv.taxStatus;
  /* كمّيّةُ البند تُصحَّح في مكانها — والشهرُ المقفل يمنعها، فلا يُعرَض قلمٌ يُرفَض */
  const monthClosed = stale || canEdit || canEditMoney ? (await firstClosedMonth(db, [inv.month])) !== null : false;
  /* البنودُ تُقيَّد قبل الضريبة — مجموعُها يوافق الصافي بريال (نادك ١٠٩٫٢٠ والصافي ١٣٦٫٥٠) */
  const linesSumMinor = p.lines.reduce((sum, l) => sum + l.lineTotalMinor, 0);
  const linesMismatch = p.lines.length > 0 && inv.subtotalMinor !== null
    && Math.abs(linesSumMinor - inv.subtotalMinor) > TOTAL_ROUNDING_TOLERANCE_MINOR;
  /* وما قاله `invoiceReasons` لا يُكرَّر بنصٍّ ثانٍ */
  const addsUp = reasons.some((r) => r.code === ISSUE.VAT_MATH_MISMATCH)
    ? null
    : amountsAddUp(inv.subtotalMinor, inv.vatMinor, inv.totalMinor, TOTAL_ROUNDING_TOLERANCE_MINOR, inv.discountMinor, inv.chargesMinor);
  const weak = weakFields(doc.fieldConfidence);
  /* ما ارتفع عن سعره المعتاد فعلاً — وما فرقُه الضريبةُ أو الوحدة بندٌ يُراجَع لا ارتفاع */
  /* الصنفُ الواحد في سبعةَ عشر سطراً ارتفاعٌ واحد لا سبعةَ عشر */
  const items = [...new Map(p.lines.map((l) => [l.item?.id ?? l.description, l])).values()];
  const risen = items.filter((l) => l.move?.direction === "up" && l.move.reason === null);
  const misread = items.filter((l) => l.move && l.move.direction !== "same" && l.move.reason !== null);
  /* ما هو للعلم (تقريبُ مورّد، بنودٌ معفاة) لا يُرفع إلى «ما يستحقّ الانتباه» */
  const problems = reasons.filter((r) => r.severity !== "INFO");
  /* الإلغاء يرفضه الخادمُ على فاتورةٍ عليها سدادٌ أو طوبقت بكشف — فلا يُعرَض زرٌّ يُرفَض */
  const cancellable = canEdit && p.allocations.length === 0 && p.statementLines.length === 0;
  const partial = !p.settled && p.paidMinor > 0;

  const taxTone: Tone = untaxed ? "muted" : inv.taxStatus === "VALID" ? "ok" : inv.taxStatus === "INVALID" ? "danger" : "muted";
  const payBadge = p.settled
    ? { tone: "ok" as Tone, text: "مسدّدة" }
    : partial
      ? { tone: "warn" as Tone, text: "مسدّدة جزئياً" }
      : { tone: "warn" as Tone, text: "غير مسدّدة" };

  /* ── خطُّ السداد: كلُّ دفعةٍ خُصم منها شيءٌ لهذه الفاتورة ومن أين خرجت ── */
  const payItems: TimelineItem[] = p.allocations.map((a) => {
    const undone = a.status === "REVERSED" || a.status === "VOID";
    return {
      id: a.paymentId,
      icon: undone ? CircleAlert : a.method === "BANK_TRANSFER" ? Landmark : Wallet,
      tone: undone ? "danger" : a.bankTxId ? "ok" : "accent",
      title: <><T s="خُصم لها {0} · {1}" a={[<Money key="0" minor={a.amountMinor} />, METHOD_LABEL[a.method] ?? a.method]} /></>,
      meta: formatDay(a.paidAt),
      body: (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {a.paymentAmountMinor !== a.amountMinor && <span><T s="من دفعة بمبلغ {0}" a={[<Money key="0" minor={a.paymentAmountMinor} />]} /></span>}
          <span className={undone ? "font-bold text-danger" : ""}>{paymentStatusLabel(a.status)}</span>
          <span aria-hidden>·</span>
          {a.bankTxId ? (
            <Link href={txHref(a.bankTxId)} className="font-bold text-accent hover:underline">افتح الحركة في البنك</Link>
          ) : a.method === "BANK_TRANSFER" ? (
            <span className="text-warn">لم تُطابَق بكشف البنك بعد</span>
          ) : (
            <span className="text-muted">لا تظهر في كشف البنك</span>
          )}
          {!undone && !a.bankTxId && !a.documentId && canPay && !monthClosed && <VoidHandPayment paymentId={a.paymentId} />}
        </span>
      ),
    };
  });

  /* ── ما وقع عليها: السجلّ بترتيبه، وأوّلُه أرشفتُها ── */
  const historyItems: TimelineItem[] = [
    ...p.history.map((h) => ({
      id: h.id,
      title: actionLabel(h.action),
      meta: formatDay(h.at),
      body: <bdi>{h.actor ?? "النظام"}</bdi>,
    })),
    { id: "archived", title: "أُرشفت الفاتورة", meta: formatDay(inv.createdAt), icon: FileText, body: doc.uploadedBy ? <><T s="رفعها {0}" a={[<bdi key="0">{doc.uploadedBy}</bdi>]} /></> : undefined },
  ];

  const seesAudit = can(user.role, "audit:view");

  const confidence = doc.fieldConfidence ? Object.entries(doc.fieldConfidence).sort(([, a], [, b]) => a - b) : [];

  return (
    <DetailFrame
      mode={mode}
      fullHref={fullHref}
      user={user}
      width="wide"
      title={`فاتورة ${inv.number}`}
      eyebrow={
        <Link href={`/suppliers/${supplier.slug}`} className="inline-flex items-center gap-2 font-bold text-ink-soft hover:text-accent">
          <Monogram name={supplier.nameAr} className="h-5 w-5 text-[10px]" />
          {supplier.nameAr}
        </Link>
      }
      intro={`بتاريخ ${formatDay(inv.date)} · تُحتسب في ${formatMonth(inv.month)}`}
      actions={
        <nav className="flex flex-wrap gap-2" aria-label="التنقل بين فواتير المورّد">
          {nav.newer && <LinkButton href={invoiceHref(nav.newer)} size="sm">→ الأحدث</LinkButton>}
          {nav.older && <LinkButton href={invoiceHref(nav.older)} size="sm">الأقدم ←</LinkButton>}
          <LinkButton href={`/suppliers/${supplier.slug}`} size="sm">صفحة المورّد</LinkButton>
        </nav>
      }
    >
      {/* ── الحالُ والخطوةُ التالية ── */}
      <section
        aria-label="المبلغ المتبقي"
        className={`ui-lead grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-2xl border border-line bg-raised shadow-raised ${p.settled ? "" : "@3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"}`}
      >
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            {/* المسدّدةُ يقولها السطرُ الكبير تحتها */}
            {!p.settled && <Badge tone={payBadge.tone} dot>{payBadge.text}</Badge>}
            <Link href="#tax" className="rounded-full">
              <Badge tone={taxTone} dot={!untaxed}>{untaxed ? UNTAXED_LABEL : (TAX_LABEL[inv.taxStatus as keyof typeof TAX_LABEL] ?? inv.taxStatus)}</Badge>
            </Link>
            {inv.taxStatus !== "VALID" && gaps.length > 0 && (
              <span className="text-xs text-ink-soft"><T s="ينقصها: {0}" a={[<b key="0" className="text-ink">{gaps.join("، ")}</b>]} /></span>
            )}
            {kind !== "GOODS" && <Badge tone="info">{INVOICE_KIND_LABEL[kind]}</Badge>}
          </div>
          {!p.settled && <p className="mt-5 text-xs font-bold text-muted">المتبقي عليها</p>}
          <p className={`${p.settled ? "mt-5" : "mt-1.5"} text-[2.2rem] font-bold leading-none tracking-tight sm:text-[2.6rem] ${p.settled ? "text-ok" : ""}`}>
            {p.settled ? (
              <span className="inline-flex items-center gap-2">
                <CircleCheck className="h-8 w-8" strokeWidth={2} aria-hidden />
                <span className="text-[1.6rem] sm:text-[1.9rem]">مسدّدة بالكامل</span>
              </span>
            ) : (
              <LiveMoney minor={p.remainingMinor} currency />
            )}
          </p>
          <div className="mt-5 max-w-md">
            {inv.totalMinor > 0 && (
              <Meter value={Math.min(p.paidMinor, inv.totalMinor)} max={inv.totalMinor} tone={p.settled ? "ok" : "accent"} label="ما سُدّد من الإجمالي" />
            )}
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <span><T s="الإجمالي {0}" a={[<b key="0" className="text-ink"><Money minor={inv.totalMinor} /></b>]} /></span>
              <span>
                <T s="المسدّد {0}{1}" a={[<b key="0" className="text-ink"><Money minor={p.paidMinor} /></b>, p.allocations.length > 0 ? ` في ${countNounGen(p.allocations.length, PAYMENT_RECORD)}` : " · لم يُسجَّل سداد"]} /></span>
            </p>
          </div>
        </div>

        {/* المسدّدةُ لا خطوةَ لها — نصفُ البطاقة كان يقول «لا شيء مطلوب منك» */}
        {!p.settled && <div className="border-t border-line bg-sunken/50 p-5 sm:p-6 @3xl:border-s @3xl:border-t-0">
          <p className="mb-3 text-xs font-bold text-muted">الخطوة التالية</p>
          {canPay ? (
            <>
              <MarkInvoicePaid invoiceId={inv.id} label={formatRiyals(p.remainingMinor)} layout="panel" startOpen={act === "pay"} invoiceDay={todayInRiyadh(inv.date)} />
              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                إن سُدّدت بحوالة من حساب المقهى وكشفها في الطريق، فانتظر الكشف لتُطابَق الدفعة تلقائياً.
              </p>
              <CreditNoteForm invoiceId={inv.id} today={todayInRiyadh()} returnables={returnables} />
            </>
          ) : (
            <p className="text-sm leading-relaxed text-ink-soft">
              تُطابَق الفاتورة حين تظهر حوالتها في كشف البنك. أما تسجيل السداد فلمن يملك صلاحية اعتماده.
            </p>
          )}
        </div>}
      </section>

      {/*
        ── ما يستحقّ الانتباه ──

        كلُّ سطرٍ هنا مشتقٌّ لا مخزَّن، ومعه موضعُ علاجه. ولا يُعرَض القسم
        حين لا شيء: فراغُه هو الخبر.
      */}
      {(fileGone || stale || doc.origin === "STATEMENT_LINE" || p.twins.length > 0 || addsUp === false || weak.length > 0 || problems.length > 0 || risen.length > 0) && (
        <ul className="mt-4 space-y-2" aria-label="تنبيهات تستحق انتباهك">
          {fileGone && (
            <Notice tone="danger" icon={CircleAlert} href={canRemove ? "#remove" : "/documents/drive"} cta={canRemove ? "احذف القيد" : "افتح الدرايف"}>
              {p.allocations.length > 0
                ? "ملف هذه الفاتورة لم يعد في الدرايف، وعليها سداد. إن حذفته لأنه مكرّر أو استبدلته بغيره فاحذف قيدها، ويعود سدادها رصيداً أو ينتقل إلى الفاتورة الأخرى. وإن حُذف خطأً فاستعده من سلة الدرايف."
                : "ملف هذه الفاتورة لم يعد في الدرايف. إن حذفته لأنه مكرّر أو استبدلته بغيره فاحذف قيدها، وإن حُذف خطأً فاستعده من سلة الدرايف."}
            </Notice>
          )}
          {p.twins.map((t) => (
            <Notice
              key={t.id}
              tone="warn"
              icon={Copy}
              href={invoiceHref(t.id)}
              cta="قارنها"
              extra={canEdit && (
                <InvoiceMerge
                  current={{ id: inv.id, number: inv.number, fileName: doc.fileName, driveFileId: doc.driveFileId, older: isOlder(inv, t), virtual: doc.origin === "STATEMENT_LINE" }}
                  twin={{ id: t.id, number: t.number, fileName: t.fileName, driveFileId: t.driveFileId, older: !isOlder(inv, t), virtual: t.origin === "STATEMENT_LINE" }}
                />
              )}
            >
              <T s="توجد فاتورة أخرى من {0} بالإجمالي نفسه ({1}) بتاريخ {2}، ورقمها {3}. قد يكونان طلبين مختلفين أو فاتورة مكررة، فقارن بنودهما قبل أن تسدّد الاثنتين." a={[supplier.nameAr, formatRiyalsDisplay(t.totalMinor), formatDay(t.date), <bdi key="3" className="nums">{t.number}</bdi>]} /></Notice>
          ))}
          {doc.origin === "STATEMENT_LINE" && (
            <Notice tone="warn" icon={ScanText} href="#tax" cta="اطلبها">
              <T s="سُجّلت هذه الفاتورة من كشف المورّد وليس لها ملف عندنا. تدخل في المبلغ المستحق، ولا تُخصم ضريبتها حتى يصل ملفها. اطلبها من {0}، وحين ترفعها تحل محل هذا السجل نفسه دون تكرار." a={[supplier.nameAr]} /></Notice>
          )}
          {stale && (
            <li className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/30 bg-warn-bg px-4 py-3 text-sm text-warn">
              <TriangleAlert className="h-4 w-4 shrink-0" strokeWidth={2.25} aria-hidden />
              <span className="min-w-0 flex-1 leading-relaxed">
                <T s="الحالة الضريبية المحفوظة «{0}» قديمة، وبيانات الفاتورة الحالية تجعلها «{1}»{2}.{3}" a={[TAX_LABEL[inv.taxStatus as keyof typeof TAX_LABEL] ?? inv.taxStatus, TAX_LABEL[verdict.taxStatus as keyof typeof TAX_LABEL] ?? verdict.taxStatus, gaps.length > 0 && <Fragment key="2"> <T s=" (ينقصها: {0})" a={[gaps.join("، ")]} /></Fragment>, monthClosed && <Fragment key="3"> <T s=" وشهر {0} مقفل، فأعد فتحه لتصحيحها، لأنها تؤثر في إقراره الضريبي." a={[formatMonth(inv.month)]} /></Fragment>]} /></span>
              {canEdit && !monthClosed && <InvoiceRejudge invoiceId={inv.id} />}
            </li>
          )}
          {addsUp === false && (
            <Notice tone="danger" icon={CircleAlert} href="#tax" cta="صحّحها">
              مجموع الصافي والضريبة يختلف عن الإجمالي بأكثر من ريال، فربما قُرئ أحد المبالغ خطأً.
            </Notice>
          )}
          {problems.length > 0 && (
            <Notice
              tone={problems.some((r) => r.severity === "BLOCKER") ? "danger" : "warn"}
              icon={problems.some((r) => r.severity === "BLOCKER") ? CircleAlert : TriangleAlert}
              href="#tax"
              cta="عالجها"
            >
              {problems[0].what}
              {problems.length > 1 && ` (ومعه ${countNoun(problems.length - 1, REASON)} غيره)`}.
            </Notice>
          )}
          {weak.length > 0 && (
            <Notice tone="warn" icon={ScanText} href="#source" cta="راجع المصدر">
              <T s="قرأ النظام {0} بثقة ضعيفة، فقارنه بالورقة وصحّح ما يخالفها." a={[weak.join(" و")]} /></Notice>
          )}
          {risen.length > 0 && (
            <Notice tone="warn" icon={TrendingUp} href="#lines" cta="انظر البنود">
              {risen.length === 1
                ? `ارتفع سعر «${risen[0].description}» ${risen[0].move?.percent ?? "?"}٪ عن سعره المعتاد.`
                : `ارتفعت أسعار ${countNoun(risen.length, ITEM)} عن سعرها المعتاد.`}
            </Notice>
          )}
          {misread.length > 0 && (
            <Notice tone="warn" icon={ScanText} href="#lines" cta="انظر البنود">
              {misread.length === 1
                ? `سعر «${misread[0].description}» يبعد عن المعتاد بما لا يشبه تغيّر سعر: ${PRICE_GAP_LABEL[misread[0].move!.reason!]}.`
                : `${countNoun(misread.length, ITEM)} بسعرٍ يبعد عن المعتاد بما لا يشبه تغيّر سعر — الأرجح أنها قُرئت خطأً، فصحّح الكمية أو السعر.`}
            </Notice>
          )}
        </ul>
      )}

      <div className="mt-10 @4xl:grid @4xl:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] @4xl:gap-10">
        <div className="min-w-0">
          {/* ── البنود ── */}
          <Section
            id="lines"
            icon={ListOrdered}
            title="البنود"
            count={p.lines.length > 0 ? p.lines.length : undefined}
            action={canEditMoney && !monthClosed && p.lines.length > 0
              ? <InvoiceLinesFix
                  invoiceId={inv.id}
                  lines={p.lines.map((l) => ({ id: l.id, description: l.description, qty: l.qty, lineTotalMinor: l.lineTotalMinor }))}
                  netMinor={inv.subtotalMinor}
                  mismatch={linesMismatch}
                />
              : undefined}
            hint={linesMismatch && inv.subtotalMinor !== null
              ? `مجموع البنود ${formatRiyalsDisplay(linesSumMinor)} لا يوافق صافي الفاتورة ${formatRiyalsDisplay(inv.subtotalMinor)}: بندٌ قُرئت كميته أو مجموعه خطأً.${canEditMoney && !monthClosed ? " صحّحها كما على الورقة." : ""}`
              : p.lines.length > 0
              ? canEdit && !monthClosed
                ? "كل بند مقارن بسعره المعتاد عند المورّد نفسه قبل هذه الفاتورة. إن قُرئت الكمية خطأً فصحّحها بالقلم بجانبها."
                : "كل بند مقارن بسعره المعتاد عند المورّد نفسه قبل هذه الفاتورة."
              : undefined}
          >
            {p.lines.length === 0 ? (
              <EmptyState
                compact
                icon={ListOrdered}
                title="لم تُقرأ بنود الفاتورة."
                hint="الإجمالي معروف وتفاصيله غير معروفة، فلا تدخل الفاتورة في مقارنة الأسعار. أعد قراءة المستند لاستخراج البنود."
                action={canEdit ? <DocumentReread documentId={doc.id} canEdit={canEdit} /> : undefined}
              />
            ) : (
              <DataTable
                rows={groupSameLines(p.lines).map((g) => ({ ...g.line, count: g.count, totalMinor: g.totalMinor }))}
                keyOf={(l) => l.id}
                columns={[
                  {
                    key: "desc",
                    header: "الصنف",
                    primary: true,
                    cell: (l) => (
                      <span className="block min-w-0">
                        <span className="block font-bold" dir="auto">{l.description}</span>
                        {l.count > 1 && <span className="mt-0.5 block text-[11px] text-muted"><T s="{0} متطابقاً في الورقة" a={[countNoun(l.count, LINE)]} /></span>}
                        {l.item && <LineItem item={l.item} name={l.description} asks={canEditMoney && kind === "GOODS"} />}
                      </span>
                    ),
                  },
                  {
                    key: "qty", header: "الكمية", numeric: true,
                    cell: (l) => l.count > 1
                      ? <span className="nums">{l.qty === null ? "غير معروفة" : `${l.count} × ${trimQty(l.qty)}`}</span>
                      : <InvoiceLineQty lineId={l.id} qty={l.qty} lineTotalMinor={l.lineTotalMinor} canEdit={canEdit && !monthClosed} />,
                  },
                  { key: "unit", header: "سعر الوحدة", numeric: true, cell: (l) => <Money minor={l.unitPriceMinor} /> },
                  { key: "total", header: "المجموع", numeric: true, cell: (l) => <span className="font-bold"><Money minor={l.totalMinor} /></span> },
                  {
                    key: "move",
                    header: "عن السعر المعتاد",
                    cell: (l) => {
                      if (!l.move) return <span className="text-[11px] text-muted">أول شراء</span>;
                      const m = l.move;
                      const pct = m.percent === null ? "?" : Math.abs(m.percent);
                      const badge = m.direction === "same"
                        ? <Badge>بلا تغيير</Badge>
                        : m.reason !== null
                        ? <Badge tone="warn">راجع البند</Badge>
                        : <Badge tone={m.direction === "up" ? "warn" : "ok"}>{m.direction === "up" ? "▲ ارتفع" : "▼ انخفض"} <span className="nums">{pct}</span>٪</Badge>;
                      const title = `${m.reason !== null ? `${PRICE_GAP_LABEL[m.reason]}. ` : ""}المعتاد ${formatRiyalsDisplay(m.previousMinor)}، آخره في ${formatDay(m.previousDate)}`;
                      return m.previousInvoiceId ? (
                        <Link href={invoiceHref(m.previousInvoiceId, "lines")} title={title} className="relative inline-flex">
                          {badge}
                        </Link>
                      ) : (
                        <span title={title}>{badge}</span>
                      );
                    },
                  },
                ]}
              />
            )}
          </Section>

          {/* ── السداد ── */}
          <Section
            id="pay"
            icon={Wallet}
            title="السداد"
            count={p.allocations.length > 0 ? p.allocations.length : undefined}
            hint={p.allocations.length > 0 ? "كل دفعة خُصم منها مبلغ لهذه الفاتورة، ومن أين جاءت الدفعة." : undefined}
          >
            {p.allocations.length === 0 ? (
              <EmptyState
                compact
                icon={Wallet}
                title="لم يُسجَّل لها أي سداد."
                hint={
                  canPay
                    ? "إن سدّدتها نقداً أو من حسابك الشخصي فسجّل السداد من «الخطوة التالية» أعلاه. وإن سُدّدت بحوالة من حساب المقهى فستُطابَق حين يصل كشف البنك."
                    : "ستُطابَق حين تظهر حوالتها في كشف البنك."
                }
              />
            ) : (
              <div className="rounded-xl border border-line bg-raised p-4 shadow-raised sm:p-5">
                <Timeline items={payItems} />
              </div>
            )}
          </Section>

          {p.statementLines.length > 0 && (
            <Section title="في كشف المورّد" icon={FileText} hint="أين ظهرت هذه الفاتورة في كشوف حساب المورّد.">
              <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised text-xs shadow-raised">
                {p.statementLines.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span>
                      <T s="كشف {0} · {1}{2}" a={[formatMonth(monthOf(s.periodEnd)), formatDay(s.date), s.ref && <Fragment key="2"> · <bdi className="nums">{s.ref}</bdi></Fragment>]} /></span>
                    <span className="flex items-center gap-2">
                      <Money minor={s.debitMinor} />
                      <Badge tone={s.matchStatus === "MATCHED" ? "ok" : s.matchStatus === "DISPUTED" ? "danger" : "muted"} dot>
                        {STATEMENT_MATCH_LABEL[s.matchStatus] ?? s.matchStatus}
                      </Badge>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>

        <aside className="mt-10 min-w-0 @4xl:mt-0">
          {/* ── المبالغ والضريبة ── */}
          <Section id="tax" icon={ShieldCheck} title="المبالغ والضريبة">
            <dl className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised text-xs shadow-raised">
              <Row label="الصافي قبل الضريبة">{inv.subtotalMinor === null ? <Unknown /> : <Money minor={inv.subtotalMinor} />}</Row>
              <Row label="الضريبة">{inv.vatMinor === null ? <Unknown /> : <Money minor={inv.vatMinor} />}</Row>
              {inv.discountMinor !== null && (
                <Row label="خصم بعد الضريبة"><span dir="ltr" className="text-ok">−<Money minor={inv.discountMinor} /></span></Row>
              )}
              {inv.chargesMinor !== null && (
                <Row label="رسوم بعد الضريبة (كالتوصيل)"><span dir="ltr">+<Money minor={inv.chargesMinor} /></span></Row>
              )}
              <Row label={inv.discountMinor !== null || inv.chargesMinor !== null ? "المستحق" : "الإجمالي"}><span className="text-sm font-bold"><Money minor={inv.totalMinor} /></span></Row>
              <Row label="الرقم الضريبي للبائع">{inv.sellerVat ? <bdi className="nums">{inv.sellerVat}</bdi> : <Unknown text="لا رقم" />}</Row>
              <Row label="الرقم الضريبي للمشتري">{inv.buyerVat ? <bdi className="nums">{inv.buyerVat}</bdi> : <Unknown text="لا رقم" />}</Row>
              <Row label="الحالة الضريبية">
                <Badge tone={taxTone} dot>{TAX_LABEL[inv.taxStatus as keyof typeof TAX_LABEL] ?? inv.taxStatus}</Badge>
                {inv.taxStatus !== "VALID" && gaps.length > 0 && (
                  <span className="mt-1 block text-[11px] text-ink-soft"><T s="ينقصها: {0}" a={[gaps.join("، ")]} /></span>
                )}
              </Row>
              <Row label="خصم ضريبة المدخلات">
                <span className={`font-bold ${inv.inputVatStatus === "ELIGIBLE" ? "text-ok" : inv.inputVatStatus === "NOT_ELIGIBLE" ? "text-danger" : "text-muted"}`}>
                  {INPUT_VAT_LABEL[inv.inputVatStatus] ?? inv.inputVatStatus}
                </span>
              </Row>
              <Row label="نوع الفاتورة">
                <span className="font-bold">{INVOICE_KIND_LABEL[kind]}</span>
                <span className="mt-0.5 block text-[11px] text-ink-soft">{kindEffect(kind)}</span>
              </Row>
              {inv.carriedForwardFrom && <Row label="مُرحّلة من">{formatMonth(inv.carriedForwardFrom)}</Row>}
            </dl>

            {canEditMoney && !monthClosed && (
              <details id="kind" className="mt-3 scroll-mt-24 rounded-xl border border-line-soft">
                <summary className="flex min-h-11 cursor-pointer items-center px-4 text-xs font-bold text-ink-soft hover:text-ink">غيّر نوع الفاتورة</summary>
                <div className="px-4 pb-4"><InvoiceKindChoice invoiceId={inv.id} current={kind} known /></div>
              </details>
            )}

            <div id="fix" className="mt-3 scroll-mt-24">
              <InvoiceFix
                invoiceId={inv.id}
                canEdit={canEdit}
                startOpen={act === "fix" || futureDated}
                reasons={fixReasons}
                initial={{
                  invoiceNumber: inv.number,
                  sellerVat: inv.sellerVat ?? "",
                  buyerVat: inv.buyerVat ?? "",
                  /* حقلٌ يُعاد إرسالُه — بلا فواصل آلاف (`formatRiyals`) */
                  subtotal: inv.subtotalMinor === null ? "" : formatRiyals(inv.subtotalMinor),
                  vat: inv.vatMinor === null ? "" : formatRiyals(inv.vatMinor),
                  total: formatRiyals(inv.totalMinor),
                  discount: inv.discountMinor === null ? "" : formatRiyals(inv.discountMinor),
                  charges: inv.chargesMinor === null ? "" : formatRiyals(inv.chargesMinor),
                  invoiceDate: todayInRiyadh(inv.date),
                  supplierId: supplier.id,
                }}
                suppliers={supplierOptions}
                paidMinor={p.paidMinor}
              />
            </div>
          </Section>

          {/* ── المصدر وثقة القراءة ── */}
          <Section id="source" icon={ScanText} title="المصدر ودقة القراءة">
            <div className="overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
              <div className="flex items-start gap-3 border-b border-line-soft p-4">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-sunken text-ink-soft">
                  <FileText className="h-4 w-4" strokeWidth={2} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-bold" dir="auto" title={doc.fileName}>{doc.fileName}</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    <T s="وصلت {0}{1} · {2}" a={[formatDay(doc.uploadedAt), doc.uploadedBy && <Fragment key="1"> · <bdi>{doc.uploadedBy}</bdi></Fragment>, doc.textSource === "TEXT" ? "قُرئت من نص الملف مباشرة" : doc.textSource === "VISION" ? "قُرئت من صورة الملف (قراءة تقريبية)" : "لم يُسجَّل مصدر القراءة"]} /></p>
                </div>
              </div>

              {/* كلُّها جيّدة: سطرٌ واحد — ستّةُ أشرطةٍ خضراءَ متطابقة لا تقول أكثر من «القراءة جيّدة».
                  والضعيفُ وحده يُسمّى بشريطه، فيُرى أين يُنظر في الورقة. */}
              <div className="p-4">
                {confidence.length === 0 ? (
                  <p className="text-xs text-muted">لم تُحفظ درجة الثقة لهذه القراءة.</p>
                ) : confidence.every(([, v]) => v >= LOW_CONFIDENCE) ? (
                  <p className="flex items-center gap-1.5 text-xs font-bold text-ok">
                    <CircleCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={2.25} aria-hidden />
                    القراءة جيدة في الحقول كلها
                  </p>
                ) : (
                  <>
                    <p className="mb-2.5 text-[11px] font-bold text-muted">حقول قراءتها ضعيفة، فقارنها بالورقة</p>
                    <ul className="space-y-2.5">
                      {confidence.filter(([, v]) => v < LOW_CONFIDENCE).map(([k, v]) => (
                        <li key={k}>
                          <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                            <span>{FIELD_LABEL[k] ?? k}</span>
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-warn">
                              <TriangleAlert className="h-3 w-3" strokeWidth={2.25} aria-hidden />
                              ضعيفة
                            </span>
                          </div>
                          <Meter value={Math.round(v * 100)} max={100} tone="warn" label={`ثقة ${FIELD_LABEL[k] ?? k}`} />
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2.5 text-[11px] text-muted">
                      <T s="والباقي جيد: {0}." a={[confidence.filter(([, v]) => v >= LOW_CONFIDENCE).map(([k]) => FIELD_LABEL[k] ?? k).join("، ") || "لا شيء"]} />
                    </p>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-start gap-2 border-t border-line-soft bg-sunken/40 p-4">
                {p.lines.length > 0 && <DocumentReread documentId={doc.id} canEdit={canEdit} />}
                {/* الورقةُ تُفتح هنا تحت قراءتها — لا في لسانٍ آخر */}
                {doc.driveFileId && <DocumentPaper documentId={doc.id} driveFileId={doc.driveFileId} fileName={doc.fileName} openLabel="قارن بالورقة" />}
              </div>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              ما يقرأه النظام اقتراح فقط، ولا تُعتمد المبالغ إلا بعد أن يتحقق منها النظام. ولا يُؤخذ رقم الفاتورة من إعادة القراءة.
            </p>
          </Section>

          {/* ── ما وقع عليها ── لمن لا يرى «سجلّ القرار» أسفلَ الصفحة؛ فمن يراه كان يقرأ الأحداثَ نفسها مرّتين */}
          {!seesAudit && (
            <Section icon={History} title="سجل الفاتورة">
              <div className="rounded-xl border border-line bg-raised p-4 shadow-raised">
                <Timeline items={historyItems} />
              </div>
            </Section>
          )}

          {/*
            إجراءان نادران كانا قسمين مفتوحين في كلّ فاتورة. صارا سطراً واحداً يُفتح —
            ويُفتح وحده حين يُوصَل إليه من «يحتاج قرارك» (`?act=remove`) أو ملفُّه غائب.
          */}
          {(canEdit || canRemove) && (
            <Fold className="mt-8" id="remove" open={act === "remove" || Boolean(fileGone)} summary={<span className="inline-flex items-center gap-1.5"><Ban className="h-4 w-4 text-muted" strokeWidth={2} aria-hidden />{canRemove ? "إلغاء الفاتورة أو حذف القيد" : "إلغاء الفاتورة"}</span>}>
              <div className="space-y-6">
          {canEdit && (
            <div>
              <h3 className="mb-2 text-[13px] font-bold">إلغاء الفاتورة</h3>
              {cancellable ? (
                <div className="rounded-xl border border-line bg-raised p-4 shadow-raised">
                  <p className="mb-3 text-[11px] leading-relaxed text-muted">
                    لفاتورة ألغاها المورّد. تخرج من المبلغ المستحق، ويبقى ملفها في الدرايف وأثرها في السجل.
                  </p>
                  <RejectDocument
                    documentId={doc.id}
                    cancel
                    redirectTo={`/purchases/invoices?supplier=${encodeURIComponent(supplier.slug)}`}
                  />
                </div>
              ) : (
                <p className="rounded-xl border border-line bg-sunken px-4 py-3 text-[11px] leading-relaxed text-muted">
                  <T s="لا يمكن إلغاؤها: {0}." a={[p.allocations.length > 0 ? "عليها سداد مسجّل، فافصله عن حركة البنك أولاً" : "لأنها مطابقة بسطر في كشف المورّد"]} /></p>
              )}
            </div>
          )}
          {canRemove && (
            <div>
              <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-bold"><Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />حذف القيد</h3>
              <div className="space-y-3 rounded-xl border border-line bg-raised p-4 shadow-raised">
                <p className="text-[11px] leading-relaxed text-muted">
                  لفاتورة حُذف ملفها أو استُبدل، أو قيدٍ مكرّر بقي بسداده. الدفعات لا تُحذف: يعود ما خُصّص لها رصيداً، أو ينتقل إلى فاتورة أخرى تختارها.
                </p>
                <InvoiceRemoval
                  invoiceId={inv.id}
                  initial={removalPreview}
                  redirectTo={`/purchases/invoices?supplier=${encodeURIComponent(supplier.slug)}`}
                />
              </div>
            </div>
          )}
              </div>
            </Fold>
          )}
        </aside>
      </div>
      {/* سجلُّ القرار: الفاتورةُ ومستندُها ودفعاتُها — مَن فعل ماذا ومتى ولماذا */}
      {seesAudit && (
        <RecordHistory
          viewerId={user.id}
          entities={[
            { type: "invoice", id: inv.id },
            ...(doc ? [{ type: "document", id: doc.id }] : []),
            ...p.allocations.map((a) => ({ type: "payment", id: a.paymentId })),
          ]}
        />
      )}
    </DetailFrame>
  );
}

const INPUT_VAT_LABEL: Record<string, string> = {
  ELIGIBLE: "تُخصم",
  NOT_ELIGIBLE: "لا تُخصم",
  UNKNOWN: "غير معروف",
};

const STATEMENT_MATCH_LABEL: Record<string, string> = {
  MATCHED: "مطابقة",
  PARTIAL: "جزئياً",
  DISPUTED: "فرق مبلغ",
  UNMATCHED: "غير مطابقة",
  IGNORED: "متجاهلة",
};

/** «١٫٠٠٠» كمّيّةٌ مخزَّنة بثلاث خانات — تُعرَض «١» كما كُتبت على الورقة. */

function Notice({
  tone, icon: Icon, href, cta, children, extra,
}: {
  tone: "warn" | "danger";
  icon: typeof CircleAlert;
  href: string;
  cta: string;
  children: React.ReactNode;
  /** فعلٌ بجانب التنبيه نفسه — كالدمج تحت التوأم */
  extra?: React.ReactNode;
}) {
  return (
    <li
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-xs leading-relaxed ${
        tone === "danger" ? "border-danger/25 bg-danger-bg" : "border-warn/25 bg-warn-bg"
      }`}
    >
      <span className="flex min-w-0 flex-1 items-start gap-2.5">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone === "danger" ? "text-danger" : "text-warn"}`} strokeWidth={2} aria-hidden />
        <span className="min-w-0 text-ink-soft">{children}</span>
      </span>
      <Link href={href} className="inline-flex min-h-11 shrink-0 items-center font-bold text-ink underline underline-offset-4 sm:min-h-0">
        {cta} ←
      </Link>
      {extra && <div className="flex w-full flex-wrap">{extra}</div>}
    </li>
  );
}

/** أيُّ القيدين أقدم — كما يحكم الخادم (`invoice-merge.service.ts`) */
function isOlder(a: { id: string; createdAt: Date }, b: { id: string; createdAt: Date }): boolean {
  return a.createdAt.getTime() - b.createdAt.getTime() < 0 || (a.createdAt.getTime() === b.createdAt.getTime() && a.id < b.id);
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 text-end">{children}</dd>
    </div>
  );
}

/** المجهولُ ليس صفراً — يُقال بنصّه. */
function Unknown({ text = "غير معروف" }: { text?: string }) {
  return <span className="text-muted">{text}</span>;
}

/** ما هو هذا البند عندنا — صنفُ مخزونٍ باسمه أو نوعٌ، وما لم يُعرف يُقال بجانبه «ما هو؟». */
function LineItem({ item, name, asks }: { item: NonNullable<InvoiceProfile["lines"][number]["item"]>; name: string; asks: boolean }) {
  if (item.productName) return <span className="mt-0.5 block text-[11px] text-muted">← {item.productName}</span>;
  if (!asks) return item.kind ? <span className="mt-0.5 block text-[11px] text-muted">{ITEM_KIND_LABEL[item.kind]}</span> : null;
  return <span className="mt-1.5 flex flex-wrap items-center gap-1.5"><ItemKindPicker supplierProductId={item.id} name={name} current={item.kind} suggested={item.suggestedKind} /></span>;
}
