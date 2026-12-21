import { Fragment } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleCheck, PauseCircle, ShieldCheck } from "lucide-react";
import { invoiceHref } from "@/lib/invoice-profile";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { WhyNumber } from "@/components/why-number";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { Callout, EmptyState, LinkTabs, NoAccess, Section, Stat, StatGrid } from "@/components/ui";
import { HoldOverride, PayRunPlanner, WhatsAppLink, type PlannerSupplier } from "@/components/pay-run-planner";
import { buildSupplierMessage, isOverridableHold } from "@/lib/payment-run";
import { whatsappHref } from "@/lib/supplier-edit";
import { companyConfig } from "@/config/drive";
import { previousMonth } from "@/lib/filing";
import { INVOICE, SUPPLIER, countNoun } from "@/lib/arabic";
import { loadSupplierBalances } from "@/services/supplier-balance.service";
import { loadPayeeAccounts } from "@/services/payee-account.service";
import { loadPaymentRun } from "@/services/payment-run.service";
import { loadCashPosition } from "@/services/briefing.service";
import { loadCashFloor } from "@/services/app-settings.service";
import { currentMonthRiyadh, formatDay, formatMonth } from "@/lib/riyadh-time";
import { db } from "@/db";
import { suppliers as suppliersTable } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

/**
 * دفعةُ الشهر — مخطِّطُ ما يُحوَّل.
 *
 * مستحقّاتُ الشهر المنقضي وما تأخّر قبله، مورّداً مورّداً: تختار من تدفع
 * له فيتغيّر المجموعُ والملفّ، وترى ما يبقى عليك لكلٍّ بعد التحويل، وتسجّل
 * السدادَ بتراجعٍ من الإشعار. وما ليس فاتورةً ضريبيةً كاملة يُحجز —
 * السدادُ قبل الحصول عليها يفقدك ورقة التفاوض الوحيدة.
 */
export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; supplier?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/payments");
  if (!can(user.role, "payment:approve")) {
    return (
      <PageShell user={user} width="wide" title="دفعة الشهر">
        <NoAccess what="اعتماد الدفعات" />
      </PageShell>
    );
  }

  const { month: raw, supplier: onlyRaw } = await searchParams;
  /* «جهّز سداده» من ملفّ المورّد: الدفعةُ تُفتح وهو وحده مختار — لا الكلُّ يُلغى ثمّ يُبحث عنه */
  const only = onlyRaw && /^[A-Za-z0-9_-]{1,64}$/.test(onlyRaw) ? onlyRaw : null;
  const current = currentMonthRiyadh();
  const defaultMonth = previousMonth(current);
  const chosen = /^\d{4}-\d{2}$/.test(raw ?? "") ? raw! : null;

  /* «هل يكفي الرصيد؟» من المصدرين اللذين يقرأ منهما «النقد القادم» — لا حسابٌ ثانٍ */
  const [balances, cashPos, floorMinor] = await Promise.all([loadSupplierBalances(), loadCashPosition(), loadCashFloor()]);
  const creditBy = new Map(balances.map((b) => [b.supplierId, b.creditMinor]));
  /*
    بلا اختيار: الشهرُ الماضي — فإن لم يبقَ فيه شيءٌ (سُدّد كلُّه) فالجاري حتى اليوم.
    كانت تفتح في ٣١ أكتوبر «لا مستحقات في سبتمبر» ودفعةُ أكتوبر (١٠٬٠٨٤) تستحقّ غداً
    — صفحةٌ فارغةٌ تطلب من صاحبها أن يبحث عن الشهر الذي فيه العمل.
  */
  const isEmptyRun = (r: Awaited<ReturnType<typeof loadPaymentRun>>) => r.ready.length === 0 && r.held.length === 0 && r.coveredByCredit.length === 0;
  let month = chosen ?? defaultMonth;
  let run = await loadPaymentRun(month, { creditBySupplier: creditBy });
  if (chosen === null && isEmptyRun(run)) {
    const next = await loadPaymentRun(current, { creditBySupplier: creditBy });
    if (!isEmptyRun(next)) { month = current; run = next; }
  }
  /* والمورّدُ المطلوب ليس في الشهر الماضي — فواتيرُه من الجاري: يُفتح الجاري */
  if (chosen === null && only && month !== current && !run.ready.some((r) => r.supplierId === only)) {
    const next = await loadPaymentRun(current, { creditBySupplier: creditBy });
    if (next.ready.some((r) => r.supplierId === only)) { month = current; run = next; }
  }
  /* المحجوزون كذلك: رقمُ واتساب كلٍّ منهم من ملفّه، لا شاشةُ اختيار جهة */
  const supplierIds = [...new Set([...run.ready.map((r) => r.supplierId), ...run.held.map((h) => h.invoice.supplierId)])];
  const [accounts, slugs] = await Promise.all([
    loadPayeeAccounts(run.ready.map((r) => r.supplierId)),
    supplierIds.length > 0
      ? db.select({ id: suppliersTable.id, slug: suppliersTable.slug, phone: suppliersTable.phoneE164 }).from(suppliersTable).where(inArray(suppliersTable.id, supplierIds))
      : Promise.resolve([]),
  ]);
  const owedBy = new Map(balances.map((b) => [b.supplierId, b.owedMinor]));
  const phoneBy = new Map(slugs.map((s) => [s.id, s.phone]));
  const ownerBy = new Map(run.overridden.map((o) => [o.invoice.invoiceId, { hold: o.message, note: o.override?.note ?? "" }]));
  /* رقمُنا الضريبيّ من الإعداد — وإن غاب المتغيّر قيلت الرسالةُ بلا رقمٍ ولا تسقط الصفحة */
  let companyVat: string | null = null;
  try {
    companyVat = companyConfig.vatNumber;
  } catch {
    companyVat = null;
  }
  const slugBy = new Map(slugs.map((s) => [s.id, s.slug]));

  const planner: PlannerSupplier[] = run.ready.map((s) => {
    const acc = accounts.get(s.supplierId);
    return {
      supplierId: s.supplierId,
      name: s.supplierName,
      slug: slugBy.get(s.supplierId) ?? null,
      creditMinor: Math.max(0, creditBy.get(s.supplierId) ?? 0),
      owedMinor: owedBy.get(s.supplierId) ?? null,
      account: acc?.account ?? null,
      accountNote: acc?.note ?? null,
      invoices: s.invoices.map((i) => ({
        id: i.invoiceId,
        number: i.invoiceNumber,
        date: formatDay(i.invoiceDate),
        openMinor: i.totalMinor - i.allocatedMinor,
        href: invoiceHref(i.invoiceId),
        owner: ownerBy.get(i.invoiceId) ?? null,
      })),
    };
  });

  /* بالمعرّف لا بالاسم — الاسمُ ليس هويّة: مورّدان بالاسم نفسه لا يُدمجان في بطاقة */
  const heldBySupplier = new Map<string, typeof run.held>();
  for (const h of run.held) {
    const list = heldBySupplier.get(h.invoice.supplierId) ?? [];
    list.push(h);
    heldBySupplier.set(h.invoice.supplierId, list);
  }

  const months = [previousMonth(defaultMonth), defaultMonth, current];
  const empty = run.ready.length === 0 && run.held.length === 0 && run.coveredByCredit.length === 0;

  return (
    <PageShell
      user={user}
      width="wide"
      title="دفعة الشهر"
      eyebrow={`مستحقات ${formatMonth(month)} وما تأخر قبلها`}
      intro="اختر المورّدين الذين ستحوّل لهم هذه المرة، وفواتيرهم، والمبالغ. سترى ما يبقى عليك لكل مورّد بعد الدفعة، ثم نزّل ملف التحويلات أو سجّل السداد."
    >
      <div className="mb-6">
        <LinkTabs
          label="الشهر"
          items={months.map((m) => ({
            /* كلُّ لسانٍ بشهره صراحةً: «/payments» وحدها قد تفتح الجاري إن فرغ الماضي */
            href: `/payments?month=${m}`,
            label: m === current ? `${formatMonth(m)} (حتى اليوم)` : formatMonth(m),
            active: m === month,
          }))}
        />
      </div>

      {!empty && (() => {
        /*
          بطاقةٌ تقول «٠٫٠٠ — لا شيء» تأخذ مكانَ ما يستحقّ النظر. فما صفرُه
          معلومٌ يُقال سطراً هادئاً تحت البطاقات، والبطاقةُ لما فيه جواب.
          والمجهولُ ليس صفراً: ضريبةٌ لم تُقرأ تبقى بطاقةً «غير معروف».
        */
        const covered = run.coveredByCredit.reduce((s, c) => s + c.creditAppliedMinor, 0);
        const vatUnknownOnly = run.vatAtRiskUnknown > 0 && run.vatAtRiskMinor === 0;
        const calm: string[] = [];
        if (run.held.length === 0 && run.overridden.length === 0) calm.push("لا توجد دفعات موقوفة");
        if (run.vatAtRiskMinor === 0 && run.vatAtRiskUnknown === 0) calm.push("لن تضيع ضريبة مدخلات بهذه الدفعة");
        return (
          <>
            <StatGrid>
              <Stat label="جاهز للتحويل" icon={CircleCheck} minor={run.readyTotalMinor} tone="ok" sub={countNoun(run.ready.length, SUPPLIER)} />
              {run.held.length > 0 && (
                <Stat label="موقوف حتى تعالجه" icon={PauseCircle} minor={run.heldTotalMinor} tone="warn" sub={countNoun(run.held.length, INVOICE)} />
              )}
              {(run.vatAtRiskMinor > 0 || run.vatAtRiskUnknown > 0) && (
                <Stat
                  /* «في هذه الدفعة»: «يحتاج قرارك» يعدّ الضريبةَ المهدّدة في كلّ الفواتير — رقمان مختلفان
                     تحت اسمٍ واحد كانا يُقرآن تناقضاً (١٣٥ هنا و١٬٦٣٣ هناك) */
                  label="ضريبة مهددة في هذه الدفعة"
                  icon={ShieldCheck}
                  value={vatUnknownOnly ? "غير معروف" : undefined}
                  minor={vatUnknownOnly ? undefined : run.vatAtRiskMinor}
                  tone={run.vatAtRiskMinor ? "danger" : undefined}
                  sub={run.overridden.length > 0 && run.vatAtRiskUnknown === 0 ? `منها ما أضفته إلى الدفعة بقرارك (${countNoun(run.overridden.length, INVOICE)})` : run.vatAtRiskUnknown > 0 ? `${run.vatAtRiskMinor > 0 ? "وأكثر من ذلك: " : ""}${countNoun(run.vatAtRiskUnknown, INVOICE)} لم تُقرأ ضريبتها` : undefined}
                />
              )}
              {covered > 0 && (
                <Stat label="يغطيه رصيدك عندهم" minor={covered} sub={countNoun(run.coveredByCredit.length, SUPPLIER)} />
              )}
            </StatGrid>
            {/* `div` لا `p`: لوحُ «لماذا هذا الرقم؟» `div`، وفي `p` يُسقط الترطيبَ فتُعاد الصفحةُ في المتصفّح */}
            <div className="mt-2">
              <WhyNumber figure="payrun" auditHref={can(user.role, "audit:view") ? "/settings/audit?kind=money" : undefined} />
            </div>
            {calm.length > 0 && (
              <p className="mt-3 flex items-center gap-2 text-xs text-muted">
                <CircleCheck className="h-3.5 w-3.5 shrink-0 text-ok" strokeWidth={2} aria-hidden />
                {calm.join(" · ")}
              </p>
            )}
          </>
        );
      })()}

      {empty ? (
        <EmptyState
          title={`لا توجد مستحقات في ${formatMonth(month)}`}
          hint="إما أنك سدّدت كل شيء، أو لم ترفع فواتير الشهر بعد. راجع «النقد القادم» لترى ما يستحق بعده."
          action={<Link href="/cash" className="text-sm font-bold text-accent hover:underline">النقد القادم</Link>}
        />
      ) : (
        <>
          {run.ready.length > 0 && (
            <div className="mt-10">
              <PayRunPlanner month={month} suppliers={planner} only={only} cash={{ balanceMinor: cashPos.balanceMinor, asOf: cashPos.asOf, floorMinor }} />
            </div>
          )}

          {run.tooSmall.length > 0 && (
            <p className="mt-4 text-xs leading-relaxed text-muted">
              <T s="فروق تقريب لا تستحق حوالة، وتدخل مع الفاتورة القادمة من نفسها: {0}." a={[run.tooSmall.map((s, i) => (
                <Fragment key={s.supplierId}>{i > 0 && "، "}{s.supplierName} <Money minor={s.totalMinor} /></Fragment>
              ))]} />
            </p>
          )}
          {run.coveredByCredit.length > 0 && (
            <Section title="يغطيها رصيدك عندهم" hint="دفعت لهؤلاء مبالغ لم تُخصم بعد وتكفي فواتير الشهر كلها، فلا تحوّل لهم شيئاً.">
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
                {run.coveredByCredit.map((s) => (
                  <li key={s.supplierId} className="flex items-center justify-between gap-3 rounded-xl border border-ok/25 bg-ok-bg px-4 py-3 text-sm">
                    <span className="font-bold">{s.supplierName}</span>
                    <span className="text-xs text-ink-soft"><T s="رصيدك يغطي {0}" a={[<Money key="0" minor={s.creditAppliedMinor} />]} /></span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {run.held.length > 0 && (
            <Section title="موقوف حتى تعالجه" count={run.held.length} hint="هذه الفواتير لا تدخل ملف التحويلات إلا إذا أضفتها بنفسك. اطلب الفاتورة الصحيحة قبل السداد، والرسالة جاهزة.">
              <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
                {[...heldBySupplier].map(([supplierId, list]) => {
                  const name = list[0].invoice.supplierName;
                  const reasons = [...new Set(list.map((h) => h.message))];
                  /* ما يُدخله قرارُه: أسبابُ الضريبة. وما لم يُؤكَّد مستندُه يُفتح ويُؤكَّد */
                  const overridable = list.filter((h) => isOverridableHold(h.reason));
                  const unconfirmed = list.filter((h) => h.reason === "NEEDS_REVIEW");
                  const atRisk = overridable.filter((h) => h.reason !== "TAX_UNKNOWN");
                  const phone = phoneBy.get(supplierId) ?? null;
                  return (
                    <article key={supplierId} className="rounded-xl border border-warn/25 bg-raised p-4 shadow-raised">
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="text-sm font-bold">{name}</h3>
                        <span className="text-sm font-bold text-warn">
                          <Money minor={list.reduce((s, h) => s + h.invoice.totalMinor - h.invoice.allocatedMinor, 0)} />
                        </span>
                      </div>
                      <ul className="mt-2 flex flex-wrap gap-1.5">
                        {list.map((h) => (
                          <li key={h.invoice.invoiceId}>
                            <Link
                              href={invoiceHref(h.invoice.invoiceId, "tax")}
                              className="inline-flex min-h-11 sm:min-h-8 items-center rounded-md bg-sunken px-2 font-mono text-[11px] text-ink-soft hover:text-accent"
                              dir="ltr"
                            >
                              {h.invoice.invoiceNumber}
                            </Link>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 text-xs leading-relaxed text-ink-soft">
                        {reasons.length === 1 ? reasons[0] : reasons.map((r) => `• ${r}`).join(" ")}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <WhatsAppLink href={whatsappHref(phone, buildSupplierMessage(name, list, companyVat))} />
                        {overridable.length > 0 && (
                          <HoldOverride
                            month={month}
                            supplierName={name}
                            invoiceIds={overridable.map((h) => h.invoice.invoiceId)}
                            openMinor={overridable.reduce((s, h) => s + h.invoice.totalMinor - h.invoice.allocatedMinor, 0)}
                            vatAtRiskMinor={atRisk.reduce((s, h) => s + (h.invoice.vatMinor ?? 0), 0)}
                            vatAtRiskUnknown={atRisk.filter((h) => h.invoice.vatMinor === null).length}
                          />
                        )}
                      </div>
                      {!phone && (
                        <p className="mt-2 text-[11px] text-muted">
                          <T s="لا يوجد عندنا رقم لهذا المورّد، فاختر جهة الاتصال من داخل واتساب. {0}" a={[slugBy.get(supplierId) && (
                            <Link key="0" href={`/suppliers/${slugBy.get(supplierId)}`} className="font-bold text-accent hover:underline">أضف رقمه في صفحته</Link>
                          )]} /></p>
                      )}
                      {unconfirmed.length > 0 && (
                        <p className="mt-2 text-[11px] leading-relaxed text-muted">
                          <T s="{0}مستنداتها لم تُؤكَّد بعد: قرأ النظام مبالغها ولم تراجعها أنت. افتحها وأكّدها لتدخل الدفعة: {1}" a={[overridable.length > 0 ? `${countNoun(unconfirmed.length, INVOICE)} منها ` : "", unconfirmed.map((h, i) => (
                            <span key={h.invoice.invoiceId}>
                              {i > 0 && "، "}
                              <Link href={invoiceHref(h.invoice.invoiceId)} className="font-bold text-accent hover:underline"><bdi dir="ltr">{h.invoice.invoiceNumber}</bdi></Link>
                            </span>
                          ))]} /></p>
                      )}
                    </article>
                  );
                })}
              </div>
            </Section>
          )}
        </>
      )}

      <Callout tone="muted" className="mt-10">
        <T s="يُنشأ الملف مما اخترته، ويُسجَّل تنزيله في سجل التدقيق. وتأكيد السداد يُسجَّل باسمك، وحين يصل كشف البنك تُطابَق الحوالات الباقية. ولترى ما يستحق بعد هذه الدفعة راجع {0}." a={[<Link key="0" href="/cash" className="font-bold text-accent hover:underline">النقد القادم</Link>]} /></Callout>
    </PageShell>
  );
}
