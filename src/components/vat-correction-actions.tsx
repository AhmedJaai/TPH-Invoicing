"use client";

/**
 * أفعالُ «تصحيحات الفترات السابقة» في الإقرار — إقرارُ المقترح، وتصحيحٌ يكتبه صاحبُه، والإلغاء.
 *
 * يرسل المعرّفات وما كُتب بيد وحدهما: مبلغُ المقترح يعيد الخادمُ حسابه، والمبلغُ المكتوب نصٌّ
 * يُحوَّل هللاتٍ هناك وتُحسب ضريبتُه هناك. ثمّ تُرسَم الصفحة من جديد (`router.refresh`).
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { formatRiyalsDisplay, parseRiyals } from "@/lib/money";
import { vatInsideGross } from "@/lib/vat";
import { postJson } from "@/lib/http-client";
import { ActionButton, Reveal, toast } from "./ui-client";
import { buttonClass } from "./ui-tokens";

const FIELD = "nums min-h-11 w-full rounded-lg border border-line-input bg-raised px-2.5 text-sm sm:min-h-9";

async function act(body: Record<string, unknown>, failTitle: string): Promise<boolean> {
  const res = await postJson("/api/vat-return", body);
  if (!res.ok) {
    toast({ title: failTitle, body: res.error, tone: "danger" });
    return false;
  }
  return true;
}

/** «أضِفه إلى هذا الإقرار» — المصدرُ وحده يُرسَل؛ والخادمُ يحسب الفرقَ لحظتَها. */
export function CorrectionConfirm({ source, amountText }: { source: string; amountText: string }) {
  const router = useRouter();
  const [, start] = useTransition();
  return (
    <ActionButton
      size="sm"
      variant="primary"
      onAction={async () => {
        const ok = await act({ action: "correction-confirm", source }, "تعذّر تسجيل التصحيح");
        if (ok) {
          toast({ title: "أُضيف التصحيح إلى هذا الإقرار", body: amountText, tone: "ok" });
          start(() => { router.refresh(); });
        }
        return ok;
      }}
    >
      أضِفه إلى هذا الإقرار
    </ActionButton>
  );
}

/**
 * تصحيحٌ يكتبه صاحبُ المقهى — شاملَ الضريبة، والضريبةُ تُعرض قبل الحفظ (١٥/١١٥) ويحسبها
 * الخادم ثانيةً. وفي نقد فودكس: الرقمُ لا يُملأ من نفسه؛ زرٌّ يكتب رقمَ فودكس لمن أقرّه.
 */
export function CorrectionRecordForm({
  sources,
  side: fixedSide,
  basis,
  suggestedGross,
  defaultReason,
  submitLabel = "سجّل التصحيح",
}: {
  /** الأرباعُ المقدَّمة التي يُصحَّح خطؤها في هذا الإقرار: مفتاحها واسمها. */
  sources: { key: string; label: string }[];
  side?: "OUTPUT" | "INPUT";
  basis: "FOODICS_CASH" | "OTHER";
  /** رقمُ فودكس بالريال نصّاً — يُكتب في الخانة بضغطة، لا من نفسه. */
  suggestedGross?: string;
  defaultReason?: string;
  submitLabel?: string;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const [source, setSource] = useState(sources[0]?.key ?? "");
  const [side, setSide] = useState<"OUTPUT" | "INPUT">(fixedSide ?? "OUTPUT");
  const [decrease, setDecrease] = useState(false);
  const [gross, setGross] = useState("");
  const [reason, setReason] = useState(defaultReason ?? "");
  const minor = gross.trim() === "" ? null : parseRiyals(gross);
  const valid = minor !== null && minor > 0;
  const vat = valid ? vatInsideGross(minor) : null;

  return (
    <div className="space-y-3">
      {sources.length > 1 && (
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">الإقرار الذي فيه الخطأ</span>
          <select value={source} onChange={(e) => setSource(e.target.value)} className={FIELD}>
            {sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
      )}
      {!fixedSide && (
        <fieldset>
          <legend className="mb-1 text-[11px] font-medium text-muted">ما الذي يُصحَّح؟</legend>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-1 text-sm sm:grid-cols-2">
            {([
              ["OUTPUT", false, "مبيعات لم تدخل الإقرار (يزيد المستحق)"],
              ["OUTPUT", true, "مبيعات حُسبت ولم تقع (ينقص المستحق)"],
              ["INPUT", false, "مشتريات لم تُخصم ضريبتها (ينقص المستحق)"],
              ["INPUT", true, "ضريبة خُصمت بغير حق (يزيد المستحق)"],
            ] as const).map(([s, d, text]) => (
              <label key={`${s}${d}`} className="flex min-h-11 items-center gap-2 sm:min-h-0">
                <input type="radio" name="vat-correction-kind" checked={side === s && decrease === d} onChange={() => { setSide(s); setDecrease(d); }} className="h-4 w-4 accent-[var(--accent)]" />
                {text}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">المبلغ شاملاً الضريبة (ريال)</span>
          <input value={gross} onChange={(e) => setGross(e.target.value)} inputMode="decimal" dir="ltr" placeholder="لم يُكتب" className={FIELD} />
          {suggestedGross && gross.trim() !== suggestedGross && (
            <button type="button" onClick={() => setGross(suggestedGross)} className="mt-1 block min-h-11 text-start text-[11px] font-bold text-accent hover:underline sm:min-h-0">
              اكتب رقم فودكس: {formatRiyalsDisplay(parseRiyals(suggestedGross) ?? 0)}
            </button>
          )}
          <span className="mt-1 block text-[11px] text-muted" aria-live="polite">
            {vat === null ? (gross.trim() === "" ? "اكتب المبلغ الذي أقررته مع المحاسب" : "تعذّرت قراءة المبلغ") : `ضريبته ${formatRiyalsDisplay(vat)} ريال (15/115 منه)`}
          </span>
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-muted">السبب</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={FIELD.replace("nums ", "")} />
        </label>
      </div>
      <ActionButton
        size="sm"
        variant="primary"
        disabled={!valid || reason.trim().length < 3 || !source}
        reason={!valid ? "اكتب المبلغ" : "اكتب السبب"}
        onAction={async () => {
          const ok = await act({ action: "correction-record", source, side, decrease, gross: gross.trim(), reason: reason.trim(), basis }, "تعذّر تسجيل التصحيح");
          if (ok) {
            toast({ title: "سُجّل التصحيح في هذا الإقرار", tone: "ok" });
            setGross("");
            start(() => { router.refresh(); });
          }
          return ok;
        }}
      >
        {submitLabel}
      </ActionButton>
    </div>
  );
}

/** إلغاءُ سطر تصحيح بسببٍ مكتوب — السطرُ يبقى في السجلّ، ويخرج من المستحقّ. */
export function CorrectionVoid({ id }: { id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [, start] = useTransition();
  return (
    <div>
      {!open && (
        <button type="button" aria-expanded={false} onClick={() => setOpen(true)} className={buttonClass("quiet", "sm")}>
          ألغِه
        </button>
      )}
      <Reveal open={open}>
        <div className="mt-2 space-y-2 rounded-xl border border-warn/30 bg-warn-bg p-3">
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted">سبب الإلغاء</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={FIELD.replace("nums ", "")} />
          </label>
          <div className="flex flex-wrap gap-2">
            <ActionButton
              size="sm"
              variant="danger"
              disabled={reason.trim().length < 3}
              reason="اكتب السبب"
              onAction={async () => {
                const ok = await act({ action: "correction-void", id, reason: reason.trim() }, "تعذّر الإلغاء");
                if (ok) { setOpen(false); start(() => { router.refresh(); }); }
                return ok;
              }}
            >
              ألغِ التصحيح
            </ActionButton>
            <button type="button" onClick={() => setOpen(false)} className={buttonClass("quiet", "sm")}>أبقِه</button>
          </div>
        </div>
      </Reveal>
    </div>
  );
}
