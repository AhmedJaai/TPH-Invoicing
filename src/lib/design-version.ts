/**
 * نسخُ التصميم الخمس — تجربةٌ شهرين من الإعدادات مع الشكل الحاليّ (أحمد، ٢٣ ديسمبر ٢٠٢٦)، ثمّ يختار
 * ما يبقى وتُحذف البقيّةُ وهذا الملفّ. الاختيارُ في كعكةٍ على الجهاز: شكلٌ لا بيان، وبلا اختيارٍ الشكلُ الحاليّ.
 */
export type DesignVersion = "a" | "b" | "c" | "d" | "e";

export const DESIGN_COOKIE = "tph.design";

/** بعده يُسأل في الإعدادات عمّا يبقى — ولا ينطفئ شكلٌ اختاره أحدٌ وحده. */
export const DESIGN_TRIAL_ENDS = "2027-02-23";

export const DESIGNS: readonly { id: DesignVersion; letter: string; name: string; line: string }[] = [
  { id: "a", letter: "أ", name: "الدفتر", line: "صفحة واحدة كتقرير مطبوع، والسطر يتمدد مكانه إلى تفصيله." },
  { id: "b", letter: "ب", name: "المكتب", line: "العرض كله للعمل، والألواح تكبر حتى تصير صفحاتها." },
  { id: "c", letter: "ج", name: "المجرى", line: "المال على خط زمن تسحبه، والمساحات كلها بنظرة." },
  { id: "d", letter: "د", name: "المكتب والمجرى", line: "تنقّل المكتب، ولوحه الأكبر خط الزمن." },
  { id: "e", letter: "هـ", name: "الجزيرة", line: "كل شيء يخرج من جزيرة أعلى الشاشة ويعود إليها، والمساحات في رصيف أسفلها." },
];

export function parseDesign(value: string | null | undefined): DesignVersion | null {
  return DESIGNS.find((d) => d.id === value)?.id ?? null;
}

/** أيُعرض شريطُ المقارنة فوق الصفحات؟ في المعاينة وعلى الجهاز وحدهما — وفي الموقع الحيّ من الإعدادات. */
export function comparesDesigns(env: { VERCEL_ENV?: string }): boolean {
  return env.VERCEL_ENV !== "production";
}

/** ب و د بقشرةٍ واحدة: شريطٌ علويّ وألواح. */
export const isDesk = (v: DesignVersion | null): boolean => v === "b" || v === "d";
/** ج و د و هـ فيها خطُّ الزمن. */
export const hasStream = (v: DesignVersion | null): boolean => v === "c" || v === "d" || v === "e";
