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
 * أقربُ أصناف الجرد إلى نصّ البند — اقتراحٌ يُعرض أوّلاً في القائمة، لا ربطٌ يقع.
 *
 * يُقارَن باسم الصنف **وبأسماء ما رُبط به من قبل** («Ethiopia Guji 1 KG» عند مورّدٍ رُبط بـ«بن اثيوبي»، فيُقترح
 * لـ«إثيوبيا قوجي» عند غيره)، **وبما قال صاحبُه إنّه ليس مخزوناً** (`others`): إن كان الأقربُ منها فلا اقتراح.
 *
 * وكان يعدّ الحروفَ المشتركة، فتغلب الكلمةُ الشائعة: «كريمة الخفق المراعي» اقتُرح لها «حليب فري لاكتوز» لكلمة
 * «المراعي». فصار يزن كلَّ مقطعٍ بندرته بين الأصناف، ويلزم أن يكون الأقربُ أقربَ من التالي بفارق. وقيس على ٢٤٦
 * صنفاً حُسم أمرُها، كلٌّ منها محجوبٌ عن نفسه (٢٢ ديسمبر ٢٠٢٦): الاقتراحُ الخاطئ ٨٥ ← ١٩، والصحيحُ ٧٠ ← ٦٨.
 */
const MIN_LIKENESS = 0.4;
const MIN_LEAD = 0.1;

/** مقاطعُ ثلاثيّة تحتمل اختلافَ الكتابة («موهيتو · ماجيتو»)، ومقاسُ الأونصة وسمٌ وحده: «١٢ اونص» ليست «٩ اونص». */
function featuresOf(name: string): Set<string> {
  const sizes = [...toAsciiDigits(name).toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*(?:oz|اونز|اونص|أونز|أونص|انش|inch)/g)].map((m) => `#${m[1]}`);
  const grams = tokensOf(name).flatMap((w) => Array.from({ length: w.length }, (_, i) => ` ${w} `.slice(i, i + 3)));
  return new Set([...sizes, ...grams]);
}
const sizesOf = (f: ReadonlySet<string>) => [...f].filter((x) => x.startsWith("#"));

/** يُهيّأ مرّةً لقائمةٍ كاملة ثمّ يُسأل عن كلّ بند. */
export function stockItemSuggester<T extends StockOption>(options: readonly T[], others: readonly string[] = []): (description: string) => T | null {
  const entries = [
    ...options.flatMap((o, i) => [o.nameAr, o.nameEn ?? "", ...(o.aliases ?? [])].map((name) => ({ owner: i, features: featuresOf(name) }))),
    ...others.map((name, i) => ({ owner: options.length + i, features: featuresOf(name) })),
  ].filter((e) => e.features.size > 0);
  const owners = new Map<string, Set<number>>();
  for (const e of entries) for (const x of e.features) owners.set(x, (owners.get(x) ?? new Set()).add(e.owner));
  const total = options.length + others.length;
  const weight = (x: string) => Math.log(1 + total / (owners.get(x)?.size ?? 0.5)) ** 2;
  const mass = (f: ReadonlySet<string>) => [...f].reduce((s, x) => s + weight(x), 0);
  const known = entries.map((e) => ({ ...e, mass: mass(e.features), sizes: sizesOf(e.features) }));

  return (description) => {
    const own = featuresOf(description);
    if (own.size === 0) return null;
    const ownMass = mass(own);
    const sized = sizesOf(own).length > 0;
    const best = new Map<number, number>();
    for (const e of known) {
      if (sized && e.sizes.length > 0 && !e.sizes.some((x) => own.has(x))) continue;
      let shared = 0;
      for (const x of e.features) if (own.has(x)) shared += weight(x);
      best.set(e.owner, Math.max(best.get(e.owner) ?? 0, shared / Math.sqrt(ownMass * e.mass)));
    }
    const [first, second] = [...best].sort((a, b) => b[1] - a[1]);
    if (!first || first[0] >= options.length || first[1] < MIN_LIKENESS || first[1] - (second?.[1] ?? 0) < MIN_LEAD) return null;
    return options[first[0]];
  };
}
