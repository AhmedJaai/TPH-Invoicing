"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { formatRiyals } from "@/lib/money";
import { ActionButton, ConfirmAction, Field, Input, MoneyInput, Sheet, toast } from "./ui-client";
import { buttonClass } from "./ui-tokens";

async function send(body: unknown): Promise<string | null> {
  const r = await postJson<{ message?: string }>("/api/dividend", body);
  if (!r.ok) return r.error;
  toast({ tone: "ok", title: typeof r.data.message === "string" ? r.data.message : "حُفظ" });
  return null;
}

/** حوالةٌ إليك: توزيعُ أرباحٍ (لا تُطرح من الربح) أم تحويلٌ شخصيّ (تُطرح)؟ ضغطةٌ تُردّ بأختها. */
export function DividendToggle({ transactionId, dividend }: { transactionId: string; dividend: boolean }) {
  const router = useRouter();
  return (
    <ActionButton
      size="sm"
      variant="quiet"
      onAction={async () => {
        const error = await send({ action: "transfer", transactionId, dividend: !dividend });
        if (error) { toast({ tone: "danger", title: "لم يُحفظ", body: error }); return false; }
        router.refresh();
        return true;
      }}
    >
      {dividend ? "ليست من الأرباح" : "من توزيع الأرباح"}
    </ActionButton>
  );
}

/** «حوّلتُ الباقي اليوم» قبل أن يصل الكشف — وضغطةٌ تردّه. */
export function DistributionSent({ id, sent, today }: { id: string; sent: boolean; today: string }) {
  const router = useRouter();
  return (
    <ActionButton
      size="sm"
      variant={sent ? "quiet" : "secondary"}
      onAction={async () => {
        const error = await send({ action: "sent", id, sentOn: sent ? null : today });
        if (error) { toast({ tone: "danger", title: "لم يُحفظ", body: error }); return false; }
        router.refresh();
        return true;
      }}
    >
      {sent ? "لم أحوّله" : "حوّلت الباقي اليوم"}
    </ActionButton>
  );
}

export interface DistributionFields { id: string; amountMinor: number; declaredOn: string; dueOn: string | null; note: string | null }

/** يُعلن توزيعاً أو يعدّله: كم الكلّ، ومن أيّ يوم تُحسب حوالاتُه، ومتى الباقي. */
export function DistributionForm({ existing, today }: { existing?: DistributionFields; today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(existing ? formatRiyals(existing.amountMinor) : "");
  const [declaredOn, setDeclaredOn] = useState(existing?.declaredOn ?? today);
  const [dueOn, setDueOn] = useState(existing?.dueOn ?? "");
  const [error, setError] = useState<string | null>(null);

  async function save(): Promise<boolean> {
    setError(null);
    const problem = await send({ action: "save", ...(existing ? { id: existing.id } : {}), amount, declaredOn, dueOn: dueOn || null, note: existing?.note ?? null });
    if (problem) { setError(problem); return false; }
    setOpen(false);
    router.refresh();
    return true;
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClass("secondary", "sm")}>
        {existing ? <Pencil className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /> : <Plus className="h-4 w-4" strokeWidth={2} aria-hidden />}
        {existing ? "عدّل المبلغ أو الموعد" : "سجّل توزيع أرباح"}
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={existing ? "تعديل توزيع الأرباح" : "توزيع أرباح جديد"}
        description="المبلغ كله، ما خرج منه وما سيخرج. يُطرح الباقي من رصيد البنك في «النقد القادم»، ولا يُطرح من الربح."
        footer={<>
          {existing && (
            <ConfirmAction
              label="ألغِ التوزيع"
              title="أتلغي هذا التوزيع؟"
              consequence="يخرج ما بقي منه من «النقد القادم». الحوالات التي خرجت تبقى توزيع أرباح."
              acknowledgement="لن أوزّع الباقي"
              confirmLabel="ألغِ التوزيع"
              variant="quiet"
              tone="warn"
              onConfirm={async () => {
                const problem = await send({ action: "void", id: existing.id });
                if (problem) { setError(problem); return false; }
                setOpen(false);
                router.refresh();
                return true;
              }}
            />
          )}
          <button type="button" onClick={() => setOpen(false)} className={buttonClass("quiet")}>إغلاق</button>
          <ActionButton onAction={save} variant="primary">احفظ</ActionButton>
        </>}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Field label="المبلغ الكلي (ريال)" required hint="مع ما حوّلته منه من قبل.">
            {({ invalid, ...p }) => <MoneyInput {...p} invalid={invalid} value={amount} onChange={setAmount} placeholder="مثال: 100000" />}
          </Field>
          <Field label="من يوم" required hint="تُحسب عليه الحوالات من هذا اليوم.">
            {({ invalid, ...p }) => <Input {...p} invalid={invalid} type="date" dir="ltr" value={declaredOn} onChange={(e) => setDeclaredOn(e.target.value)} />}
          </Field>
          <Field label="متى يخرج الباقي؟" hint="اتركه فارغاً إن لم تحدّده. يُحسب عندها كأنه يخرج اليوم.">
            {({ invalid, ...p }) => <Input {...p} invalid={invalid} type="date" dir="ltr" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />}
          </Field>
        </div>
        {error && <p role="alert" className="mt-4 rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-xs font-bold text-danger">{error}</p>}
      </Sheet>
    </>
  );
}
