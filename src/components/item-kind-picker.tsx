"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { ITEM_KINDS, ITEM_KIND_LABEL, isItemKind, itemKindEffect, type ItemKind } from "@/lib/finance/item-kind";
import { postJson } from "@/lib/http-client";
import { ActionButton, toast } from "./ui-client";

const URL = "/api/item-kind";

/**
 * «ليس مخزوناً — فما هو؟» — ثمانيةُ أجوبةٍ في قائمةٍ واحدة، وما ترجّحه كلماتُ الاسم زرٌّ قبلها.
 *
 * كان الجوابُ «ليس مخزوناً» وحدها: يسكت السؤالُ ويبقى ثمنُ الصابون في تكلفة القهوة. والآن يقول ما هو،
 * فيذهب ثمنُه إلى بابه في كلّ فاتورةٍ فيها. ويُتراجع عنه من الإشعار، ويُغيَّر من القائمة نفسِها.
 */
export function ItemKindPicker({ supplierProductId, name, current, suggested }: {
  supplierProductId: string;
  name: string;
  current: ItemKind | null;
  suggested: ItemKind | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(kind: ItemKind | null): Promise<boolean> {
    setError(null);
    setBusy(true);
    const r = await postJson<{ message?: string }>(URL, { supplierProductId, kind });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    toast({
      tone: "ok",
      title: kind ? `${r.data.message ?? "حُفظ"}. ${itemKindEffect(kind)}` : r.data.message ?? "حُفظ",
      undo: { run: async () => {
        const u = await postJson(URL, { supplierProductId, kind: current });
        if (u.ok) router.refresh();
        return u.ok ? true : u.error;
      } },
    });
    router.refresh();
    return true;
  }

  return (
    <>
      {suggested && !current && (
        <ActionButton onAction={() => save(suggested)} variant="quiet" size="sm">{ITEM_KIND_LABEL[suggested]}</ActionButton>
      )}
      <select
        aria-label={`ما هو «${name}» إن لم يكن مخزوناً`}
        value={current ?? ""}
        disabled={busy}
        onChange={(e) => { const v = e.target.value; void save(isItemKind(v) ? v : null); }}
        className="min-h-11 max-w-full rounded-lg border border-line-input bg-raised px-2 text-xs font-medium text-ink-soft sm:min-h-9"
      >
        <option value="">{current ? "أعد السؤال عنه" : "ليس مخزوناً؟ قل ما هو"}</option>
        {ITEM_KINDS.map((k) => <option key={k} value={k}>{ITEM_KIND_LABEL[k]}</option>)}
      </select>
      {error && (
        <span role="alert" className="flex basis-full items-start gap-1.5 rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-[11px] font-bold text-danger">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
          {error}
        </span>
      )}
    </>
  );
}
