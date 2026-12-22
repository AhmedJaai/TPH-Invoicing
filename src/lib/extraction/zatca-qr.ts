/**
 * قراءة رمز الفاتورة الضريبيّ (QR) من الملفّ نفسه — حتميّاً، وبلا نموذج.
 *
 * الصفحة تُرسَم (أو الصورة تُفتَح) ثمّ يُفكّ الرمز بـ`zxing-wasm` (ZXing C++ مجمَّعاً،
 * MIT) ثمّ يُحلَّل TLV في `zatca-tlv.ts`. ولا يخرج الملفّ من الخادم: ملفُّ wasm يُقرأ
 * من `node_modules` لا من شبكة توزيع (`outputFileTracingIncludes` ينسخه إلى Vercel).
 *
 * كان القارئُ حزمةَ `qr` الخالصة: على ٤٦٥ فاتورةً من الأرشيف فكّت ١٧٦ وفكّ ZXing ٢٠٢،
 * ولم تنفرد هي بواحدة (ديسمبر ٢٠٢٦).
 *
 * **ولا يرمي ولا يُعطّل**: هو شاهدٌ يُضاف إلى القراءة، فإن تعذّر قيل
 * «لم يُقرأ رمز» ومضت القراءة كما كانت. وعدمُ القراءة ليس عدمَ الوجود:
 * الرمز الباهت أو المطويّ قد لا يُفكّ وهو على الورقة.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepseekImageType } from "@/lib/ai/models";
import { assertHeifOpenable, MAX_IMAGE_PIXELS } from "@/lib/file-signature";
import { parseZatcaQrText, type ZatcaQrFacts } from "./zatca-tlv";

export type QrReading =
  /** رمزٌ فُكّ وحُلِّل: حقوله الخمسة */
  | { status: "FOUND"; facts: ZatcaQrFacts; page: number }
  /** رمزٌ فُكّ وليس رمزَ فاتورةٍ ضريبيّة (رابط موقعٍ أو دفع) */
  | { status: "NOT_ZATCA"; reason: string }
  /** لم يُفكّ رمزٌ في ما فُحص — وقد يكون على الورقة ولم يُقرأ */
  | { status: "NONE" }
  /** لم يُفحص: نوعٌ لا يُرسَم، أو عطبٌ في الرسم */
  | { status: "SKIPPED"; reason: string };

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

const PDF_TYPE = "application/pdf";
const HEIF_TYPES = new Set(["image/heic", "image/heif"]);

/**
 * مقياس رسم الصفحة لفكّ الرمز.
 *
 * رمز المرحلة الثانية نحو ٩٠ خانةً في ضلعه، ويُطبع بسنتيمترين ونصف:
 * بمقياس ٢ (ما يُرسَم للنموذج) تصير الخانة بكسلاً ونصفاً فلا تُفكّ.
 * وبمقياس ٤ ثلاثة بكسلات فأكثر.
 */
const QR_RENDER_SCALE = 4;
/** أطول ضلعٍ يُفحص — يحدّ الذاكرة والزمن */
const MAX_QR_SIDE = 3600;
const WASM_PATH = "node_modules/zxing-wasm/dist/reader/zxing_reader.wasm";

let zxing: Promise<typeof import("zxing-wasm/reader")> | null = null;

function loadZxing() {
  zxing ??= import("zxing-wasm/reader").then((reader) => {
    const wasm = readFileSync(join(process.cwd(), WASM_PATH));
    reader.prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });
    return reader;
  });
  return zxing;
}

/**
 * يفكّ رمزاً في صورة RGBA — `null` إن لم يُعثر على رمز. وإن حملت الصورةُ أكثرَ من
 * رمز (دفعٌ وفاتورة) قُدِّم رمزُ الفاتورة.
 */
export async function decodeQrText(image: RgbaImage): Promise<string | null> {
  const { readBarcodes } = await loadZxing();
  const found = await readBarcodes(
    { data: new Uint8ClampedArray(image.data), width: image.width, height: image.height, colorSpace: "srgb" },
    { formats: ["QRCode"], tryHarder: true, maxNumberOfSymbols: 4 },
  );
  const texts = found.map((r) => r.text).filter((t) => t !== "");
  return texts.find((t) => parseZatcaQrText(t).ok) ?? texts[0] ?? null;
}

/** أكبرُ ما تُكبَّر إليه الصورة للمحاولة الثانية — فوقه تنفد ذاكرةُ القارئ */
const MAX_ENLARGED_SIDE = 4600;

/**
 * الصورةُ مكبَّرةً — `null` إن كانت كبيرةً أصلاً فلا يُكسَب من تكبيرها.
 *
 * رمزُ المرحلة الثانية في صورةٍ عرضُها ١٥٠٠ يقع في ١٢٠ نقطة: نقطةٌ وثلثٌ للخانة، والقارئُ يريد
 * اثنتين. والتكبيرُ الناعم يعيد له حوافَّها. والتنعيمُ بعده يسدّ ما فتّتته الطابعةُ الحراريّة.
 */
async function enlarged(image: RgbaImage, blur: number): Promise<RgbaImage | null> {
  const factor = Math.min(2, MAX_ENLARGED_SIDE / Math.max(image.width, image.height));
  if (factor < 1.2) return null;
  const { default: sharp } = await import("sharp");
  const big = sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
    .resize({ width: Math.round(image.width * factor), kernel: "cubic" });
  const { data, info } = await (blur > 0 ? big.blur(blur) : big).raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/**
 * يفكّ الرمز كما هو، ثمّ مكبَّراً، ثمّ مكبَّراً منعَّماً — ويقف عند أوّل رمزِ فاتورة.
 * على ١٩٩ فاتورةً مصوَّرة: ٣٤ كما هي، و٤٥ بالمحاولات الثلاث (ديسمبر ٢٠٢٦).
 */
async function decodeHarder(image: RgbaImage): Promise<string | null> {
  const first = await decodeQrText(image);
  if (first !== null && parseZatcaQrText(first).ok) return first;
  let other = first;
  for (const blur of [0, 1.2]) {
    const big = await enlarged(image, blur);
    if (!big) break;
    const text = await decodeQrText(big);
    if (text !== null && parseZatcaQrText(text).ok) return text;
    other ??= text;
  }
  return other;
}

async function toRgba(data: Buffer, mimeType: string): Promise<RgbaImage> {
  const { default: sharp } = await import("sharp");
  let source = data;
  if (HEIF_TYPES.has(mimeType)) {
    const { default: convert } = await import("heic-convert");
    assertHeifOpenable(data);
    source = Buffer.from(await convert({ buffer: data, format: "JPEG", quality: 0.92 }));
  }
  const { data: raw, info } = await sharp(source, { limitInputPixels: MAX_IMAGE_PIXELS })
    .rotate()
    .resize({ width: MAX_QR_SIDE, height: MAX_QR_SIDE, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) };
}

/** الصفحة الأولى ثمّ الأخيرة: الرمز في ذيل الفاتورة أو رأسها، لا في وسط صفحاتها. */
async function pdfPagesForQr(data: Buffer): Promise<{ page: number; image: RgbaImage }[]> {
  const { getDocumentProxy, renderPageAsImage } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const pages = pdf.numPages > 1 ? [1, pdf.numPages] : [1];
  const out: { page: number; image: RgbaImage }[] = [];
  for (const page of pages) {
    const png = await renderPageAsImage(pdf, page, {
      canvasImport: () => import("@napi-rs/canvas"),
      scale: QR_RENDER_SCALE,
    });
    out.push({ page, image: await toRgba(Buffer.from(png), "image/png") });
  }
  return out;
}

/**
 * يحكم في ما فُكّ من الصفحات: رمزُ فاتورةٍ يغلب رمزاً لغيرها (الفاتورة قد
 * تحمل رمز دفعٍ أو موقعٍ إلى جانب رمزها الضريبيّ في صفحةٍ أخرى).
 */
export function judgeDecoded(decoded: readonly { page: number; text: string | null }[]): QrReading {
  let other: QrReading | null = null;
  for (const d of decoded) {
    if (d.text === null) continue;
    const parsed = parseZatcaQrText(d.text);
    if (parsed.ok) return { status: "FOUND", facts: parsed.facts, page: d.page };
    other ??= { status: "NOT_ZATCA", reason: parsed.reason };
  }
  return other ?? { status: "NONE" };
}

export async function readZatcaQr(data: Buffer, mimeType: string): Promise<QrReading> {
  try {
    let pages: { page: number; image: RgbaImage }[];
    if (mimeType === PDF_TYPE) {
      pages = await pdfPagesForQr(data);
    } else if (isDeepseekImageType(mimeType) || HEIF_TYPES.has(mimeType)) {
      pages = [{ page: 1, image: await toRgba(data, mimeType) }];
    } else {
      return { status: "SKIPPED", reason: `نوع ملفٍّ لا يُفحص فيه رمز: ${mimeType}` };
    }

    const decoded: { page: number; text: string | null }[] = [];
    for (const p of pages) {
      /* صفحةُ PDF مرسومةٌ أربعةَ أضعافٍ أصلاً: التكبيرُ لا يزيدها رمزاً ويأخذ ثوانيَ */
      const text = mimeType === PDF_TYPE ? await decodeQrText(p.image) : await decodeHarder(p.image);
      decoded.push({ page: p.page, text });
      /* رمزُ فاتورةٍ في الصفحة الأولى يكفي — لا تُفحص الأخيرة */
      if (text !== null && parseZatcaQrText(text).ok) break;
    }
    return judgeDecoded(decoded);
  } catch (e) {
    return { status: "SKIPPED", reason: `تعذّر فحص الرمز: ${e instanceof Error ? e.message : String(e)}` };
  }
}
