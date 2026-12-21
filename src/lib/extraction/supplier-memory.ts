/**
 * ما نعرفه عن المورّد قبل أن نقرأ فاتورته — خالصٌ بلا قاعدة.
 *
 * كلُّ فاتورةٍ كانت تُقرأ كأنّها الأولى. و«مود القهوة» تطبع رقمين («طلب 85803» و«الرقم
 * التسلسليّ N40933») ونحن نقيّد الأوّل منذ مئة فاتورة، والنموذجُ يختار الثاني نصفَ
 * المرّات. فيُعطى آخرَ أرقامه (الهيئةُ لا الرقم) وأسماءَ ما اشتريناه منه أكثرَ من مرّة
 * (الإملاءُ لا الكمّيّة). قيس على ١٩٩ مصوَّرة: رقمُ الفاتورة من ٧٥٫٨٪ إلى ٨٧٫٤٪.
 *
 * **ولا يُؤخَذ من الذاكرة رقمٌ ولا مبلغ**: الأرقامُ من الورقة وحدها، وما خالف هيئةَ أرقام
 * المورّد يُعاد عنه السؤالُ ولا يُصحَّح.
 */
import { latinDigits } from "@/lib/digits";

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
  /** ما تكرّر شراؤه، الأكثرُ أوّلاً، بالاسم المقيَّد — وهو وحده ما يُعرَض على النموذج */
  items: string[];
  /** كلُّ اسمٍ قُيِّد ولو مرّة — يُطابَق به ما وافقه كلمةً كلمة (`known-names.ts`) ولا يُعرَض */
  known: string[];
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
const SHOWN_ITEMS = 40;

export function memoryPrompt(memory: SupplierMemory): string | null {
  const numbers = memory.invoiceNumbers.slice(0, SHOWN_NUMBERS);
  const items = memory.items.slice(0, SHOWN_ITEMS);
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
      `- أصنافٌ اشتريناها منه: ${items.map((n) => `«${n}»`).join(" · ")}.\n` +
      "إن كان الاسم المطبوع في السطر هو أحد هذه الأصناف نفسُه فاكتبه كما في القائمة، وإن اختلف عنها في كلمة أو حجم أو رقم " +
      "فهو صنفٌ آخر: انسخه كما طُبع.",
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
export interface RecordedLine { invoiceId: string; description: string; normalized: string; day: string }

/** ما يكفي لمعرفة الهيئة الغالبة — ويُعرَض منه خمسة */
const KEPT_NUMBERS = 12;

/**
 * ما يُستحضَر من الدفتر. والاسمُ لا يُستحضَر إلّا إن ورد في **فاتورتين مختلفتين فأكثر**:
 * في الدفتر أسماءٌ قُرئت خطأً مرّةً («Post Mate محروق»)، ولو عُرضت لصارت القراءةُ القادمة
 * تنسخ خطأَ الماضية. ويُعرَض بأحدث صيغةٍ قُيِّد بها.
 */
export function buildSupplierMemory(invoices: readonly RecordedInvoice[], lines: readonly RecordedLine[]): SupplierMemory {
  const numbers = [...invoices].sort((a, b) => b.day.localeCompare(a.day)).map((i) => i.number.trim()).filter(Boolean);
  const items = new Map<string, { invoices: Set<string>; name: string; day: string }>();
  for (const l of lines) {
    const name = l.description.replace(/\s+/g, " ").trim();
    if (l.normalized === "" || name === "") continue;
    const seen = items.get(l.normalized) ?? { invoices: new Set<string>(), name, day: l.day };
    seen.invoices.add(l.invoiceId);
    if (l.day > seen.day) { seen.name = name; seen.day = l.day; }
    items.set(l.normalized, seen);
  }
  const ranked = [...items.values()].sort((a, b) => b.invoices.size - a.invoices.size || a.name.localeCompare(b.name));
  return {
    invoiceNumbers: [...new Set(numbers)].slice(0, KEPT_NUMBERS),
    items: ranked.filter((i) => i.invoices.size >= 2).slice(0, SHOWN_ITEMS).map((i) => i.name),
    known: ranked.map((i) => i.name),
  };
}
