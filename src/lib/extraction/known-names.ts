/**
 * اسمُ الصنف كما نعرفه — حين يكون هو نفسَه بلا شكّ.
 *
 * الصنفُ الواحد يُقرأ مرّةً «تشيز كيك البرتزل» ومرّةً «الربتزل» (ترميزُ ملفّ المورّد يقلب
 * حرفين)، ومرّةً برمزه مكرَّراً. وتتبّعُ السعر والجردُ يقومان على الاسم، فيصير الصنفُ
 * صنفين. فيُكتَب بالاسم المقيَّد إن كانت **كلماتُه هي هي**.
 *
 * والحكمُ على كلمةٍ كلمة لا على تشابه الجملة: «بن كولمبي 250» و«بن كولمبي 1000» متشابهتان
 * جدّاً وصنفان. فالرقمُ والرمزُ والكلمةُ القصيرة تُطابَق حرفاً بحرف، ولا يُتسامح إلّا بحرفٍ
 * واحد في كلمةٍ طويلة. ولا يُختار بين اسمين محتملين.
 */
import { normalizeItem } from "@/lib/items";
import type { SupplierMemory } from "./supplier-memory";

const words = (name: string): string[] => [...new Set(normalizeItem(name).split(" ").filter(Boolean))];

/** أقلُّ طولِ كلمةٍ يُحتمل فيها خطأُ حرف: دونه «بني» و«بن» و«عنب» و«عنبر» */
const TYPO_LENGTH = 5;

/** حرفٌ واحدٌ زاد أو نقص أو تبدّل، أو حرفان متجاوران انقلبا. */
export function oneSlipApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  if (short.length < long.length) return short.slice(i) === long.slice(i + 1);
  return short.slice(i + 1) === long.slice(i + 1)
    || (short[i] === long[i + 1] && short[i + 1] === long[i] && short.slice(i + 2) === long.slice(i + 2));
}

const sameWord = (a: string, b: string): boolean =>
  a === b || (!/\d/.test(a + b) && Math.min(a.length, b.length) >= TYPO_LENGTH && oneSlipApart(a, b));

/** كلُّ كلمةٍ في هذا لها نظيرُها في ذاك، والعكس. */
function sameWords(a: readonly string[], b: readonly string[], same: (x: string, y: string) => boolean): boolean {
  return a.every((x) => b.some((y) => same(x, y))) && b.every((y) => a.some((x) => same(x, y)));
}

export function knownName(description: string, memory: SupplierMemory): string {
  const read = words(description);
  if (read.length === 0) return description;
  /* الكلماتُ نفسُها بترتيبٍ آخر أو مكرَّرة: يكفي أن قُيِّد مرّة */
  const exact = memory.known.find((k) => sameWords(read, words(k), (x, y) => x === y));
  if (exact) return exact;
  /* وخطأُ الحرف لا يُصحَّح إلّا إلى ما تكرّر شراؤه — المقيَّدُ مرّةً قد يكون هو الخطأ */
  const near = memory.items.filter((k) => sameWords(read, words(k), sameWord));
  /* وصيغتان بالكلمات نفسِها صنفٌ واحد — تؤخَذ أكثرُهما شراءً. وغيرُ ذلك محتملان لا يُختار بينهما */
  const alike = near.every((k) => sameWords(words(k), words(near[0]), (x, y) => x === y));
  return near.length > 0 && alike ? near[0] : description;
}
