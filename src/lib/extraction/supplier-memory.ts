/**
 * ما نعرفه عن المورّد قبل أن نقرأ فاتورته — خالصٌ بلا قاعدة.
 *
 * كلُّ فاتورةٍ كانت تُقرأ كأنّها الأولى. و«مود القهوة» تطبع رقمين («طلب 85803» و«الرقم
 * التسلسليّ N40933») ونحن نقيّد الأوّل منذ مئة فاتورة، والنموذجُ يختار الثاني نصفَ
 * المرّات. فيُعطى آخرَ أرقامه (الهيئةُ لا الرقم): رقمُ الفاتورة من ٧٥٫٨٪ إلى ٨٧٫٤٪ على ١٩٩ مصوَّرة.
 *
 * ويُعطى **قائمةَ أصنافه مرقّمة**، فيشير إلى الصنف برقمه بدل أن يعيد كتابةَ اسمه كلَّ مرّة، والخادمُ
 * يتحقّق من إشارته (`item-identity.ts`). كانت تُعرض أسماءٌ ويُقال «اكتبه كما في القائمة»، فيُكتب
 * الصنفُ الواحد اسمين وثلاثة بحسب ما بان من حروفه.
 *
 * **ولا يُؤخَذ من الذاكرة رقمٌ ولا مبلغ**: الأرقامُ من الورقة وحدها، وما خالف هيئةَ أرقام
 * المورّد يُعاد عنه السؤالُ ولا يُصحَّح.
 */
import { latinDigits } from "@/lib/digits";
import type { CatalogItem } from "./item-identity";

export interface SupplierHint {
  sellerVatNumber: string;
  supplierNameAr: string;
  supplierNameEn: string;
  /** أرقامٌ ضريبيّة وردت في نصّ الورقة، غيرَ رقمنا — أدقُّ ممّا قرأه النموذج من صورةٍ مصغَّرة */
  printedVatNumbers: string[];
}

export interface SupplierMemory {
  /** أحدثُها أوّلاً */
  invoiceNumbers: string[];
  /** أصنافُ المورّد عندنا، الأكثرُ شراءً أوّلاً — وموضعُ الصنف فيها هو رقمُه الذي يشير إليه النموذج */
  catalog: CatalogItem[];
}

/** ما في النصّ من أرقامٍ ضريبيّة سعوديّة، بلا رقمنا. */
export function vatNumbersIn(text: string | null, ours: string): string[] {
  if (!text) return [];
  const found = latinDigits(text).replace(/<[^>]*>/g, " ").match(/(?<!\d)3\d{13}3(?!\d)/g) ?? [];
  return [...new Set(found)].filter((v) => v !== ours);
}

/** من يعرف المورّدَ يجيب، ومن لا يعرفه يعيد `null` — والقراءةُ تمضي بالحالين. */
export type SupplierRecall = (hint: SupplierHint) => Promise<SupplierMemory | null>;

const SHOWN_NUMBERS = 5;
/** أكبرُ قائمةٍ اليوم ٦٢ صنفاً — والسقفُ لئلّا تكبر القائمةُ على الورقة نفسها */
const SHOWN_ITEMS = 120;

export function memoryPrompt(memory: SupplierMemory): string | null {
  const numbers = memory.invoiceNumbers.slice(0, SHOWN_NUMBERS);
  const items = memory.catalog.slice(0, SHOWN_ITEMS);
  if (numbers.length === 0 && items.length === 0) return null;
  const parts = ["ما نعرفه عن هذا المورّد من فواتيره السابقة (للاستئناس لا للنسخ):"];
  if (numbers.length > 0) {
    parts.push(
      `- أرقام فواتيره السابقة: ${numbers.join(" · ")}. رقمُ هذه الفاتورة مطبوعٌ فيها على الهيئة نفسها، فاقرأه منها حيثما طُبع ` +
      "(قد يكون عنوانه «رقم الطلب» أو بلا عنوان)، ولا تنسخ رقماً من هذه القائمة.",
    );
  }
  if (items.length > 0) {
    parts.push(
      `- قائمة أصناف المورّد عندنا، مرقّمة:\n${items.map((item, i) => `${i + 1}) ${item.name}`).join("\n")}\n` +
      "لكل سطر في الفاتورة: انسخ اسمه في description كما طُبع في الورقة لا كما في القائمة، ثم ضع في knownItem رقمه من القائمة إن كان هو الصنف نفسه. " +
      "واختلاف الإملاء أو ترتيب الكلمات أو لغة الاسم أو حرف باهت لا يجعله صنفاً آخر. " +
      "أما اختلاف النكهة أو النوع أو الحجم أو اللون فصنف آخر: اترك knownItem فارغاً ولا تختر أقرب ما في القائمة.",
    );
  }
  parts.push("والكمّيات والأسعار والمبالغ من هذا المستند وحده.");
  return parts.join("\n");
}

/* ───────────────────────── هيئةُ الرقم ───────────────────────── */

/** «INV-2026-00084» ← ["INV", 4, 5]: حروفُه كما هي، وكلُّ سلسلةِ أرقامٍ بطولها. */
function shapeOf(number: string): { letters: string; runs: string[] } {
  /* «INV/2026/00084» و«INV-2026-00084» رقمٌ واحد: الدفترُ يكتبه أحياناً كما في اسم الملفّ */
  const s = latinDigits(number).toUpperCase().replace(/[\s:#]/g, "").replace(/[/_.\\]/g, "-");
  return { letters: s.replace(/\d+/g, "9"), runs: s.match(/\d+/g) ?? [] };
}

/**
 * أهيئةُ هذا الرقم هيئةُ أرقام المورّد؟
 *
 * الحروفُ والفواصلُ كما هي، وطولُ كلّ سلسلةٍ كطولها عنده — أو أطولُ بخانةٍ حين بلغ
 * العدّادُ آخرَ خانته (٩٩٨٧ ← ١٠٠١٢). ودون ثلاثة أرقامٍ سابقة، أو حين لا هيئةَ غالبة،
 * لا يُحكم: `true`.
 */
export function matchesKnownShape(number: string, memory: SupplierMemory): boolean {
  const known = memory.invoiceNumbers.filter((n) => /\d/.test(n)).map(shapeOf);
  if (known.length < 3) return true;
  const counts = new Map<string, number>();
  for (const k of known) counts.set(k.letters, (counts.get(k.letters) ?? 0) + 1);
  if (Math.max(...counts.values()) * 3 < known.length * 2) return true;

  const mine = shapeOf(number);
  return known.some((k) =>
    k.letters === mine.letters && k.runs.every((run, i) => {
      const length = mine.runs[i].length;
      return length === run.length || (length === run.length + 1 && run.startsWith("9"));
    }));
}

/** ما في نصّ المستند على هيئة أرقام المورّد — يُعرَض على النموذج ليحكم، ولا يُختار عنه. */
export function shapedCandidates(text: string, memory: SupplierMemory): string[] {
  if (memory.invoiceNumbers.length < 3) return [];
  const tokens = latinDigits(text).replace(/<[^>]*>/g, " ").match(/[A-Za-z0-9][A-Za-z0-9/_-]*/g) ?? [];
  const seen = new Set(memory.invoiceNumbers.map((n) => latinDigits(n).toUpperCase()));
  /* المبلغُ «1540.00» والتاريخُ ليسا رقمَ فاتورة: يُطلب طولٌ أربعٌ فأكثر، ولا سنةٌ وحدها */
  return [...new Set(tokens)]
    .filter((t) => t.replace(/\D/g, "").length >= 4 && !/^20\d{2}$/.test(t) && !seen.has(t.toUpperCase()) && matchesKnownShape(t, memory))
    .slice(0, 3);
}

/* ───────────────────────── من الدفتر إلى الذاكرة ───────────────────────── */

export interface RecordedInvoice { number: string; day: string }
export interface RecordedLine { invoiceId: string; itemId: string; description: string; unitMinor: number | null; day: string }
export interface RecordedItem {
  id: string;
  name: string;
  /** صيغٌ أقرّها إنسانٌ أنّها هو (056) */
  aliases: readonly string[];
}

/** ما يكفي لمعرفة الهيئة الغالبة — ويُعرَض منه خمسة */
const KEPT_NUMBERS = 12;
/** أسعارُ الصنف الأخيرة تشهد له؛ وما قبلها سعرٌ مضى */
const KEPT_PRICES = 8;

/** ما يُستحضَر من الدفتر. والصنفُ بلا بندٍ في فاتورةٍ أخرى لا يُستحضَر: لا شاهدَ له من ورقة. */
export function buildSupplierMemory(
  invoices: readonly RecordedInvoice[],
  items: readonly RecordedItem[],
  lines: readonly RecordedLine[],
): SupplierMemory {
  const numbers = [...invoices].sort((a, b) => b.day.localeCompare(a.day)).map((i) => i.number.trim()).filter(Boolean);
  const linesOf = new Map<string, RecordedLine[]>();
  for (const l of [...lines].sort((a, b) => b.day.localeCompare(a.day))) linesOf.set(l.itemId, [...(linesOf.get(l.itemId) ?? []), l]);
  const catalog = items.flatMap((item) => {
    const bought = linesOf.get(item.id) ?? [];
    const name = item.name.replace(/\s+/g, " ").trim();
    if (bought.length === 0 || name === "") return [];
    return [{
      name,
      forms: [...new Set([...bought.map((l) => l.description.trim()), ...item.aliases])].filter((f) => f !== "" && f !== name),
      unitPricesMinor: bought.flatMap((l) => (l.unitMinor ? [l.unitMinor] : [])).slice(0, KEPT_PRICES),
      invoices: new Set(bought.map((l) => l.invoiceId)).size,
    }];
  });
  return {
    invoiceNumbers: [...new Set(numbers)].slice(0, KEPT_NUMBERS),
    catalog: catalog.sort((a, b) => b.invoices - a.invoices || a.name.localeCompare(b.name)),
  };
}
