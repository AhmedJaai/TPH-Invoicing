"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { postJson } from "@/lib/http-client";
import { ChevronLeft, Search } from "lucide-react";
import { INGREDIENT, RECIPE, countNoun } from "@/lib/arabic";
import { buttonClass } from "./ui";
import { Money } from "./money";
import { ConfirmAction } from "./ui-client";
import { unitChoices } from "@/lib/inventory/units";
import { storedUnitLabel, type StoredUnit } from "@/lib/unit-conversion";
import { isSinceBeginning } from "@/lib/inventory/recipe";
import { COST_REASON_LABEL, marginBeforeVat } from "@/lib/inventory/recipe-cost";
import type { RecipeRow } from "@/services/recipe.service";
import { T } from "@/components/i18n/t";

/**
 * الوصفاتُ صفوفاً تتمدّد في مكانها.
 *
 * ── ولماذا لا تُفتَح صفحة ──
 *
 * من يراجع وصفاته يمرّ عليها واحدةً بعد واحدة: يفتح، ينظر، يصحّح
 * رقماً، ويمضي. وصفحةٌ لكلّ وصفة تعني ذهاباً وإياباً ستّين مرّة،
 * ويفقد بينها موضعَه من القائمة. فالصفُّ يتمدّد، ويبقى ما حوله.
 *
 * ── التصحيحُ غيرُ التغيير ──
 *
 * **التصحيح** يقول «كانت دائماً كذا وأخطأنا في كتابتها» — فيسري على
 * الأسابيع كلِّها ولا يُنشئ نسخة. و**التغيير** يقول «من هنا صار كذا»
 * — فيُؤرَّخ، وتبقى تقاريرُ ما مضى محسوبةً بما كان.
 *
 * والفرقُ بينهما ليس تفضيلاً: من صحّح جرعةً كُتبت خطأً بنسخةٍ مؤرَّخة
 * ترك تقريرَ الأسبوع الماضي محسوباً بالخطأ الذي اكتشفه للتوّ.
 */
export interface IngredientChoice {
  id: string;
  name: string;
  baseUnit: StoredUnit;
}

/** كم وصفةً تظهر على الجوّال قبل «اعرض الباقي». */
const PHONE_ROWS = 12;

export function RecipeRows({
  rows,
  choices,
  defaultChangeFrom,
  soldMinor,
  initialOpen = null,
}: {
  rows: readonly RecipeRow[];
  choices: readonly IngredientChoice[];
  defaultChangeFrom: string;
  /**
   * مبيعاتُ كلّ منتجٍ في المدّة (بمعرّف المنتج المباع)، و`null` حين لا
   * مبيعاتَ مستوردة — فلا يُكتب «0» بجانب ما لا نعرف مبيعه.
   */
  soldMinor?: Readonly<Record<string, number>> | null;
  /** وصفةٌ تُفتح عند الوصول — «افتح الوصفة» من قائمة النواقص */
  initialOpen?: string | null;
}) {
  const [open, setOpen] = useState<string | null>(initialOpen);
  /* الأكثرُ مبيعاً أوّلاً حين تُعرف المبيعات: تصحيحُه يغيّر الجردَ أكثر */
  const [order, setOrder] = useState<"sales" | "name">(soldMinor ? "sales" : "name");
  const [query, setQuery] = useState("");
  /*
    ── بم تُحسَب الكلفةُ المعروضة — يختاره صاحبُها ──

    الافتراضُ آخرُ فاتورةٍ لكلّ مكوّن (ثمنٌ دُفع)، وما لا فاتورةَ له بكلفة
    الكتالوج. والرقمُ يخالف ما كان يُعرَض (الكتالوج وحده)، فيُقال هنا ما
    تغيّر ولماذا، ومعه زرٌّ يعيد حسابَ الكتالوج.
  */
  const [byCatalog, setByCatalog] = useState(false);
  const invoicePriced = rows.some((r) => r.costBasis === "INVOICE" || r.costBasis === "MIXED");
  const costOf = (r: RecipeRow) => (byCatalog ? r.catalogCostMinor : r.costMinor);
  const basisOf = (r: RecipeRow) => (byCatalog ? (r.catalogCostMinor === null ? null : "CATALOG" as const) : r.costBasis);

  const q = query.trim().toLowerCase();
  const filtered = q === "" ? rows : rows.filter((r) =>
    r.menuProductName.toLowerCase().includes(q) || r.ingredients.some((i) => i.name.toLowerCase().includes(q)));
  const visible = order === "sales" && soldMinor
    ? [...filtered].sort((a, b) => (soldMinor[b.menuProductId] ?? 0) - (soldMinor[a.menuProductId] ?? 0))
    : filtered;
  /*
    ما لم يُبع في المدّة يُطوى في سطرٍ بعدده: كان ثلثَ القائمة في ذيلها («لم يُبع» ستَّ عشرةَ مرّة).
    والبحثُ يرى كلَّ شيء، ومن فُتحت وصفتُه من رابطٍ لا تُطوى.
  */
  const [showIdle, setShowIdle] = useState(false);
  const idle = order === "sales" && soldMinor && q === ""
    ? visible.filter((r) => !soldMinor[r.menuProductId] && r.recipeId !== initialOpen) : [];
  const folded = idle.length > 3 && !showIdle;
  const listed = folded ? visible.filter((r) => !idle.includes(r)) : visible;
  /* وعلى الجوّال اثنتا عشرة ثمّ «اعرض الباقي»: كلُّ وصفةٍ فيه أربعةُ أسطر، والأكثرُ مبيعاً في الرأس */
  const [showRest, setShowRest] = useState(false);
  const rest = q === "" && !showRest && listed.length > PHONE_ROWS + 3 ? listed.length - PHONE_ROWS : 0;

  return (
    <div>
      {rows.length > 8 && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <label className="relative flex min-w-0 flex-1 basis-full items-center sm:basis-auto sm:max-w-sm">
            <span className="sr-only">ابحث في الوصفات</span>
            <Search className="pointer-events-none absolute start-3 h-4 w-4 text-muted" strokeWidth={2} aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }}
              placeholder="ابحث باسم الصنف أو بمكوّن…"
              className="min-h-11 w-full rounded-lg border border-line-input bg-raised ps-9 pe-3 text-sm sm:min-h-9"
            />
          </label>
          {soldMinor && (
            <label className="flex items-center gap-2 text-xs text-muted">
              رتّب
              <select
                value={order}
                onChange={(e) => setOrder(e.target.value === "name" ? "name" : "sales")}
                className="min-h-11 rounded-lg border border-line-input bg-raised px-2 text-sm text-ink sm:min-h-9"
              >
                <option value="sales">الأكثر مبيعاً أولاً</option>
                <option value="name">بالاسم</option>
              </select>
            </label>
          )}
          <p className="text-xs text-muted" aria-live="polite">
            {q ? <><T s="{0} من {1}" a={[<span key="0" className="nums">{visible.length}</span>, <span key="1" className="nums">{rows.length}</span>]} /></> : <>{countNoun(rows.length, RECIPE)}</>}
          </p>
        </div>
      )}

      {invoicePriced && (
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-raised px-4 py-3 text-xs leading-relaxed text-ink-soft">
          <p className="min-w-0 flex-1">
            {byCatalog
              ? <><T s="التكلفة معروضة {0}، وهي التكلفة المعيارية المسجّلة في فودكس." a={[<strong key="0" className="text-ink">بتكلفة الكتالوج</strong>]} /></>
              : <><T s="التكلفة معروضة {0} لكل مكوّن، أي بما دفعته فعلاً، وما ليست له فاتورة يُحسب بتكلفة الكتالوج. لذلك قد تختلف عما يظهر بالكتالوج وحده. والسعر شامل الضريبة، والهامش من السعر بلا ضريبة." a={[<strong key="0" className="text-ink">بآخر فاتورة</strong>]} /></>}
          </p>
          <button type="button" onClick={() => setByCatalog((v) => !v)} aria-pressed={byCatalog} className={buttonClass("secondary", "sm")}>
            {byCatalog ? "اعرضها بآخر فاتورة" : "اعرضها بتكلفة الكتالوج"}
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
        {/* رأسُ الأعمدة على الحاسوب — وعلى الجوّال تحمل كلُّ قيمةٍ اسمَها */}
        <div aria-hidden className="hidden grid-cols-[1.25rem_minmax(0,1fr)_6.5rem_6rem_6.5rem_5.5rem_5.5rem] items-center gap-3 border-b border-line bg-sunken/80 px-4 py-2.5 text-[11px] font-bold text-muted md:grid">
          <span />
          <span>الصنف المباع</span>
          <span className="text-end">{soldMinor ? "مبيعات 30 يوماً" : ""}</span>
          <span>المكوّنات</span>
          <span className="text-end">التكلفة</span>
          <span className="text-end">السعر</span>
          <span className="text-end">الهامش بلا ضريبة</span>
        </div>
        {visible.length === 0 && (
          <p className="px-5 py-10 text-center text-sm text-muted"><T s="لا وصفة تطابق «{0}»." a={[query]} /></p>
        )}
        <ul className="divide-y divide-line-soft">
          {listed.map((row, i) => {
            const expanded = open === row.recipeId;
            return (
              <li key={row.recipeId} id={`recipe-${row.recipeId}`} className={`scroll-mt-28 ${rest > 0 && i >= PHONE_ROWS && row.recipeId !== initialOpen ? "max-md:hidden" : ""}`}>
                <button
                  type="button"
                  onClick={() => setOpen((o) => (o === row.recipeId ? null : row.recipeId))}
                  aria-expanded={expanded}
                  className={`grid min-h-12 w-full grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-start transition-colors hover:bg-hover md:grid-cols-[1.25rem_minmax(0,1fr)_6.5rem_6rem_6.5rem_5.5rem_5.5rem] ${expanded ? "bg-accent-soft/40" : ""}`}
                >
                  <ChevronLeft aria-hidden className={`h-4 w-4 text-muted transition-transform ${expanded ? "-rotate-90" : ""}`} strokeWidth={2} />
                  <span className="min-w-0">
                    <span className="block break-words text-sm font-bold">{row.menuProductName}</span>
                    {row.activeVersion === null && <span className="text-[11px] font-bold text-warn">مسودة لا تدخل في الحساب</span>}
                    {row.unknownCost.length > 0 && row.activeVersion !== null && <span className="text-[11px] text-warn">تكلفة مكوّن غير معروفة</span>}
                  </span>
                  <span className="col-start-2 text-xs md:col-start-auto md:text-end">
                    {soldMinor && (
                      <>
                        <span className="text-[11px] text-muted md:hidden">بيع في 30 يوماً </span>
                        {soldMinor[row.menuProductId]
                          ? <Money minor={soldMinor[row.menuProductId]} />
                          : <span className="text-[11px] text-muted">لم يُبع</span>}
                      </>
                    )}
                  </span>
                  <span className="text-xs text-muted md:text-ink-soft">{countNoun(row.ingredientCount, INGREDIENT)}</span>
                  <span className="col-start-2 text-xs md:col-start-auto md:text-end">
                    <span className="text-[11px] text-muted md:hidden">التكلفة </span>
                    {(() => {
                      const cost = costOf(row);
                      const basis = basisOf(row);
                      return (
                        <>
                          {cost === null
                            ? <span className="text-[11px] text-muted">غير معروفة</span>
                            : <Money minor={cost} />}
                          {/* الأصلُ آخرُ فاتورة، ويقوله ما فوق الجدول — فلا يُكتب على كلّ سطر، ويُسمّى ما خالفه وحده */}
                          {cost !== null && basis !== null && basis !== "INVOICE" && !byCatalog && (
                            <span className="block text-[10px] font-normal text-muted">{COST_BASIS_LABEL[basis]}</span>
                          )}
                        </>
                      );
                    })()}
                  </span>
                  <span className="hidden text-end text-xs text-muted md:block">
                    {row.priceMinor === null ? "—" : <Money minor={row.priceMinor} />}
                  </span>
                  <span className="hidden text-end text-xs font-bold md:block">
                    {(() => {
                      const cost = costOf(row);
                      return cost === null || row.priceMinor === null
                        ? <span className="font-normal text-muted">—</span>
                        : (() => { const m = marginBeforeVat(row.priceMinor, cost); return <span className={m < 0 ? "text-danger" : undefined}><Money minor={m} /></span>; })();
                    })()}
                  </span>
                </button>

                {expanded && (
                  <RecipePanel
                    key={`${row.recipeId}:${row.activeVersion ?? 0}:${row.ingredientCount}`}
                    row={row}
                    choices={choices}
                    defaultChangeFrom={defaultChangeFrom}
                    onDeleted={() => setOpen(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {rest > 0 && (
          <button type="button" onClick={() => setShowRest(true)}
            className="flex min-h-12 w-full items-center justify-center border-t border-line px-4 text-sm font-bold text-ink-soft active:bg-hover md:hidden">
            <span><T s="اعرض الباقي ({0})" a={[<span key="0" className="nums">{rest}</span>]} /></span>
          </button>
        )}
        {idle.length > 3 && (
          <button
            type="button"
            onClick={() => setShowIdle((v) => !v)}
            aria-expanded={showIdle}
            className="flex min-h-12 w-full items-center gap-2 border-t border-line px-4 py-3 text-start text-xs font-bold text-ink-soft transition-colors hover:bg-hover"
          >
            <ChevronLeft aria-hidden className={`h-4 w-4 text-muted transition-transform ${showIdle ? "-rotate-90" : ""}`} strokeWidth={2} />
            <span>{showIdle ? "اطوِ ما لم يُبع" : <T s="{0} لم تُبع في 30 يوماً" a={[countNoun(idle.length, RECIPE)]} />}</span>
          </button>
        )}
      </div>
    </div>
  );
}

const COST_BASIS_LABEL = {
  CATALOG: "بتكلفة الكتالوج",
  MIXED: "فواتير وكتالوج",
} as const;

interface Draft {
  productId: string;
  name: string;
  quantity: string;
  unit: StoredUnit;
  baseUnit: StoredUnit;
  costMinor: number | null;
}

function RecipePanel({
  row, choices, defaultChangeFrom, onDeleted,
}: {
  row: RecipeRow;
  choices: readonly IngredientChoice[];
  defaultChangeFrom: string;
  onDeleted: () => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft[]>(
    row.ingredients.map((i) => ({
      productId: i.productId, name: i.name, quantity: i.quantity,
      unit: i.unit, baseUnit: i.baseUnit, costMinor: i.costMinor,
    })),
  );
  const [changeFrom, setChangeFrom] = useState(defaultChangeFrom);
  const [busy, setBusy] = useState<"correct" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const original = row.ingredients;
  const dirty = draft.length !== original.length
    || draft.some((d, i) => d.productId !== original[i]?.productId
      || d.quantity !== original[i]?.quantity
      || d.unit !== original[i]?.unit);

  const empty = draft.length === 0;

  async function submit(action: "correct" | "save") {
    setBusy(action);
    setError(null);
    setDone(null);

    const res = await postJson<{ message?: string }>("/api/inventory/recipe", {
      action,
      menuProductId: row.menuProductId,
      effectiveFrom: changeFrom,
      ingredients: draft.map((d) => ({ productId: d.productId, quantity: d.quantity, unit: d.unit })),
    });

    setBusy(null);
    if (!res.ok) { setError(res.error); return; }
    setDone(String(res.data.message ?? "حُفظ."));
    router.refresh();
  }

  const remaining = choices.filter((c) => !draft.some((d) => d.productId === c.id));

  return (
    <div className="border-t border-line bg-sunken/50 px-4 py-4">
      <p className="text-[11px] leading-relaxed text-muted">
        {row.activeVersion === null
          ? "مسودة، لا تدخل في الحساب حتى تُفعَّل."
          : isSinceBeginning(row.activeFromLabel)
            ? `النسخة ${row.activeVersion} سارية منذ البداية، وتغطي كل الأسابيع.`
            : `النسخة ${row.activeVersion} سارية من ${row.activeFromLabel}.`}
        {row.versions > 1 && ` وللوصفة ${row.versions} نسخ.`}
      </p>

      {empty ? (
        <p className="mt-3 text-xs text-warn">لا مكوّنات في هذه النسخة.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised">
          {draft.map((line, at) => (
            <li key={line.productId} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{line.name}</span>

              <label className="flex items-center gap-1.5">
                <span className="sr-only">{`كمية ${line.name}`}</span>
                <input
                  type="text" inputMode="decimal" dir="ltr"
                  disabled={busy !== null}
                  value={line.quantity}
                  onChange={(e) => setDraft((v) => v.map((x, i) => (i === at ? { ...x, quantity: e.target.value } : x)))}
                  className="nums min-h-11 w-24 rounded-lg border border-line-input bg-raised px-2 text-center text-base sm:min-h-9"
                />
              </label>

              <label>
                <span className="sr-only">{`وحدة ${line.name}`}</span>
                <select
                  disabled={busy !== null}
                  value={line.unit}
                  onChange={(e) => setDraft((v) => v.map((x, i) => (i === at ? { ...x, unit: e.target.value as StoredUnit } : x)))}
                  className="min-h-11 rounded-lg border border-line-input bg-raised px-2 text-sm sm:min-h-9"
                >
                  {unitChoices(line.baseUnit).map((u) => (
                    <option key={u} value={u}>{storedUnitLabel(u)}</option>
                  ))}
                </select>
              </label>

              <span className="nums-col w-20 text-[11px] text-muted">
                {line.costMinor === null ? "—" : <Money minor={line.costMinor} />}
              </span>

              <button
                type="button"
                aria-label={`احذف ${line.name} من الوصفة`}
                disabled={busy !== null}
                onClick={() => setDraft((v) => v.filter((_, i) => i !== at))}
                className={buttonClass("secondary", "sm")}
              >
                احذف
              </button>
            </li>
          ))}
        </ul>
      )}

      {/*
        ── ولِمَ يُسمّى السبب ──

        «لا كلفةَ معروفة» و«وحدةٌ لا تُحوَّل» عطبان يُصلَحان بفعلين
        مختلفين: الأوّلُ يُصلَح بمواصفة عبوةٍ للصنف، والثاني بتبديل
        وحدة السطر هنا. فمن قرأ «غير معروفة» وحدَها لا يعرف أيَّهما
        يفعل.
      */}
      {row.unknownCost.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[11px] leading-relaxed text-warn">
          {row.unknownCost.map((u) => (
            <li key={u.name}>{u.name}: {COST_REASON_LABEL[u.reason]}</li>
          ))}
        </ul>
      )}

      {remaining.length > 0 && (
        <label className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-muted">أضف مكوّناً</span>
          <select
            value=""
            disabled={busy !== null}
            onChange={(e) => {
              const pick = choices.find((c) => c.id === e.target.value);
              if (!pick) return;
              setDraft((v) => [...v, {
                productId: pick.id, name: pick.name, quantity: "1",
                unit: pick.baseUnit, baseUnit: pick.baseUnit, costMinor: null,
              }]);
            }}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-line-input bg-raised px-3 text-sm"
          >
            <option value="">اختر صنفاً…</option>
            {remaining.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}

      {/*
        ── زرّان لا زرّ ──

        «صحِّحها» لمن أخطأ في كتابتها، و«احفظ تغييراً من…» لمن غيّر
        طريقته. وخلطُهما يجعل تقريرَ الأسبوع الماضي محسوباً بخطأٍ
        اكتُشف اليوم، أو يُعيد كتابة تاريخٍ لم يقع.
      */}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {row.correctable ? (
          <button
            aria-busy={busy === "correct"}
            type="button"
            onClick={() => void submit("correct")}
            disabled={!dirty || empty || busy !== null}
            className={buttonClass("primary", "sm")}
          >
            صحّح الوصفة (تسري على كل الأسابيع)
          </button>
        ) : (
          <p className="text-[11px] leading-relaxed text-warn">
            حُسب بهذه النسخة جرد مقفل، فلا يمكن تصحيحها في مكانها. غيّرها بتاريخ جديد.
          </p>
        )}

        <label className="flex flex-wrap items-end gap-2">
          <span className="text-[11px] text-muted">
            <T s="أو غيّرها ابتداءً من{0}" a={[<input key="0"
              type="date"
              value={changeFrom}
              disabled={busy !== null}
              onChange={(e) => setChangeFrom(e.target.value)}
              className="nums mt-1 block min-h-11 rounded-lg border border-line-input bg-raised px-2 text-sm"
            />]} /></span>
          <button
            aria-busy={busy === "save"}
            type="button"
            onClick={() => void submit("save")}
            disabled={!dirty || empty || busy !== null || changeFrom === ""}
            title={!dirty ? "عدّل الكمية أو المكوّن أعلاه أولاً" : undefined}
            className={buttonClass("secondary", "sm")}
          >
            احفظ التغيير
          </button>
        </label>
        {/* الزرُّ المعطَّل يقول لماذا — كان أحمد يختار التاريخ أوّلاً فيظنّ أنّه «لا يقبل» */}
        {!dirty && !empty && (
          <p className="basis-full text-[11px] text-muted">
            عدّل الكمية أو المكوّن في الأسطر أعلاه، أو أضف مكوّناً، ثم اختر التاريخ واضغط «احفظ التغيير». الوصفة القديمة تبقى لما قبل ذلك التاريخ.
          </p>
        )}

        <ConfirmAction
          label="احذف الوصفة"
          title={`حذف وصفة «${row.menuProductName}»`}
          consequence={
            `ستُحذف كل نسخها (${row.versions})، ولن يُحسب لهذا الصنف استهلاك بعد ذلك`
            + ". وكل ما اشتريته من مكوّناته سيظهر «فرقاً» في الجرد."
          }
          acknowledgement="أفهم أن استهلاك هذا الصنف لن يُحسب بعد الحذف."
          confirmLabel="احذفها"
          tone="warn"
          variant="secondary"
          disabled={busy !== null}
          onConfirm={async () => {
            const res = await postJson("/api/inventory/recipe", {
              action: "delete", menuProductId: row.menuProductId,
            });
            if (!res.ok) { setError(res.error); return false; }
            onDeleted();
            router.refresh();
            return true;
          }}
        />
      </div>

      {error && (
        <p className="mt-3 rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-xs leading-relaxed text-danger">
          {error}
        </p>
      )}
      {done && <p className="mt-3 text-[11px] text-ok">{done}</p>}
    </div>
  );
}
