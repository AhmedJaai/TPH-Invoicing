import { describe, expect, it } from "vitest";
import { auditKind, auditRuns, isAuditKind } from "./audit-kinds";
import { ACTION_LABEL } from "./audit-labels";

describe("أبواب سجلّ التدقيق", () => {
  it("المال قبل المورّدين: رصيد المورّد المخصوم سداد لا تعديل مورّد", () => {
    expect(auditKind("SUPPLIER_CREDIT_APPLIED")).toBe("money");
    expect(auditKind("SUPPLIER_UPDATED")).toBe("suppliers");
  });

  it("التعلّم الآليّ باب وحده — يخفى افتراضاً", () => {
    expect(auditKind("SUPPLIER_ALIAS_LEARNED")).toBe("learned");
    expect(auditKind("BANK_RULE_LEARNED")).toBe("learned");
  });

  it("كلّ فعل مسمّى له باب غير «أخرى» — إلّا إدارة الدخول: المستخدمون ومفاتيحُ ربط Claude", () => {
    const orphans = Object.keys(ACTION_LABEL).filter((a) => auditKind(a) === "other");
    expect(orphans).toEqual(["CONNECTOR_KEY_CREATED", "CONNECTOR_KEY_REVOKED", "USER_ROLE_CHANGED", "USER_ACCESS_CHANGED", "USER_SESSIONS_ENDED", "USER_NAME_SET"]);
  });

  it("يرفض باباً غير معروف في العنوان", () => {
    expect(isAuditKind("money")).toBe(true);
    expect(isAuditKind("__proto__")).toBe(false);
    expect(isAuditKind(undefined)).toBe(false);
  });
});

describe("auditRuns — الدفعةُ سطرٌ واحد", () => {
  const e = (action: string, actorId: string | null = "u1", entityType = "signal") => ({ action, actorId, entityType });
  it("ثلاثةٌ متتالية تُجمع، واثنان لا، وما فصل بينها فعلٌ آخر يبقى في موضعه", () => {
    expect(auditRuns([e("A"), e("A"), e("A"), e("B"), e("A"), e("A")]).map((r) => r.length)).toEqual([3, 1, 1, 1]);
  });
  it("وفاعلان لا يُجمعان في سطر", () => {
    expect(auditRuns([e("A"), e("A"), e("A", null), e("A", null)])).toHaveLength(4);
  });
  it("ولا يضيع قيدٌ ولا يتبدّل ترتيبه", () => {
    const rows = [e("A"), e("A"), e("A"), e("B"), e("B")];
    expect(auditRuns(rows).flat()).toEqual(rows);
  });
});
