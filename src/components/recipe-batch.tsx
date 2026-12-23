"use client";

import { useRouter } from "next/navigation";
import { postJson } from "@/lib/http-client";
import { formatDay } from "@/lib/riyadh-time";
import { recipeBatchKey } from "@/lib/signal-decisions";
import { ActionButton, toast } from "./ui-client";

async function send(url: string, body: unknown, fallback: string): Promise<boolean> {
  const r = await postJson<{ message?: string }>(url, body);
  if (!r.ok) {
    toast({ tone: "danger", title: "لم يُحفظ", body: r.error });
    return false;
  }
  toast({ tone: "ok", title: r.data.message ?? fallback, duration: 9000 });
  return true;
}

/** «كانت خطأ من قبل» بيومٍ من أوّل شهرٍ لم يُقفل، أو «تغيّرت ذلك اليوم» — وكلاهما يُردّ. */
export function RecipeBatchChoice({ day, starts }: { day: string; starts: readonly string[] }) {
  const router = useRouter();
  const run = async (url: string, body: unknown, fallback: string) => {
    const ok = await send(url, body, fallback);
    if (ok) router.refresh();
    return ok;
  };
  return (
    <div className="flex flex-wrap gap-2">
      {starts.map((from, i) => (
        <ActionButton
          key={from}
          size="sm"
          variant={i === 0 ? "primary" : "secondary"}
          busyText="يطبّقها ويعيد حساب الشهر"
          onAction={() => run("/api/inventory/recipe", { action: "backdate", batchDay: day, effectiveFrom: from }, "طُبّقت")}
        >
          {i === 0 ? `كانت خطأ، طبّقها من ${formatDay(from)}` : `من ${formatDay(from)}`}
        </ActionButton>
      ))}
      <ActionButton size="sm" variant="quiet" onAction={() => run("/api/signal", { key: recipeBatchKey(day), action: "dismiss" }, "حُفظ")}>
        تغيّرت فعلاً ذلك اليوم
      </ActionButton>
    </div>
  );
}

export function RecipeBatchRestore({ day }: { day: string }) {
  const router = useRouter();
  return (
    <ActionButton
      size="sm"
      variant="secondary"
      busyText="يرجعها ويعيد حساب الشهر"
      onAction={async () => {
        const ok = await send("/api/inventory/recipe", { action: "backdate-undo", batchDay: day }, "رجعت");
        if (ok) router.refresh();
        return ok;
      }}
    >
      {`أرجعها إلى ${formatDay(day)}`}
    </ActionButton>
  );
}
