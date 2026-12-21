/**
 * ما يوضع أمام النموذج من المستند — بكلّ ما نملكه عنه، لا بصورته وحدها.
 *
 *   مصوَّر: الصفحةُ كاملة، ومقاطعُها المكبَّرة (`ai/closeups.ts`)، وقراءةُ قارئ الحروف
 *           (`ai/ocr.ts`).
 *   نصّيّ:  النصُّ بأعمدته (`ai/pdf-layout.ts`)، **ومعه صورةُ الصفحة**: الرقمُ من النصّ
 *           يقين، والكلمةُ العربيّة يفسدها ترميزُ بعض الأنظمة («تشزي كيك» · «رضيبية»)
 *           فتُقرأ من الصورة. قيس على ٢٩٩: السطورُ الصحيحة من ٩٤٫٣٪ إلى ٩٨٫٣٪.
 *   ومعهما: ما نعرفه عن المورّد (`supplier-memory.ts`)، ومفرداتُ المقهى.
 *
 * والتصنيفُ والكشفُ والإيصالُ لا تحتاج ذلك كلَّه، فلا تُحمَّل به.
 */
import type { ContentPart } from "@/lib/ai/deepseek";
import type { DocumentInput } from "@/lib/ai/document-input";
import { detailFor, type EmbeddedImage } from "@/lib/ai/pdf-images";

/**
 * يُسقط علامتَي السياج من نصّ المستند قبل لفّه بهما.
 *
 * كان النصّ يُحاط بـ`<<<DOCUMENT>>>` كما هو: ملفٌّ يحمل في نصّه
 * «<<<END DOCUMENT>>>» (ولو أبيضَ على أبيض) يخرج من السياج فيُقرأ ما بعده
 * تعليماتٍ لا بيانات. فما شابه العلامة في النصّ يُفكّ قبل اللفّ.
 */
export function sanitizeDocumentText(text: string): string {
  return text.replace(/<{2,}\s*(END\s+)?DOCUMENT\s*>{2,}/gi, "‹$1DOCUMENT›");
}

const text = (t: string): ContentPart => ({ type: "text", text: t });
const fenced = (intro: string, body: string): ContentPart =>
  text(`${intro}\n\n<<<DOCUMENT>>>\n${sanitizeDocumentText(body)}\n<<<END DOCUMENT>>>`);
const image = (img: EmbeddedImage): ContentPart => ({
  type: "image_url",
  image_url: { url: `data:${img.mimeType};base64,${img.data.toString("base64")}`, detail: detailFor(img) },
});

/** المستندُ وحده: يكفي للتصنيف، وللكشف والإيصال النصّيَّين. */
export function documentParts(input: DocumentInput): ContentPart[] {
  if (input.mode === "TEXT") {
    return [fenced(
      "نصّ المستند مستخرَجٌ من الملفّ نفسه بمواضعه: كلُّ سطرٍ صفٌّ، و« | » يفصل بين الأعمدة من يسار الصفحة إلى يمينها. " +
      "وعنوانُ العمود قد يقع على سطرين، واسمُ الصنف قد يمتدّ فوق صفّ أرقامه أو تحته:",
      input.text,
    )];
  }
  return input.mode === "IMAGE" ? input.images.map(image) : [];
}

/** صورةُ صفحات المستند النصّيّ — إلى جانب نصّه. */
export function pagePictureParts(pages: readonly EmbeddedImage[]): ContentPart[] {
  if (pages.length === 0) return [];
  return [
    text("وهذه صورةُ الصفحة نفسها: خذ الأرقام من النصّ فهو منقولٌ من الملفّ، واقرأ الكلمات العربيّة من الصورة إن بدت حروفها في النصّ مقلوبةً أو مفرَّقة."),
    ...pages.map(image),
  ];
}

export function closeUpParts(closeUps: readonly EmbeddedImage[]): ContentPart[] {
  if (closeUps.length === 0) return [];
  return [
    text(
      `والصور ${closeUps.length} التالية مقاطعُ مكبَّرة من الصفحة نفسها من أعلاها إلى أسفلها، متداخلةُ الحواف: ` +
      "اقرأ الأرقام والأسماء منها، والبند الظاهر في مقطعين بندٌ واحد.",
    ),
    ...closeUps.map(image),
  ];
}

export function ocrParts(ocrText: string | null): ContentPart[] {
  if (!ocrText) return [];
  return [fenced(
    "وهذه قراءةٌ آليّة (OCR) للمستند نفسه، جداولُها بأعمدتها. هي أدقّ في الأرقام ومواضع الأعمدة، وقد تخطئ في الكلمات العربيّة: " +
    "خذ منها الأرقام والأعمدة، وخذ الكلمات من الصورة، وما اختلفا فيه فانظر إليه في الصورة.",
    ocrText,
  )];
}

/**
 * مفرداتُ المقهى: ما يتكرّر في فواتيره ويُطبع باهتاً أو مقصوصَ الطرف. للمصوَّر وحده —
 * النصُّ المكتوب لا يُستعان عليه بشيء.
 */
export const CAFE_VOCABULARY =
  "المشتري مقهى مختصّ، فأصنافُه من عالم القهوة ومستلزماتها. كلماتٌ تتكرّر في هذه الفواتير وتُطبع باهتةً أو مقصوصةَ الطرف — " +
  "استعن بها في فكّ ما تراه، ولا تكتب منها ما لا تراه: " +
  [
    "جيفارد Giffard", "مونين Monin", "سويت بيرد Sweetbird", "هاريو HARIO", "كافيك CAFEC", "كافيتو CAFETTO", "بولي PULY",
    "تايمور Timemore", "بلاك نايت", "كافيلات", "PourMate", "البرو Alpro", "أوتلي Oatly", "نستله", "كولومبيا", "إثيوبيا", "برازيل",
    "ديكاف", "إسبريسو", "بورتافلتر", "تامبر", "ربلة قروب", "باسكت", "قمع", "فلتر مخروطي", "سيرفر", "بيتشر", "شيكر", "ميزان", "طاحونة",
    "نكهة", "سيرب", "حليب جوز الهند", "حليب مكثف محلى", "منظف", "بودرة تنظيف مكائن", "أكواب", "أغطية", "شفاطات", "نابكن", "سبورت مغلفة",
  ].join(" · ") + ".";

export const vocabularyParts = (): ContentPart[] => [text(CAFE_VOCABULARY)];
export const memoryParts = (prompt: string | null): ContentPart[] => (prompt ? [text(prompt)] : []);
