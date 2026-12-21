"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive } from "lucide-react";
import { PRODUCT, countNoun } from "@/lib/arabic";
import { postJson } from "@/lib/http-client";
import { ActionButton, toast } from "./ui-client";

/**
 * إخراجُ صنفٍ من الجرد — بضغطةٍ وتراجعٍ من الإشعار.
 *
 * والاسمُ «أخرِجه» لا «احذفه» لأنّ الذي يقع إخراجٌ: بنودُ فواتيره
 * وحركاتُه وأسطرُ الجرد المقفَل تبقى كما هي. ولأنّه تعطيلٌ يُعكَس تماماً
 * (`restoreStockItem`) فلا يُسأل «هل أنت متأكّد؟» — يقع، ويُعرض التراجع.
 * الإقرارُ لما لا رجعة فيه أو ما يمسّ المال وحدهما.
 */
export function RetireItem({ productId, name }: { productId: string; name: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <ActionButton
        variant="secondary"
        size="sm"
        showDone={false}
        onAction={async () => {
          const res = await postJson<{ message?: string }>("/api/inventory/item", { action: "retire", productId });
          if (!res.ok) { setError(res.error); return false; }
          setError(null);
          toast({
            tone: "ok",
            title: `أُخرج «${name}» من الجرد`,
            body: "لن يظهر في الجرد القادم، وتبقى حركاته السابقة كما هي.",
            undo: {
              label: "أعده إلى الجرد",
              run: async () => {
                const back = await postJson("/api/inventory/item", { action: "restore", productId });
                if (!back.ok) return back.error;
                router.refresh();
                return true;
              },
            },
          });
          router.refresh();
          return true;
        }}
      >
        <Archive className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        <span>أخرجه من الجرد</span>
      </ActionButton>
      {error && <p role="alert" className="mt-1 text-[11px] leading-relaxed text-danger">{error}</p>}
    </>
  );
}

/**
 * إخراجُ المعدّات دفعةً: مطحنةٌ تُعدّ على الرفّ كأنّها بنّ لا يُفهم فرقُها أبداً. كلُّ صنفٍ بطلبه
 * (القاعدةُ في الخادم نفسُها)، وما رُدّ يُسمّى، والتراجعُ يعيد ما خرج.
 */
export function RetireItems({ items }: { items: readonly { id: string; name: string }[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <ActionButton
        variant="secondary"
        size="sm"
        showDone={false}
        onAction={async () => {
          const out: string[] = [];
          const failed: string[] = [];
          for (const i of items) {
            const r = await postJson("/api/inventory/item", { action: "retire", productId: i.id });
            if (r.ok) out.push(i.id);
            else failed.push(`${i.name}: ${r.error}`);
          }
          setError(failed.length > 0 ? failed.join(" · ") : null);
          if (out.length > 0) {
            toast({
              tone: "ok",
              title: `أُخرجت من الجرد: ${countNoun(out.length, PRODUCT)}`,
              body: "فواتيرها وحركاتها السابقة كما هي.",
              undo: {
                label: "أعدها إلى الجرد",
                run: async () => {
                  for (const productId of out) {
                    const back = await postJson("/api/inventory/item", { action: "restore", productId });
                    if (!back.ok) { router.refresh(); return back.error; }
                  }
                  router.refresh();
                  return true;
                },
              },
            });
            router.refresh();
          }
          return failed.length === 0;
        }}
      >
        <Archive className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        <span>أخرجها من الجرد</span>
      </ActionButton>
      {error && <p role="alert" className="mt-1 text-[11px] leading-relaxed text-danger">{error}</p>}
    </>
  );
}
