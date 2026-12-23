import Link from "next/link";
import { Scale } from "lucide-react";
import { MaybeMoney } from "./finance-bits";
import { DataTable, Section, type Column } from "./ui";
import { Money } from "./money";
import { T } from "@/components/i18n/t";
import { PRODUCT, STOCK_COUNT, countNoun, countNounGen } from "@/lib/arabic";
import { readableQuantity } from "@/lib/finance/quantity";
import { MIN_USE_COUNTS, gapWords, type RealUse } from "@/lib/inventory/real-use";
import type { StoredUnit } from "@/lib/unit-conversion";
import type { RealUseRow, RealUseView } from "@/services/real-use.service";

/**
 * «هل توافق وصفاتي ما يخرج من الرف؟» — جوابُه من الجرود لا من الظنّ. ولا يُعرض إلّا ما بعُد عن وصفته:
 * ما وافقها عددٌ في سطر.
 */
export function RealUseSection({ view }: { view: RealUseView }) {
  const columns: readonly Column<RealUseRow>[] = [
    {
      key: "name", header: "الصنف", primary: true,
      cell: (r) => (
        <span className="block min-w-0">
          <Link href={`/inventory/items/${r.productId}`} className="font-bold hover:text-accent"><bdi>{r.name}</bdi></Link>
          <span className="mt-0.5 block whitespace-normal text-[11px] font-normal text-muted">
            <T s="{0}، واتفق عليه {1} من آخر {2}" a={[gapWords(r.use.factorBp), <span key="1" className="nums">{r.use.agreeing}</span>, countNounGen(r.use.counts, STOCK_COUNT)]} />
          </span>
        </span>
      ),
    },
    { key: "dose", header: "في الوصفة", numeric: true, cell: (r) => (r.dose === null ? "—" : readableQuantity(r.dose.recipeMilli, r.baseUnit)) },
    { key: "real", header: "يخرج لها فعلاً", numeric: true, cell: (r) => (r.dose === null ? "—" : <strong>{readableQuantity(r.dose.realMilli, r.baseUnit)}</strong>) },
    {
      key: "extra", header: "الفرق في 4 أسابيع", numeric: true,
      cell: (r) => (
        <span className="block">
          <MaybeMoney minor={r.extraMinor} signed why="بلا تكلفة" />
          <span className="nums block text-[10px] text-muted">{readableQuantity(Math.abs(r.realMilli - r.recipeMilli), r.baseUnit)}</span>
        </span>
      ),
    },
  ];
  return (
    <Section
      id="real-use" title="الوصفة وما يخرج من الرف فعلاً" icon={Scale} className="mt-8!" count={view.off.length > 0 ? view.off.length : undefined}
      hint="من الجرود: ما كان على الرف، وما اشتُري بعده، ناقصاً ما بقي والهدر المسجّل، مقسوماً على ما تقوله الوصفات عن المدة نفسها."
    >
      {view.off.length === 0 ? (
        <p className="rounded-xl border border-line bg-raised px-4 py-4 text-sm shadow-raised">
          <T s="ما يخرج من الرف يوافق وصفته في {0}." a={[countNounGen(view.matching, PRODUCT)]} />
        </p>
      ) : (
        <>
          <p className="mb-3 text-sm leading-relaxed text-ink-soft">
            {view.extraMinor > 0 && <T s="خرج في آخر أربعة أسابيع ما قيمته {0} زيادة على الوصفات. " a={[<Money key="0" minor={view.extraMinor} currency />]} />}
            إن كانت الكمية التي تخرج هي ما تريده فعدّل الوصفة في فودكس لتصير تكلفة الكوب صحيحة، وإن لم تكن فراجعها مع الفريق.
          </p>
          <DataTable columns={columns} rows={view.off} keyOf={(r) => r.productId} />
          {view.matching > 0 && (
            <p className="mt-2 text-xs leading-relaxed text-muted">
              <T s="ويوافق وصفته {0}، بفرق لا يزيد على 10٪. ومدة الكفاية وقائمة الطلب تُحسبان بما يخرج فعلاً." a={[countNoun(view.matching, PRODUCT)]} />
            </p>
          )}
        </>
      )}
      {view.pending.length > 0 && (
        <p className="mt-2 text-xs leading-relaxed text-muted">
          <T s="لم يكتمل قياس {0} بعد: يلزم {1}." a={[<bdi key="0">{view.pending.join("، ")}</bdi>, countNoun(MIN_USE_COUNTS, STOCK_COUNT)]} />
        </p>
      )}
    </Section>
  );
}

/** سطرٌ لصنفٍ واحد في ملفّه. بلا `dose` (يوافق وصفته، أو لا جرعةَ واحدة لها) يُقال بالنسبة: «5٪ أكثر» لا «يوافقها» فوق رسمٍ يقول إنّه ينقص. */
export function RealUseLine({ use, dose, unit }: { use: Pick<RealUse, "factorBp" | "counts" | "agreeing">; dose: { recipeMilli: number; realMilli: number } | null; unit: StoredUnit }) {
  return dose === null
    ? <T s="{0}، من آخر {1}." a={[gapWords(use.factorBp), countNounGen(use.counts, STOCK_COUNT)]} />
    : <T s="الوصفة تقول {0} ويخرج لها فعلاً نحو {1}، من آخر {2}." a={[<span key="0" className="nums">{readableQuantity(dose.recipeMilli, unit)}</span>, <strong key="1" className="nums">{readableQuantity(dose.realMilli, unit)}</strong>, countNounGen(use.counts, STOCK_COUNT)]} />;
}
