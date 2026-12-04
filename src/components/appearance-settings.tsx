"use client";

import { useSyncExternalStore } from "react";
import { Check, RotateCcw } from "lucide-react";
import {
  APPEARANCE_KEY,
  APPEARANCE_KEYS,
  DEFAULT_APPEARANCE,
  appearanceAttributes,
  isDefaultAppearance,
  parseAppearance,
  type Appearance,
  type AppearanceKey,
} from "@/lib/appearance";
import { THEME_KEY } from "@/lib/view-prefs";
import { followSystemTheme, syncThemeColor } from "@/components/view-controls";
import { BrandMark } from "@/components/icons";
import { buttonClass } from "@/components/ui-tokens";
import { formatRiyalsDisplay } from "@/lib/money";

/**
 * «المظهر» في الإعدادات: الوضعُ ولونُ العلامة والأرضيّةُ والشريطُ والخطُّ والشكل.
 *
 * ── الحالةُ على `<html>` لا في React ──
 * السماتُ يكتبها `ThemePrimer` قبل أوّل رسم، وزرُّ الوضع في الشريط ولوحةُ الأوامر
 * يبدّلانها من خارج هذا المكوّن. فالمصدرُ واحد: سماتُ `<html>`، يُقرأ بـ
 * `useSyncExternalStore` ومراقبِ تغيّرها — فيرى المكوّنُ ما بدّله الزرّ في الشريط،
 * ولا يختلف رسمُ الخادم عن رسم المتصفّح (لقطةُ الخادم `null`).
 *
 * والاختيارُ يقع فوراً على الصفحة كلّها: الصفحةُ نفسُها هي المعاينة، وبطاقةُ المعاينة
 * بجانبها تُري الشريطَ والزرَّ والمبلغَ معاً لمن لا يرى الشريطَ على الجوّال.
 */

type ThemeChoice = "light" | "dark" | "system";
type Snapshot = Appearance & { theme: ThemeChoice };

/** المظهرُ كما هو على `<html>` الآن — لا كما رآه آخرُ رسم، فاختياران متتاليان لا يمحو أحدُهما الآخر. */
function currentAppearance(): Appearance {
  const r = document.documentElement;
  const out: Record<string, string | null> = {};
  for (const k of APPEARANCE_KEYS) out[k] = r.getAttribute(`data-${k}`);
  return parseAppearance(JSON.stringify(out));
}

function readSnapshot(): string {
  const t = document.documentElement.getAttribute("data-theme");
  return JSON.stringify({ ...currentAppearance(), theme: t === "light" || t === "dark" ? t : "system" });
}

function subscribe(onChange: () => void): () => void {
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", ...APPEARANCE_KEYS.map((k) => `data-${k}`)] });
  return () => mo.disconnect();
}

/** يكتب المظهرَ على `<html>` وفي تخزين الجهاز — ما وافق الأصلَ لا يُكتب سمةً ولا يُخزَّن. */
export function applyAppearance(a: Appearance) {
  const root = document.documentElement;
  const attrs = appearanceAttributes(a);
  for (const k of APPEARANCE_KEYS) {
    const v = attrs[`data-${k}`];
    if (v) root.setAttribute(`data-${k}`, v);
    else root.removeAttribute(`data-${k}`);
  }
  try {
    if (isDefaultAppearance(a)) localStorage.removeItem(APPEARANCE_KEY);
    else localStorage.setItem(APPEARANCE_KEY, JSON.stringify(a));
  } catch {
    /* متصفّحٌ يمنع التخزين — يبقى الاختيار لهذه الصفحة وحدها */
  }
  syncThemeColor();
}

function setTheme(t: ThemeChoice) {
  if (t === "system") return followSystemTheme();
  document.documentElement.setAttribute("data-theme", t);
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    /* كما سبق */
  }
  syncThemeColor();
}

/* ── الخيارات بأسمائها وما يُري كلٌّ منها ── */

const THEMES: readonly { v: ThemeChoice; label: string; hint: string }[] = [
  { v: "light", label: "فاتح", hint: "ورقٌ فاتح دائماً" },
  { v: "dark", label: "داكن", hint: "أريحُ في الليل" },
  { v: "system", label: "تلقائي", hint: "يتبع وضع جهازك" },
];

/** ألوانُ المعاينة من `appearance.css` نفسِها (الفاتح) — لونُ الدائرة لا لونُ الواجهة. */
const ACCENTS: readonly { v: Appearance["accent"]; label: string; swatch: string; soft: string }[] = [
  { v: "olive", label: "الزيتون", swatch: "#5a5444", soft: "#ebe8dd" },
  { v: "espresso", label: "البُنّ", swatch: "#6b4a36", soft: "#f1e9e2" },
  { v: "navy", label: "الكحلي", swatch: "#2f4a6b", soft: "#e5ebf2" },
  { v: "burgundy", label: "العنّابي", swatch: "#7a2f3d", soft: "#f5e7e9" },
  { v: "graphite", label: "الفحمي", swatch: "#3d3f44", soft: "#e9e9ea" },
];

const FONTS: readonly { v: Appearance["font"]; label: string; family: string; hint: string }[] = [
  { v: "thmanyah", label: "ثمانية", family: "var(--font-thmanyah)", hint: "خط المقهى الأصلي" },
  { v: "plex", label: "آي بي إم بلكس", family: "var(--font-plex)", hint: "واضح ورسمي للجداول" },
  { v: "tajawal", label: "تجوّل", family: "var(--font-tajawal)", hint: "خفيف ومألوف" },
  { v: "kufi", label: "نوتو كوفي", family: "var(--font-kufi)", hint: "هندسي عريض" },
];

type Choice<K extends AppearanceKey> = { v: Appearance[K]; label: string; hint?: string };
const SURFACES: readonly Choice<"surface">[] = [
  { v: "warm", label: "ورقي دافئ", hint: "أرضية كريمية" },
  { v: "neutral", label: "محايد", hint: "رمادي بلا دفء" },
];
const FRAMES: readonly Choice<"frame">[] = [
  { v: "brand", label: "بلون العلامة", hint: "الشريط الجانبي ملوّن" },
  { v: "light", label: "فاتح", hint: "الشريط كالبطاقات" },
];
const HEADINGS: readonly Choice<"headings">[] = [
  { v: "editorial", label: "تحريرية", hint: "خط عناوين مميّز" },
  { v: "ui", label: "بخط الواجهة", hint: "العناوين كالنص" },
];
const RADII: readonly Choice<"radius">[] = [
  { v: "soft", label: "مستديرة" },
  { v: "standard", label: "متوسطة" },
  { v: "sharp", label: "حادّة" },
];
const DENSITIES: readonly Choice<"density">[] = [
  { v: "comfortable", label: "مريحة", hint: "مسافات أرحب" },
  { v: "compact", label: "مدمجة", hint: "صفوف أكثر في الشاشة" },
];
const MOTIONS: readonly Choice<"motion">[] = [
  { v: "full", label: "كاملة", hint: "انتقالات ناعمة" },
  { v: "calm", label: "هادئة", hint: "بلا حركة تقريباً" },
];

export function AppearanceSettings() {
  const raw = useSyncExternalStore(subscribe, readSnapshot, () => null);
  const snap: Snapshot = raw ? (JSON.parse(raw) as Snapshot) : { ...DEFAULT_APPEARANCE, theme: "system" };
  const ready = raw !== null;
  const { theme, ...appearance } = snap;

  const set = <K extends AppearanceKey>(key: K, v: Appearance[K]) => applyAppearance({ ...currentAppearance(), [key]: v });
  const changed = !isDefaultAppearance(appearance);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0 space-y-6 rounded-xl border border-line bg-raised p-5 shadow-raised">
        <Field label="الوضع">
          <Segmented label="الوضع" value={theme} options={THEMES} disabled={!ready} onChange={setTheme} />
        </Field>

        <Field label="لون العلامة" hint="للأزرار الرئيسية والموضع الحالي والشريط الجانبي.">
          <div role="radiogroup" aria-label="لون العلامة" onKeyDown={onRadioKeys} className="flex flex-wrap gap-2">
            {ACCENTS.map((a) => {
              const on = appearance.accent === a.v;
              return (
                <button
                  key={a.v}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  tabIndex={on ? 0 : -1}
                  disabled={!ready}
                  onClick={() => set("accent", a.v)}
                  className={`flex min-h-11 items-center gap-2.5 rounded-full border py-1.5 ps-1.5 pe-4 text-[13px] transition-colors ${
                    on ? "border-accent bg-accent-soft font-bold text-ink" : "border-line text-ink-soft hover:border-line-input hover:text-ink"
                  }`}
                >
                  <span aria-hidden className="relative grid h-7 w-7 place-items-center rounded-full" style={{ background: a.swatch, boxShadow: `inset 0 0 0 3px ${a.soft}` }}>
                    {on && <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />}
                  </span>
                  {a.label}
                </button>
              );
            })}
          </div>
        </Field>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 sm:grid-cols-2">
          <Field label="الأرضية">
            <Segmented label="الأرضية" value={appearance.surface} options={SURFACES} disabled={!ready} onChange={(v) => set("surface", v)} />
          </Field>
          <Field label="الشريط الجانبي">
            <Segmented label="الشريط الجانبي" value={appearance.frame} options={FRAMES} disabled={!ready} onChange={(v) => set("frame", v)} />
          </Field>
        </div>

        <Field label="الخط" hint="يُحمَّل الخط الذي تختاره وحده.">
          <div role="radiogroup" aria-label="الخط" onKeyDown={onRadioKeys} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {FONTS.map((f) => {
              const on = appearance.font === f.v;
              return (
                <button
                  key={f.v}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  tabIndex={on ? 0 : -1}
                  disabled={!ready}
                  onClick={() => set("font", f.v)}
                  className={`relative flex min-h-11 flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-start transition-colors ${
                    on ? "border-accent bg-accent-soft" : "border-line hover:border-line-input"
                  }`}
                >
                  <span className="text-[22px] font-bold leading-none text-ink" style={{ fontFamily: f.family }}>أبجد 123</span>
                  <span className="text-[12px] font-bold text-ink" style={{ fontFamily: f.family }}>{f.label}</span>
                  <span className="text-[11px] text-muted">{f.hint}</span>
                  {on && <Check aria-hidden className="absolute end-2 top-2 h-4 w-4 text-accent" strokeWidth={2.5} />}
                </button>
              );
            })}
          </div>
        </Field>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 sm:grid-cols-2">
          <Field label="عناوين الصفحات">
            <Segmented label="عناوين الصفحات" value={appearance.headings} options={HEADINGS} disabled={!ready} onChange={(v) => set("headings", v)} />
          </Field>
          <Field label="الزوايا">
            <Segmented label="الزوايا" value={appearance.radius} options={RADII} disabled={!ready} onChange={(v) => set("radius", v)} />
          </Field>
          <Field label="الكثافة" hint="الجداول وبطاقات الجوال.">
            <Segmented label="الكثافة" value={appearance.density} options={DENSITIES} disabled={!ready} onChange={(v) => set("density", v)} />
          </Field>
          <Field label="الحركة">
            <Segmented label="الحركة" value={appearance.motion} options={MOTIONS} disabled={!ready} onChange={(v) => set("motion", v)} />
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-4">
          <p className="text-[12px] text-muted">يُحفظ على هذا الجهاز وحده، ويقع فوراً على كل الصفحات.</p>
          <button
            type="button"
            onClick={() => applyAppearance(DEFAULT_APPEARANCE)}
            disabled={!ready || !changed}
            className={`${buttonClass("secondary", "sm")} gap-1.5`}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            استعد المظهر الأصلي
          </button>
        </div>
      </div>

      <Preview />
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-[13px] font-bold text-ink">
        {label}
        {hint && <span className="ms-2 text-[11px] font-normal text-muted">{hint}</span>}
      </legend>
      {children}
    </fieldset>
  );
}

/**
 * الأسهمُ تتنقّل داخل المجموعة وتختار، وزرُّ الجدولة يدخلها ويخرج منها مرّةً واحدة —
 * سلوكُ `radiogroup` الذي يتوقّعه قارئُ الشاشة ولوحةُ المفاتيح. وفي RTL السهمُ الأيسر «التالي».
 */
function onRadioKeys(e: React.KeyboardEvent<HTMLElement>) {
  const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
  const step =
    e.key === "ArrowDown" || e.key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1
    : e.key === "ArrowUp" || e.key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1
    : 0;
  if (!step) return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')];
  const i = radios.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault();
  const next = radios[(i + step + radios.length) % radios.length];
  next.focus();
  next.click();
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: readonly { v: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onRadioKeys} className="flex w-full gap-1 rounded-lg bg-sunken p-1">
      {options.map((o) => {
        const on = o.v === value;
        return (
          <button
            key={o.v}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(o.v)}
            title={o.hint}
            className={`flex min-h-11 flex-1 flex-col items-center justify-center rounded-md px-2 py-1.5 text-center text-[13px] transition-[background-color,color,box-shadow] ${
              on ? "bg-raised font-bold text-ink shadow-raised" : "text-ink-soft hover:text-ink"
            }`}
          >
            {o.label}
            {o.hint && <span className={`text-[10.5px] font-normal leading-tight text-muted`}>{o.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** معاينةٌ صغيرة بالرموز نفسِها — الشريطُ والبطاقةُ والزرُّ والمبلغ — تتبدّل مع كلّ اختيار. */
function Preview() {
  return (
    <aside aria-label="معاينة المظهر" className="hidden xl:block">
      <div className="sticky top-24">
        <p className="mb-2 text-[11px] font-bold text-muted">معاينة</p>
        <div className="flex overflow-hidden rounded-xl border border-line bg-surface shadow-lifted">
          <div className="app-frame flex w-16 shrink-0 flex-col items-center gap-2 bg-frame py-3">
            <BrandMark className="h-5 w-auto text-frame-accent" />
            <span className="mt-1 h-6 w-10 rounded-md bg-frame-raised" />
            <span className="h-1.5 w-8 rounded-full bg-frame-muted/50" />
            <span className="h-1.5 w-8 rounded-full bg-frame-muted/50" />
            <span className="h-1.5 w-8 rounded-full bg-frame-muted/50" />
          </div>
          <div className="min-w-0 flex-1 p-3">
            <p className="font-display text-[19px] font-bold leading-tight text-ink">صباح الخير</p>
            <p className="mt-0.5 text-[11px] text-muted">ثلاثة أمور تحتاج قرارك</p>
            <div className="mt-3 rounded-xl border border-line bg-raised p-3 shadow-raised">
              <p className="text-[11px] text-muted">مستحق للمورّدين</p>
              {/* مبلغُ مثالٍ ثابت للمعاينة — لا يُقرأ من الدفاتر */}
              <p className="nums mt-0.5 text-[18px] font-bold text-ink">{formatRiyalsDisplay(1_245_000)}</p>
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-warn-bg px-2 py-0.5 text-[10.5px] font-bold text-warn">يستحق هذا الأسبوع</span>
            </div>
            <span aria-hidden className={`${buttonClass("primary", "sm")} mt-3 w-full`}>سجّل دفعة</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
