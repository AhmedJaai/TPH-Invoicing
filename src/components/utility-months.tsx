"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/lib/http-client";
import { addMonths } from "@/lib/filing";
import { formatMonth } from "@/lib/riyadh-time";
import { buttonClass } from "./ui-tokens";
import { toast } from "./ui-client";
import { T } from "@/components/i18n/t";

export interface UtilityBillRow {
  id: string;
  dayLabel: string;
  /** شهرُ الدفع — `YYYY-MM`. */
  payMonth: string;
  amountText: string;
  account: string;
  suggested: string;
  twin: boolean;
}

/** أشهرٌ يصحّ أن تُنسب إليها دفعةٌ دُفعت في `payMonth`: شهرُها وستّةٌ قبله. */
const optionsFor = (payMonth: string) => Array.from({ length: 7 }, (_, i) => addMonths(payMonth, -i));

/**
 * فاتورةُ المرفق تُدفع بعد شهر استهلاكها — فتُنسب هنا إلى شهرها لا شهر دفعها (أحمد، ٦ ديسمبر
 * ٢٠٢٦). الشهرُ المقترحُ من تواريخ الدفع فقط، وصاحبُ المقهى يقرّه على الفاتورة. لا يُنشأ مصروفٌ
 * ولا يتغيّر مبلغ: تُحسب الدفعةُ في شهرٍ آخر، وتُسحب متى شاء.
 */
export function UtilityMonths({ bills, closed }: { bills: readonly UtilityBillRow[]; closed: readonly string[] }) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Record<string, string>>(() => Object.fromEntries(bills.map((b) => [b.id, b.suggested])));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const monthOf = (b: UtilityBillRow) => chosen[b.id] ?? b.suggested;
  /* شهرُ الدفع يخرج منه المبلغُ، والمختارُ يدخل فيه — ولا يُكتب في مقفلٍ منهما */
  const blockedBy = (b: UtilityBillRow) => [...new Set([b.payMonth, monthOf(b)])].filter((m) => closed.includes(m)).sort();
  const doable = bills.filter((b) => blockedBy(b).length === 0);

  async function assign(b: UtilityBillRow): Promise<boolean> {
    const month = monthOf(b);
    const r = await postJson<{ message?: string }>("/api/finance/declaration", {
      action: "create", kind: "SPREAD", category: "UTILITY",
      label: `${b.account} — ${formatMonth(month)}`,
      fromMonth: month, toMonth: month, bankTransactionId: b.id,
    });
    if (!r.ok) { setError(r.error); return false; }
    return true;
  }

  async function run(rows: readonly UtilityBillRow[]) {
    if (busy) return;
    setError(null);
    let done = 0;
    for (const b of rows) {
      setBusy(b.id);
      if (!(await assign(b))) break;
      done++;
    }
    setBusy(null);
    if (done > 0) toast({ tone: "ok", title: `نُسبت ${done} من الدفعات إلى أشهرها` });
    router.refresh();
  }

  return (
    <div>
      <ul className="space-y-2">
        {bills.map((b) => {
          const month = monthOf(b);
          const blocked = blockedBy(b);
          return (
            <li key={b.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-raised px-4 py-3 shadow-raised">
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-sm font-bold"><bdi>{b.account}</bdi></p>
                <p className="mt-0.5 text-xs text-ink-soft"><T s="دُفعت {0} · {1} ريال" a={[<bdi key="0">{b.dayLabel}</bdi>, <bdi key="1" className="nums">{b.amountText}</bdi>]} /></p>
                {b.twin && (
                  <p className="mt-1 text-[11px] leading-relaxed text-warn">دُفعت مرتين بالمبلغ نفسه في اليوم نفسه. الأرجح أن هذه رصيدٌ دُفع به جزءٌ من فاتورة الشهر التالي، فاقترحنا له الشهر التالي. تأكد من كشف حسابك لدى المرفق.</p>
                )}
                {blocked.length > 0 && (
                  <p className="mt-1 text-[11px] leading-relaxed text-muted"><T s="الشهر {0} مقفل: أعد فتحه من «إقفال الشهر» لتنسبها." a={[blocked.map(formatMonth).join("، ")]} /></p>
                )}
              </div>
              <label className="text-xs font-medium text-ink-soft">
                <span className="sr-only">شهر الاستهلاك</span>
                <select
                  value={month} disabled={busy !== null} aria-label="الشهر الذي استُهلكت فيه هذه الفاتورة"
                  onChange={(e) => setChosen((c) => ({ ...c, [b.id]: e.target.value }))}
                  className="block min-h-11 rounded-lg border border-line-input bg-raised px-3 text-sm"
                >
                  {optionsFor(b.payMonth).map((m) => <option key={m} value={m}>{formatMonth(m)}</option>)}
                </select>
              </label>
              <button type="button" disabled={busy !== null || blocked.length > 0} aria-busy={busy === b.id} onClick={() => void run([b])} className={buttonClass("quiet")}>
                {busy === b.id ? "يحفظ…" : "انسبها"}
              </button>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-3 rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-xs font-bold text-danger">{error}</p>}
      {doable.length > 1 && (
        <div className="mt-3">
          <button type="button" disabled={busy !== null} onClick={() => void run(doable)} className={buttonClass("primary")}>
            <T s="انسب المقترح كلّه ({0})" a={[doable.length]} />
          </button>
        </div>
      )}
    </div>
  );
}
