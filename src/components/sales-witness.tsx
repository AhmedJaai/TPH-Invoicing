import { Scale } from "lucide-react";
import { Money } from "./money";
import { Badge, DataTable, LinkButton, type Column } from "./ui";
import { DAY, countNoun } from "@/lib/arabic";
import { formatMonth } from "@/lib/riyadh-time";
import type { SalesWitness } from "@/lib/sales/witness";
import { loadFoodicsCashByMonth, loadSalesWitness, type WitnessMonthInput } from "@/services/sales-witness.service";
import { T } from "@/components/i18n/t";

/**
 * «فودكس يقول…» — شاهدٌ بجانب مبيعات النقد المكتوبة بيد.
 *
 * يعرض ضريبةَ الشهر في ملفّ فودكس المستورَد وضريبةَ المبيعات التي حسبها الإقرار،
 * والفرقَ بينهما وما يقابله مبيعاتٍ. **لا يغيّر رقماً**: ما كتبه صاحبُه يبقى كما كتبه،
 * والشاهدُ الناقص يُقال ناقصاً، والشهرُ بلا ملفٍّ يُقال «لا مبيعات» لا صفراً.
 *
 * جدولٌ واحد للأشهر الثلاثة: كانت ثلاثَ كتلٍ تعيد الشرحَ نفسَه، فلا يُقارَن شهرٌ بشهر.
 */
type Row = { w: SalesWitness; foodicsCashMinor: number | null };

const Dash = () => <span className="text-muted">—</span>;

const columns: Column<Row>[] = [
  {
    key: "month",
    header: "الشهر",
    primary: true,
    cell: ({ w }) => {
      const missing = Math.max(0, w.expectedDays - w.coveredDays);
      return (
        <span className="block">
          <span className="font-bold">{formatMonth(w.month)}</span>
          {w.verdict !== "NO_FILE" && missing > 0 && (
            <span className="block text-[11px] text-warn"><T s="ينقص فودكس {0} من {1}" a={[countNoun(missing, DAY), w.expectedDays]} /></span>
          )}
        </span>
      );
    },
  },
  {
    key: "verdict",
    header: "الحال",
    meta: true,
    cell: ({ w }) => w.verdict === "NO_FILE" ? <Badge tone="muted">لا مبيعات فودكس</Badge>
      : w.verdict === "AGREES" ? <Badge tone="ok" dot>متطابقان</Badge>
      : w.verdict === "FOODICS_HIGHER" ? <Badge tone="warn" dot>فودكس أعلى</Badge>
      : <Badge tone="info" dot>الإقرار أعلى</Badge>,
  },
  { key: "foodics", header: "ضريبتها في فودكس", numeric: true, cell: ({ w }) => w.vatMinor === null ? <Dash /> : <Money minor={w.vatMinor} /> },
  { key: "return", header: "ضريبتها في الإقرار", numeric: true, cell: ({ w }) => <Money minor={w.returnOutputVatMinor} /> },
  {
    key: "gap",
    header: "الفرق",
    numeric: true,
    cell: ({ w }) => w.vatGapMinor === null || w.verdict === "AGREES" ? <Dash />
      : <span className="font-bold"><Money minor={Math.abs(w.vatGapMinor)} tone={w.verdict === "FOODICS_HIGHER" ? "warn" : undefined} /></span>,
  },
  { key: "fcash", header: "النقد في فودكس", numeric: true, cell: ({ foodicsCashMinor }) => foodicsCashMinor === null ? <Dash /> : <Money minor={foodicsCashMinor} /> },
  { key: "tcash", header: "النقد في الإقرار", numeric: true, cell: ({ w }) => w.cashTypedGrossMinor === null ? <bdi className="text-[11px] text-muted">لم يُكتب</bdi> : <Money minor={w.cashTypedGrossMinor} /> },
];

export async function SalesWitnessPanel({ months, filed = false }: { months: readonly WitnessMonthInput[]; filed?: boolean }) {
  const [witness, cash] = await Promise.all([loadSalesWitness(months), loadFoodicsCashByMonth(months.map((m) => m.month))]);
  const any = witness.some((w) => w.verdict !== "NO_FILE");
  /* «كم مبيعاتٍ يفسّر الفرق» — مجموعُ ما في جهةٍ واحدة؛ والجهتان لا تتقاصّان */
  const grossOf = (v: SalesWitness["verdict"]) => witness.filter((w) => w.verdict === v).reduce((s, w) => s + Math.abs(w.grossGapMinor ?? 0), 0);
  const short = grossOf("FOODICS_HIGHER");
  const over = grossOf("RETURN_HIGHER");
  const refunds = witness.reduce((s, w) => s + (w.refundMinor ?? 0), 0);
  const incomplete = witness.some((w) => w.verdict !== "NO_FILE" && w.coveredDays < w.expectedDays);
  return (
    <div className="mt-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-xs font-bold">
          <Scale className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden />مقارنة بمبيعات فودكس
        </h3>
        {!any && <LinkButton href="/money/foodics" size="sm">حالة ربط فودكس</LinkButton>}
      </div>
      <DataTable columns={columns} rows={witness.map((w): Row => ({ w, foodicsCashMinor: cash.get(w.month) ?? null }))} keyOf={(r) => r.w.month} />
      <div className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted">
        <p>للمقارنة فقط: لا تدخل الإقرار ولا تغيّر ما كتبته.</p>
        {short > 0 && (
          <p><T s="ما نقص في الإقرار يقابل نحو {0} من المبيعات شاملة الضريبة. قد يكون نقداً لم يُكتب، أو تسوية شبكة لم تصل البنك بعد، أو مبلغاً داخلاً لم يُضَف." a={[<Money key="0" minor={short} />]} />{!filed && " إن كان نقداً فاكتبه في خانة شهره."}</p>
        )}
        {over > 0 && (
          <p>
            {incomplete
              ? <T s="ما زاد في الإقرار يقابل نحو {0} من المبيعات. قد يكون أياماً لم تُقرأ من فودكس، أو مبلغاً داخلاً أُضيف وهو ليس بيعاً، أو نقداً كُتب وقد أُودع في البنك." a={[<Money key="0" minor={over} />]} />
              : <T s="ما زاد في الإقرار يقابل نحو {0} من المبيعات. قد يكون مبلغاً داخلاً أُضيف وهو ليس بيعاً، أو نقداً كُتب وقد أُودع في البنك." a={[<Money key="0" minor={over} />]} />}
          </p>
        )}
        {refunds > 0 && <p><T s="وفي فودكس مرتجعات بـ{0}، معروضة هنا ولا تُخصم." a={[<Money key="0" minor={refunds} />]} /></p>}
      </div>
    </div>
  );
}

export function SalesWitnessSkeleton() {
  return <div className="mt-5 h-40 animate-pulse rounded-xl border border-line bg-sunken/60" role="status" aria-label="يقرأ مبيعات فودكس" />;
}
