"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Banknote, Coins, Landmark, Wallet, ArrowLeftRight } from "lucide-react";
import { formatRiyalsDisplay } from "@/lib/money";
import { postJson } from "@/lib/http-client";
import { readDrawn } from "@/lib/drawn-credit";
import { addDays, formatDay, todayInRiyadh } from "@/lib/riyadh-time";
import { ACT } from "@/lib/ui-terms";
import { buttonClass } from "./ui-tokens";
import { toast } from "./ui-client";
import { T } from "@/components/i18n/t";

/**
 * «سجّل أنّها سُدّدت» — في صفحة الفواتير وملفّ الفاتورة.
 *
 * والفعل هو الفعل نفسه (`‎/api/mark-paid`)، لا مسارٌ ثانٍ يفعل الشيء
 * نفسه بطريقةٍ أخرى.
 *
 * ── ومن أين دُفعت؟ ──
 *
 * سؤالٌ واحد قبل الحفظ، لأنّ جوابيه يفعلان شيئين مختلفين:
 *
 *   «من مالي الخاص» و«من حوالات المقهى لي» و«نقداً من الصندوق» — لا تظهر في كشف
 *   المقهى أبداً. والثانية ما حوّله المقهى إلى حسابك ثمّ دفعتَ به: تُخصم من تحويلاتك
 *   في «كم ربحت؟» فلا يُحسب المبلغ مرّتين. (سابقاً: «من حسابي».) وما كان من
 *   حوالات المقهى مخصَّصاً عليها يُفَكّ ويُخصم من فواتير المورّد الأخرى.
 *   فتُعرض المعاينة أوّلاً: ما سينتقل، وما يبقى لك عنده.
 *
 *   «حوالة من حساب المقهى» — تُسجَّل دفعة، وحين يصل الكشف تُطابَق بها.
 *
 * ── والتراجع ──
 *
 * بعد ردّ الخادم وحده (لا تفاؤلَ عن مال)، ولما يعيد الخادمُ معرّفاتِ
 * دفعاته وحده: الحوالةُ المسجَّلة تُلغى من الإشعار ما دامت قريبة
 * (`/api/mark-paid/undo`). والسدادُ من حساب المالك ينقل حوالاتٍ بين
 * فواتير فلا يُعكَس بضغطة، فلا يُعرَض له تراجع.
 */

interface Preview {
  invoiceNumber: string;
  ownerPaymentMinor: number;
  freed: { paymentId: string; paidAt: string; amountMinor: number }[];
  reapplied: { invoiceId: string; invoiceNumber: string; amountMinor: number }[];
  creditLeftMinor: number;
  scope: "REST" | "WHOLE";
  coveredMinor: number;
}

type State = "idle" | "choose" | "previewing" | "confirm-owner" | "confirm-bank" | "busy" | "done";

/*
  عبر `postJson` المشترك: كانت نسخةً خاصّة تُسقط حدثَ انتهاء الجلسة (401) فيبقى صاحبُ العمل
  أمام «تعذّر الحفظ» بلا طريقٍ إلى الدخول، وتُسقط تحذيرَ المهلة («ربما حُفظ بعضه»)
  فيعيد كتابةَ دفعةٍ لعلّها كُتبت.
*/
function post(body: unknown) {
  return postJson<Record<string, unknown>>("/api/mark-paid", body);
}

type Outside = "OWNER" | "TRANSFERS" | "TILL";

const OUTSIDE_LABEL: Record<Outside, string> = {
  OWNER: "من مالك الخاصّ",
  TRANSFERS: "من حوالات المقهى إليك (تُخصم من تحويلاتك)",
  TILL: "نقداً من الصندوق",
};

function describePreview(p: Preview, invoiceDay?: string, from: Outside = "OWNER"): string[] {
  /* اليومُ يومُ الفاتورة (`markPaidByOwner`: دفعها صاحبُها عند الشراء) — يُقال قبل الحفظ، فيومُها يحدّد شهرَها */
  const parts = [`ستُسجَّل دفعة ${OUTSIDE_LABEL[from]} بمبلغ ${formatRiyalsDisplay(p.ownerPaymentMinor)}${invoiceDay ? ` بتاريخ الفاتورة ${formatDay(invoiceDay)}` : ""}`];
  if (p.scope === "REST") parts.push(`وهو الباقي على الفاتورة، وتبقى لها حوالة المقهى بمبلغ ${formatRiyalsDisplay(p.coveredMinor)}`);
  const freed = p.freed.reduce((s, f) => s + f.amountMinor, 0);
  if (freed > 0) {
    const moved = p.reapplied
      .map((r) => `فاتورة ${r.invoiceNumber} بمبلغ ${formatRiyalsDisplay(r.amountMinor)}`)
      .join("، ");
    parts.push(
      `وسيُلغى تخصيص حوالات المقهى لها (${formatRiyalsDisplay(freed)})`
      + (moved ? ` وتُخصم من: ${moved}` : ""),
    );
  }
  if (p.creditLeftMinor > 0) parts.push(`ويبقى لك عند المورّد رصيد بمبلغ ${formatRiyalsDisplay(p.creditLeftMinor)}`);
  return parts;
}

export function MarkInvoicePaid({
  invoiceId,
  label,
  layout = "inline",
  startOpen = false,
  invoiceDay,
}: {
  invoiceId: string;
  /** المتبقّي نصّاً مقروءاً — من الخادم، لا يُحسَب هنا. */
  label: string;
  /** `inline` في صفّ جدول، و`panel` في ملفّ الفاتورة: الخياران بطاقتان. */
  layout?: "inline" | "panel";
  /** يُفتح والسؤالُ مطروح — حين جاء صاحبُه ليسجّل السداد نفسَه. */
  startOpen?: boolean;
  /** يومُ الفاتورة (YYYY-MM-DD) — اختصارٌ ليوم السداد لمن دفع يوم الاستلام. */
  invoiceDay?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<State>(startOpen ? "choose" : "idle");
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  /* خارج كشف المقهى بابان: حسابُ المالك، أو نقدُ الصندوق — المعاينةُ واحدة والقيدُ يحمل طريقته */
  const [outside, setOutside] = useState<Outside>("OWNER");
  /*
    يومُ السداد يُسأل ولا يُفترض: كان كلُّ إقرارٍ يُؤرَّخ بيوم الضغط، فيبتعد عن
    حوالته في الكشف (نافذةُ الربط أسبوعان) وتقع الدفعةُ في شهرٍ غير شهرها.
  */
  const today = todayInRiyadh();
  const yesterday = addDays(today, -1);
  const [paidOn, setPaidOn] = useState(today);
  /* الخادمُ وجد سداداً بالمورّد واليوم والمبلغ نفسها — يُسأل: أهو سدادٌ آخر؟ */
  const [twin, setTwin] = useState(false);
  const panel = layout === "panel";
  const dayOk = /^\d{4}-\d{2}-\d{2}$/.test(paidOn) && paidOn <= today;

  function fail(r: Awaited<ReturnType<typeof post>>, back: State) {
    setMessage(r.ok ? "تعذّر الحفظ، ولم يُسجَّل شيء. أعد المحاولة." : r.error);
    setState(back);
  }

  async function loadOwnerPreview(from: Outside = "OWNER", wholeInvoice = false) {
    setOutside(from);
    setState("previewing");
    setMessage(null);
    const r = await post({ invoiceIds: [invoiceId], source: "OWNER", preview: true, ...(wholeInvoice ? { wholeInvoice } : {}) });
    if (!r.ok) return fail(r, wholeInvoice ? "confirm-owner" : "choose");
    setPreview(r.data.preview as Preview);
    setState("confirm-owner");
  }

  async function run(source: Outside | "BANK", acknowledgeTwin = false) {
    setState("busy");
    setMessage(null);
    const r = await post(
      source !== "BANK"
        ? {
            invoiceIds: [invoiceId],
            source: source === "TILL" ? "TILL" : "OWNER",
            ...(source === "TRANSFERS" ? { fromTransfers: true } : {}),
            /* ما عُرض هو ما يُكتب: كلُّها لا تُرسَل إلّا وقد عُرضت كلُّها */
            ...(preview?.scope === "WHOLE" && preview.coveredMinor > 0 ? { wholeInvoice: true } : {}),
          }
        : { invoiceIds: [invoiceId], source, paidOn, ...(acknowledgeTwin ? { acknowledgeTwin: true } : {}) },
    );
    if (!r.ok) {
      setTwin(source === "BANK" && r.status === 409 && r.data.twin === true);
      return fail(r, source !== "BANK" ? "confirm-owner" : "confirm-bank");
    }
    setTwin(false);

    /*
      «٢٠٠» تقول إنّ الطلب فُهم، لا إنّ شيئاً كُتب — المسار يردّ
      `marked: 0` حين لا يجد فاتورةً تنطبق.
    */
    if (r.data.marked === 0) {
      setMessage("لم يُسجَّل شيء، فربما الفاتورة مسدّدة أصلاً. حدّث الصفحة.");
      setState("choose");
      return;
    }
    setState("done");
    const text = String(r.data.message ?? "سُجّلت الفاتورة مسدّدة");
    const paymentIds = Array.isArray(r.data.paymentIds)
      ? r.data.paymentIds.filter((x): x is string => typeof x === "string")
      : [];
    const drawn = readDrawn(r.data.drawn);
    toast({
      tone: "ok",
      title: "سُجّلت الفاتورة مسدّدة",
      body: text,
      undo: paymentIds.length + drawn.length > 0
        ? {
            run: async () => {
              const u = await postJson<{ message?: string }>("/api/mark-paid/undo", { paymentIds, drawn });
              if (!u.ok) {
                toast({ tone: "danger", title: "تعذّر التراجع", body: u.error });
                return false;
              }
              setState("idle");
              router.refresh();
              return true;
            },
          }
        : undefined,
    });
    router.refresh();
  }

  if (state === "done") {
    return <span className="text-[11px] font-bold text-ok">✓ سُجّلت مسدّدة</span>;
  }

  /*
    الصفّ كلّه رابطٌ إلى ملفّ الفاتورة، فالضغطة على الزرّ تنتشر إليه
    فتنقل الصفحة قبل أن يقع شيء. فتُوقَف هنا.
  */
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();

  const back = (to: State) => () => { setState(to); setMessage(null); setTwin(false); if (to !== "confirm-owner") setPreview(null); };

  return (
    <div
      onClick={stop}
      /* ما دام السؤالُ مفتوحاً يبقى ظاهراً ولو غادرت الفأرةُ الصفّ (`.row-reveal`) */
      data-active={state !== "idle" || undefined}
      className={panel ? "space-y-3" : "flex max-w-full flex-wrap items-center justify-end gap-1.5"}
    >
      {state === "idle" && (
        <button
          type="button"
          onClick={() => setState("choose")}
          className={panel ? `${buttonClass("primary", "md")} w-full sm:w-auto` : buttonClass("secondary", "sm")}
        >
          <T s="{0}سجّل الفاتورة مسدّدة" a={[<Banknote key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></button>
      )}

      {(state === "choose" || state === "previewing") && (
        panel ? (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-xs font-bold text-ink-soft">من أين دفعت؟</legend>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
              <Choice
                icon={Wallet}
                title="من مالي الخاص"
                hint="من مالك لا من مال المقهى، ولا يظهر في كشفه. ستظهر لك معاينة قبل الحفظ."
                busy={state === "previewing" && outside === "OWNER"}
                disabled={state === "previewing"}
                onClick={() => void loadOwnerPreview("OWNER")}
              />
              <Choice
                icon={ArrowLeftRight}
                title="من حوالات المقهى لي"
                hint="حوّل المقهى المبلغ إلى حسابك ثمّ دفعتَ به. يُخصم من تحويلاتك في «كم ربحت؟» فلا يُحسب مرّتين."
                busy={state === "previewing" && outside === "TRANSFERS"}
                disabled={state === "previewing"}
                onClick={() => void loadOwnerPreview("TRANSFERS")}
              />
              <Choice
                icon={Coins}
                title="نقداً من الصندوق"
                hint="من نقد المبيعات في الصندوق. يُطرح مما سجّله فودكس نقداً ولم يدخل البنك."
                busy={state === "previewing" && outside === "TILL"}
                disabled={state === "previewing"}
                onClick={() => void loadOwnerPreview("TILL")}
              />
              <Choice
                icon={Landmark}
                title="حوالة من حساب المقهى إلى المورّد"
                hint="حوّل المقهى إلى المورّد مباشرةً. تُسجَّل دفعة، وتُطابَق حين يصل كشف البنك."
                disabled={state === "previewing"}
                onClick={() => setState("confirm-bank")}
              />
            </div>
            <button type="button" onClick={back("idle")} className={buttonClass("quiet", "sm")}>إلغاء</button>
          </fieldset>
        ) : (
          <>
            <span className="text-[11px] text-muted">من أين دفعت؟</span>
            <button aria-busy={state === "previewing" && outside === "OWNER"} type="button" disabled={state === "previewing"} onClick={() => void loadOwnerPreview("OWNER")} className={buttonClass("secondary", "sm")}>
              من مالي الخاص
            </button>
            <button aria-busy={state === "previewing" && outside === "TRANSFERS"} type="button" disabled={state === "previewing"} onClick={() => void loadOwnerPreview("TRANSFERS")} className={buttonClass("secondary", "sm")}>
              من حوالات المقهى لي
            </button>
            <button aria-busy={state === "previewing" && outside === "TILL"} type="button" disabled={state === "previewing"} onClick={() => void loadOwnerPreview("TILL")} className={buttonClass("secondary", "sm")}>
              نقداً من الصندوق
            </button>
            <button type="button" disabled={state === "previewing"} onClick={() => setState("confirm-bank")} className={buttonClass("secondary", "sm")}>
              حوالة من المقهى للمورّد
            </button>
            <button type="button" onClick={back("idle")} className={buttonClass("quiet", "sm")}>إلغاء</button>
          </>
        )
      )}

      {(state === "confirm-owner" || (state === "busy" && preview)) && preview && (
        <div className={panel ? "rounded-xl border border-line bg-sunken/60 p-3.5" : "flex max-w-md flex-wrap items-center justify-end gap-1.5"}>
          <ul className={panel ? "space-y-1 text-xs leading-relaxed text-ink-soft" : "text-[11px] leading-relaxed text-ink-soft"}>
            {describePreview(preview, invoiceDay, outside).map((line) => <li key={line}>{line}</li>)}
          </ul>
          <div className={panel ? "mt-3 flex flex-wrap gap-2" : "flex flex-wrap gap-1.5"}>
            <button aria-busy={state === "busy"} type="button" disabled={state === "busy"} onClick={() => run(outside)} className={buttonClass("primary", "sm")}>
              {outside === "TILL" ? "سجّلها مدفوعة نقداً من الصندوق" : outside === "TRANSFERS" ? "سجّلها مدفوعة من حوالات المقهى لي" : "سجّلها مدفوعة من مالي الخاص"}
            </button>
            {preview.scope === "REST" && (
              <button type="button" disabled={state === "busy"} onClick={() => void loadOwnerPreview(outside, true)} className={buttonClass("secondary", "sm")}>
                دفعت الفاتورة كلها لا الباقي
              </button>
            )}
            <button type="button" onClick={back("choose")} className={buttonClass("quiet", "sm")}>إلغاء</button>
          </div>
        </div>
      )}

      {(state === "confirm-bank" || (state === "busy" && !preview)) && (
        <div className={panel ? "rounded-xl border border-line bg-sunken/60 p-3.5" : "flex flex-wrap items-center justify-end gap-1.5"}>
          <p className={panel ? "text-xs leading-relaxed text-ink-soft" : "text-[11px] text-muted"}>
            <T s="ستُنشأ دفعة بمبلغ {0} وتُخصَّص للفاتورة، ويمكنك التراجع من الإشعار." a={[<bdi key="0" className="nums font-bold text-ink">{label}</bdi>]} /></p>
          <div className={panel ? "mt-3 flex flex-wrap items-center gap-2" : "flex flex-wrap items-center justify-end gap-1.5"}>
            <label className="flex items-center gap-1.5 text-[11px] font-bold text-ink-soft">
              <T s="يوم السداد{0}" a={[<input key="0"
                type="date"
                dir="ltr"
                value={paidOn}
                max={today}
                disabled={state === "busy"}
                onChange={(e) => { setPaidOn(e.target.value); setTwin(false); setMessage(null); }}
                aria-invalid={!dayOk}
                className="nums h-9 rounded-lg border border-line-input bg-raised px-2 text-xs font-normal text-ink"
              />]} /></label>
            {paidOn !== today && (
              <button type="button" disabled={state === "busy"} onClick={() => { setPaidOn(today); setTwin(false); }} className={buttonClass("quiet", "sm")}>اليوم</button>
            )}
            {paidOn !== yesterday && (
              <button type="button" disabled={state === "busy"} onClick={() => { setPaidOn(yesterday); setTwin(false); }} className={buttonClass("quiet", "sm")}>أمس</button>
            )}
            {invoiceDay && invoiceDay <= today && paidOn !== invoiceDay && invoiceDay !== yesterday && invoiceDay !== today && (
              <button type="button" disabled={state === "busy"} onClick={() => { setPaidOn(invoiceDay); setTwin(false); }} className={buttonClass("quiet", "sm")}>يوم الفاتورة</button>
            )}
          </div>
          {!dayOk && <p className="mt-1 text-[11px] font-bold text-danger">لا يمكن أن يكون يوم السداد بعد اليوم.</p>}
          <div className={panel ? "mt-3 flex flex-wrap gap-2" : "flex flex-wrap gap-1.5"}>
            {twin ? (
              <button aria-busy={state === "busy"} type="button" disabled={state === "busy" || !dayOk} onClick={() => run("BANK", true)} className={buttonClass("primary", "sm")}>
                هذا سداد آخر، سجّله
              </button>
            ) : (
              <button aria-busy={state === "busy"} type="button" disabled={state === "busy" || !dayOk} onClick={() => run("BANK")} className={buttonClass("primary", "sm")}>
                {ACT.recordBankTransfer}
              </button>
            )}
            <button type="button" onClick={back("choose")} className={buttonClass("quiet", "sm")}>إلغاء</button>
          </div>
        </div>
      )}

      {message && <p role="alert" className="w-full text-[11px] font-bold text-danger">{message}</p>}
    </div>
  );
}

function Choice({
  icon: Icon,
  title,
  hint,
  onClick,
  busy,
  disabled,
}: {
  icon: typeof Wallet;
  title: string;
  hint: string;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      className="flex min-h-11 items-start gap-3 rounded-xl border border-line bg-raised p-3 text-start transition-colors hover:border-accent-line hover:bg-accent-soft/40 disabled:opacity-60"
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sunken text-ink-soft">
        <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-bold">{busy ? "يحسب ما سيتغيّر…" : title}</span>
        <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">{hint}</span>
      </span>
    </button>
  );
}

