"use client";

import { useId, useState } from "react";
import { Money } from "@/components/money";
import { T } from "@/components/i18n/t";
import { priceTrial } from "@/lib/finance/menu";
import { formatWholeShare } from "@/lib/finance/format";
import { Rough } from "@/components/course-bar";

export interface TrialItem { key: string; name: string; priceMinor: number; keepUnitMinor: number; weeklyMilli: number }

const STEPS = [-200, -100, 100, 200, 300] as const;
const stepLabel = (s: number) => `${s > 0 ? "+" : "−"}${Math.abs(s) / 100}`;

/**
 * «جرّب سعراً قبل أن تغيّره» — لا يتنبّأ بمن سيترك المقهى؛ يقول كم يجوز أن يترك قبل أن تخسر، وصاحبُ المقهى
 * أعرفُ بزبائنه. حسابٌ في المتصفّح لا يُكتب، والسعرُ يُغيَّر في فودكس.
 */
export function PriceTrialCard({ items, initial }: { items: readonly TrialItem[]; initial: string }) {
  const id = useId();
  const [key, setKey] = useState(initial);
  const [step, setStep] = useState<number>(100);
  const item = items.find((i) => i.key === key) ?? items[0];
  if (!item) return null;
  const t = priceTrial(item, step);
  const weekly = Math.round(item.weeklyMilli / 1000);
  const people = t ? Math.max(1, Math.abs(Math.round(t.breakEvenLossMilli / 1000))) : 0;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div className="space-y-4">
        <div>
          <label htmlFor={id} className="mb-1.5 block text-xs font-bold text-muted">الصنف</label>
          <select id={id} value={item.key} onChange={(e) => setKey(e.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm font-bold">
            {items.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}
          </select>
        </div>
        <div role="group" aria-label="كم تغيّر سعره بالريال">
          <p className="mb-1.5 text-xs font-bold text-muted">غيّر سعره بالريال</p>
          <div className="flex gap-1 rounded-xl border border-line bg-sunken/70 p-1" dir="ltr">
            {STEPS.map((s) => (
              <button key={s} type="button" aria-pressed={step === s} onClick={() => setStep(s)}
                className={`nums min-h-11 flex-1 rounded-lg text-sm font-bold transition-colors ${step === s ? "bg-raised text-ink shadow-raised" : "text-muted hover:text-ink"}`}>{stepLabel(s)}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="min-w-0 border-t border-line-soft pt-4 lg:border-s lg:border-t-0 lg:ps-8 lg:pt-0" aria-live="polite">
        {!t ? <p className="text-sm text-muted">بهذا السعر لا يبقى من الصنف شيء بعد مكوّناته.</p> : (
          <>
            <p className="text-xs font-bold text-muted">
              <T s="من {0} إلى {1}" a={[<Money key="0" minor={item.priceMinor} />, <strong key="1" className="text-ink"><Money minor={t.newPriceMinor} currency /></strong>]} />
            </p>
            <p className="mt-2 text-lg font-bold leading-snug sm:text-xl">
              {step > 0
                ? <T s="تكسب ما دام لم يتركه أكثر من {0} من كل 100 مشترٍ" a={[<span key="0" className="nums">{Math.max(1, Math.round(t.breakEvenLossBp / 100))}</span>]} />
                : <T s="يلزم أن يزيد بيعه {0} لتبقى كما أنت" a={[<span key="0" className="nums">{formatWholeShare(Math.abs(t.breakEvenLossBp))}</span>]} />}
            </p>
            <p className="mt-1 text-[13px] text-ink-soft">
              {step > 0
                ? <T s="أي {0} من نحو {1} تُباع في الأسبوع." a={[<span key="0" className="nums">{people}</span>, <span key="1" className="nums">{weekly}</span>]} />
                : <T s="أي {0} في الأسبوع فوق نحو {1} تباع الآن." a={[<span key="0" className="nums">{people}</span>, <span key="1" className="nums">{weekly}</span>]} />}
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line-soft pt-3 text-[13px]">
              <div>
                <dt className="text-xs text-muted">يبقى من الواحد</dt>
                <dd className="mt-0.5 font-bold"><Money minor={item.keepUnitMinor} /> <span className="font-normal text-muted">ثم</span> <Money minor={item.keepUnitMinor + t.extraUnitMinor} /></dd>
              </div>
              <div>
                <dt className="text-xs text-muted">في الشهر إن بقي البيع كما هو</dt>
                <dd className={`mt-0.5 font-bold ${t.weeklyMinor < 0 ? "text-danger" : "text-ok"}`}><Rough minor={Math.round((t.weeklyMinor * 365) / 84)} signed /></dd>
              </div>
            </dl>
          </>
        )}
      </div>
    </div>
  );
}
