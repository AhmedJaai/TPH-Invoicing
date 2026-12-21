"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check } from "lucide-react";
import { Money } from "./money";
import { buttonClass } from "./ui";
import { toast } from "./ui-client";
import { postJson } from "@/lib/http-client";
import { txHref } from "@/lib/inspector";
import { T } from "@/components/i18n/t";
import { ITEM, countNoun, countNounGen } from "@/lib/arabic";

/**
 * تصحيحُ التصنيف في موضع التنبيه.
 *
 * كان التنبيه يسمّي البنود ثمّ يفتح صفحة البنك — **ينقل ولا يُصلح**. والنظام
 * يعرف الجواب أصلاً: الحركة تحمل اسم مورّدٍ مسجَّل وقد صُنّفت راتباً أو
 * أجراً. فالاقتراح «سدادُ مورّد» معلوم، ولا ينقص إلّا تأكيدُ إنسان — ويصير
 * ذاكرةً بالمسار نفسه الذي يمرّ به تعريفُ الجهة في الطابور، لا بمسارٍ ثانٍ.
 *
 * ولا يُكتَب شيء بلا ضغطة: الاقتراح يُعرَض، والإنسان يقرّر.
 */

export interface Suspect {
  id: string;
  label: string;
  amountMinor: number;
  categoryLabel: string;
  supplier: string;
  supplierId: string | null;
  bankTransactionId: string | null;
}

export function ExpenseReclassify({ suspects }: { suspects: Suspect[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<{ id: string; message: string } | null>(null);

  /** حركةٌ واحدة إلى «سداد مورّد» — بالمسار نفسه الذي يكتب ذاكرةَ الجهة. */
  async function classify(s: Suspect): Promise<boolean> {
    if (!s.bankTransactionId || !s.supplierId) return false;
    /*
      ومعرّفُ المورّد يُرسَل لا اسمُه وحده — النظام يعرفه (به طابق البند)،
      فطلبُه من صاحب العمل سؤالٌ عمّا يُطرَح جوابُه.
    */
    const r = await postJson<{ message?: string }>("/api/counterparty", {
      transactionId: s.bankTransactionId,
      kind: "SUPPLIER",
      supplierId: s.supplierId,
      displayName: s.supplier,
    });
    if (!r.ok) {
      setError({ id: s.id, message: r.error });
      return false;
    }
    setDone((d) => new Map(d).set(s.id, r.data.message ?? "صُنّفت الحركة سداداً لمورّد"));
    return true;
  }

  async function fix(s: Suspect) {
    setBusy(s.id);
    setError(null);
    try {
      if (await classify(s)) {
        toast({ tone: "ok", title: "صُنّفت الحركة سداداً لمورّد", body: "وسيُطبَّق التصنيف على الحركات المشابهة في الكشوف القادمة." });
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  /*
    دفعةً لمورّدٍ واحد — القاعدةُ واحدة (الجهةُ نفسُها سدادٌ لهذا المورّد)، فتُطبَّق على بنوده
    واحداً بعد واحد بالمسار نفسه، ويقف عند أوّل خطأ ويقوله. ولا تُجمع مورّدين في ضغطة.
  */
  async function fixAll(supplierId: string) {
    const group = suspects.filter((s) => s.supplierId === supplierId && s.bankTransactionId && !done.has(s.id));
    setBusy(`all:${supplierId}`);
    setError(null);
    let ok = 0;
    try {
      for (const s of group) {
        if (!(await classify(s))) break;
        ok++;
      }
      if (ok > 0) {
        toast({ tone: ok === group.length ? "ok" : "warn", title: `صُنّف ${countNoun(ok, ITEM)} من ${countNounGen(group.length, ITEM)} سداداً لـ«${group[0]?.supplier ?? ""}»`, body: "وسيُطبَّق التصنيف على الحركات المشابهة في الكشوف القادمة." });
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  const groups = [...new Set(suspects.flatMap((s) => (s.supplierId && s.bankTransactionId && !done.has(s.id) ? [s.supplierId] : [])))]
    .map((id) => ({ id, items: suspects.filter((s) => s.supplierId === id && s.bankTransactionId && !done.has(s.id)) }))
    .filter((g) => g.items.length > 1);

  return (
    <>
    {groups.length > 0 && (
      <div className="mb-2 flex flex-wrap gap-2">
        {groups.map((g) => (
          <button key={g.id} type="button" aria-busy={busy === `all:${g.id}`} disabled={busy !== null} onClick={() => fixAll(g.id)} className={buttonClass("primary", "sm")}>
            {`صنّف ${countNoun(g.items.length, ITEM)} سداداً لـ«${g.items[0].supplier}» — `}<Money minor={g.items.reduce((x, s) => x + s.amountMinor, 0)} />
          </button>
        ))}
      </div>
    )}
    <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised">
      {suspects.map((s) => {
        const finished = done.get(s.id);
        return (
          <li key={s.id} className={`px-4 py-3 ${finished ? "bg-ok-bg" : ""}`}>
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <span className="block break-words text-[13px] font-bold" dir="auto">{s.label}</span>
                <span className="mt-0.5 block text-[11px] text-muted">
                  <T s="مصنّفة «{0}» · وتحمل اسم المورّد «{1}»" a={[s.categoryLabel, s.supplier]} /></span>
              </span>
              <span className="shrink-0 text-[13px] font-bold"><Money minor={s.amountMinor} /></span>
            </div>

            {finished ? (
              <p className="mt-2 flex items-center gap-1.5 text-[11px] font-bold text-ok">
                <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden /> {finished}
              </p>
            ) : (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  aria-busy={busy === s.id}
                  type="button"
                  disabled={busy !== null || !s.bankTransactionId || !s.supplierId}
                  onClick={() => fix(s)}
                  className={buttonClass("primary", "sm")}
                >
                  {`صنّفها سداداً لـ«${s.supplier}»`}
                </button>
                {s.bankTransactionId && (
                  <Link href={txHref(s.bankTransactionId)} className="inline-flex min-h-11 items-center gap-1 text-[11px] font-bold text-ink-soft hover:text-accent sm:min-h-0">
                    <T s="افتح الحركة {0}" a={[<ArrowLeft key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></Link>
                )}
                {!s.supplierId && <span className="text-[11px] text-muted">تعذّر ربط المورّد بالحركة. صنّفها من صفحة البنك.</span>}
              </div>
            )}

            {error?.id === s.id && (
              <p role="alert" className="mt-1.5 text-[11px] font-bold text-danger">{error.message}</p>
            )}
          </li>
        );
      })}
    </ul>
    </>
  );
}
