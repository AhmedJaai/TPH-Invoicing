/**
 * ما هو هذا الصنف؟ — لِما في الفاتورة ولا يُجرد (هجرة ١٢٩).
 *
 * فاتورةُ التغليف الواحدة فيها كاساتٌ وصابونٌ وعربةُ مسح، ونوعُ الفاتورة جوابٌ واحد لها كلِّها. فالصنفُ
 * يُحكم عليه مرّةً عند مورّده، وتُقسَم فاتورتُه بنصيب بنودها: الكاساتُ في تكلفة ما بِيع، والصابونُ مصروفُ
 * تشغيلٍ باسمه، والمكينةُ خارج الربح. والفاتورةُ التي حُكم عليها بعينها تبقى على حكمها كاملةً.
 *
 * والاقتراحُ من الكلمات وحدها — لا نموذجَ ولا مبلغ — ولا يُكتب إلّا بضغطة. نقيّ: لا قاعدةَ هنا.
 */
import { normalizeItem } from "@/lib/items";
import { INVOICE_KINDS, INVOICE_KIND_LABEL, type InvoiceKind } from "./invoice-kind";

export const ITEM_KINDS = INVOICE_KINDS;
export type ItemKind = InvoiceKind;

export const ITEM_KIND_LABEL: Record<ItemKind, string> = { ...INVOICE_KIND_LABEL, GOODS: "بضاعة لا تُجرد" };

export function isItemKind(v: string | null | undefined): v is ItemKind {
  return ITEM_KINDS.some((k) => k === v);
}

/** سطرٌ يقول أين يذهب ثمنُه — تحت الجواب فلا يُسأل «وماذا يتغيّر؟». */
export function itemKindEffect(kind: ItemKind): string {
  if (kind === "GOODS") return "ثمنه في تكلفة المبيعات، ولا يُسأل عنه في الجرد";
  if (kind === "ASSET") return "خارج حساب الربح";
  return "مصروف تشغيل، لا تكلفة قهوة";
}

/**
 * كلماتٌ لا تحتمل غيرَ بابها، بالترتيب: أوّلُ ما يصدق يُقترح. «فرشاة تنظيف» أداةٌ وإن قيل «تنظيف»،
 * و«بودرة تنظيف المكائن» مستلزمٌ وإن قيل «مكائن» — فالأداةُ بأسمائها قبل المنظّف بفعله.
 */
const HINTS: readonly { kind: ItemKind; words: readonly string[] }[] = [
  { kind: "SERVICE", words: ["اشتراك", "subscription", "استضافه", "hosting", "رخصه"] },
  { kind: "GOODS", words: ["توصيل", "delivery", "shipping", "شحن"] },
  { kind: "MARKETING", words: ["اعلان", "تسويق", "بروشور", "بنر", "تصوير"] },
  { kind: "TOOL", words: ["ميزان", "scale", "شيكر", "shaker", "بورتافلتر", "portafilter", "باسكت", "basket", "سيرفر", "server", "فرشاه", "فرشه", "brush", "ملعقه", "spoon", "غلايه", "kettle", "ابريق", "صينيه", "tray", "ديسبنسر", "dispenser", "مفكات", "عربيه موب", "حافظه", "قمع", "dripper"] },
  { kind: "UPKEEP", words: ["دهان", "طلاء", "دهانات", "صنفره", "ستاره", "ستائر", "تركيب", "صيانه", "كفرات", "كفلات", "gasket", "نبات", "نباتات", "تربه", "حوض"] },
  { kind: "SUPPLIES", words: ["نفايات", "نابكن", "مناديل", "napkin", "صابون", "soap", "مطهر", "منظف", "منظفات", "تنظيف", "clean", "cleaner", "cleaning", "cafetto", "puly", "قفازات", "قفاز", "gloves", "كمامه", "كمامات", "mask", "رول كاشير", "رول ازرق", "موب", "مكنسه", "مساحه", "مساحات", "معطر", "ممسحه", "سلك", "كلور", "ديتول"] },
];

/** اقتراحُ نوعٍ من اسم الصنف — `null` لا كلمةَ تحسمه، فتُعرض الأجوبةُ بلا مقدَّم. */
export function suggestItemKind(name: string): ItemKind | null {
  /* كلمةٌ كاملةٌ لا جزءٌ منها: «حليب نباتي» ليس نباتاً */
  const words = ` ${normalizeItem(name).split(" ").map((w) => w.replace(/^ال(?=.{3})/, "")).join(" ")} `;
  return HINTS.find((h) => h.words.some((w) => words.includes(` ${w} `)))?.kind ?? null;
}
