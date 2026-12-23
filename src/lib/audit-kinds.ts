/**
 * أبوابُ سجلّ التدقيق — كي يُقرأ «ما الذي تغيّر» بأبوابه لا سطراً سطراً.
 *
 * الفعلُ يُنسب إلى بابه بنمطٍ من اسمه، والنمطُ نفسُه يُرشِّح في القاعدة
 * (`action ~ pattern`) ويُرسم في الشاشة — مصدرٌ واحد. والتعلّمُ الآليّ
 * (أسماءٌ بديلة وقواعد يكتبها النظام بالمئات) بابٌ وحده يُخفى افتراضاً،
 * وإلّا غرق فعلُ الإنسان في سطوره.
 */

export type AuditKind = "money" | "documents" | "bank" | "suppliers" | "inventory" | "payroll" | "tasks" | "learned" | "other";

export const AUDIT_KIND_LABEL: Record<AuditKind, string> = {
  money: "المال والسداد",
  documents: "المستندات",
  bank: "البنك",
  suppliers: "المورّدون",
  inventory: "الجرد",
  payroll: "الموظفون والرواتب",
  tasks: "المهام والتذكيرات",
  learned: "ما تعلّمه النظام",
  other: "أخرى",
};

/** ما يكتبه النظام وحده بالمئات — يُخفى إلّا إذا طُلب. */
export const LEARNED_ACTIONS: readonly string[] = ["SUPPLIER_ALIAS_LEARNED", "BANK_RULE_LEARNED"];

/** أنماطٌ يقرؤها JavaScript وPostgres معاً (POSIX). والترتيبُ مهمّ: الأوّلُ يغلب. */
export const KIND_PATTERN: readonly (readonly [Exclude<AuditKind, "learned" | "other">, string])[] = [
  ["money", "^(PAYMENT_|HAND_PAYMENT_LINKED|INVOICES_MARKED_PAID|INVOICE_PAID_BY_OWNER|OWNER_PAYMENT_SOURCE_SET|MATCH_|SUPPLIER_CREDIT|MONTH_|RECONCILIATION_|EXPENSE|ALERT_RESOLVED|ACCOUNTANT_PACK|ISSUE_WAIVED|VAT_|FINANCE_|CASH_CUSTODY_|PROFIT_DISTRIBUTION_|BUDGET_)"],
  ["documents", "^(DOCUMENT_|FIELD_CORRECTED|INVOICE_FIELDS_CORRECTED|INVOICE_LINE_CORRECTED|INVOICE_FIXED_ASSET_SET|INVOICE_KIND_SET|INVOICE_REPLACED|INVOICE_MERGED|INVOICE_ENTRY_REMOVED|DRIVE_)"],
  ["bank", "^(BANK_|COUNTERPARTY_|STATEMENT_|DELETE_DUPLICATE_TRANSACTION)"],
  ["suppliers", "^(SUPPLIER_|AI_|PRODUCT_|ITEM_KIND_)"],
  ["inventory", "^(SALES_|CATALOG_|POS_|RECIPE_|STOCK_|INVENTORY_|PACK_|WASTE_|FORECAST_)"],
  ["payroll", "^(EMPLOYEE_|PAYROLL_|ATTENDANCE_|TEAM_)"],
  ["tasks", "^(TASK_|EXPERIMENT_)"],
];

export function auditKind(action: string): AuditKind {
  if (LEARNED_ACTIONS.includes(action)) return "learned";
  for (const [kind, pattern] of KIND_PATTERN) if (new RegExp(pattern).test(action)) return kind;
  return "other";
}

export function isAuditKind(v: string | undefined): v is AuditKind {
  /* `in` يقبل «__proto__» من العنوان — والخاصّيّةُ الذاتيّة وحدها باب */
  return v !== undefined && Object.hasOwn(AUDIT_KIND_LABEL, v);
}

/**
 * الفعلُ الواحد يتكرّر دفعةً («أسكتَّ أربعة عشر تنبيهاً» في دقيقة) — فيُقرأ سطراً واحداً بعدده، وتفصيلُه
 * خلفه. تُجمع المتتاليةُ وحدها: ما فصل بينها فعلٌ آخر يبقى في موضعه من التسلسل.
 */
export function auditRuns<T extends { action: string; actorId: string | null; entityType: string }>(rows: readonly T[], min = 3): T[][] {
  const runs: T[][] = [];
  for (const r of rows) {
    const last = runs.at(-1);
    const head = last?.[0];
    if (last && head && head.action === r.action && head.actorId === r.actorId && head.entityType === r.entityType) last.push(r);
    else runs.push([r]);
  }
  return runs.flatMap((run) => (run.length >= min ? [run] : run.map((r) => [r])));
}
