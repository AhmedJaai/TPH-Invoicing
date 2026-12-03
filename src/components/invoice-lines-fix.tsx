"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, AlertTriangle, PenLine } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { formatRiyals, formatRiyalsDisplay, parseRiyals, TOTAL_ROUNDING_TOLERANCE_MINOR } from "@/lib/money";
import { parseLineQuantity } from "@/lib/line-pricing";
import { buttonClass } from "./ui-tokens";
import { Input, MoneyInput, Sheet, toast } from "./ui-client";

/**
 * تصحيحُ بنود الفاتورة معاً — الكمّيّةُ والمجموع. نادك «١٤ × ٩٫١٠ = ١٢٧٫٤٠» قُرئت «٦ × ٩٫١٠ = ٥٤٫٦٠»،
 * والقلمُ بجانب الكمّيّة لا يغيّر المجموع. فهنا تُكتب البنودُ كما على الورقة، ويُرى مجموعُها أمام
 * صافي الفاتورة وهي تُكتب. والخادمُ يحكم (`correctInvoiceLines`): لا يقبل ما يبعّد المجموعَ عن الصافي.
 */
export function InvoiceLinesFix({ invoiceId, lines, netMinor, mismatch }: {
  invoiceId: string;
  lines: { id: string; description: string; qty: string | null; lineTotalMinor: number }[];
  /** صافي الفاتورة قبل الضريبة — `null` غير معروف */
  netMinor: number | null;
  /** مجموعُ البنود لا يوافق الصافي — فيُبرز الزرّ */
  mismatch: boolean;
}) {
  const router = useRouter();
  const initial = () => lines.map((l) => ({ id: l.id, qty: l.qty === null ? "" : trim(l.qty), total: formatRiyals(l.lineTotalMinor) }));
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = rows.map((r) => ({
    qty: r.qty.trim() === "" ? null : parseLineQuantity(r.qty),
    qtyBad: r.qty.trim() !== "" && parseLineQuantity(r.qty) === null,
    total: parseRiyals(r.total),
  }));
  const bad = parsed.some((p) => p.qtyBad || p.total === null || p.total <= 0);
  const sum = bad ? null : parsed.reduce((s, p) => s + (p.total ?? 0), 0);
  const changed = rows.some((r, i) => {
    const l = lines[i];
    const q = parsed[i].qty;
    return parsed[i].total !== l.lineTotalMinor || (q === null ? null : Number(q)) !== (l.qty === null ? null : Number(l.qty));
  });
  const agrees = sum !== null && netMinor !== null && Math.abs(sum - netMinor) <= TOTAL_ROUNDING_TOLERANCE_MINOR;

  function set(i: number, patch: Partial<{ qty: string; total: string }>) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  async function save() {
    setBusy(true);
    setError(null);
    const r = await postJson<{ changed: number; sumBeforeMinor: number; sumAfterMinor: number }>("/api/invoice-line", {
      invoiceId,
      lines: rows.map((r) => ({ lineId: r.id, quantity: r.qty.trim() === "" ? null : r.qty, total: r.total })),
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setOpen(false);
    toast({
      tone: "ok",
      title: r.data.changed === 1 ? "صُحّح بند" : `صُحّحت ${r.data.changed} بنود`,
      body: `مجموع البنود صار ${formatRiyalsDisplay(r.data.sumAfterMinor)} (كان ${formatRiyalsDisplay(r.data.sumBeforeMinor)}). صافي الفاتورة وضريبتها لم يتغيّرا.`,
      duration: 10_000,
    });
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => { setRows(initial()); setError(null); setOpen(true); }}
        className={buttonClass(mismatch ? "primary" : "secondary", "sm")}
      >
        <PenLine className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        صحّح البنود
      </button>
      <Sheet
        open={open}
        onClose={() => !busy && setOpen(false)}
        title="صحّح البنود كما على الورقة"
        description="الكمية ومجموع كلّ بند قبل الضريبة. سعر الوحدة يُحسب منهما، وصافي الفاتورة وضريبتها لا يتغيّران."
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p aria-live="polite" className={`inline-flex items-center gap-1.5 text-sm ${error ? "text-danger" : sum === null ? "text-danger" : agrees ? "text-ok" : "text-warn"}`}>
              {error ? <AlertTriangle className="h-4 w-4" aria-hidden /> : agrees ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <AlertTriangle className="h-4 w-4" aria-hidden />}
              {error ?? (sum === null
                ? "في الحقول ما لا يُقرأ رقماً"
                : netMinor === null
                  ? `مجموع البنود ${formatRiyalsDisplay(sum)}`
                  : agrees
                    ? `مجموع البنود ${formatRiyalsDisplay(sum)} يوافق الصافي`
                    : `مجموع البنود ${formatRiyalsDisplay(sum)} والصافي ${formatRiyalsDisplay(netMinor)}`)}
            </p>
            <span className="inline-flex gap-2">
              <button type="button" onClick={() => setOpen(false)} disabled={busy} className={buttonClass("quiet", "md")}>إلغاء</button>
              <button type="button" onClick={save} disabled={busy || bad || !changed} aria-busy={busy} className={buttonClass("primary", "md")}>
                {busy ? "يحفظ…" : "احفظ البنود"}
              </button>
            </span>
          </div>
        }
      >
        <p className="hidden pb-1 text-[11px] text-muted sm:grid sm:grid-cols-[minmax(0,1fr)_6rem_8rem_6rem] sm:gap-3" aria-hidden>
          <span />
          <span className="text-end">الكمية</span>
          <span className="text-end">المجموع قبل الضريبة</span>
          <span />
        </p>
        <ul className="divide-y divide-line">
          {lines.map((l, i) => {
            const p = parsed[i];
            const unit = p.total !== null && p.qty !== null ? Math.round(p.total / Number(p.qty)) : null;
            return (
              <li key={l.id} className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_6rem] sm:items-center sm:gap-3">
                <span className="text-sm font-bold" dir="auto">{l.description}</span>
                <label className="flex items-center justify-between gap-2 sm:block">
                  <span className="text-[11px] text-muted sm:sr-only">الكمية</span>
                  <Input value={rows[i].qty} onChange={(e) => set(i, { qty: e.target.value })} inputMode="decimal" dir="ltr"
                    invalid={p.qtyBad} aria-label={`كمية ${l.description}`} className="nums w-24 text-end sm:w-full" fieldSize="sm" />
                </label>
                <label className="flex items-center justify-between gap-2 sm:block">
                  <span className="text-[11px] text-muted sm:sr-only">المجموع قبل الضريبة</span>
                  <MoneyInput value={rows[i].total} onChange={(v) => set(i, { total: v })} invalid={p.total === null || p.total <= 0}
                    aria-label={`مجموع ${l.description} قبل الضريبة`} className="w-32 sm:w-full" fieldSize="sm" />
                </label>
                <span className="text-end text-[11px] text-muted">
                  {unit === null ? "—" : <>الوحدة <span className="nums">{formatRiyalsDisplay(unit)}</span></>}
                </span>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}

function trim(qty: string): string {
  return qty.includes(".") ? qty.replace(/\.?0+$/, "") : qty;
}
