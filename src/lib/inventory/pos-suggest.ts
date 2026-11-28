import { normalizeArabic } from "@/lib/search";

/**
 * أقربُ صنفٍ عندنا لمنتجٍ في نقاط البيع — **اقتراحٌ يُعرض لا ربطٌ يُكتب.**
 *
 * كان كلُّ سطرٍ في «الربط» قائمةً منسدلة تبدأ بـ«أنشئ صنفاً جديداً»، فمن
 * ضغط «اربط» على «Iced Latte » أنشأ صنفاً ثانياً بجانب «Iced latte» القائم.
 * فيُقترح الاسمُ المطابق بعد التطبيع، أو الذي يحوي الآخرَ كلمةً كلمة،
 * والإنسانُ يقرّ بضغطة. وما لا تطابق له لا يُخمَّن.
 */
export function normalizeName(s: string): string {
  return normalizeArabic(s.toLowerCase())
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function suggestProduct<T extends { id: string; name: string }>(
  posName: string,
  products: readonly T[],
): T | null {
  const target = normalizeName(posName);
  if (!target) return null;
  const exact = products.find((p) => normalizeName(p.name) === target);
  if (exact) return exact;
  /* احتواءٌ بالكلمات لا بالحروف: «Tea» لا تقترح «Iced tea» إلّا إن انفردت */
  const words = new Set(target.split(" "));
  const contained = products.flatMap((p) => {
    const pw = [...new Set(normalizeName(p.name).split(" ").filter(Boolean))];
    if (pw.length === 0) return [];
    const pSet = new Set(pw);
    const pInT = pw.every((w) => words.has(w));
    const tInP = [...words].every((w) => pSet.has(w));
    /* الأخصُّ يغلب: «Colombia decaf» أقربُ إلى «… decaf 250g» من «Colombia» */
    return pInT || tInP ? [{ p, overlap: pw.filter((w) => words.has(w)).length }] : [];
  });
  if (contained.length === 0) return null;
  const best = Math.max(...contained.map((c) => c.overlap));
  const top = contained.filter((c) => c.overlap === best);
  return top.length === 1 ? top[0].p : null;
}
