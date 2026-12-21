import { Fragment } from "react";
import Link from "next/link";
import {
  ArrowLeft, CircleCheck, FileSpreadsheet, Link2, Lock, OctagonAlert, Package, ShieldCheck, TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { formatSignedRiyalsDisplay } from "@/lib/money";
import { Badge, Callout, EmptyState, LinkButton, Meter, Section, type Tone } from "./ui";
import { Money, Prose } from "./money";
import { DiscardCount, FinaliseCount, RecomputeCount, ReopenCount } from "./inventory-actions";
import { InventoryCountSteps, type StepRow } from "./inventory-count-steps";
import type { DuplicateRow, ReceiptRow } from "./inventory-flow-step";
import { InventoryWaste, type WasteRow } from "./inventory-waste";
import { WasteLedger } from "./waste-ledger";
import { LateInvoicesPanel } from "./late-invoices-panel";
import type { LateInvoice } from "@/services/inventory-late-invoices.service";
import { DIRECTION, DirectionTag, MagnitudeBar, VarianceSplit, directionOf, formatWeek, type StepId } from "./inventory-ui";
import { CATEGORY_LABEL, type ProductCategory } from "@/lib/products";
import { storedUnitLabel, type StoredUnit } from "@/lib/unit-conversion";
import { canonicalToQuantity, formatSignedQuantity, milliToDecimal, unitChoices } from "@/lib/inventory/units";
import { formatBp } from "@/lib/inventory/equation";
import { share } from "./loss-trend";
import { coverageLabel, describeCoverage, factsOf, isThin, READINESS_LABEL, type CoverageGap, type Readiness } from "@/lib/inventory/coverage";
import {
  FLAG_LABEL, OPENING_SOURCE_LABEL, VALUATION_LABEL, allVariances, restOfScope, type EngineReport,
} from "@/lib/inventory/engine";
import { LINE, PRODUCT, countNoun, countNounGen } from "@/lib/arabic";
import { formatDay } from "@/lib/riyadh-time";
import type { CountHeader } from "@/services/inventory.service";
import type { PurchaseLinkRow, StockItemOption } from "@/services/inventory-purchase-link.service";
import type { StaleReason } from "@/services/inventory-staleness.service";
import { PurchaseLinkPanel } from "./inventory-purchase-links";
import { T } from "@/components/i18n/t";

/**
 * ورشةُ الجرد — الشاشةُ التي يعمل فيها صاحبُ المقهى.
 *
 * الجاهزيّةُ فوق كلّ شيء — تُقرأ قبل أيّ رقم. ثمّ الخطواتُ الخمس بترتيب
 * العمل (`inventory-count-steps.tsx`): ما يُعَدّ ← ما دخل وما خرج ← ما
 * وُجد ← ما اختلف ← الإقفال.
 *
 * **ولا يُعرَض رقمُ فرقٍ يبدو دقيقاً فوق بياناتٍ ناقصة** بلا أن يُقال
 * ما نقص وكم يمثّل. فالتغطيةُ فوق الأرقام لا تحتها.
 */
export function InventoryWorkspace({
  header,
  report,
  canCount,
  canReopen,
  showAmounts,
  canRecipes = false,
  scopeInherited,
  receipts,
  duplicates,
  suppliers,
  manualOpenings,
  purchaseLinks,
  stockOptions,
  lateInvoices,
  waste,
  stale = [],
  today,
  initialStep,
}: {
  header: CountHeader;
  report: EngineReport;
  canCount: boolean;
  canReopen: boolean;
  /** يحرّر الوصفات — وإلّا لا يُعرض رابطُها فعلاً لفجوة */
  canRecipes?: boolean;
  /**
   * أيرى هذا الدورُ المبالغ؟
   *
   * مديرُ المشتريات يعدّ الرفَّ ولا يرى كلفةَ الفرق — فهو يقف عند
   * الميزان لا عند الدفتر. و`inventory:count` صلاحيةُ عدٍّ لا صلاحيةُ
   * اطّلاعٍ على المال، فلا تُفتَح بها الأرقامُ المالية من باب خلفيّ.
   */
  showAmounts: boolean;
  /** أمورَّثٌ نطاقُ هذا الجرد من سابقه؟ — يُقال للمستخدم. */
  scopeInherited: boolean;
  receipts: ReceiptRow[];
  duplicates: DuplicateRow[];
  suppliers: { id: string; name: string }[];
  manualOpenings: ReadonlyMap<string, { enteredMilli: number; unit: StoredUnit }>;
  purchaseLinks: PurchaseLinkRow[];
  stockOptions: StockItemOption[];
  lateInvoices: LateInvoice[];
  /** هدرُ الأسبوع المسجَّل غيرُ المُبطَل — يُعرَض ومعه «أبطِله». */
  waste: WasteRow[];
  /** ما تغيّر تحته بعد إقفاله — يُقال، والعلاجُ إعادةُ الفتح. */
  stale?: StaleReason[];
  today: string;
  /** خطوةٌ مطلوبة في العنوان (`?step=count`) — فالرابطُ يفتح موضعَه. */
  initialStep?: StepId | null;
}) {
  const locked = header.status === "FINALISED";
  const coverage = report.coverage;
  const summary = report.totals.summary;

  const rows: StepRow[] = report.lines.map((l) => {
    const manual = manualOpenings.get(l.productId);
    return {
      productId: l.productId,
      productName: l.productName,
      category: l.category,
      categoryLabel: CATEGORY_LABEL[l.category as ProductCategory] ?? l.category,
      unitLabel: storedUnitLabel(l.baseUnit),
      baseUnit: l.baseUnit,
      unitChoices: unitChoices(l.baseUnit).map((u) => ({ value: u, label: storedUnitLabel(u) })),
      expected: q(l.theoreticalClosingMilli, l.baseUnit),
      expectedBelowZero: (l.theoreticalClosingMilli ?? 0) < 0,
      actual: l.actualMilli === null ? "" : trim(canonicalToQuantity(l.actualMilli, l.baseUnit)),
      varianceText: l.varianceMilli === null ? null : formatSignedQuantity(l.varianceMilli, l.baseUnit),
      /* النسبةُ المعروضة هي نسبةُ الاستهلاك — جوابُ «كم ضاع ممّا صُرف» */
      varianceBpText: l.varianceConsumptionBp === null ? "نسبة غير محسوبة" : `${formatBp(l.varianceConsumptionBp)} من المصروف`,
      varianceCostMinor: showAmounts ? l.varianceCostMinor : null,
      flags: l.flags.map((f) => FLAG_LABEL[f]),
      negative: (l.varianceMilli ?? 0) < 0,
      direction: directionOf(l.varianceMilli),
      inScope: l.inScope,
      /* حدودُ المعادلة نصّاً — و`null` تبقى «غير معروف» لا صفراً */
      openingText: q(l.openingMilli, l.baseUnit),
      openingSourceLabel: OPENING_SOURCE_LABEL[l.openingSource],
      openingManual: l.openingSource === "MANUAL",
      openingEntered: manual ? milliToDecimal(manual.enteredMilli) : null,
      openingEnteredUnit: manual?.unit ?? null,
      purchasesText: q(l.purchasesMilli, l.baseUnit),
      purchasesZero: l.purchasesMilli === 0,
      manualReceiptsText: l.manualReceiptsMilli > 0 ? q(l.manualReceiptsMilli, l.baseUnit) : null,
      supplierReturn: l.flags.includes("SUPPLIER_RETURN"),
      adjustmentsText: l.adjustmentsInMilli === 0 && l.adjustmentsOutMilli === 0
        ? null
        : q(l.adjustmentsInMilli - l.adjustmentsOutMilli, l.baseUnit),
      consumptionText: q(l.theoreticalConsumptionMilli, l.baseUnit),
      wasteText: l.recordedWasteMilli === 0 ? null : q(l.recordedWasteMilli, l.baseUnit),
    };
  });

  const inScopeCount = report.lines.filter((l) => l.inScope).length;
  const categories = [...new Set(report.lines.map((l) => l.category))].map((key) => ({
    key,
    label: CATEGORY_LABEL[key as ProductCategory] ?? key,
  }));

  /* والترتيبُ بالكلفة يبقى صحيحاً وإن لم تُعرَض — من يعدّ يرى الأثقل أوّلاً */
  /* كلُّ الفروق لا أعلاها ثمانية — والباقي أدناه قابلاً للطيّ */
  const top = allVariances(report);
  const rest = restOfScope(report);
  const measured = summary.linesMeasured > 0;

  /* الاستلامُ يُقترَح في يومه إن وقع في الأسبوع، وإلّا آخرَ يومٍ فيه */
  const defaultReceiptDate = today >= header.periodStart && today <= header.periodEnd ? today : header.periodEnd;

  /* ─────────── ‏٤ · ماذا اختلف؟ ─────────── */
  const maxWeight = Math.max(
    1,
    ...top.map((l) => (l.varianceCostMinor !== null ? Math.abs(l.varianceCostMinor) : 0)),
  );
  const maxBp = Math.max(1, ...top.map((l) => Math.abs(l.varianceConsumptionBp ?? 0)));
  const anyCost = top.some((l) => l.varianceCostMinor !== null);

  const review = (
    <div className="space-y-8">
      {/*
        ── النقصُ والزيادةُ لا يتقاصّان ──

        نقصٌ بألفٍ وزيادةٌ بألف صافيهما صفر — وليس ذلك «لا مشكلة». فهما
        لوحان متجاوران، والصافي سطرٌ ثانويٌّ تحتهما. وبلا صنفٍ واحدٍ حُسب
        فرقُه فالمجموعان «غير معروفين» لا صفر.
      */}
      <VarianceSplit
        shortage={summary.shortageCostMinor}
        overage={summary.overageCostMinor}
        linesShort={summary.linesShort}
        linesOver={summary.linesOver}
        showAmounts={showAmounts}
        measured={measured}
        foot={measured ? (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Mini
              label="النقص من تكلفة الاستهلاك"
              value={summary.shortageRateBp === null ? "غير محسوبة" : formatBp(-summary.shortageRateBp)}
              hint={summary.consumptionCostComplete ? "كم ضاع مما كان يُفترض أن يُصرف" : "محسوبة على ما عُرفت تكلفته فقط، والمقام ناقص"}
            />
            {showAmounts && (
              <Mini
                label="حجم الفروق"
                value={<Money minor={summary.absoluteCostMinor} />}
                hint={`النقص والزيادة معاً · والصافي ${formatSignedRiyalsDisplay(summary.netCostMinor)}`}
              />
            )}
            <Mini
              label="أصناف حُسب فرقها"
              value={<span className="nums"><T s="{0} من {1}" a={[summary.linesMeasured, inScopeCount]} /></span>}
              hint={summary.linesWithoutCost > 0 ? `منها ${countNoun(summary.linesWithoutCost, PRODUCT)} تكلفته غير معروفة` : "تكلفتها كلها معروفة"}
            />
          </dl>
        ) : undefined}
      />

      <Section
        title="الفروق"
        count={top.length > 0 ? top.length : undefined}
        className="mt-0!"
        hint={anyCost ? "كلها، الأكبر أولاً. مرتّبة بالتكلفة لا بالكمية، فكيلو البن أغلى بكثير من لتر الحليب، وهذا لا يظهر من الكميات وحدها." : "كلها، الأكبر نسبةً أولاً."}
      >
        {top.length === 0 ? (
          <EmptyState
            compact
            icon={Package}
            title={measured ? "لا فروق فيما عُدّ، فكله مطابق." : "لم يُحسب فرق بعد."}
            hint={measured
              ? "وُجد من كل صنف عُدّ ما كان متوقعاً."
              : "يُحسب الفرق لكل صنف عُدّ وعُرفت بيانات معادلته. أدخل ما وجدته في الخطوة الثالثة."}
          />
        ) : (
          <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
            {top.map((l) => {
              const d = directionOf(l.varianceMilli) ?? "even";
              const weight = anyCost && l.varianceCostMinor !== null ? Math.abs(l.varianceCostMinor) : Math.abs(l.varianceConsumptionBp ?? 0);
              return (
                <li key={l.productId} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                      <Link href={`/inventory/items/${l.productId}`} className="block truncate text-[13px] font-bold hover:text-accent hover:underline hover:underline-offset-4">
                        {l.productName}
                      </Link>
                      {/* الأرقامُ بلا أسماء سُئل عنها: «ايش هذي النسب؟» — فيُقال من أين جاءت */}
                      {l.theoreticalConsumptionMilli !== null && l.actualMilli !== null && l.theoreticalClosingMilli !== null && (
                        <p className="mt-0.5 text-[11px] text-muted">
                          <T s="صُرف للمبيعات {0} · كان يُفترض أن يبقى {1} · الموجود {2}" a={[<span key="0" className="nums">{q(l.theoreticalConsumptionMilli, l.baseUnit)} {storedUnitLabel(l.baseUnit)}</span>, <span key="1" className="nums">{q(l.theoreticalClosingMilli, l.baseUnit)}</span>, <span key="2" className="nums">{q(l.actualMilli, l.baseUnit)}</span>]} /></p>
                      )}
                    </div>
                    <DirectionTag milli={l.varianceMilli} />
                    <span className={`nums text-[13px] font-bold ${DIRECTION[d].text}`}>
                      {formatSignedQuantity(l.varianceMilli, l.baseUnit)}
                    </span>
                    <span className="text-end text-xs text-muted">
                      <T s="{0} من المصروف" a={[<span key="0" className="nums">{formatBp(l.varianceConsumptionBp)}</span>]} /></span>
                    {showAmounts && (
                      <span className="w-28 text-end text-[13px]">
                        {l.varianceCostMinor === null
                          ? <span className="text-[11px] text-muted">التكلفة غير معروفة</span>
                          : <><span className="text-[11px] text-muted">قيمة الفرق </span><Money minor={Math.abs(l.varianceCostMinor)} /></>}
                      </span>
                    )}
                  </div>
                  <div className="mt-2">
                    <MagnitudeBar value={weight} max={anyCost ? maxWeight : maxBp} direction={d} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {rest.length > 0 && (
          <details className="group mt-3 rounded-xl border border-line bg-raised shadow-raised">
            <summary className="flex min-h-11 cursor-pointer select-none items-center justify-between gap-2 px-4 text-xs font-bold text-ink-soft hover:text-ink">
              <span><T s="باقي أصناف الجرد بلا فرق يُعرض ({0})" a={[<span key="0" className="nums">{rest.length}</span>]} /></span>
            </summary>
            <ul className="divide-y divide-line-soft border-t border-line-soft text-xs">
              {rest.map(({ line, why }) => (
                <li key={line.productId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                  <Link href={`/inventory/items/${line.productId}`} className="min-w-0 flex-1 basis-40 truncate font-bold hover:text-accent hover:underline">{line.productName}</Link>
                  <span className={why === "MATCHED" ? "text-ok" : "text-muted"}>
                    {why === "MATCHED" ? "مطابق لما كان متوقعاً" : why === "NOT_COUNTED" ? "لم يُعدّ" : "عُدّ ولم يُحسب فرقه: لا وصفة تعدّ استهلاكه"}
                  </span>
                  {line.actualMilli !== null && <span className="nums text-muted">{q(line.actualMilli, line.baseUnit)} {storedUnitLabel(line.baseUnit)}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
        {top.length > 0 && (
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            <T s="النسبة = الفرق ÷ ما صُرف للمبيعات بحسب الوصفات. أي: من كل 100 جرام كان يُفترض أن تُصرف، كم ذهب بلا بيع؟ والمبلغ قيمة الفرق بالريال. {0}" a={[valuationNote(report)]} /></p>
        )}
      </Section>

      {/*
        ── ولماذا لا يُسمّى هذا «هدراً» ──

        الفرقُ قد يكون وصفةً خاطئة، أو جرعةً زائدة، أو ميزاناً غير معاير،
        أو شراءً لم يُقيَّد، أو نقلاً لم يُسجَّل. وتسميتُه هدراً دعوى سببٍ
        بلا دليل.
      */}
      {/*
        المجانيّ صُنع واستُهلك — داخلٌ في «ما صرفته المبيعات» أصلاً، فلا يظهر
        فرقاً. ويُقال على حدة ليُعرَف كم كلّف.
      */}
      {(report.totals.complimentary?.lines ?? 0) > 0 && report.totals.complimentary && (
        <p className="rounded-xl border border-line bg-raised px-4 py-3 text-xs leading-relaxed text-ink-soft">
          <T s="{0} {1} وحدة في {2} بيع{3}. وهي محسوبة في الاستهلاك المتوقع، فلا تدخل في الفرق." a={[<strong key="0" className="text-ink">خرج مجاناً هذا الأسبوع:</strong>, <span key="1" className="nums">{trim(report.totals.complimentary.unitsMilli / 1000)}</span>, countNounGen(report.totals.complimentary.lines, LINE), showAmounts && (
            report.totals.complimentary.costMinor === null
              ? <Fragment key="3">، وتكلفة مكوناتها غير معروفة كلها</Fragment>
              : <Fragment key="3"><T s="، وتكلفة مكوناتها {0}" a={[<Money key="0" minor={report.totals.complimentary.costMinor} />]} /></Fragment>
          )]} /></p>
      )}
      {/* المرتجعُ الذي هُدرت مكوّناته: بجواب الكاشير منذ قرار أحمد (٣١ أكتوبر ٢٠٢٦) — يُقال لماذا */}
      {(report.totals.returnedAfterPrep?.lines ?? 0) > 0 && report.totals.returnedAfterPrep && (
        <p className="rounded-xl border border-line bg-raised px-4 py-3 text-xs leading-relaxed text-ink-soft">
          <T s="{0} {1}{2}. هي ما أُرجع وقال الكاشير عند ردّه إن مكوّناته هُدرت، فتُحسب مستهلكة وهدراً معاً ولا تُنقص الاستهلاك المتوقع. وما قال إنه لم يُهدر يعود إلى الرف فيُنقصه." a={[<strong key="0" className="text-ink">مرتجع هُدرت مكوّناته:</strong>, <span key="1" className="nums">{trim(report.totals.returnedAfterPrep.unitsMilli / 1000)}</span>, showAmounts && (
            report.totals.returnedAfterPrep.costMinor === null
              ? <Fragment key="2">، وتكلفة مكوناتها غير معروفة كلها</Fragment>
              : <Fragment key="2"><T s="، وتكلفة مكوناتها {0}" a={[<Money key="0" minor={report.totals.returnedAfterPrep.costMinor} />]} /></Fragment>
          )]} /></p>
      )}

      <Callout tone="muted" icon={ShieldCheck} title="هذا فرق جرد، لا هدر">
        قد يكون سبب الفرق جرعة أكبر مما في الوصفة، أو ميزاناً غير معايَر، أو كمية دخلت ولم تُسجَّل، أو نقلاً لم يُسجَّل، أو عدّاً مستعجلاً. راجعه قبل أن تعدّه فاقداً، وما تعرف سببه سجّله هدراً أدناه ليخرج من «الفرق غير المفسَّر».
      </Callout>

      {locked && <WasteLedger rows={waste} />}

      {!locked && inScopeCount > 0 && canCount && (
        <InventoryWaste
          countId={header.id}
          branchId={header.branchId}
          defaultDate={header.periodEnd}
          recorded={waste}
          items={report.lines.filter((l) => l.inScope).map((l) => ({
            id: l.productId,
            name: l.productName,
            baseUnit: l.baseUnit,
            unitLabel: storedUnitLabel(l.baseUnit),
          }))}
          canEdit={canCount}
        />
      )}
    </div>
  );

  /* ─────────── ‏٥ · الإقفال ─────────── */
  const uncounted = inScopeCount - report.totals.linesCounted;
  const checks: { ok: boolean; warn?: boolean; text: string }[] = [
    {
      ok: !isThin(factsOf(coverage)),
      warn: coverage.readiness === "PARTIAL",
      text: coverage.readiness === "READY"
        ? "كل ما بيع مربوط وله وصفة سارية."
        : coverage.readiness === "PARTIAL" ? describeCoverage(coverage) : "لا مبيعات داخلة في الحساب، فلا يمكن إقفال الجرد.",
    },
    {
      ok: uncounted === 0 && inScopeCount > 0,
      warn: uncounted > 0,
      text: uncounted === 0
        ? `عُدّت كل الأصناف (${countNoun(inScopeCount, PRODUCT)}).`
        : `${countNoun(uncounted, PRODUCT)} بلا عدّ، وسيُقفل الجرد دون حساب فرقها.`,
    },
    {
      ok: duplicates.length === 0,
      warn: duplicates.length > 0,
      text: duplicates.length === 0
        ? "لا استلام يدوي يشبه بند فاتورة."
        : `${countNoun(duplicates.length, LINE)} استلام قد يكون مكرراً، والمشتريات غير معروفة حتى تقرّر فيه.`,
    },
  ];

  const finalise = locked ? (
    <div className="space-y-4">
      <Callout tone="ok" icon={Lock} title={`أُقفل هذا الجرد${header.finalisedAt ? ` في ${formatDay(header.finalisedAt)}` : ""}`}>
        أرقامه مجمّدة ومصادرها محفوظة: نسخ الوصفات، وبنود الفواتير، والكميات المستلمة يدوياً، ومصادر الأرصدة الافتتاحية، ونطاق الجرد. ولا تتغيّر إن عُدّلت وصفة أو وصلت فاتورة بعد الإقفال.
      </Callout>
      {canReopen && <ReopenCount countId={header.id} />}
    </div>
  ) : (
    <div className="space-y-4">
      <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
        {checks.map((c) => (
          <li key={c.text} className="flex items-start gap-3 px-4 py-3 text-[13px] leading-relaxed">
            {c.ok
              ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" strokeWidth={2} aria-label="سليم" />
              : c.warn
                ? <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" strokeWidth={2} aria-label="تنبيه" />
                : <OctagonAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" strokeWidth={2} aria-label="مانع" />}
            <span>{c.text}</span>
          </li>
        ))}
      </ul>
      {coverage.readiness === "BLOCKED" ? (
        <Callout
          tone="warn"
          icon={TriangleAlert}
          title="لا يمكن إقفال جرد غير محسوب"
          action={<LinkButton href="/inventory/import#sales" variant="primary" size="sm" icon={FileSpreadsheet}>استورد المبيعات</LinkButton>}
        >
          استورد مبيعات الفترة واربط أصنافها أولاً، ثم أعد الحساب.
        </Callout>
      ) : canCount ? (
        <FinaliseCount
          countId={header.id}
          thin={isThin(factsOf(coverage))}
          countedItems={report.totals.linesCounted}
          totalItems={inScopeCount}
        />
      ) : (
        <p className="text-xs text-muted">الإقفال ليس من صلاحياتك.</p>
      )}
      {/* بُدئ خطأً أو تُرك ناقصاً — يُلغى ويُبدأ أسبوعُه من جديد، والمقفَلُ يُعاد فتحُه لا يُلغى */}
      {canCount && (
        <div className="flex flex-wrap items-center gap-3 border-t border-line-soft pt-4">
          <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-muted">لا تريد إكماله؟ ألغِه وابدأ جرد أسبوعه من جديد، أو ابدأ جرداً آخر.</p>
          <DiscardCount
            countId={header.id}
            week={{ start: header.periodStart, end: header.periodEnd }}
            countedItems={report.totals.linesCounted}
          />
        </div>
      )}
    </div>
  );

  return (
    <>
      {locked && stale.length > 0 && (
        <Callout
          tone="warn"
          icon={TriangleAlert}
          title="تغيّرت بيانات هذا الجرد بعد إقفاله"
          className="mb-4"
          action={canReopen
            ? <Link href="?step=close" className="text-xs font-bold text-accent hover:underline">أعد فتحه ليُعاد حسابه</Link>
            : undefined}
        >
          <ul className="mt-1 space-y-0.5">
            {stale.map((r) => <li key={r.label}>{r.label} <span className="nums text-muted">· {r.count}</span></li>)}
          </ul>
          <p className="mt-1">الأرقام أدناه كما كانت عند الإقفال، ولا تشمل ما وصل بعده.</p>
        </Callout>
      )}
      <CoverageBanner
        header={header}
        report={report}
        inScopeCount={inScopeCount}
        showAmounts={showAmounts}
        canRecipes={canRecipes}
        canCount={canCount}
        locked={locked}
      />

      <div className="mt-8">
        {report.lines.length === 0 ? (
          <EmptyState
            icon={Package}
            title="لا توجد أصناف مخزون مسجّلة بعد."
            hint="تُنشأ الأصناف من كتالوج فودكس أو من بنود فواتير المورّدين، ثم تُعدّ هنا."
            action={<LinkButton href="/inventory/import#catalog" variant="primary" size="sm">ارفع كتالوج فودكس</LinkButton>}
          />
        ) : (
          <InventoryCountSteps
            countId={header.id}
            branchId={header.branchId}
            periodStart={header.periodStart}
            periodEnd={header.periodEnd}
            defaultReceiptDate={defaultReceiptDate}
            rows={rows}
            categories={categories}
            receipts={receipts}
            duplicates={duplicates}
            suppliers={suppliers}
            purchaseLinks={(
              <>
                {/* القرارُ في الفاتورة المتأخّرة يخصّ المقفلَ كذلك — يُكتب عليها لا على الجرد */}
                <LateInvoicesPanel rows={lateInvoices} periodEnd={header.periodEnd} canEdit={canCount} locked={locked} showAmounts={showAmounts} />
                {locked ? null : <PurchaseLinkPanel rows={purchaseLinks} options={stockOptions} canEdit={canCount} foldOnPhone />}
              </>
            )}
            outside={{
              links: locked ? 0 : purchaseLinks.filter((r) => r.status !== "LINKED").length,
              late: lateInvoices.filter((r) => r.receivedOn === null).length,
            }}
            canEdit={canCount}
            canRecipes={canRecipes}
            locked={locked}
            scopeInherited={scopeInherited}
            scopeExplicit={header.scopeSource === "EXPLICIT"}
            measured={measured}
            initialStep={initialStep ?? null}
            review={review}
            finalise={finalise}
          />
        )}
      </div>
    </>
  );
}

/* ─────────────────────── رأسُ الجرد: الجاهزيّة ─────────────────────── */

const READINESS_SKIN: Record<Readiness, { tone: Tone; icon: LucideIcon; stripe: string }> = {
  READY: { tone: "ok", icon: CircleCheck, stripe: "bg-ok" },
  PARTIAL: { tone: "warn", icon: TriangleAlert, stripe: "bg-warn" },
  BLOCKED: { tone: "danger", icon: OctagonAlert, stripe: "bg-danger" },
};

/**
 * الجاهزيّةُ تُقرأ قبل أيّ رقم — حكمٌ، وجملةٌ، وأربعةُ مقاييس، وفجواتٌ بأفعالها.
 */
function CoverageBanner({
  header, report, inScopeCount, showAmounts, canRecipes, canCount, locked,
}: {
  header: CountHeader;
  report: EngineReport;
  inScopeCount: number;
  showAmounts: boolean;
  canRecipes: boolean;
  canCount: boolean;
  locked: boolean;
}) {
  const coverage = report.coverage;
  /* نقصٌ لا يمسّ قراءةَ الفرق (قالبُ كيكٍ بلا وصفة) يُقال ولا يُلوَّن تحذيراً */
  const thin = isThin(factsOf(coverage));
  const skin = READINESS_SKIN[coverage.readiness === "PARTIAL" && !thin ? "READY" : coverage.readiness];
  const noSales = coverage.sales.lines === 0;

  const meters: { label: string; value: number; max: number; empty?: string }[] = [
    { label: "بنود بيع دخلت في الحساب", value: coverage.sales.includedLines, max: coverage.sales.lines, empty: "لا مبيعات مستوردة" },
    { label: "أيام فيها مبيعات", value: coverage.sales.daysWithSales, max: coverage.sales.periodDays },
    { label: "بنود شراء كميتها معروفة", value: coverage.purchases.includedLines, max: coverage.purchases.lines, empty: "لا فواتير في الفترة" },
    { label: "أصناف عُدّت", value: report.totals.linesCounted, max: inScopeCount },
  ];

  return (
    <section aria-labelledby="coverage-title" className="relative overflow-hidden rounded-2xl border border-line bg-raised shadow-raised">
      <span aria-hidden className={`absolute inset-y-0 start-0 w-1 ${skin.stripe}`} />
      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="coverage-title" className="sr-only">جاهزية الحساب</h2>
          <Badge tone={skin.tone} dot>{thin ? `الحساب ${READINESS_LABEL[coverage.readiness]}` : `في الحساب ${coverageLabel(factsOf(coverage))}`}</Badge>
          {locked ? <Badge dot>مقفل</Badge> : <Badge tone="accent" dot>مسودة</Badge>}
          {header.reopenCount > 0 && <Badge tone="warn"><T s="أُعيد فتحه {0}" a={[header.reopenCount === 1 ? "مرة" : `${header.reopenCount} مرات`]} /></Badge>}
          <span className="text-xs text-muted"><T s="أسبوع {0}{1}" a={[formatWeek(header.periodStart, header.periodEnd), header.branchName ? ` · ${header.branchName}` : ""]} /></span>
        </div>

        <p className="mt-3 flex items-start gap-2 text-[15px] font-bold leading-relaxed">
          <skin.icon className={`mt-1 h-[18px] w-[18px] shrink-0 ${skin.tone === "ok" ? "text-ok" : skin.tone === "warn" ? "text-warn" : "text-danger"}`} strokeWidth={2} aria-hidden />
          <span><Prose text={describeCoverage(coverage)} /></span>
        </p>

        <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-4 lg:grid-cols-4">
          {meters.map((m) => (
            <div key={m.label} className="min-w-0">
              <dt className="text-[11px] font-medium leading-snug text-muted">{m.label}</dt>
              <dd className="mt-1">
                {m.max === 0 ? (
                  <span className="text-[13px] font-bold text-muted">{m.empty ?? "لا شيء بعد"}</span>
                ) : (
                  <>
                    <span className="text-[13px] font-bold"><span className="nums">{m.value}</span> <span className="text-muted">من</span> <span className="nums">{m.max}</span></span>
                    <span className="mt-1.5 block">
                      <Meter value={m.value} max={m.max} tone={m.value === m.max ? "ok" : "accent"} label={m.label} />
                    </span>
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>

        {/*
          ── النطاقُ يُقال ولا يُخفى ──

          «عُدّ ٢٤ من ٢٤» تقرأ اكتمالاً، وقد تكون ستّةٌ وثلاثون صنفاً
          خارج الجرد. وليس فجوةَ تغطية: هو اختيارُ إنسان معلَن.
        */}
        {coverage.scope.excluded > 0 && (
          <p className="mt-4 text-xs leading-relaxed text-ink-soft">
            <T s="و{0} خارج هذا الجرد باختيارك: مبيعاتها محسوبة، لكن لا يُحسب لها فرق ولا تدخل في المجاميع{1}." a={[<span key="0" className="font-bold">{countNoun(coverage.scope.excluded, PRODUCT)}</span>, coverage.scope.excludedNames.length > 0 && <span key="1" className="text-muted">: {coverage.scope.excludedNames.join(" · ")}</span>]} /></p>
        )}
      </div>

      {coverage.gaps.length > 0 && (
        <ul className="divide-y divide-line-soft border-t border-line bg-sunken/40">
          {coverage.gaps.map((g, i) => {
            const fix = gapAction(g, locked, { amounts: showAmounts, recipes: canRecipes });
            return (
              <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1 text-xs leading-relaxed">
                  <p className="font-bold text-ink">
                    {g.label} <span className="nums text-muted">· {g.count}</span>
                    {/* «٣ منتجات» لا تقول شيئاً؛ وحصّتُها من المبيع تقول أيصلح التقرير */}
                    {g.unitsShareBp !== null && g.unitsShareBp > 0 && (
                      <span className="text-warn"> <T s=" · تمثّل {0} من الوحدات المباعة" a={[<span key="0" className="nums">{share(g.unitsShareBp)}</span>]} /></span>
                    )}
                    {showAmounts && g.totalMinor > 0 && <span className="font-medium text-muted"> <T s=" · بقيمة {0}" a={[<Money key="0" minor={g.totalMinor} />]} /></span>}
                  </p>
                  {g.examples.length > 0 && <p className="mt-0.5 line-clamp-3 break-words text-muted">{g.examples.join(" · ")}</p>}
                </div>
                {fix && (
                  <Link href={fix.href} className="inline-flex min-h-11 shrink-0 items-center gap-1 text-xs font-bold text-accent hover:underline hover:underline-offset-4 sm:min-h-0">
                    {fix.label} <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!locked && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-5">
          {/*
            المبيعاتُ تصل من واجهة فودكس كلَّ ساعة؛ فـ«استورد مبيعات أحدث» بجانب أسبوعٍ
            وصلت مبيعاتُه كانت تدعو إلى رفع ملفٍّ لا حاجة إليه. يبقى الزرُّ حين لا مبيعات.
          */}
          {noSales && (
            <LinkButton href="/inventory/import#sales" variant="primary" size="sm" icon={FileSpreadsheet}>استورد مبيعات الأسبوع</LinkButton>
          )}
          {coverage.gaps.some((g) => g.reason === "UNMAPPED_POS_PRODUCT") && (
            <LinkButton href="/inventory/mapping" size="sm" icon={Link2}>اربط منتجات فودكس</LinkButton>
          )}
          {canCount && <RecomputeCount countId={header.id} />}
          <span className="text-[11px] text-muted">أعد الحساب بعد استيراد المبيعات أو تصحيح وصفة.</span>
        </div>
      )}
    </section>
  );
}

/**
 * فعلُ كلّ فجوة — العددُ الذي يُنذر يحمل ما يُصلحه. ولا رابطَ لدورٍ تفتح له وجهتُه «خارج صلاحيتك»
 * (زاحفُ مدير المشتريات: الوصفاتُ والأصنافُ والأسعارُ والفواتيرُ ليست له).
 */
function gapAction(g: CoverageGap, locked: boolean, can: { amounts: boolean; recipes: boolean }): { href: string; label: string } | null {
  const a = gapActionFor(g, locked);
  if (!a) return null;
  if (a.href.startsWith("/inventory/recipes") && !can.recipes) return null;
  if ((a.href.startsWith("/analysis") || a.href.startsWith("/purchases/")) && !can.amounts) return null;
  return a;
}

function gapActionFor(g: CoverageGap, locked: boolean): { href: string; label: string } | null {
  switch (g.reason) {
    case "UNMAPPED_POS_PRODUCT":
      return { href: "/inventory/mapping", label: "اربطها" };
    case "NO_RECIPE":
    case "NO_EFFECTIVE_VERSION":
    case "EMPTY_RECIPE":
    case "UNSUPPORTED_YIELD_UNIT":
    case "UNIT_CONFLICT":
    case "NO_UNIT":
      return { href: "/inventory/recipes", label: "الوصفات" };
    case "UNLINKED_PRODUCT":
    case "NO_PACK_SPEC":
    case "UNIT_FAMILY_MISMATCH":
      /* المقفَلُ لا يُعاد حسابُه — فالربطُ له يخدم الجردَ القادم من صفحة الأصناف */
      return locked
        ? { href: "/analysis?view=mapping", label: "الأصناف والعبوات" }
        : { href: "?step=flow", label: "اربطها في الخطوة الثانية" };
    case "MISSING_QUANTITY":
      return { href: "/purchases/invoices", label: "الفواتير" };
    case "RECEIPT_AMBIGUOUS":
    case "RECEIPT_POSSIBLE_DUPLICATE":
      return { href: "?step=flow", label: "قرّر فيها في الخطوة الثانية" };
    default:
      return null;
  }
}

function Mini({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-raised px-4 py-3">
      <dt className="text-[11px] font-medium text-muted">{label}</dt>
      <dd className="mt-1 text-base font-bold">{value}</dd>
      {hint && <dd className="mt-0.5 text-[11px] leading-relaxed text-muted"><Prose text={hint} /></dd>}
    </div>
  );
}

/**
 * أساسُ التقييم يُقال مع الرقم.
 *
 * والمنهجُ الذي يتغيّر بين تقريرين بلا إعلانٍ يُفسد المقارنة: أسبوعٌ
 * قُوِّم بمتوسّط شرائه وأسبوعٌ بآخر كلفةٍ معروفة ليسا على مقياسٍ واحد.
 */
function valuationNote(report: EngineReport): string {
  const bases = new Set(report.lines.filter((l) => l.varianceCostMinor !== null).map((l) => l.valuationBasis));
  if (bases.size === 0) return "";
  if (bases.size === 1) return VALUATION_LABEL[[...bases][0]] + ".";
  return "بعضها قُوِّم بمتوسط شراء الفترة، وبعضها بآخر تكلفة معروفة.";
}

/** رقمٌ بلا أصفارٍ زائدة — «٢» لا «٢٫٠٠٠». */
function trim(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** حدٌّ في المعادلة نصّاً — و`null` تبقى `null` فتُكتب «غير معروف». */
function q(milli: number | null, unit: StoredUnit): string | null {
  return milli === null ? null : trim(canonicalToQuantity(milli, unit));
}
