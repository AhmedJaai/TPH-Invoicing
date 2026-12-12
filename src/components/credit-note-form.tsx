"use client";

import { DateChips } from "./date-chips";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ReceiptText } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { buttonClass, fieldClass } from "./ui-tokens";
import { Field, Input, MoneyInput, ReadySubmit, toast } from "./ui-client";
import { T } from "@/components/i18n/t";

/**
 * «وصل إشعارٌ دائن؟» — مرتجعٌ أو خصمٌ من المورّد على هذه الفاتورة.
 *
 * ليس سداداً: لم يخرج مال. يُنقص ما بقي على الفاتورة ويبقى في سجلّ سدادها
 * «إشعار دائن»، ولا يُطابَق بحوالة. والخادمُ يرفض ما يتجاوز المتبقّي.
 */
/** صنفٌ مخزَّنٌ من أصناف المورّد — يُختار منه ما رُدّ مع الإشعار. */
type Returnable = { id: string; name: string; unitLabel: string };

export function CreditNoteForm(
  props: ({ invoiceId: string } | { supplierId: string }) & { today: string; returnables?: readonly Returnable[] },
) {
  const { today, returnables = [] } = props;
  /* على فاتورةٍ بعينها، أو على حساب المورّد — يُخصم بالأقدم أوّلاً وما بقي رصيدٌ له */
  const target = "invoiceId" in props ? { invoiceId: props.invoiceId } : { supplierId: props.supplierId };
  const onAccount = "supplierId" in props;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [issuedOn, setIssuedOn] = useState(today);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  /* بضاعةٌ رُدّت (اختياريّ) — تخرج من المخزون فلا تظهر في الجرد «ناقصة» */
  const [returnedId, setReturnedId] = useState("");
  const [returnedQty, setReturnedQty] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* على الفاتورة إشعارٌ يشبهه — يُسأل ولا يُمنَع */
  const [duplicate, setDuplicate] = useState(false);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-xs font-bold text-accent hover:underline sm:min-h-0">
        {onAccount
          ? <T s="{0}سجّل إشعاراً دائناً على حسابه (مرتجع أو خصم)" a={[<ReceiptText key="0" className="h-3.5 w-3.5" aria-hidden />]} />
          : <T s="{0}وصل إشعار دائن؟ (مرتجع أو خصم)" a={[<ReceiptText key="0" className="h-3.5 w-3.5" aria-hidden />]} />}</button>
    );
  }

  async function save(acknowledgeDuplicate = false) {
    /* Enter مرّتين أو ضغطتان: الثانيةُ لا تُرسل إشعاراً ثانياً */
    if (busy || amount.trim() === "") return;
    setBusy(true);
    setError(null);
    const r = await postJson<{ message?: string }>("/api/credit-note", {
      ...target,
      amount: amount.trim(),
      issuedOn,
      ...(reference.trim() ? { reference: reference.trim() } : {}),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      ...(acknowledgeDuplicate ? { acknowledgeDuplicate: true } : {}),
      ...(returnedId ? { returnedProductId: returnedId, returnedQuantity: returnedQty.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      setDuplicate(r.status === 409 && r.data.duplicate === true);
      setError(r.error);
      return;
    }
    setDuplicate(false);
    toast({ title: r.data.message ?? "سُجّل الإشعار", tone: "ok" });
    setOpen(false);
    setAmount("");
    setReference("");
    setReason("");
    setReturnedId("");
    setReturnedQty("");
    router.refresh();
  }

  return (
    /* نموذجٌ حقيقيّ: Enter في أيّ حقلٍ يقيّد، و«تمّ» في لوحة مفاتيح الهاتف كذلك */
    <form
      onSubmit={(e) => { e.preventDefault(); void save(duplicate); }}
      className="mt-4 animate-rise rounded-xl border border-line bg-raised p-4"
    >
      <p className="text-xs font-bold">{onAccount ? "إشعار دائن على حساب المورّد" : "إشعار دائن على هذه الفاتورة"}</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">
        {onAccount
          ? "لإشعار لا يخص فاتورة واحدة: مرتجع من أكثر من فاتورة، أو خصم على الشهر. يُخصم من فواتيره المفتوحة بالأقدم أولاً، وما بقي يصير رصيداً لك عنده. لا يُعدّ مالاً خرج."
          : "يُنقص المبلغ المتبقي على الفاتورة، ولا يُعدّ مالاً خرج، ولا ينتظر كشف بنك."}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="المبلغ (ريال)" required>
          {({ invalid, ...p }) => (
            <MoneyInput
              {...p}
              invalid={invalid}
              autoFocus
              enterKeyHint="done"
              value={amount}
              onChange={(v) => { setAmount(v); setDuplicate(false); }}
              disabled={busy}
              placeholder="700"
            />
          )}
        </Field>
        <Field label="تاريخه">
          {({ invalid, ...p }) => (
            <>
              <Input {...p} invalid={invalid} type="date" className="nums" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} disabled={busy} />
              <DateChips value={issuedOn} onPick={setIssuedOn} disabled={busy} hijri={false} />
            </>
          )}
        </Field>
        <Field label="رقمه (اختياري)" className="col-span-2 sm:col-span-1">
          {({ invalid, ...p }) => (
            <Input {...p} invalid={invalid} type="text" dir="ltr" className="nums" enterKeyHint="done" value={reference} onChange={(e) => setReference(e.target.value)} disabled={busy} maxLength={60} />
          )}
        </Field>
      </div>
      <Field label="السبب (اختياري)" className="mt-3">
        {({ invalid, ...p }) => (
          <Input
            {...p}
            invalid={invalid}
            type="text"
            enterKeyHint="done"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
            maxLength={200}
            placeholder="مثال: مرتجع حليب منتهي الصلاحية · خصم كمية"
          />
        )}
      </Field>
      {returnables.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="بضاعة رُدّت معه (اختياري)" className="col-span-2">
            {({ invalid, ...p }) => (
              <select
                {...p}
                aria-label="بضاعة رُدّت مع الإشعار"
                value={returnedId}
                onChange={(e) => setReturnedId(e.target.value)}
                disabled={busy}
                className={fieldClass("md", invalid)}
              >
                <option value="">لا شيء، خصم بلا مرتجع</option>
                {returnables.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            )}
          </Field>
          {returnedId && (
            <Field label={`الكمية (${returnables.find((r) => r.id === returnedId)?.unitLabel ?? ""})`} required>
              {({ invalid, ...p }) => (
                <Input
                  {...p}
                  invalid={invalid}
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  className="nums"
                  enterKeyHint="done"
                  value={returnedQty}
                  onChange={(e) => setReturnedQty(e.target.value)}
                  disabled={busy}
                  maxLength={30}
                  placeholder="2"
                />
              )}
            </Field>
          )}
          <p className="col-span-2 text-[11px] leading-relaxed text-muted sm:col-span-3">
            تخرج الكمية من المخزون، فلا يظهر المرتجع في الجرد ناقصاً.
          </p>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
      <div className="mt-3 flex gap-2">
        <ReadySubmit ready={amount.trim() !== "" && (!returnedId || returnedQty.trim() !== "")} busy={busy} size="sm" missing="اكتب مبلغ الإشعار كما على ورقته.">
          <span>{duplicate ? "سجّل إشعاراً آخر" : "سجّل الإشعار"}</span>
        </ReadySubmit>
        <button type="button" onClick={() => { setOpen(false); setError(null); }} disabled={busy} className={buttonClass("quiet", "sm")}>
          إلغاء
        </button>
      </div>
    </form>
  );
}
