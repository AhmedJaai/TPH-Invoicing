"use client";

import { useState } from "react";
import { PenLine, Plus, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import { ITEM, countNoun } from "@/lib/arabic";
import {
  applyLineEdit, lineDoubt, printedDiffers, reviewLinesTotal, shownUnitMinor, type LineEdit, type ReviewLine,
} from "@/lib/extraction/review-lines";
import { linesFitInvoice } from "@/lib/extraction/suspicion";
import { parseRiyals } from "@/lib/money";
import { T } from "@/components/i18n/t";
import { Money } from "./money";
import { buttonClass, fieldClass } from "./ui-tokens";
import { toast } from "./ui-client";

const DOUBT_TEXT = { MATH: "حسابه لا يستقيم. قارنه بالورقة", QTY: "لم تُقرأ كميته" } as const;

/**
 * أصنافُ الفاتورة في بطاقة المراجعة: تُقارَن بالورقة بجانبها وتُصحَّح في مكانها.
 *
 * ما يُكتب هو الاسمُ والكمّيّةُ والمجموع كما في الورقة؛ وسعرُ الوحدة يُشتقّ منهما
 * (`applyLineEdit`) فلا يُكتب ثلاثةُ أرقامٍ يخالف بعضُها بعضاً.
 */
export function ReviewLines({ id, lines, head, showAmounts, disabled, onChange, onEditing }: {
  id: string;
  lines: readonly ReviewLine[];
  /** رأسُ الفاتورة كما حُكم عليه الآن — به يُقابَل مجموعُ البنود */
  head: { subtotalMinor?: number; totalMinor?: number; discountMinor?: number | null; chargesMinor?: number | null };
  showAmounts: boolean;
  disabled: boolean;
  onChange: (lines: ReviewLine[]) => void;
  /** بندٌ مفتوحٌ لم يُحفظ — البطاقةُ لا تُؤرشَف قبله */
  onEditing: (editing: boolean) => void;
}) {
  /** البندُ المفتوح للتصحيح؛ و`lines.length` بندٌ جديد لم يُضَف بعد */
  const [open, setOpenIndex] = useState<number | null>(null);
  const setOpen = (at: number | null) => { setOpenIndex(at); onEditing(at !== null); };
  const sum = reviewLinesTotal(lines);
  const headKnown = head.subtotalMinor !== undefined || head.totalMinor !== undefined;
  const fits = sum !== null && headKnown ? linesFitInvoice(sum, head) : null;
  const canEdit = showAmounts && !disabled;

  const save = (at: number, line: ReviewLine) => {
    onChange(at === lines.length ? [...lines, line] : lines.map((l, i) => (i === at ? line : l)));
    setOpen(null);
  };
  const removeAt = (at: number) => {
    const before = [...lines];
    onChange(lines.filter((_, i) => i !== at));
    setOpen(null);
    toast({ tone: "ok", title: "حُذف البند من هذه القراءة", body: before[at].description, undo: { run: () => onChange(before) } });
  };

  return (
    <div id={id} tabIndex={-1} className="scroll-mt-24 overflow-clip rounded-xl border border-line focus:outline-none">
      {lines.length === 0 && open === null && (
        <p className="px-3.5 py-3 text-xs leading-relaxed text-warn">
          لم تُقرأ أصناف هذه الفاتورة. تُسجَّل بمبلغها وحده، ولا يدخل منها شيء في الجرد ولا في مقارنة الأسعار ما لم تُضِفها.
        </p>
      )}
      <ul className="divide-y divide-line-soft">
        {lines.map((l, i) => (
          <li key={i}>
            {open === i ? (
              <LineForm line={l} onSave={(line) => save(i, line)} onCancel={() => setOpen(null)} onRemove={() => removeAt(i)} />
            ) : (
              <LineRow line={l} showAmounts={showAmounts} canEdit={canEdit} onOpen={() => setOpen(i)} />
            )}
          </li>
        ))}
        {open === lines.length && (
          <li>
            <LineForm
              line={{ description: "", quantity: "", unitPrice: "", lineTotal: "" }}
              onSave={(line) => save(lines.length, { ...line, byHand: true })}
              onCancel={() => setOpen(null)}
            />
          </li>
        )}
      </ul>
      {showAmounts && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line-soft bg-sunken/50 px-3.5 py-1.5 text-xs">
          {canEdit ? (
            <button type="button" onClick={() => setOpen(lines.length)} disabled={open === lines.length} className={`${buttonClass("quiet", "sm")} -ms-2`}>
              <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              أضف بنداً
            </button>
          ) : <span />}
          {lines.length > 0 && (
            <p className={fits === false ? "font-bold text-warn" : "text-ink-soft"} role={fits === false ? "status" : undefined}>
              {sum === null ? "مجموع البنود غير معروف: بند منها بلا مبلغ" : (
                <>
                  <T s="مجموع البنود {0}" a={[<Money key="0" minor={sum} />]} />
                  {fits === false && <T s="{0}لا يوافق الفاتورة. راجع البنود" a={[<TriangleAlert key="0" className="mx-1 inline h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} />}
                </>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** عنوانُ القسم: كم بنداً، وكم منها يُراجَع. */
export function reviewLinesTitle(lines: readonly ReviewLine[]): string {
  return lines.length === 0 ? "الأصناف" : `الأصناف: ${countNoun(lines.length, ITEM)}`;
}

function LineRow({ line, showAmounts, canEdit, onOpen }: { line: ReviewLine; showAmounts: boolean; canEdit: boolean; onOpen: () => void }) {
  const doubt = lineDoubt(line);
  const unit = shownUnitMinor(line);
  const total = parseRiyals(line.lineTotal);
  const printed = printedDiffers(line);
  return (
    <div className={`flex items-center gap-2 py-1.5 pe-1.5 ps-3.5 ${doubt ? "bg-warn-bg/60" : ""}`}>
      <div className="min-w-0 flex-1 py-1">
        <p className="text-[13px] leading-snug [overflow-wrap:anywhere]" dir="auto">{line.description || "بلا اسم"}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
          <span>
            <T s="الكمية {0}" a={[line.quantity
              ? <bdi key="0" dir="ltr" className="nums font-bold text-ink-soft">{line.quantity}</bdi>
              : <span key="0" className="font-bold">غير معروفة</span>]} />
          </span>
          {showAmounts && unit !== null && <span><T s="سعر الوحدة {0}" a={[<Money key="0" minor={unit} />]} /></span>}
          {line.byHand && <span>صححته بيدك</span>}
        </p>
        {printed && (
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted [overflow-wrap:anywhere]">
            <T s="في الورقة: {0}" a={[<bdi key="0" dir="auto">{printed}</bdi>]} />
          </p>
        )}
        {line.newItem && (
          <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-accent">
            <Sparkles className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
            صنف جديد عند هذا المورّد. تأكد من اسمه في الورقة
          </p>
        )}
        {doubt && (
          <p className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-warn">
            <TriangleAlert className="h-3 w-3 shrink-0" strokeWidth={2.25} aria-hidden />
            {DOUBT_TEXT[doubt]}
          </p>
        )}
      </div>
      {showAmounts && (
        <span className="shrink-0 text-[13px] font-bold">{total === null ? <span className="text-warn">غير معروف</span> : <Money minor={total} />}</span>
      )}
      {canEdit && (
        <button
          type="button"
          onClick={onOpen}
          aria-label={`صحّح البند ${line.description}`}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink sm:h-9 sm:w-9"
        >
          <PenLine className="h-4 w-4" strokeWidth={2} aria-hidden />
        </button>
      )}
    </div>
  );
}

function LineForm({ line, onSave, onCancel, onRemove }: {
  line: ReviewLine;
  onSave: (line: ReviewLine) => void;
  onCancel: () => void;
  onRemove?: () => void;
}) {
  const [edit, setEdit] = useState<LineEdit>({ description: line.description, quantity: line.quantity, lineTotal: line.lineTotal });
  const [error, setError] = useState<{ field: keyof LineEdit; text: string } | null>(null);
  const unit = shownUnitMinor({ ...line, ...edit });
  const submit = () => {
    const r = applyLineEdit(line, edit);
    if (r.ok) onSave(r.line);
    else setError({ field: r.field, text: r.error });
  };
  const input = (field: keyof LineEdit, label: string, numeric: boolean) => (
    <label className="block min-w-0">
      <span className="text-[11px] font-bold text-ink-soft">{label}</span>
      <input
        value={edit[field]}
        onChange={(e) => { setEdit((p) => ({ ...p, [field]: e.target.value })); setError(null); }}
        inputMode={numeric ? "decimal" : "text"}
        dir="auto"
        autoFocus={field === "description" ? !line.description : field === "quantity" && Boolean(line.description)}
        aria-invalid={error?.field === field || undefined}
        className={`${numeric ? "nums" : ""} mt-1 ${fieldClass("sm", error?.field === field)}`}
      />
    </label>
  );
  return (
    <div
      className="space-y-2.5 bg-sunken/50 px-3.5 py-3"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        /* ↵ يحفظ البندَ وحده — و⌘↵ هنا كذلك، فلا تُؤرشَف البطاقةُ وتصحيحُه لم يُحفظ */
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); e.stopPropagation(); submit(); }
        if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
      }}
    >
      {input("description", "اسم الصنف كما في الورقة", false)}
      <div className="grid grid-cols-2 gap-3">
        {input("quantity", "الكمية", true)}
        {input("lineTotal", "المجموع", true)}
      </div>
      {error
        ? <p role="alert" className="text-[11px] font-bold text-danger">{error.text}</p>
        : unit !== null && <p className="text-[11px] text-muted"><T s="سعر الوحدة {0}" a={[<Money key="0" minor={unit} />]} /></p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={submit} className={buttonClass("primary", "sm")}>احفظ البند</button>
        <button type="button" onClick={onCancel} className={buttonClass("quiet", "sm")}>إلغاء</button>
        {onRemove && (
          <button type="button" onClick={onRemove} className={`${buttonClass("quiet", "sm")} ms-auto text-danger!`}>
            <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            ليس في الورقة
          </button>
        )}
      </div>
    </div>
  );
}
