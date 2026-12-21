/**
 * بندُ الفاتورة وصنفُ الجرد — اسمان مختلفان لشيءٍ واحد.
 *
 * طلبه أحمد (٢٧ سبتمبر ٢٠٢٦): «أسماء المنتجات في الوصفات غيرُ أسمائها في
 * فواتير الشراء». فالفاتورة تقول «1 كيلو اوغندا اميولو مقطرة اكياس بيضاء»،
 * والوصفةُ تقول «بنّ إسبريسو». والجردُ يحسب المشتريات من البند **إن** رُبط
 * صنفُ المورّد بصنف الجرد (`supplier_products.product_id`) **وعُرف ما في
 * الوحدة الواحدة** (`pack_size × content_quantity content_unit`) — وبلا الثاني
 * يبقى البندُ «مواصفةُ عبوة المورّد غير معروفة» ولو رُبط.
 *
 * وهذا الملفّ **يقترح** ولا يقرّر: تخمينُ ما في الوحدة من نصّ البند، وأقربُ
 * أصناف الجرد اسماً. والإنسانُ يؤكّد (درس «العنب»: الاسمُ المتشابه ليس هويّة).
 */
import type { StoredUnit } from "@/lib/unit-conversion";
import { latinDigits } from "@/lib/digits";

export interface PackGuess {
  /** كم عبوةً صغرى في الوحدة الواحدة من الفاتورة — «12» في «12 × 1 لتر». */
  packSize: string;
  /** كم في العبوة الصغرى — «1». */
  contentQuantity: string;
  contentUnit: StoredUnit;
}

const UNIT_WORDS: { re: RegExp; unit: StoredUnit }[] = [
  { re: /^(كيلو(جرام|غرام)?|كجم|كغ|kg|kgs|kilo)$/i, unit: "KG" },
  { re: /^(جرام|غرام|جم|غ|gm|gr|g|grams?)$/i, unit: "G" },
  { re: /^(لتر|ل|l|ltr|liters?|litres?)$/i, unit: "L" },
  { re: /^(مل|مليلتر|ملي|ml)$/i, unit: "ML" },
];

const toAsciiDigits = (s: string) => latinDigits(s).replace(/[٫]/g, ".");

/**
 * علامةُ الضرب **بين رقمين وحدها**: «24x250» ← «24 × 250».
 *
 * كان كلُّ حرف x يصير «×»، فتنكسر «Extra» إلى «e» و«tra» و«Mix» إلى «mi»
 * و«Box» إلى «bo» — ويضعف اقتراحُ الصنف لكلّ اسمٍ فيه x.
 */
const withTimes = (s: string) => s.replace(/(\d)\s*[×xX*]\s*(?=\d)/g, "$1 × ");

function unitOf(word: string): StoredUnit | null {
  const w = word.replace(/[.,،]/g, "");
  return UNIT_WORDS.find((u) => u.re.test(w))?.unit ?? null;
}

/**
 * يخمّن ما في الوحدة الواحدة من نصّ البند — أو `null` إن لم يتبيّن.
 *
 *   «12 × 1 لتر حليب»  → 12 × 1 L
 *   «1 كيلو اوغندا»     → 1 × 1 KG
 *   «حليب 500 مل»       → 1 × 500 ML
 *   «24x250ml»          → 24 × 250 ML
 */
export function guessPackSpec(description: string): PackGuess | null {
  const text = withTimes(toAsciiDigits(description))
    .replace(/(\d)([^\d\s.×])/g, "$1 $2")
    .replace(/([^\d\s.×])(\d)/g, "$1 $2");
  const tokens = text.split(/\s+/).filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    /* «12 × 1 لتر» */
    if (/^\d+(\.\d+)?$/.test(tokens[i]) && tokens[i + 1] === "×" && /^\d+(\.\d+)?$/.test(tokens[i + 2] ?? "")) {
      const unit = unitOf(tokens[i + 3] ?? "");
      if (unit) return { packSize: tokens[i], contentQuantity: tokens[i + 2], contentUnit: unit };
    }
  }
  for (let i = 0; i < tokens.length; i++) {
    /* «1 كيلو» · «500 مل» */
    if (/^\d+(\.\d+)?$/.test(tokens[i])) {
      const unit = unitOf(tokens[i + 1] ?? "");
      if (unit && Number(tokens[i]) > 0) return { packSize: "1", contentQuantity: tokens[i], contentUnit: unit };
    }
  }
  return null;
}

/** الاسمُ للمقارنة: بلا تشكيلٍ ولا أرقامٍ ولا وحداتٍ ولا كلماتِ تعبئة. */
const NOISE = new Set([
  "كيس", "اكياس", "أكياس", "علبه", "علبة", "كرتون", "حبه", "حبة", "عبوه", "عبوة", "بيضاء", "ابيض", "اضافه", "إضافة", "استيكرات",
  "مقطره", "مقطرة", "و", "مع", "من", "في", "الى", "على",
  /*
    أوصافٌ تتكرّر عبر الأصناف ولا تسمّي صنفاً (مراجعة ٢٣ نوفمبر ٢٠٢٦): «Medium Roast · وسط» جعلت
    «Brazil Teera» تُقترح «Blend fusion»، و«الأسود» جعلت ميزاناً أسود يُقترح «Colombia decaf»
    (من «الدبس الأسود» في اسمه عند المحمصة)، و«قهوة · نوع · قطعة» جمعت ما لا يجتمع.
  */
  "medium", "roast", "light", "dark", "وسط", "محمص", "محمصه", "اسود", "سود", "black", "white", "اسود",
  "قهوه", "coffee", "نوع", "قطعه", "single", "origin", "kg", "pcs", "مقاس", "size", "barista", "باريستا",
]);

function tokensOf(s: string): string[] {
  return toAsciiDigits(s)
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .split(/[^\p{L}]+/u)
    .map((w) => w.replace(/^ال/, ""))
    .filter((w) => w.length >= 2 && !NOISE.has(w) && !unitOf(w));
}

export interface StockOption {
  id: string;
  nameAr: string;
  nameEn?: string | null;
  /** أسماءُ أصناف المورّدين التي رُبطت به قبلاً — ما تعلّمه النظامُ من تأكيد صاحبه. */
  aliases?: readonly string[];
}

/**
 * أقربُ أصناف الجرد إلى نصّ البند — بالكلمات المشتركة، والأطولُ أثقل.
 * اقتراحٌ يُعرض أوّلاً في القائمة، لا ربطٌ يقع.
 *
 * ويُقارَن باسم الصنف **وبأسماء ما رُبط به من قبل**: «Ethiopia Guji 1 KG» عند
 * مورّدٍ رُبط بـ«بن اثيوبي» فيُقترح «بن اثيوبي» لـ«إثيوبيا قوجي» عند مورّدٍ آخر.
 *
 * **وكلمةٌ عابرة لا تكفي**: «حافظة قهوة وشاي» اقتُرح لها «شراب بنكهة شاي الليمون»، و«شاي الكبوس» كذلك —
 * ثلاثةُ أحرفٍ مشتركة من تسعةٍ وعشرين. فالمشتركُ إمّا نصفُ البند وإمّا ثلثُ اسم الصنف، وإلّا لا اقتراح:
 * اقتراحٌ خاطئ يُربط بضغطةٍ فيدخل الجردَ ما ليس منه، وخانةٌ فارغة تُملأ.
 */
const MIN_SHARE_OF_LINE = 0.5;
const MIN_SHARE_OF_ITEM = 0.3;
const letters = (ws: Iterable<string>) => [...ws].reduce((s, w) => s + w.length, 0);

export function suggestStockItem<T extends StockOption>(description: string, options: readonly T[]): T | null {
  const words = new Set(tokensOf(description));
  if (words.size === 0) return null;
  const lineLetters = letters(words);
  let best: { o: T; score: number } | null = null;
  for (const o of options) {
    /* العربيُّ والإنجليزيّ اسمان لا اسمٌ واحد طويل: يُقاس المشتركُ إلى ما كُتب بلغته */
    const score = [o.nameAr, o.nameEn ?? "", ...(o.aliases ?? [])]
      .map((name) => {
        const own = new Set(tokensOf(name));
        const shared = letters([...own].filter((w) => words.has(w)));
        return shared >= lineLetters * MIN_SHARE_OF_LINE || shared >= letters(own) * MIN_SHARE_OF_ITEM ? shared : 0;
      })
      .reduce((a, b) => Math.max(a, b), 0);
    if (score >= 3 && (!best || score > best.score)) best = { o, score };
  }
  return best?.o ?? null;
}
