/**
 * المظهر — ما يختاره صاحبُ الجهاز من ألوانٍ وخطوطٍ وشكل (ديسمبر ٢٠٢٦).
 *
 * تفضيلُ عرضٍ لهذا الجهاز لا بيانٌ ماليّ: يُحفظ في `localStorage` تحت مفتاحٍ واحد،
 * ويكتبه النصُّ الأوّل في `<head>` (`ThemePrimer`) سماتٍ على `<html>` قبل أوّل رسم —
 * فلا يومض الزيتونُ لحظةً ثمّ يصير كحليّاً. والألوانُ نفسُها في `appearance.css`،
 * وتباينُ كلّ لوحةٍ مقيسٌ في `contrast-guards.test.ts` كما يُقاس الأصل.
 *
 * الوضعُ (فاتح · داكن · الجهاز) يبقى في مفتاحه القديم `tph.theme` — يكتبه زرُّ الشريط
 * ولوحةُ الأوامر منذ الإصدار الثاني، ولا يُنقل كي لا يضيع اختيارُ من اختار.
 */

export const APPEARANCE_KEY = "tph.appearance";

export const APPEARANCE_OPTIONS = {
  /** لونُ العلامة: للفعل الرئيسيّ والموضع الحاليّ والشريط الجانبيّ */
  accent: ["olive", "espresso", "navy", "burgundy", "graphite"],
  /** الأرضيّة: ورقٌ دافئ أو رماديٌّ محايد */
  surface: ["warm", "neutral"],
  /** الشريطُ الجانبيّ: بلون العلامة أو فاتحٌ كالبطاقات */
  frame: ["brand", "light"],
  /** خطُّ الواجهة */
  font: ["thmanyah", "plex", "tajawal", "kufi"],
  /** عناوينُ الصفحات: خطٌّ تحريريّ أو خطُّ الواجهة نفسُه */
  headings: ["editorial", "ui"],
  /** الزوايا */
  radius: ["soft", "standard", "sharp"],
  /** الكثافة: الجداولُ والبطاقاتُ أرحب أو أضيق */
  density: ["comfortable", "compact"],
  /** الحركة */
  motion: ["full", "calm"],
} as const;

export type AppearanceKey = keyof typeof APPEARANCE_OPTIONS;
export type Appearance = { [K in AppearanceKey]: (typeof APPEARANCE_OPTIONS)[K][number] };

export const DEFAULT_APPEARANCE: Appearance = {
  accent: "olive",
  surface: "warm",
  frame: "brand",
  font: "thmanyah",
  headings: "editorial",
  radius: "standard",
  density: "comfortable",
  motion: "full",
};

export const APPEARANCE_KEYS = Object.keys(APPEARANCE_OPTIONS) as AppearanceKey[];

function isOption<K extends AppearanceKey>(key: K, v: unknown): v is Appearance[K] {
  return typeof v === "string" && (APPEARANCE_OPTIONS[key] as readonly string[]).includes(v);
}

/**
 * يقرأ ما في التخزين ويعيد مظهراً كاملاً صحيحاً: قيمةٌ مجهولة (من إصدارٍ أقدم أو يدٍ
 * عبثت) تسقط إلى الأصل وحدها ولا تُسقط سائرَ الاختيارات.
 */
export function parseAppearance(raw: string | null | undefined): Appearance {
  let obj: unknown = null;
  try {
    obj = raw ? JSON.parse(raw) : null;
  } catch {
    obj = null;
  }
  const src: Record<string, unknown> = obj && typeof obj === "object" && !Array.isArray(obj) ? (obj as Record<string, unknown>) : {};
  const out = { ...DEFAULT_APPEARANCE };
  for (const key of APPEARANCE_KEYS) {
    const v = src[key];
    if (isOption(key, v)) (out as Record<AppearanceKey, string>)[key] = v;
  }
  return out;
}

/** ما يخالف الأصلَ وحده يُكتب سمةً — فالصفحةُ بلا اختيارٍ لا تحمل سماتٍ زائدة. */
export function appearanceAttributes(a: Appearance): Partial<Record<`data-${AppearanceKey}`, string>> {
  const out: Partial<Record<`data-${AppearanceKey}`, string>> = {};
  for (const key of APPEARANCE_KEYS) {
    if (a[key] !== DEFAULT_APPEARANCE[key]) out[`data-${key}`] = a[key];
  }
  return out;
}

export function isDefaultAppearance(a: Appearance): boolean {
  return APPEARANCE_KEYS.every((k) => a[k] === DEFAULT_APPEARANCE[k]);
}

/**
 * نصُّ ما قبل الرسم: يقرأ المفتاحَ ويكتب السمات، ويرفض كلَّ قيمةٍ ليست في القائمة —
 * فلا يصل `<html>` نصٌّ من التخزين لم نكتبه نحن.
 */
export function appearancePrimerScript(): string {
  return `(function(){try{
    var o=JSON.parse(localStorage.getItem(${JSON.stringify(APPEARANCE_KEY)})||"{}"),
        a=${JSON.stringify(APPEARANCE_OPTIONS)},d=${JSON.stringify(DEFAULT_APPEARANCE)},r=document.documentElement;
    if(o&&typeof o==="object")for(var k in a){var v=o[k];
      if(typeof v==="string"&&a[k].indexOf(v)>=0&&v!==d[k])r.setAttribute("data-"+k,v);}
  }catch(e){}})();`;
}
