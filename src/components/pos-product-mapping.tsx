"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Link2, Sparkles } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { buttonClass } from "./ui";
import { toast } from "./ui-client";
import { Money } from "./money";
/** «12.3٪» — معزولاً كي لا تنقلب الإشارةُ في سطرٍ عربيّ (كـ`share` في `loss-trend`) */
const share = (bp: number) => `\u2066${(Math.round(bp / 10) / 10).toFixed(1)}٪\u2069`;
import { suggestProduct } from "@/lib/inventory/pos-suggest";

/**
 * «منتجات تحتاج ربطاً» — ويُربَط الصنفُ **مرّةً واحدة**.
 *
 * والربطُ يقع على معرّف الصنف عند فودكس لا على اسمه، فلا يُسأل صاحبُ
 * المقهى عن الشيء نفسه كلَّ أسبوع. وذاك عطبٌ وقع في طابور مراجعة
 * البنك: ثلاثٌ وأربعون حركةً أكّدها بيده كانت تعود إليه كلَّ مرّة.
 *
 * ── ضغطةٌ واحدة حين يُعرف المقابل ──
 *
 * كان كلُّ سطرٍ قائمةً تبدأ بـ«أنشئ صنفاً جديداً»، فـ«اربط» بلا اختيارٍ
 * تُنشئ صنفاً ثانياً بجانب القائم. فصار المقابلُ المطابقُ اسماً يُقترح
 * زرّاً واحداً، والإنشاءُ اختيارٌ صريح لا افتراض.
 */
export interface UnmappedRow {
  id: string;
  externalId: string;
  name: string;
  category: string | null;
  soldUnits: number;
  soldMinor: number;
}

const NEW = "__new";

export function PosProductMapping({
  rows,
  menuProducts,
  canEdit,
  totalSalesMinor,
}: {
  rows: UnmappedRow[];
  menuProducts: { id: string; name: string }[];
  canEdit: boolean;
  /** كلُّ ما بِيع — لنصيب كلّ سطر، و`null` حين لا مبيعات */
  totalSalesMinor: number | null;
}) {
  const router = useRouter();
  const suggestions = useMemo(
    () => Object.fromEntries(rows.map((r) => [r.id, suggestProduct(r.name, menuProducts)])),
    [rows, menuProducts],
  );
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [choosing, setChoosing] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  async function map(row: UnmappedRow, choice: string) {
    setBusyId(row.id);
    setError(null);
    const r = await postJson("/api/inventory/mapping", {
      action: "map",
      posProductIds: [row.id],
      ...(choice === NEW ? { newProductName: row.name } : { productId: choice }),
    });
    setBusyId(null);
    if (!r.ok) {
      setError({ id: row.id, text: r.error });
      return;
    }
    const target = choice === NEW ? row.name : menuProducts.find((p) => p.id === choice)?.name ?? row.name;
    toast({ tone: "ok", title: `رُبط «${row.name}» بـ«${target}»`, body: "يتعرّف عليه النظام في كل استيراد قادم. وإن لم تكن له وصفة فاكتبها من «الوصفات»." });
    router.refresh();
  }

  if (rows.length === 0) return null;

  return (
    <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
      {rows.map((row) => {
        const suggestion = suggestions[row.id];
        const showPicker = !suggestion || choosing[row.id];
        const choice = selected[row.id] ?? "";
        const busy = busyId === row.id;
        const shareBp = totalSalesMinor && totalSalesMinor > 0 ? Math.round((row.soldMinor * 10_000) / totalSalesMinor) : null;
        return (
          <li key={row.id} className="flex flex-wrap items-start gap-x-4 gap-y-3 px-4 py-4">
            <div className="min-w-0 flex-1 basis-60">
              <p className="break-words text-sm font-bold" dir="auto">{row.name}</p>
              <p className="mt-1 text-[11px] text-muted">
                {row.soldMinor > 0 ? (
                  <>
                    <Money minor={row.soldMinor} />
                    {shareBp !== null && <> · <span className="nums">{shareBp < 10 ? "أقل من 0.1٪" : share(shareBp)}</span> من المبيعات</>}
                    {" · "}<span className="nums">{row.soldUnits}</span> وحدة
                  </>
                ) : "لم يُبع بعد"}
                {row.category && <> · <span dir="auto">{row.category}</span></>}
              </p>
            </div>

            {canEdit && (
              <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:max-w-md sm:items-end">
                {suggestion && !choosing[row.id] && (
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <button
                      type="button"
                      aria-busy={busy}
                      disabled={busyId !== null}
                      onClick={() => map(row, suggestion.id)}
                      className={`${buttonClass("primary", "sm")} max-w-full`}
                    >
                      <Sparkles className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                      <span className="break-words text-start">اربط بـ«{suggestion.name}»</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setChoosing((c) => ({ ...c, [row.id]: true }))}
                      className={buttonClass("quiet", "sm")}
                    >
                      صنف آخر
                    </button>
                  </div>
                )}
                {showPicker && (
                  <div className="flex w-full items-center gap-2">
                    <select
                      value={choice}
                      onChange={(e) => setSelected((s) => ({ ...s, [row.id]: e.target.value }))}
                      aria-label={`ربط «${row.name}» بصنف`}
                      className="min-h-11 min-w-0 flex-1 rounded-lg border border-line-input bg-raised px-2 text-sm sm:min-h-9 sm:w-64 sm:flex-none"
                    >
                      <option value="">اختر الصنف المقابل…</option>
                      <option value={NEW}>أنشئ صنفاً جديداً بالاسم نفسه</option>
                      {menuProducts.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <button
                      aria-busy={busy}
                      type="button"
                      onClick={() => map(row, choice)}
                      disabled={busyId !== null || choice === ""}
                      className={buttonClass("primary", "sm")}
                    >
                      <Link2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                      اربط
                    </button>
                  </div>
                )}
                {showPicker && choice === "" && (
                  <p className="text-[11px] text-muted">اختر الصنف الذي يقابله، أو أنشئ صنفاً جديداً إن لم يكن عندنا.</p>
                )}
                {error?.id === row.id && <p role="alert" className="text-xs text-danger">{error.text}</p>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
