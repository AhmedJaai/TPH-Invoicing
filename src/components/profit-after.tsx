import Link from "next/link";
import { Wallet } from "lucide-react";
import { Rough } from "@/components/course-bar";
import { MaybeMoney, Unknown } from "@/components/finance-bits";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { Badge, Card } from "@/components/ui";
import { DAY, EMPLOYEE, INVOICE, countNoun } from "@/lib/arabic";
import type { MonthCourse } from "@/lib/finance/month-course";
import type { OutstandingView } from "@/lib/finance/outstanding";
import type { Pnl, PnlInput } from "@/lib/finance/pnl";
import { PAYDAY } from "@/lib/payroll/period";

/**
 * «هل طُرحت الرواتب؟» بجانب الربح نفسِه — لا يُستنتج من اسم الرقم. ولا يُقال شيء حين لا رواتبَ معروفة:
 * اسمُه حينئذٍ «الربح قبل الرواتب».
 */
export function SalariesInside({ pnl, accrual }: { pnl: Pnl; accrual: PnlInput["salaryAccrual"] }) {
  const salaries = pnl.opexByCategory.find((c) => c.category === "SALARY")?.amountMinor ?? 0;
  if (salaries <= 0 || pnl.profitMinor === null) return null;
  const running = accrual && accrual.accruedMinor === salaries && accrual.days < accrual.monthDays;
  return (
    <p className="text-xs leading-relaxed text-ink-soft">
      {running
        ? <T s="بعد الرواتب: طُرح منه {0} أجر ما مضى من الشهر ({1})، وتُصرف الرواتب يوم {2}." a={[<strong key="0" className="text-ink"><Money minor={salaries} /></strong>, countNoun(accrual.days, DAY), PAYDAY]} />
        : <T s="بعد الرواتب: طُرح منه {0}." a={[<strong key="0" className="text-ink"><Money minor={salaries} /></strong>]} />}
    </p>
  );
}

const ROW = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-2.5";

/**
 * «الربح بعد كل ما عليك» (أحمد، ٢٣ نوفمبر ٢٠٢٦) — من ربح اليوم إلى آخر الشهر في سطورٍ تُجمع: ما بقي على
 * الشهر يُطرح كاملاً، ثمّ يُضاف ما يُتوقَّع من أيّامه الباقية. أُخفي يوماً عن الشهر الجاري لأنّ طرحَ مصاريف
 * شهرٍ من بيع بعضه يُقرأ خسارة، فافتقده صاحبُه في اليوم نفسه: يُقال لماذا هو سالب ولا يُخفى.
 */
export function ProfitAfterCard({ pnl: p, outstanding: o, course, soldDays, month, paySelf, seesPayroll, className = "" }: {
  pnl: Pnl; outstanding: OutstandingView; course: MonthCourse | null;
  /** أيّامُ البيع التي في الربح — للشهر الجاري وحده. */
  soldDays: number | null;
  month: string;
  /** «الدفعات» للمالك وحده — والمحاسبُ يرى الحسابات. */
  paySelf: boolean;
  /** تفصيلُ الرواتب للمالك وحده — ولغيره مجموعُها بلا رابطٍ يُغلق في وجهه. */
  seesPayroll: boolean;
  className?: string;
}) {
  const after = o.profitAfterMinor;
  /* السالبُ قد يكون من تحويلاته لا من المقهى — يُقال قدرُها */
  const ownerMinor = p.opexByCategory.find((c) => c.category === "PERSONAL")?.amountMinor ?? 0;
  const landing = course && !course.ended && after !== null ? course.landingAfterOwner.expectedMinor : null;
  return (
    <section aria-labelledby="profit-after-title" className={className}>
      <Card padded={false}>
        <h2 id="profit-after-title" className="flex items-center gap-2 px-4 pb-1 pt-4 text-sm font-bold">
          <Wallet className="h-4 w-4 shrink-0 text-accent" strokeWidth={2} aria-hidden />الربح بعد كل ما عليك لهذا الشهر
        </h2>
        <ul className="divide-y divide-line-soft">
          <li className={ROW}>
            <span className="min-w-0 flex-1 basis-40 text-[13px]">{p.profitLabel}</span>
            <span className="text-sm"><MaybeMoney minor={p.profitMinor} /></span>
          </li>
          {o.lines.map((l) => (
            <li key={l.id} className={ROW}>
              <span className="min-w-0 flex-1 basis-40 ps-3 text-[12px] text-ink-soft">
                {l.id === "payroll" && seesPayroll ? <Link href={`/payroll?month=${month}`} className="hover:underline">{l.label}</Link> : <bdi dir="auto">{l.label}</bdi>}
                {l.estimate && <span className="ms-2 inline-block"><Badge tone="warn">تقدير</Badge></span>}
                {l.note && <span className="block text-[11px] text-muted">{l.note}</span>}
              </span>
              <span className="text-sm"><Money minor={-l.amountMinor} /></span>
            </li>
          ))}
          <li className={`${ROW} bg-sunken/60`}>
            <span className="min-w-0 flex-1 basis-40 text-[13px] font-bold">
              الربح بعد كل ما عليك
              {soldDays !== null && soldDays > 0 && (
                <span className="block text-[11px] font-normal text-muted">
                  {ownerMinor > 0
                    ? <T s="طُرحت رواتب الشهر وإيجاره كاملين وتحويلاتك ({0})، مقابل بيع {1} فقط" a={[<Money key="0" minor={ownerMinor} />, countNoun(soldDays, DAY)]} />
                    : <T s="طُرحت رواتب الشهر وإيجاره كاملين، مقابل بيع {0} فقط" a={[countNoun(soldDays, DAY)]} />}
                </span>
              )}
            </span>
            <span className={`text-sm font-bold ${after !== null && after < 0 ? "text-danger" : ""}`}>{after === null ? <Unknown why="الربح نفسه غير معروف بعد" /> : <Money minor={after} signed />}</span>
          </li>
          {landing !== null && after !== null && (
            <>
              <li className={ROW}>
                <span className="min-w-0 flex-1 basis-40 ps-3 text-[12px] text-ink-soft">
                  ما تضيفه الأيام الباقية إن بقيت كمعتادها<span className="ms-2 inline-block"><Badge tone="warn">تقدير</Badge></span>
                </span>
                <span className="text-sm"><Rough minor={landing - after} signed /></span>
              </li>
              <li className={`${ROW} rounded-b-2xl bg-accent-soft/60`}>
                <span className="min-w-0 flex-1 basis-40 text-[13px] font-bold">{course!.ownerMinor > 0 ? "ربح الشهر كله، بعد الرواتب وتحويلاتك" : "ربح الشهر كله، بعد الرواتب"}</span>
                <span className={`text-base font-bold ${landing < 0 ? "text-danger" : ""}`}><Rough minor={landing} /></span>
              </li>
            </>
          )}
        </ul>
      </Card>
      <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted">
        {o.unpaidInvoices.count > 0 && (
          <li>
            <T s="فواتير الشهر غير المسدّدة ({0}، {1}) محسوبة في المشتريات من يوم قيدها، فلا تُطرح مرة ثانية." a={[countNoun(o.unpaidInvoices.count, INVOICE), <Money key="1" minor={o.unpaidInvoices.openMinor} />]} />{" "}
            {paySelf
              ? <Link href="/payments" className="no-print font-bold text-accent hover:underline">ادفعها ←</Link>
              : <Link href="/suppliers" className="no-print font-bold text-accent hover:underline">افتح الحسابات ←</Link>}
          </li>
        )}
        {o.unknownPeople > 0 && <li className="text-warn">{countNoun(o.unknownPeople, EMPLOYEE)} بلا راتب مكتوب لهذا الشهر، فلم يُطرح راتبه.</li>}
        <li>إن دفعت لموظف من تحويلاتك لحسابك فوزّعها عليه في الرواتب، وإلا طُرحت مرة ثانية.</li>
      </ul>
    </section>
  );
}
