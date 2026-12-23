"use client";

/**
 * «تغيّر حجمُ العبوة؟» — بجانب السعر الذي ارتفع: كم كان في الوحدة، وكم فيها الآن، ومنذ أيّ فاتورة.
 * الخادمُ يعيد حسابَ السعر والمشترى والمفقود (`pack-history.service.ts`)، والتراجعُ من الإشعار ومن السطر تحت الجدول.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CircleAlert, Package } from "lucide-react";
import { buttonClass } from "./ui-tokens";
import { Field, Input, Popover, toast } from "./ui-client";
import { T } from "@/components/i18n/t";
import { postJson, request } from "@/lib/http-client";

const URL = "/api/inventory/pack-change";
const undo = (supplierProductId: string, untilDay: string) =>
  request<{ message?: string }>(URL, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ supplierProductId, untilDay }) });

export function PackChangeControl({ supplierProductId, itemName, packSize, contentQuantity, unitLabel, sinceDay, today, countsSay }: {
  supplierProductId: string;
  itemName: string;
  packSize: string;
  contentQuantity: string;
  unitLabel: string;
  /** يومُ أوّل فاتورةٍ بالسعر الجديد — الأرجحُ يومُ الحجم الجديد. */
  sinceDay: string;
  today: string;
  countsSay: string | null;
}) {
  const router = useRouter();
  /* وحدةٌ فيها عبوةٌ واحدة يُسأل عن رقمٍ واحد؛ وكرتونٌ فيه عبواتٌ عن الرقمين */
  const single = packSize === "1";
  const [before, setBefore] = useState({ packSize, contentQuantity: "" });
  const [now, setNow] = useState({ packSize, contentQuantity });
  const [untilDay, setUntilDay] = useState(sinceDay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(close: () => void) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const trim = (p: typeof now) => ({ packSize: p.packSize.trim(), contentQuantity: p.contentQuantity.trim() });
    const r = await postJson<{ message?: string }>(URL, { supplierProductId, untilDay, before: trim(before), now: trim(now) });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    close();
    toast({
      tone: "ok", title: r.data.message ?? "حُفظ حجم العبوة",
      undo: { run: async () => { const u = await undo(supplierProductId, untilDay); if (u.ok) router.refresh(); return u.ok ? true : u.error; } },
    });
    router.refresh();
  }

  const ready = [before.packSize, before.contentQuantity, now.packSize, now.contentQuantity, untilDay].every((x) => x.trim() !== "");
  const pair = (label: string, p: typeof now, set: (p: typeof now) => void, hint?: string) => (
    <div className={`mt-3 grid gap-2 ${single ? "grid-cols-[minmax(0,1fr)]" : "grid-cols-2"}`}>
      {!single && (
        <Field label={`${label}: عدد العبوات`}>
          {(c) => <Input {...c} inputMode="decimal" dir="ltr" value={p.packSize} onChange={(e) => set({ ...p, packSize: e.target.value })} />}
        </Field>
      )}
      <Field label={single ? `${label} (${unitLabel})` : `في الواحدة (${unitLabel})`} hint={hint}>
        {(c) => <Input {...c} inputMode="decimal" dir="ltr" value={p.contentQuantity} onChange={(e) => set({ ...p, contentQuantity: e.target.value })} />}
      </Field>
    </div>
  );

  return (
    <Popover
      buttonLabel={`تغيّر حجم عبوة ${itemName}`}
      buttonClassName={`${buttonClass("quiet", "sm")} relative whitespace-nowrap`}
      button={<><Package className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /> تغيّر الحجم؟</>}
      width="19rem"
    >
      {(close) => (
        <form onSubmit={(e) => { e.preventDefault(); if (ready) void save(close); else setError("اكتب في كل خانة رقماً أكبر من صفر"); }}>
          <p className="text-sm font-bold">هل تغيّر حجم العبوة؟</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">إن كبرت العبوة أو صغرت فالسعر لا يُقارَن كما هو. اكتب الحجمين ليُعاد حساب السعر والمشترى والمفقود.</p>
          {pair("كان فيها", before, setBefore, countsSay ? `بحسب الجرد والمبيعات كان فيها نحو ${countsSay}` : undefined)}
          {pair("فيها الآن", now, setNow)}
          <Field label="أول فاتورة بالحجم الجديد" className="mt-3">
            {(c) => <Input {...c} type="date" max={today} value={untilDay} onChange={(e) => setUntilDay(e.target.value)} />}
          </Field>
          <button type="submit" disabled={busy} aria-busy={busy} className={`${buttonClass("primary", "sm")} mt-3 w-full justify-center`}>احفظ وأعد الحساب</button>
          {error && (
            <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11px] font-bold text-danger">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              {error}
            </p>
          )}
        </form>
      )}
    </Popover>
  );
}

/** عبوةٌ حُفظ تغيّرُها — سطرٌ تحت الجدول، ومعه التراجع. */
export function PackChangeLine({ supplierProductId, name, before, now, unitLabel, untilDay, dayLabel, canEdit }: {
  supplierProductId: string; name: string; before: string; now: string; unitLabel: string; untilDay: string; dayLabel: string; canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function run() {
    if (busy) return;
    setBusy(true);
    const r = await undo(supplierProductId, untilDay);
    setBusy(false);
    toast(r.ok ? { tone: "ok", title: r.data.message ?? "تُراجع عنه" } : { tone: "danger", title: "تعذّر التراجع", body: r.error });
    if (r.ok) router.refresh();
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3">
      <span>
        <T s="{0}: كان فيها {1} {2} حتى {3}، وفيها الآن {4}. أسعار ما قبله محسوبة بالحجم الحالي." a={[
          <bdi key="0" className="font-bold">{name}</bdi>, <bdi key="1" className="nums">{before}</bdi>, unitLabel, dayLabel, <bdi key="4" className="nums">{now}</bdi>,
        ]} />
      </span>
      {canEdit && <button type="button" disabled={busy} aria-busy={busy} onClick={() => void run()} className={buttonClass("quiet", "sm")}>تراجع</button>}
    </li>
  );
}
