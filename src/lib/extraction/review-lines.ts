/**
 * بنودُ الفاتورة في بطاقة المراجعة — تُرى وتُصحَّح قبل الأرشفة.
 *
 * كانت البطاقةُ تعرض الرأسَ وحده، فيُؤكَّد إجماليٌّ صحيح وتحته صنفٌ أو كمّيّةٌ خطأ
 * تدخل الجردَ والأسعار. دوالٌّ خالصة: الشاشةُ تعرض، والخادمُ يسعّر (`resolveReadLines`).
 */
import { parseLineQuantity } from "@/lib/line-pricing";
import { normalizeItem } from "@/lib/items";
import { formatRiyals, parseRiyals } from "@/lib/money";

export interface ReviewLine {
  description: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  lineDiscount?: string;
  check?: string;
  byHand?: boolean;
  /** ما قُرئ من الورقة، حين كُتب البندُ باسم الصنف المعروف */
  printed?: string;
  /** أوّلُ ظهورٍ له عند هذا المورّد */
  newItem?: boolean;
}

export type LineDoubt = "MATH" | "QTY";

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** بنودُ القراءة كما وصلت — وما ليس بنداً يسقط. */
export function reviewLinesOf(extraction: unknown): ReviewLine[] {
  const lines = (extraction as { lines?: unknown } | null | undefined)?.lines;
  if (!Array.isArray(lines)) return [];
  return lines.filter((l): l is Record<string, unknown> => typeof l === "object" && l !== null).map((l) => ({
    description: text(l.description), quantity: text(l.quantity), unitPrice: text(l.unitPrice), lineTotal: text(l.lineTotal),
    lineDiscount: text(l.lineDiscount), check: text(l.check) || undefined, byHand: l.byHand === true || undefined,
    printed: text(l.printed) || undefined, newItem: l.newItem === true || undefined,
  }));
}

/** ما يُسأل عنه من البنود: حسابٌ لا يستقيم، أو كمّيّةٌ لم تُقرأ — وما كتبه إنسانٌ حُسم. */
export function lineDoubt(l: ReviewLine): LineDoubt | null {
  if (l.byHand) return null;
  if (l.check === "PRINTED") return "MATH";
  return parseLineQuantity(l.quantity) === null ? "QTY" : null;
}

/** ما في الورقة إن خالف الاسمَ المكتوب في كلمة، لا في همزةٍ أو مسافةٍ أو ترتيب. */
export function printedDiffers(l: ReviewLine): string | null {
  const words = (name: string) => normalizeItem(name).split(" ").sort().join("");
  return l.printed && words(l.printed) !== words(l.description) ? l.printed : null;
}

/** سعرُ الوحدة للعرض: ما دُفع ÷ الكمّيّة — `null` إن غاب أحدُهما. */
export function shownUnitMinor(l: ReviewLine): number | null {
  const qty = parseLineQuantity(l.quantity);
  const total = parseRiyals(l.lineTotal);
  return qty === null || total === null ? null : Math.round(total / Number(qty));
}

/** مجموعُ البنود — `null` إن غاب مبلغُ أحدها: المجهولُ ليس صفراً. */
export function reviewLinesTotal(lines: readonly ReviewLine[]): number | null {
  let sum = 0;
  for (const l of lines) {
    const v = parseRiyals(l.lineTotal);
    if (v === null) return null;
    sum += v;
  }
  return lines.length === 0 ? null : sum;
}

export type LineEdit = Pick<ReviewLine, "description" | "quantity" | "lineTotal">;
export type LineEditResult = { ok: true; line: ReviewLine } | { ok: false; field: keyof LineEdit; error: string };

/**
 * تصحيحُ بندٍ بيد. تغيّرُ الاسم وحده لا يمسّ أرقامَه؛ وما كُتبت كمّيّتُه أو مجموعُه (أو كان
 * مشكوكاً فيه فأُقرّ) يصير سعرُه مجموعَه ÷ كمّيّته، ولا يبقى منه سعرٌ مقروء يخالفهما.
 */
export function applyLineEdit(line: ReviewLine, edit: LineEdit): LineEditResult {
  const description = edit.description.trim();
  if (!description) return { ok: false, field: "description", error: "اكتب اسم الصنف كما في الورقة." };
  const quantity = parseLineQuantity(edit.quantity);
  if (quantity === null && edit.quantity.trim() !== "") return { ok: false, field: "quantity", error: "الكمية رقم أكبر من صفر، أو اتركها فارغة إن لم تكن في الورقة." };
  const total = parseRiyals(edit.lineTotal);
  if (total === null) return { ok: false, field: "lineTotal", error: "اكتب مجموع البند كما في الورقة." };

  /* الاسمُ كما هو: يبقى معه ما في الورقة. وما كتبه إنسانٌ لا يُسأل عنه */
  const named = description === line.description ? { printed: line.printed, newItem: line.newItem } : { printed: undefined, newItem: undefined };
  const same = quantity === parseLineQuantity(line.quantity) && total === parseRiyals(line.lineTotal);
  if (same && lineDoubt(line) === null) return { ok: true, line: { ...line, description, ...named } };
  return {
    ok: true,
    line: { description, quantity: quantity ?? "", unitPrice: "", lineTotal: formatRiyals(total), lineDiscount: "", byHand: true, ...named },
  };
}
