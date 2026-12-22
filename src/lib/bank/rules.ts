/**
 * تصنيف الحركات البنكية.
 *
 * كشف الحساب ليس كلّه مورّدين. فيه رواتب وإيجار وزكاة وكهرباء وتحويلات
 * شخصية للمالك — وعرضها «مدفوعات مجهولة» يغرق النافع في الضجيج، ويجعل
 * صاحب العمل يتخطّى القائمة كلّها بدل أن يقرأها.
 *
 * ولا يُستنتج ذلك من الوصف استنتاجاً موثوقاً: «سابع جار» يبدو اسم مورّد
 * وهو إيجار، و«أحمد الجعيدي» يبدو مستفيداً وهو المالك نفسه. فالاقتراح
 * وحده يُبنى على الكلمات، والقرار للمالك — ويصير قاعدةً تسري بعده.
 */
import { normalizeName } from "@/lib/suppliers-seed";
import { distinctiveTokens } from "./match";

export type TxCategory =
  | "SUPPLIER" | "SALARY" | "RENT" | "ZAKAT" | "UTILITY"
  | "GOVERNMENT" | "PERSONAL" | "INTERNAL" | "OTHER" | "UNKNOWN"
  | "POS_SETTLEMENT" | "POS_FEE" | "POS_VAT" | "BANK_FEE" | "BANK_VAT"
  /** حوالةٌ واردة ثمنَ بيعٍ لم يمرّ بفودكس (أحمد، ٢٤ أكتوبر ٢٠٢٦: «سبعة جرة» يشتري منّا) */
  | "OTHER_SALES"
  /** حوالةٌ صادرة تُعيد لعميلٍ ما أُخذ منه خطأً (أحمد، ٢٨ نوفمبر ٢٠٢٦) — لا سداد ولا مصروف */
  | "CUSTOMER_REFUND"
  /** حوالةٌ للمالك من ربحٍ متراكم (أحمد، ٢٢ ديسمبر ٢٠٢٦) — تخرج من البنك ولا تُنقص الربح */
  | "DIVIDEND";

export const CATEGORY_LABEL: Record<TxCategory, string> = {
  SUPPLIER: "سداد مورّد",
  SALARY: "راتب أو أجر",
  RENT: "إيجار",
  ZAKAT: "زكاة أو صدقة",
  UTILITY: "كهرباء · مياه · اتصالات",
  GOVERNMENT: "حكومي · تأمينات · ضريبة",
  PERSONAL: "تحويل شخصي",
  INTERNAL: "حركة تشغيلية",
  OTHER: "أخرى",
  UNKNOWN: "غير مصنَّفة",
  POS_SETTLEMENT: "تسوية شبكة",
  POS_FEE: "رسوم شبكة",
  POS_VAT: "ضريبة رسوم الشبكة",
  BANK_FEE: "رسوم بنكية",
  BANK_VAT: "ضريبة رسوم البنك",
  OTHER_SALES: "مبيعات خارج فودكس",
  CUSTOMER_REFUND: "ردّ مبلغ لعميل",
  DIVIDEND: "توزيع أرباح",
};

/** نصُّ الباب من القاعدة — يُفحص ولا يُفرَض بـ`as`؛ وما ليس باباً معروفاً «غير مصنَّفة». */
export function isTxCategory(v: string): v is TxCategory {
  return Object.hasOwn(CATEGORY_LABEL, v);
}

export interface BankRule {
  id: string;
  /** النمط بعد التطبيع */
  normalized: string;
  /** كما كتبه صاحبُ العمل — للسبب المعروض */
  pattern?: string;
  category: TxCategory;
  supplierId?: string | null;
}

/**
 * تطابق القاعدة: كل كلمة مميِّزة في النمط موجودة في الوصف.
 *
 * ليس الاحتواء النصّي، لأنّ وصف البنك يُقطع ويُبعثر: «شركة انس غالب حمزه
 * خاشقجي  التجارية المحد ودة». والاشتراط على الكلمات المميِّزة وحدها يتجاوز
 * القطع ولا يتساهل حتى يطابق الجميع.
 */
export function ruleMatches(rule: BankRule, description: string): boolean {
  const haystack = normalizeName(description);
  if (!haystack) return false;
  if (haystack.includes(rule.normalized)) return true;

  const tokens = distinctiveTokens(rule.normalized);
  if (tokens.length === 0) return false;
  return tokens.every((t) => haystack.includes(t));
}

/** أوّل قاعدة تنطبق، والأطول نمطاً أولى — فالأخصّ يسبق الأعمّ. */
export function findRule(
  description: string,
  rules: readonly BankRule[],
): BankRule | undefined {
  return [...rules]
    .sort((a, b) => b.normalized.length - a.normalized.length)
    .find((r) => ruleMatches(r, description));
}

/**
 * كلمات تقترح تصنيفاً — اقتراحٌ يُعرض لا حكمٌ يُنفَّذ.
 *
 * الترتيب مقصود: الأخصّ قبل الأعمّ. «هيئة الزكاة والضريبة والجمارك» جهة
 * حكومية تُسدَّد لها الضريبة، وليست زكاةً تُخرَج — فتسبق قاعدتها قاعدة
 * الزكاة العامّة، وإلّا صُنّف سداد الضريبة صدقةً.
 *
 * والوصف يأتي بالعربية والإنجليزية معاً في كشف الأهلي، فالكلمات باللغتين.
 */
/** هيئةُ الزكاة والضريبة والجمارك بأسمائها في الكشف — ما يُدفع لها ربعيٌّ أو سنويّ، لا شهريّ. */
const ZATCA_WORDS = [
  "zakat tax and customs", "zakat, tax and customs", "zatca", "زاتكا",
  "هيئة الزكاة والضريبة", "الزكاه والضريبه",
];

/**
 * دفعةٌ لهيئة الزكاة والضريبة؟ — بالكلمات نفسها التي تصنّفها «حكوميّة».
 * فـ«النقد اللازم» يُخرجها من متوسّط المصاريف المعتادة وله صفٌّ للضريبة (F6).
 */
export function isZatcaPayment(...texts: readonly (string | null | undefined)[]): boolean {
  const t = normalizeName(texts.filter(Boolean).join(" "));
  return ZATCA_WORDS.some((w) => t.includes(normalizeName(w)));
}

const HINTS: { category: TxCategory; words: string[] }[] = [
  {
    category: "GOVERNMENT",
    words: [
      ...ZATCA_WORDS,
      "ministry of municipal", "municipal and rural", "امانه", "بلديه",
      "التامينات", "تامينات", "gosi", "general organization for social",
      "رسوم حكوميه", "جوازات", "مقيم", "ministry of",
    ],
  },
  {
    category: "UTILITY",
    words: [
      "saudi energy", "saudi electricity", "الشركه السعوديه للكهرباء", "كهرباء", "الكهرباء",
      "saudi telecom", "stc", "mobily", "موبايلي", "zain", "زين",
      "national water", "المياه الوطنيه", "مياه", "المياه",
      "اتصالات", "انترنت", "internet",
    ],
  },
  {
    category: "SALARY",
    words: [
      "monthly salary", "salary", "payroll", "wages",
      "راتب", "رواتب", "مسير", "اجور", "مكافاه",
    ],
  },
  // منصّة «إيجار» الحكومية: يظهر اسمها وحده في سطر السداد بلا اسم المؤجّر
  { category: "RENT", words: ["ejar", "ايجار", "الايجار", "rent", "lease"] },
  { category: "ZAKAT", words: ["زكاه", "صدقه", "تبرع", "charity", "donation"] },
  { category: "INTERNAL", words: ["نقاط بيع", "رسوم", "ضريبه عمليه", "دفع الكتروني", "digital channel"] },
];

/**
 * تصنيف مقترح من نصّ الحركة.
 *
 * يُستعمل لتهيئة القائمة المنسدلة لا لاتخاذ القرار. الكلمة قد تخدع:
 * «مؤسسة الإيجار للتجارة» مورّد لا إيجار.
 */
export function suggestCategory(description: string): TxCategory {
  const t = normalizeName(description);
  if (!t) return "UNKNOWN";
  for (const hint of HINTS) {
    if (hint.words.some((w) => t.includes(normalizeName(w)))) return hint.category;
  }
  return "UNKNOWN";
}
