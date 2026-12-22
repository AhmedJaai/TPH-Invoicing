/**
 * حروفٌ تُرى واحدةً وتُكتب بغير رمزها.
 *
 * بعضُ أنظمة الفوترة تكتب الياءَ والكافَ والهاءَ برموز الفارسيّة («أكیاس نفایات» عند زاكوباك)،
 * وتدسّ بينها علاماتِ اتّجاهٍ لا تُرى. فالاسمُ في العين هو هو، وفي القاعدة صنفٌ جديد.
 */
const LETTERS: Record<string, string> = {
  "\u06CC": "ي", "\u06D0": "ي", "\u06D2": "ي",
  "\u06A9": "ك", "\u06AA": "ك",
  "\u06BE": "ه", "\u06C0": "ه", "\u06C1": "ه", "\u06D5": "ه",
};

export function foldArabicLetters(text: string): string {
  return text
    /* أشكالُ العرض «ﻣﺆﺳﺴﺔ» إلى حروفها */
    .replace(/[\uFB50-\uFDFF\uFE70-\uFEFE]+/g, (s) => s.normalize("NFKC"))
    .replace(/[\u06CC\u06D0\u06D2\u06A9\u06AA\u06BE\u06C0\u06C1\u06D5]/g, (c) => LETTERS[c])
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");
}
