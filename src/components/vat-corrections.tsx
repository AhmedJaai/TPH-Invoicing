import { History, TriangleAlert, Banknote, Scale } from "lucide-react";
import { Money } from "./money";
import { Badge, Callout, Card, DataTable, Section, type Column } from "./ui";
import { CorrectionConfirm, CorrectionRecordForm, CorrectionVoid } from "./vat-correction-actions";
import { formatDay, formatMonth } from "@/lib/riyadh-time";
import { formatRiyals, formatRiyalsDisplay, formatSignedRiyalsDisplay } from "@/lib/money";
import { countNoun, TRANSACTION } from "@/lib/arabic";
import { payableEffect } from "@/lib/vat-correction";
import { parseVatPeriod, quarterLabel } from "@/lib/vat-return";
import { loadCorrectionsPanel } from "@/services/vat-correction.service";
import type { VatCorrectionRow } from "@/services/vat-return.service";
import type { VatQuarter } from "@/lib/vat-return";

function labelOf(key: string): string {
  const p = parseVatPeriod(key);
  return p && p.kind === "quarter" ? quarterLabel(p) : key;
}

function riyals(minor: number): string {
  return `${formatRiyalsDisplay(Math.abs(minor))} ريال`;
}

const SIDE = { OUTPUT: "ضريبة المخرجات", INPUT: "ضريبة المدخلات" } as const;

const lineColumns = (frozen: boolean): Column<VatCorrectionRow>[] => [
  { key: "source", header: "من إقرار", primary: true, cell: (l) => labelOf(l.sourcePeriod) },
  {
    key: "side",
    header: "الجانب",
    cell: (l) => (
      <span className="flex flex-wrap items-center gap-1.5">
        {SIDE[l.side]}
        <Badge tone={l.origin === "DRIFT" ? "accent" : "muted"}>{l.origin === "DRIFT" ? "من فرق الحساب" : "كتبته بنفسك"}</Badge>
      </span>
    ),
    secondary: true,
  },
  { key: "reason", header: "السبب", wrap: true, cell: (l) => <span className="text-xs leading-relaxed">{l.reason}</span> },
  { key: "base", header: "قبل الضريبة", numeric: true, cell: (l) => l.baseMinor === null ? <span className="text-[11px] text-muted">غير معروف</span> : <Money minor={l.baseMinor} /> },
  { key: "effect", header: "أثره في المستحق", numeric: true, cell: (l) => <Money minor={payableEffect(l)} signed /> },
  { key: "act", header: "", wrap: true, cell: (l) => frozen ? null : <CorrectionVoid id={l.id} /> },
];

/**
 * «تصحيحاتُ الفترات السابقة» في إقرار ربع — ما سُجّل فيه، وما يُقترح من كلّ ربعٍ مقدَّم قبله
 * (`loadCorrectionsPanel`). المقترحُ بدليله وزرّه؛ ونقدُ فودكس بدليله ونموذجه، ورقمُه لصاحبه.
 * لا يظهر حين لا شيء — فالإقرارُ الأوّل لا يُشغَل بقسمٍ فارغ.
 */
export async function VatCorrectionsSection({ quarter }: { quarter: VatQuarter }) {
  const p = await loadCorrectionsPanel(quarter);
  const nothing = p.lines.length === 0 && p.suggestions.length === 0 && p.cash.length === 0 && p.outputDrifts.length === 0;
  if (nothing) return null;
  const here = quarterLabel(quarter);
  const net = p.lines.reduce((s, l) => s + payableEffect(l), 0);
  const sources = p.sources.map((s) => ({ key: s.key, label: labelOf(s.key) }));

  return (
    <Section
      id="corrections"
      title="تصحيحات الفترات السابقة"
      icon={History}
      count={p.lines.length || undefined}
      hint={`خطأ في إقرار قدّمته يُصحَّح في ${p.targetFiled ? "إقرار لاحق" : "هذا الإقرار"} ما دام صافي تصحيح تلك الفترة دون 5,000 ريال، ويُكتب في خانة 14 من نموذج الهيئة. وما بلغ 5,000 ريال أو زاد يحتاج إقراراً معدّلاً للفترة نفسها في بوابة الهيئة.`}
    >
      <div className="space-y-3">
        {p.suggestions.map((s) => {
          const changed = s.evidence.parts.filter((x) => x.filedMinor !== x.nowMinor);
          return (
            <Callout
              key={`${s.source}:${s.side}`}
              tone={s.carry ? "info" : "warn"}
              icon={s.carry ? Scale : TriangleAlert}
              title={`${s.vatMinor > 0 ? "ضريبة مدخلات خُصمت ناقصة" : "ضريبة مدخلات خُصمت زائدة"} في ${labelOf(s.source)}: ${riyals(s.vatMinor)}`}
              action={s.carry ? <CorrectionConfirm source={s.source} amountText={`${s.vatMinor > 0 ? "ينقص" : "يزيد"} المستحق ${riyals(s.vatMinor)}.`} /> : undefined}
            >
              <p>
                قُدّم إقرار {labelOf(s.source)} بضريبة مدخلات {riyals(s.evidence.filed.inputVatMinor)}، ويحسبها النظام اليوم {riyals(s.evidence.now.inputVatMinor)}.
                {s.replacesId && " ويحلّ هذا محلّ تصحيح سابق في هذا الإقرار بالمجموع الجديد."}
                {s.carry
                  ? ` إضافته ${s.vatMinor > 0 ? "تُنقص" : "تزيد"} المستحق في ${here} بالمبلغ نفسه.`
                  : ` صافي تصحيح تلك الفترة ${riyals(s.sourceNetAfterMinor)}، وهو 5,000 ريال أو أكثر، فلا يُحمل إلى هذا الإقرار. قدّم إقراراً معدّلاً لـ${labelOf(s.source)} في بوابة الهيئة.`}
              </p>
              {changed.length > 0 && (
                <p className="mt-1 text-xs">
                  {changed.map((x) => `${x.label}: ${x.filedMinor === null ? "غير محفوظ" : formatRiyalsDisplay(x.filedMinor)} ← ${formatRiyalsDisplay(x.nowMinor)}`).join(" · ")}
                </p>
              )}
              {s.evidence.items.length > 0 && (
                <details className="mt-2 text-xs">
                  <summary className="min-h-11 cursor-pointer py-2 font-bold sm:min-h-0">
                    {countNoun(s.evidence.itemCount, TRANSACTION)} تغيّرت في الخصم بعد التقديم
                  </summary>
                  <ul className="mt-1 space-y-1">
                    {s.evidence.items.map((i) => (
                      <li key={`${i.kind}:${i.id}`} className="flex items-center justify-between gap-3">
                        <span className="min-w-0">{i.day ? `${formatDay(i.day)} — ` : ""}{i.label ?? (i.kind === "invoice" ? "فاتورة" : "حركة")}{i.diffMinor < 0 && " (خرجت من الخصم)"}</span>
                        <Money minor={i.diffMinor} signed />
                      </li>
                    ))}
                  </ul>
                  {s.evidence.itemCount > s.evidence.items.length && <p className="mt-1 text-muted">والباقي في دليل التصحيح المحفوظ.</p>}
                </details>
              )}
            </Callout>
          );
        })}

        {p.cash.map((c) => (
          <Callout
            key={`cash:${c.source}`}
            tone="warn"
            icon={Banknote}
            title={`نقد سجّله فودكس ولم يدخل إقرار ${labelOf(c.source)}: ${riyals(c.grossMinor)}`}
          >
            <p>
              {c.months.map((m) => `${formatMonth(m.month)} ${formatRiyalsDisplay(m.foodicsCashMinor)}`).join(" · ")}.
              {" "}ضريبته بنسبة 15/115 نحو {riyals(c.vatMinor)}، وتُستحق إن لم يُودَع هذا النقد في الحساب.
              {" "}هذا رقم فودكس لا رقم الإقرار: أقرّ المبلغ مع المحاسب (هل أُودع شيء منه؟ هل فيه ما لا ضريبة عليه؟)، ثم اكتبه هنا.
              {!c.carry && " وصافي تصحيح الفترة به 5,000 ريال أو أكثر، فيلزم إقرار معدّل لتلك الفترة بدلاً من تصحيحه هنا."}
            </p>
            {c.carry && (
              <div className="mt-3 rounded-xl border border-line bg-raised p-3">
                <CorrectionRecordForm
                  sources={[{ key: c.source, label: labelOf(c.source) }]}
                  side="OUTPUT"
                  basis="FOODICS_CASH"
                  suggestedGross={formatRiyals(c.grossMinor)}
                  defaultReason={`مبيعات نقدية سجّلها فودكس ولم تدخل إقرار ${labelOf(c.source)}`}
                />
              </div>
            )}
          </Callout>
        ))}

        {p.outputDrifts.map((d) => (
          <Callout key={`out:${d.source}`} tone="info" icon={Scale} title={`تغيّرت ضريبة مخرجات ${labelOf(d.source)} منذ تقديمه: ${formatSignedRiyalsDisplay(d.residualMinor, { plus: true })}`}>
            تغيّر ما دخل البنك من مبيعات تلك الفترة أو تصنيفه بعد التقديم. لا يُقترح تصحيحه من نفسه، فسببه يحكم فيه المحاسب. إن أقرّه فسجّله من «سجّل تصحيحاً آخر».
          </Callout>
        ))}

        {p.lines.length > 0 && (
          <>
            <DataTable columns={lineColumns(p.targetFiled)} rows={p.lines} keyOf={(l) => l.id} />
            <Card>
              <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold">
                <span>{net >= 0 ? "صافي التصحيحات: يزيد المستحق" : "صافي التصحيحات: ينقص المستحق"}</span>
                <Money minor={Math.abs(net)} currency />
              </p>
              <p className="mt-1 text-xs text-ink-soft">
                {p.targetFiled
                  ? `قُدّم ${here} بهذه التصحيحات، فهي مقفلة.`
                  : "داخل في المستحق أعلاه وفي خانة 14. وإلغاء سطر يعيد المستحق كما كان، ويبقى السطر في السجل بسببه."}
              </p>
            </Card>
          </>
        )}

        {!p.targetFiled && sources.length > 0 && (
          <details className="rounded-xl border border-line bg-raised shadow-raised">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 py-3 text-sm font-bold sm:px-5">سجّل تصحيحاً آخر</summary>
            <div className="border-t border-line-soft p-4 sm:p-5">
              <p className="mb-3 text-xs leading-relaxed text-ink-soft">
                لما أقرّه المحاسب ولا يحسبه النظام من بياناته، مثل مبيعات أو مشتريات لم تُسجَّل. اكتب المبلغ شاملاً الضريبة، ويحسب النظام ضريبته.
              </p>
              <CorrectionRecordForm sources={sources} basis="OTHER" />
            </div>
          </details>
        )}
      </div>
    </Section>
  );
}
