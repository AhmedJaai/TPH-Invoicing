"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/lib/http-client";
import { buttonClass } from "./ui-tokens";
import { toast } from "./ui-client";

/**
 * «ألغِ هذه الدفعة» بجانب دفعةٍ سُجّلت بيدٍ ولا حركة لها — سؤالٌ ثمّ إلغاء. ما خرج من البنك أو له إيصالٌ
 * لا يُعرض له الزرّ، والخادمُ يردّه كذلك (`hand-payment-void.service.ts`).
 */
export function VoidHandPayment({ paymentId }: { paymentId: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "ask" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setState("busy");
    setError(null);
    const r = await postJson<{ message: string }>("/api/payment-void", { paymentId });
    if (!r.ok) { setError(r.error); setState("ask"); return; }
    setState("done");
    toast({ tone: "ok", title: "أُلغيت الدفعة", body: r.data.message });
    router.refresh();
  }

  if (state === "done") return <span className="font-bold text-ok">أُلغيت</span>;
  if (state === "idle") return <button type="button" onClick={() => setState("ask")} className={buttonClass("quiet", "sm")}>ألغِ هذه الدفعة</button>;
  return (
    <span className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-line bg-sunken/60 p-3">
      <span className="w-full leading-relaxed text-ink-soft">هل سُجّلت خطأً ولم تُدفع؟ يعود مبلغها مستحقاً للمورّد، ويبقى أثرها في السجل.</span>
      <button type="button" onClick={() => void run()} disabled={state === "busy"} aria-busy={state === "busy"} className={buttonClass("danger", "sm")}>
        {state === "busy" ? "يلغي…" : "نعم، لم تُدفع"}
      </button>
      <button type="button" onClick={() => { setState("idle"); setError(null); }} disabled={state === "busy"} className={buttonClass("quiet", "sm")}>رجوع</button>
      {error && <span role="alert" className="w-full font-bold text-danger">{error}</span>}
    </span>
  );
}
