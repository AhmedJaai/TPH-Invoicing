"use client";

import { useId, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Rough } from "@/components/course-bar";
import { buttonClass } from "@/components/ui-tokens";
import { T } from "@/components/i18n/t";
import { ORDER, countNoun } from "@/lib/arabic";
import { HALALAS_PER_RIYAL } from "@/lib/money";
import { whatIf, type WhatIfBase, type WhatIfChange } from "@/lib/finance/month-course";

const NONE: WhatIfChange = { ordersBp: 0, priceBp: 0, costBp: 0, monthlyMinor: 0 };

/** أسئلةٌ يسألها صاحبُ المقهى فعلاً — ضغطةٌ تضبط المقابض ثمّ يعدّلها. */
const PRESETS: readonly { label: string; change: Partial<WhatIfChange> }[] = [
  { label: "وظّفتُ شخصاً براتب 3,500", change: { monthlyMinor: 3_500_00 } },
  { label: "رفعتُ الأسعار 5٪ وخسرتُ 3٪ من الطلبات", change: { priceBp: 500, ordersBp: -300 } },
  { label: "نزلت الطلبات 15٪", change: { ordersBp: -1_500 } },
  { label: "ارتفعت المكوّنات 10٪", change: { costBp: 1_000 } },
];

/**
 * «ماذا لو؟» — يحرّك صاحبُ المقهى السعرَ أو الطلبات أو مصروفاً جديداً فيرى ربحَ الشهر وما يلزم كلَّ يوم.
 * حسابٌ في المتصفّح لا يُكتب في مكان، ولا يتنبّأ: من سيترك المقهى إن ارتفع السعر يقدّره صاحبُه بيده.
 */
export function WhatIf({ base }: { base: WhatIfBase }) {
  const [c, setC] = useState<WhatIfChange>(NONE);
  const set = (patch: Partial<WhatIfChange>) => setC((x) => ({ ...x, ...patch }));
  const now = whatIf(base, NONE);
  const r = whatIf(base, c);
  const touched = Object.values(c).some((v) => v !== 0);
  const tone = (v: number) => (v < 0 ? "text-danger" : "text-ink");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-5">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button key={p.label} type="button" onClick={() => setC({ ...NONE, ...p.change })} className={buttonClass("secondary", "sm")}>{p.label}</button>
          ))}
          {touched && <button type="button" onClick={() => setC(NONE)} className={buttonClass("quiet", "sm")}><RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />كما هو الآن</button>}
        </div>
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
          <Dial label="عدد الطلبات" value={c.ordersBp / 100} min={-40} max={40} suffix="٪" onChange={(v) => set({ ordersBp: v * 100 })} />
          <Dial label="أسعار البيع" value={c.priceBp / 100} min={-20} max={20} suffix="٪" onChange={(v) => set({ priceBp: v * 100 })} />
          <Dial label="كلفة المكوّنات" value={c.costBp / 100} min={-30} max={30} suffix="٪" onChange={(v) => set({ costBp: v * 100 })} />
          <Dial label="مصروف شهري جديد" value={Math.round(c.monthlyMinor / HALALAS_PER_RIYAL)} min={-10_000} max={15_000} step={250} suffix=" ريال" onChange={(v) => set({ monthlyMinor: v * HALALAS_PER_RIYAL })} />
        </div>
      </div>
      <div className="flex flex-col rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-5" aria-live="polite">
        <p className="text-xs font-bold text-muted">ربح الشهر قبل تحويلاتك</p>
        <p className={`mt-2 text-[1.75rem] font-semibold leading-none ${tone(r.profitMinor)}`}><Rough minor={r.profitMinor} /></p>
        <p className="mt-2 min-h-5 text-xs text-ink-soft">
          {!touched ? "كما يتّجه الشهر الآن" : r.deltaMinor === 0 ? "لا فرق عن الآن" : (
            <T s="{0} عن الآن، وكان {1}" a={[<strong key="0" className={r.deltaMinor < 0 ? "text-danger" : "text-ok"}><Rough minor={r.deltaMinor} signed /></strong>, <Rough key="1" minor={now.profitMinor} />]} />
          )}
        </p>
        <dl className="mt-4 divide-y divide-line-soft border-t border-line-soft text-[13px]">
          {base.ownerMinor > 0 && <Row label="بعد تحويلاتك"><span className={tone(r.afterOwnerMinor)}><Rough minor={r.afterOwnerMinor} /></span></Row>}
          <Row label="يلزم أن تبيع كل يوم">{r.needPerDayMinor === null ? "غير معروف" : <Rough minor={r.needPerDayMinor} />}</Row>
          {r.ordersToRecover !== null && <Row label="ليعود الربح كما كان"><T s="{0} زيادة كل يوم" a={[countNoun(r.ordersToRecover, ORDER)]} /></Row>}
        </dl>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-baseline justify-between gap-3 py-2.5"><dt className="text-ink-soft">{label}</dt><dd className="font-bold">{children}</dd></div>;
}

function Dial({ label, value, min, max, step = 1, suffix, onChange }: { label: string; value: number; min: number; max: number; step?: number; suffix: string; onChange: (v: number) => void }) {
  const id = useId();
  const shown = `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toLocaleString("en-US")}`;
  return (
    <div>
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="font-bold">{label}</span>
        <span className={value === 0 ? "text-muted" : "font-bold text-accent"}><bdi dir="ltr" className="nums">{shown}</bdi>{suffix}</span>
      </label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={`${shown}${suffix}`} onChange={(e) => onChange(Number(e.target.value))} className="mt-2 h-11 w-full cursor-pointer accent-accent sm:h-8" />
    </div>
  );
}
