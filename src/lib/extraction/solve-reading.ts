/**
 * من خاناتٍ منسوخة إلى بنودٍ محسومة — الوصلةُ بين جواب النموذج و`line-solver.ts`.
 *
 * يُستدعى مرّتين: حين يصل الجواب (فيُعرف ما لا يستقيم ويُعاد عنه السؤال)، وبعد أن يصحّح
 * رمزُ الفاتورة أو الخصمُ صافيَها (`extractDocument`). والخاناتُ محفوظةٌ في البند، فالحسمُ
 * يُعاد ولا يتراكم.
 */
import { formatRiyals, parseRiyals } from "@/lib/money";
import type { ExtractionResult } from "./schema";
import { cellMinor, solveInvoiceLines, type LineCells } from "./line-solver";

/** «SAR 750.00 .ر.س» ← «750.00». وما يُقرأ مبلغاً أصلاً، أو لا يُقرأ بحال، يبقى كما نُسخ. */
export function tidyMoney(raw: string): string {
  if (raw.trim() === "" || parseRiyals(raw) !== null) return raw;
  const minor = cellMinor(raw);
  return minor === null ? raw : formatRiyals(minor).replace(/,/g, "");
}

/**
 * مبلغُ كشفٍ إلى رقمه: «750.00) ر.س(» و«6,235.00 مدين» — كانا لا يُقرآن فيسقط السطرُ من جمعه.
 *
 * والرصيدُ «دائن» أو بين قوسين **عكسُ الاتّجاه**: لا يُجرَّد من علامته، فيبقى كما طُبع ويُقال
 * «لم يُقرأ» — خيرٌ من دَينٍ علينا وهو لنا.
 */
export function tidyStatement(openingBalance: string, closingBalance: string, statementLines: readonly unknown[]) {
  const balance = (raw: string) => (/دا?[ئء]ن|[()]/.test(raw) ? raw : tidyMoney(raw));
  return {
    openingBalance: balance(openingBalance),
    closingBalance: balance(closingBalance),
    statementLines: statementLines.map((line) => {
      if (typeof line !== "object" || line === null) return line;
      const l = line as Record<string, unknown>;
      const amount = (k: string) => (typeof l[k] === "string" ? { [k]: tidyMoney(l[k] as string) } : {});
      return { ...l, ...amount("debit"), ...amount("credit") };
    }),
  };
}

const CELL_KEYS = ["quantity", "packSize", "unitPrice", "unitPriceWithVat", "lineDiscount", "lineNet", "lineVat", "lineGross"] as const;

/** سطورٌ بخاناتها إلى شكل البند — وما جاء بشكل البند أصلاً (مزوّدٌ آخر، قراءةٌ محفوظة) يمرّ كما هو. */
export function linesFromCells(lines: readonly unknown[]): unknown[] {
  return lines.map((line) => {
    if (typeof line !== "object" || line === null || !("lineNet" in line)) return line;
    const read = line as Record<string, unknown>;
    const text = (k: string) => (typeof read[k] === "string" ? (read[k] as string) : "");
    const cells = Object.fromEntries(CELL_KEYS.map((k) => [k, text(k)]));
    return {
      description: text("description"),
      ...(text("knownItem") ? { knownItem: text("knownItem") } : {}),
      quantity: cells.quantity,
      unitPrice: cells.unitPrice,
      lineTotal: cells.lineNet || cells.lineGross,
      cells,
    };
  });
}

/** يحسم بنودَ القراءة على صافيها القائم. وما لا خاناتَ له لا يُمَسّ. */
export function solveReading(value: ExtractionResult): ExtractionResult {
  if (value.lines.length === 0 || value.lines.some((l) => !l.cells)) return value;
  const cells: LineCells[] = value.lines.map((l) => ({ description: l.description, ...l.cells! }));
  const solved = solveInvoiceLines(cells, {
    subtotalMinor: parseRiyals(value.subtotalAmount),
    discountMinor: parseRiyals(value.discountAmount),
    vatMinor: parseRiyals(value.vatAmount),
    totalMinor: parseRiyals(value.totalAmount),
  });
  return {
    ...value,
    /* ما لا شأنَ للحساب به (الاسمُ المقروء، ورقمُ الصنف) يمرّ كما هو */
    lines: solved.map(({ status, ...line }, i) => ({ ...value.lines[i], ...line, check: status })),
  };
}
