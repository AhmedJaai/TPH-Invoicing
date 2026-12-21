/**
 * حدُّ صورة الفريق — يقرؤه الالتقاطُ (الخادم) وصفحةُ الرفع (المتصفّح) والأرشفةُ معاً.
 *
 * حدُّ المنصّة لجسم الطلب ٤٫٥ ميجابايت، والماسحُ يُخرج دون ١٫٥ عادةً. والأرشفةُ بمعرّف
 * الصورة تأخذ بايتاتِها من القاعدة لا من الطلب، فلا يحدّها حدُّ الملفّ المرفوع (٣) —
 * كانت تحدّها به فتُرَدّ صورٌ بين ٣ و٤ ميجابايت قبلها الالتقاط.
 */
export const CAPTURE_MAX_BYTES = 4 * 1024 * 1024;

/** الملفُّ المرفوع base64 داخل JSON (زيادة الثلث) تحت حدّ المنصّة ٤٫٥ — فحدُّه ٣. */
export const MAX_INLINE_ARCHIVE_BYTES = 3 * 1024 * 1024;

/** حدُّ الأرشفة بحسب مصدر البايتات — لا بحسب أصغر الطرق. */
export function archiveMaxBytes(source: "inline" | "staged" | "capture", stagedMax: number): number {
  if (source === "capture") return CAPTURE_MAX_BYTES;
  if (source === "staged") return stagedMax;
  return MAX_INLINE_ARCHIVE_BYTES;
}
