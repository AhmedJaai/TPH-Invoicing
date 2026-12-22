"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PenLine } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { buttonClass, fieldClass } from "./ui-tokens";
import { toast } from "./ui-client";

/**
 * «الاسم خطأ؟ صحّحه» — اسمُ الصنف كما هو على الورقة.
 *
 * القارئُ يعرف أصنافَ المورّد من أسمائها عندنا، فتصحيحٌ واحدٌ هنا يصحّح ما مضى وما يأتي.
 */
export function SupplierItemRename({ supplierProductId, name }: { supplierProductId: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = value.trim();
  const close = () => { setOpen(false); setValue(name); setError(null); };

  async function save() {
    if (busy) return;
    if (next === "" || next === name) {
      setError(next === "" ? "اكتب اسم الصنف كما في الورقة." : "الاسم كما هو. عدّله ثم احفظ.");
      return;
    }
    setBusy(true);
    setError(null);
    const r = await postJson<{ message: string }>("/api/supplier-item-rename", { supplierProductId, name: next });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    toast({ tone: "ok", title: `صار اسمه «${next}»`, body: r.data.message });
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => { setValue(name); setOpen(true); }}
        className="relative z-10 mt-1 inline-flex min-h-11 items-center gap-1 text-[11px] font-medium text-accent hover:underline sm:min-h-8"
      >
        <PenLine className="h-3 w-3" strokeWidth={2} aria-hidden />
        الاسم خطأ؟ صحّحه
      </button>
    );
  }
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); void save(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.stopPropagation(); close(); } }}
      className="relative z-10 mt-2 rounded-lg border border-line bg-sunken/60 p-2.5"
    >
      <label className="block text-[11px] text-muted">
        اسم الصنف كما في الورقة
        <input value={value} onChange={(e) => { setValue(e.target.value); setError(null); }} disabled={busy} autoFocus dir="auto" maxLength={300} className={`mt-1 ${fieldClass("sm", error !== null)}`} />
      </label>
      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-soft">
        يُصحَّح في فواتيره السابقة، ويُعرف به في القادمة. لا يتغيّر مبلغ ولا كمية.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} aria-busy={busy} className={buttonClass("primary", "sm")}>
          {busy ? "يحفظ…" : "احفظ الاسم"}
        </button>
        <button type="button" onClick={close} disabled={busy} className={buttonClass("quiet", "sm")}>إلغاء</button>
      </div>
      {error && <p role="alert" className="mt-1.5 text-xs text-danger">{error}</p>}
    </form>
  );
}
