"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronDown, CircleAlert, Lightbulb, SkipForward, Store, Wallet } from "lucide-react";
import { Money } from "./money";
import { Badge, DoneMark, Meter, Monogram, buttonClass, type Tone } from "./ui";
import { BusyStatus, toast } from "./ui-client";
import { countNoun, countNounGen, TRANSACTION, TRANSFER } from "@/lib/arabic";
import { postJson } from "@/lib/http-client";
import { moment } from "@/lib/ui-moment";
import { suggestSuppliers } from "@/lib/supplier-suggest";
import { SupplierPicker } from "./supplier-picker";
import { ACT } from "@/lib/ui-terms";
import { formatDay } from "@/lib/riyadh-time";
import { T } from "@/components/i18n/t";

/**
 * حلّ المعلّقات — **مجموعةً مجموعة** لا حركةً حركة.
 *
 * كشفٌ فيه ستّون حركة، خمسَ عشرة منها لمورّدٍ واحد، كان يعني خمسة عشر
 * سؤالاً عن شيءٍ واحد — فيُترَك الطابور. فالسؤال: **ما هذه السبع؟** ثمّ
 * تُحسَم بضغطة، وما يُجاب به يُحفَظ هويّةً للجهة فتُعرَف أخواتُها الآن وفي
 * الكشوف القادمة بلا سؤال.
 *
 * والتجميعُ في الخادم لا هنا: هو الذي يشتقّ الهويّة، وهو الذي يتحقّق منها
 * ثانيةً قبل الكتابة. وهذه الشاشة تعرض ما جمعه، وتنتظر ردّه قبل أن تنتقل.
 */

export type QueueReason =
  | "UNKNOWN_ENTITY"
  | "CLOSE_CANDIDATES"
  | "AMOUNT_MISMATCH"
  | "PARTIAL_PAYMENT"
  | "OVERPAYMENT"
  | "SUGGESTED"
  | "APPROXIMATE"
  | "KNOWN_SUPPLIER_NO_INVOICE";

export const REASON_LABEL: Record<QueueReason, string> = {
  UNKNOWN_ENTITY: "مستفيد غير معروف",
  CLOSE_CANDIDATES: "فاتورتان متقاربتان",
  AMOUNT_MISMATCH: "المبلغ لا يطابق أي فاتورة",
  PARTIAL_PAYMENT: "سداد جزئي",
  OVERPAYMENT: "أكثر من المستحق",
  SUGGESTED: "اقتراح ينتظر تأكيدك",
  APPROXIMATE: "مطابقة تقريبية",
  KNOWN_SUPPLIER_NO_INVOICE: "المورّد معروف ولا فاتورة تقابله",
};

const REASON_TONE: Record<QueueReason, Tone> = {
  UNKNOWN_ENTITY: "danger",
  CLOSE_CANDIDATES: "warn",
  AMOUNT_MISMATCH: "warn",
  PARTIAL_PAYMENT: "warn",
  OVERPAYMENT: "warn",
  SUGGESTED: "accent",
  APPROXIMATE: "warn",
  KNOWN_SUPPLIER_NO_INVOICE: "info",
};

export interface QueueItem {
  id: string;
  date: string;
  amountMinor: number;
  direction: "DEBIT" | "CREDIT";
  description: string;
  beneficiaryRaw: string | null;
  reason: QueueReason;
  guessName: string | null;
  guessKind: string | null;
  why: string[];
}

/**
 * مجموعةٌ من الحركات يجمعها دليلٌ واحد. و`identityLabel` جوابُ «لماذا
 * اجتمعت هذه؟» — ومن لا يعرف لماذا اجتمعت لا ينبغي أن يحسمها دفعةً واحدة.
 */
export interface QueueGroup {
  key: string;
  identityLabel: string;
  title: string;
  totalMinor: number;
  items: QueueItem[];
  guessName: string | null;
  why: string[];
  /** المورّد إن اجتمعت المجموعة عليه — وبه يُتاح السداد على حسابه. */
  supplierId?: string | null;
  supplierName?: string | null;
  /** ما عليه الآن — من المصدر الواحد لـ«عليك». */
  outstandingMinor?: number;
}

export interface SupplierOption {
  id: string;
  nameAr: string;
  /** للاقتراح من نصّ البنك (`suggestSuppliers`) — اختياريّان. */
  slug?: string | null;
  folder?: string | null;
}

/*
  البابان منفصلان في العرض: «سدادُ مورّد» يبدأ عملاً (أيّ فاتورة؟)،
  وما عداه يُنهي أمرَ الحركة. فخلطُهما في صفٍّ واحد يُخفي الفرق.
*/
const NOT_SUPPLIER: { value: string; label: string; only?: "DEBIT" | "CREDIT" }[] = [
  { value: "SALARY", label: "راتب أو أجر" },
  { value: "RENT", label: "إيجار" },
  { value: "UTILITY", label: "كهرباء · مياه · اتصالات" },
  { value: "GOVERNMENT", label: "حكومي · تأمينات · ضريبة" },
  { value: "ZAKAT", label: "زكاة أو صدقة" },
  { value: "PERSONAL", label: "تحويل شخصي" },
  { value: "INTERNAL", label: "تحويل داخلي" },
  { value: "BANK_FEE", label: "رسوم بنكية" },
  { value: "OTHER_SALES", label: "مبيعات خارج فودكس", only: "CREDIT" },
  { value: "CUSTOMER_REFUND", label: "ردّ مبلغ لعميل", only: "DEBIT" },
  { value: "OTHER", label: "أخرى" },
];

export function ReconcileQueue({
  groups,
  suppliers,
  canApprove = true,
  canEdit = true,
}: {
  groups: readonly QueueGroup[];
  suppliers: readonly SupplierOption[];
  /** السداد على حساب المورّد يحتاج `payment:approve` — والزرّ لا يُعرض لمن لا يملكه. */
  canApprove?: boolean;
  /** تعريف الجهة يحتاج `bank:edit`. */
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"settle" | "advance" | "identify" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState(false);

  const remaining = groups.filter((g) => !done.has(g.key));
  const group = remaining[0];
  const pendingCount = remaining.reduce((n, g) => n + g.items.length, 0);
  const pendingMinor = remaining.reduce((n, g) => n + g.totalMinor, 0);

  if (!group) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-ok/25 bg-ok-bg px-5 py-5">
        <DoneMark className="h-8 w-8 shrink-0 text-ok" />
        <div>
          <p className="text-sm font-bold text-ok">لا مجموعات أخرى.</p>
          <p className="mt-0.5 text-xs text-ink-soft">
            سيحفظ النظام ما أجبت عنه، ويتعرّف على ما يشبهه في الكشوف القادمة دون أن يسألك.
          </p>
        </div>
      </div>
    );
  }

  function next() {
    setDone((d) => new Set(d).add(group!.key));
    setKind(null);
    setSupplierId("");
    setName("");
    setExpanded(false);
    setError(null);
  }

  /** يُنتظَر ردُّ الخادم ثمّ يُنتقَل — لا تقدّمَ متفائلاً عن كتابةٍ لم تقع. */
  async function post(
    which: "settle" | "advance" | "identify",
    url: string,
    payload: unknown,
    onOk: (message: string) => void,
  ) {
    setBusy(which);
    setError(null);
    try {
      const r = await postJson<{ message?: string }>(url, payload);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onOk(r.data.message ?? "حُفظ");
      next();
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const single = group.items.length === 1 ? group.items[0] : null;

  /**
   * التراجعُ من الإشعار لحركةٍ واحدة وحدها — طلبٌ واحد يُفكّ أو لا يُفكّ.
   * وللمجموعة طلباتٌ بعددها، فقد ينجح بعضها ويفشل بعضها ويقول الإشعار «لم
   * يتغيّر شيء» كاذباً. فتُفكّ المجموعةُ من السجلّ حركةً حركة.
   */
  const undoOne = (txId: string) => ({
    run: async () => {
      const u = await postJson("/api/match-undo", { transactionId: txId, reason: "تراجع من إشعار الطابور" });
      if (u.ok) router.refresh();
      return u.ok ? true : u.error;
    },
  });

  const markAdvance = () =>
    post("advance", "/api/match-confirm", { transactionId: single!.id, notAPayment: "ADVANCE" }, (message) =>
      toast({ tone: "ok", title: message, undo: undoOne(single!.id) }),
    );

  /**
   * سدادٌ على حساب المورّد — لا على فاتورةٍ بعينها. بعض المورّدين لا يعطون
   * فاتورةً أصلاً، فالحوالة سدادٌ لحسابه تُوزَّع بالأقدم أوّلاً. والمجموعة
   * تُرسَل معاً فيقيّدها الخادم في معاملةٍ واحدة لا نصفَ مقيَّدة.
   */
  const settleAccount = () =>
    post("settle", "/api/match-confirm", {
      transactionId: group.items[0].id,
      transactionIds: group.items.map((i) => i.id),
      settleSupplier: true,
    }, (message) => {
      moment({ kind: "match", from: single ? "حوالة" : countNoun(group.items.length, TRANSFER), to: group.title, amountMinor: group.totalMinor });
      toast({
        tone: "ok",
        title: message,
        body: single ? undefined : "للتراجع عن أي منها، افتحها في سجل الحركات أدناه ثم اضغط «لماذا؟».",
        undo: single ? undoOne(single.id) : undefined,
      });
    });

  /** يعرّف المجموعة كلّها — والخادم يعيد التحقّق من أنّها مجموعة. */
  const identify = () =>
    post("identify", "/api/counterparty", {
      transactionIds: group.items.map((i) => i.id),
      kind,
      supplierId: kind === "SUPPLIER" ? supplierId : null,
      displayName: name.trim() || group.items[0].beneficiaryRaw || undefined,
    }, (message) => toast({ tone: "ok", title: message, body: "وسيتعرّف النظام على ما يشبهها في الكشوف القادمة." }));

  const ready = kind !== null && (kind !== "SUPPLIER" || supplierId !== "");
  /* ما لم يُعرف مورّدُه يُقترح له من نصّ حوالته — ولا يُقترح لما عُرف */
  const suggestText = [group.title, ...group.items.map((i) => i.beneficiaryRaw ?? "")].join(" ");
  const suggested = group.supplierId ? [] : suggestSuppliers(suggestText, suppliers);
  const shown = expanded ? group.items : group.items.slice(0, 4);
  const reason = group.items[0].reason;
  const doneCount = groups.length - remaining.length;

  return (
    <div>
      {/* ── التقدّم: كم بقي، وبأيّ مبلغ ── */}
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-xs text-muted">
          <T s="{0} · بقي {1} بـ{2}" a={[<span key="0" className="font-bold text-ink"><T s="المجموعة {0} من {1}" a={[<span key="0" className="nums">{doneCount + 1}</span>, <span key="1" className="nums">{groups.length}</span>]} /></span>, countNoun(pendingCount, TRANSACTION), <Money key="2" minor={pendingMinor} />]} /></p>
        <div className="min-w-24 flex-1">
          <Meter value={doneCount} max={groups.length} label="المجموعات التي قرّرت فيها" />
        </div>
        <button
          type="button"
          onClick={next}
          disabled={busy !== null}
          className={buttonClass("quiet", "sm")}
        >
          <T s="{0}تخطّها الآن" a={[<SkipForward key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></button>
        <BusyStatus
          busy={busy !== null}
          text={busy === "settle" ? "يسجّل السداد على حساب المورّد ويوزّعه على الأقدم…" : busy === "advance" ? "يسجّله دفعة مقدّمة…" : "يحفظ تصنيف الحركات…"}
          className="basis-full"
        />
      </div>

      {/* المجموعةُ التالية تدخل بحركة — تُرى أنّ ما قبلها حُسم لا أنّ الصفحةَ تبدّلت */}
      <article key={group.key} className="animate-rise overflow-hidden rounded-2xl border border-line bg-raised shadow-lifted">
        {/* ── الرأس: من، وكم، ولماذا تُسأل ── */}
        <header className="flex flex-wrap items-start gap-3 border-b border-line-soft px-4 py-4 sm:px-5">
          <Monogram name={group.title} className="h-10 w-10 text-base" />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold leading-snug" dir="auto">{group.title}</p>
            <p className="mt-1 text-[11px] text-muted">
              <T s="{0} · يجمعها {1}" a={[countNoun(group.items.length, TRANSACTION), group.identityLabel]} /></p>
            <div className="mt-2">
              <Badge tone={REASON_TONE[reason]} dot>{REASON_LABEL[reason]}</Badge>
            </div>
          </div>
          <p className="text-[1.6rem] font-bold leading-none tracking-tight"><Money minor={group.totalMinor} currency /></p>
        </header>

        {/* الحركاتُ تُعرَض قبل الحسم — من يقرّر على سبعٍ لم يرَها لا يقرّر، بل يوافق */}
        <ul className="divide-y divide-line-soft bg-sunken/40">
          {shown.map((i) => (
            <li key={i.id} className="flex items-center gap-3 px-4 py-2 text-xs sm:px-5">
              <bdi className="w-24 shrink-0 text-muted">{formatDay(i.date)}</bdi>
              <span className="min-w-0 flex-1 truncate text-ink-soft" dir="auto" title={i.description}>
                {i.description || "بلا وصف"}
              </span>
              <span className="nums-col shrink-0 font-bold">
                <span className="sr-only">{i.direction === "DEBIT" ? "صادر" : "وارد"}</span>
                <span dir="ltr">{i.direction === "DEBIT" ? "−" : "+"}<Money minor={i.amountMinor} /></span>
              </span>
            </li>
          ))}
        </ul>
        {group.items.length > 4 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="flex min-h-11 w-full items-center justify-center gap-1 border-t border-line-soft text-xs font-bold text-ink-soft hover:bg-hover sm:min-h-9"
          >
            {expanded ? "اعرض أقل" : `اعرض الـ${group.items.length} كلها`}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} strokeWidth={2} aria-hidden />
          </button>
        )}

        <div className="space-y-4 px-4 py-4 sm:px-5">
          {group.guessName && (
            <div className="flex gap-3 rounded-xl border border-accent-line bg-accent-soft/50 px-4 py-3">
              <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={2} aria-hidden />
              <div className="min-w-0">
                <p className="text-[11px] text-muted">تخمين من النظام، لا قرار</p>
                <p className="text-sm font-bold">{group.guessName}</p>
                {group.why.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {group.why.slice(0, 3).map((w, i) => (
                      <li key={i} className="text-[11px] leading-relaxed text-ink-soft" dir="auto">— {w}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/*
            المورّد معروف: فالسؤال ليس «ما هذه؟» بل «أتُسدَّد على حسابه؟».
            وما سيحدث يُقال قبل الضغط لا بعده.
          */}
          {group.supplierId && canApprove && (
            <section aria-label="السداد على حساب المورّد" className="rounded-xl border border-line px-4 py-3.5">
              <p className="flex items-center gap-2 text-xs text-muted">
                <T s="{0}المورّد معروف: {1}" a={[<Store key="0" className="h-4 w-4 text-ink-soft" strokeWidth={2} aria-hidden />, <span key="1" className="font-bold text-ink">{group.supplierName}</span>]} /></p>
              {typeof group.outstandingMinor === "number" && (
                <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <Cell label="المستحق له الآن" minor={group.outstandingMinor} />
                  <Cell label="سيُخصَّص للفواتير" minor={Math.min(group.totalMinor, group.outstandingMinor)} strong />
                  {group.totalMinor > group.outstandingMinor
                    ? <Cell label="يبقى بلا تخصيص" minor={group.totalMinor - group.outstandingMinor} />
                    : <Cell label="يبقى عليك دفعه" minor={Math.max(0, group.outstandingMinor - group.totalMinor)} />}
                </dl>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button aria-busy={busy === "settle"} type="button" disabled={busy !== null} onClick={settleAccount} className={buttonClass("primary", "sm")}>
                  <Wallet className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                  {ACT.settleOnAccount}
                </button>
                {single && single.direction === "DEBIT" && (
                  <button aria-busy={busy === "advance"} type="button" disabled={busy !== null} onClick={markAdvance} className={buttonClass("secondary", "sm")}>
دفعة مقدّمة قبل صدور فاتورتها
                  </button>
                )}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                الحوالة لا تحمل رقم فاتورة، فتُوزَّع على الفواتير المفتوحة بالأقدم أولاً، وما بقي يبقى بلا تخصيص. ولن تُنشأ فاتورة جديدة.
              </p>
            </section>
          )}

          {canEdit && (
            <section aria-label="تعريف الجهة">
              <p className="text-xs font-bold">
                {group.supplierId ? "أو حدّد نوعها" : group.items.length > 1 ? "ما هذه الحركات؟" : "ما هذه الحركة؟"}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="نوع الحركة">
                <Chip value="SUPPLIER" label="سداد مورّد" kind={kind} setKind={setKind} disabled={busy !== null} strong />
                <span aria-hidden className="mx-1 hidden w-px self-stretch bg-line sm:block" />
                {/* بابٌ لاتّجاهٍ واحد لا يُعرض لغيره — والخادمُ يرفضه أيضاً */}
                {NOT_SUPPLIER.filter((k) => !k.only || group.items.every((i) => i.direction === k.only)).map((k) => (
                  <Chip key={k.value} value={k.value} label={k.label} kind={kind} setKind={setKind} disabled={busy !== null} />
                ))}
              </div>

              {kind === null && suggested.length > 0 && (
                /* قبل اختيار الباب: المقترَحُ ظاهرٌ فيُختار البابُ والمورّدُ بضغطةٍ واحدة */
                <SupplierPicker chipsOnly text={suggestText} suppliers={suggested} value="" onChange={(id) => { setKind("SUPPLIER"); setSupplierId(id); }} disabled={busy !== null} />
              )}
              {kind === "SUPPLIER" && (
                <SupplierPicker
                  text={suggestText} suppliers={suppliers} value={supplierId} onChange={setSupplierId} disabled={busy !== null}
                  canCreate={canEdit} createName={group.items[0].beneficiaryRaw ?? ""}
                />
              )}

              {kind !== null && kind !== "SUPPLIER" && (
                <label className="mt-3 block">
                  <span className="text-[11px] font-bold text-muted">اسم الجهة (اختياري)</span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    dir="auto"
                    placeholder={group.items[0].beneficiaryRaw ?? group.title.slice(0, 40)}
                    className="mt-1 min-h-11 w-full rounded-lg border border-line-input bg-raised px-3 text-sm placeholder:text-muted sm:min-h-10"
                  />
                </label>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" aria-busy={busy === "identify"} disabled={!ready || busy !== null} onClick={identify} className={buttonClass(group.supplierId ? "secondary" : "primary", "sm")}>
                  {group.items.length > 1
                      ? `${ACT.defineGroup}، وطبّقها على ${countNounGen(group.items.length, TRANSACTION)}`
                      : ACT.saveIdentityAndNext}
                </button>
                {!ready && kind === "SUPPLIER" && <span className="text-[11px] text-muted">اختر المورّد أولاً.</span>}
              </div>
            </section>
          )}

          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-xs font-bold text-danger">
              <T s="{0}{1}. لم يُحفظ شيء، والمجموعة باقية." a={[<CircleAlert key="0" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />, error]} /></p>
          )}
        </div>

        <footer className="border-t border-line-soft bg-sunken/40 px-4 py-2.5 text-[11px] leading-relaxed text-muted sm:px-5">
          ما تؤكده يحفظه النظام: اسم الجهة وحسابها ونمط وصف حركاتها. يُطبَّق ذلك الآن على ما اخترته، ويتعرّف
          النظام على ما يشبهه في الكشوف القادمة دون أن يسألك.
        </footer>
      </article>
    </div>
  );
}

function Cell({ label, minor, strong = false }: { label: string; minor: number; strong?: boolean }) {
  return (
    <div className={`rounded-lg px-2 py-2 ${strong ? "bg-accent-soft" : "bg-sunken"}`}>
      <dt className="text-[10px] font-bold text-muted">{label}</dt>
      <dd className={`mt-0.5 text-[13px] font-bold ${strong ? "text-accent" : ""}`}><Money minor={minor} /></dd>
    </div>
  );
}

function Chip({
  value, label, kind, setKind, disabled, strong = false,
}: {
  value: string;
  label: string;
  kind: string | null;
  setKind: (v: string) => void;
  disabled: boolean;
  strong?: boolean;
}) {
  const on = kind === value;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      /* الباب لا يتغيّر أثناء الحفظ — وإلّا حُفظ بابٌ وظهر غيره (BTN-115) */
      disabled={disabled}
      onClick={() => setKind(value)}
      className={`inline-flex min-h-11 items-center rounded-lg border px-3 text-xs font-bold transition-colors disabled:opacity-50 sm:min-h-8 ${
        on
          ? "border-accent bg-accent text-accent-ink"
          : strong
            ? "border-accent-line bg-accent-soft text-accent hover:border-accent"
            : "border-line bg-raised text-ink-soft hover:border-line-input hover:text-ink"
      }`}
    >
      {label}
    </button>
  );
}
