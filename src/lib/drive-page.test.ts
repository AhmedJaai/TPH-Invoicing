import { describe, expect, it } from "vitest";
import { auditField, driveAnswer, isAuthFailure, renamePreview, staleAfterMs, type DriveAnswerFacts } from "./drive-page";

describe("auditField — مفتاحُ الأثر بلا اعتبارٍ للتشكيل", () => {
  it("«سجّلت» تقرأ «سُجّلت» و«الملفات» تقرأ «الملفّات»", () => {
    const after = { "سُجّلت": 2, "الملفّات": ["a ← b"] };
    expect(auditField(after, "سجّلت")).toBe(2);
    expect(auditField(after, "الملفات")).toEqual(["a ← b"]);
    expect(auditField(after, "عدد")).toBeUndefined();
    expect(auditField(null, "عدد")).toBeUndefined();
    expect(auditField([1], "0")).toBeUndefined();
  });
});

const base = (o: Partial<DriveAnswerFacts> = {}): DriveAnswerFacts => ({
  state: "ok", checkedAt: null, failure: null, scheduled: null, writesAllowed: true, ...o,
});
/* ١٢ ظهراً بالرياض */
const noon = new Date("2026-11-28T09:00:00Z");
const minsAgo = (m: number) => new Date(noon.getTime() - m * 60000);

describe("driveAnswer — لكلّ حالٍ جوابُها وفعلُها", () => {
  it("فحصٌ قريب: كل ما في الدرايف عندنا، والزرُّ ثانويّ", () => {
    const a = driveAnswer(base({ checkedAt: minsAgo(20) }), noon);
    expect(a.tone).toBe("ok");
    expect(a.headline).toBe("كل ما في الدرايف عندنا");
    expect(a.action).toBe("sync");
    expect(a.primary).toBe(false);
  });

  it("فحصٌ قديمٌ نهاراً: تحذيرٌ وفعلُه أساسيّ", () => {
    const a = driveAnswer(base({ checkedAt: minsAgo(5 * 60) }), noon);
    expect(a.tone).toBe("warn");
    expect(a.primary).toBe(true);
  });

  it("تشغيلٌ مجدول تعثّر بعد آخر فحص يُقال بسببه", () => {
    const a = driveAnswer(base({ checkedAt: minsAgo(30), scheduled: { at: minsAgo(5), ok: false, result: "انتهت المهلة." } }), noon);
    expect(a.tone).toBe("warn");
    expect(a.detail).toContain("انتهت المهلة.");
  });

  it("تعثّرُ التفويض يُصلحه الربط، وغيرُه إعادةُ المحاولة", () => {
    const auth = driveAnswer(base({ state: "failing", failure: { at: minsAgo(60), reason: "invalid_grant: انتهى التفويض." } }), noon);
    expect(auth.action).toBe("reconnect");
    const other = driveAnswer(base({ state: "failing", failure: { at: minsAgo(60), reason: "تعذّر سرد مجلد 2026." } }), noon);
    expect(other.action).toBe("sync");
    expect(other.actionLabel).toBe("أعد المحاولة");
  });

  it("غيرُ مربوط: اربط · ولم يُفحص: افحص · والتجربة: بلا فعل", () => {
    expect(driveAnswer(base({ state: "disconnected" }), noon).action).toBe("reconnect");
    expect(driveAnswer(base({ state: "unchecked" }), noon).action).toBe("sync");
    expect(driveAnswer(base({ state: "preview" }), noon).action).toBe("none");
  });

  it("ليلاً لا يُقال «تأخّر» عن فجوة الجدول", () => {
    const night = new Date("2026-11-28T00:00:00Z"); /* ٣ فجراً */
    expect(staleAfterMs(night)).toBeGreaterThan(staleAfterMs(noon));
    expect(isAuthFailure("تعذّر سرد المجلد")).toBe(false);
  });
});

describe("renamePreview — بالحكم الواحد", () => {
  it("المعتمدُ قبل ما ينتظر، والناقصُ قبل ما لا صيغةَ له عمداً", () => {
    const doc = (o: Record<string, unknown>) => ({
      driveFileId: "f", documentId: "d", fileName: "scan.pdf", mimeType: "application/pdf", kind: "TAX_INVOICE",
      slug: "Acme", date: "2026-11-01", totalMinor: 10000, invoiceNumber: "INV-1", pending: false, ...o,
    });
    const p = renamePreview([
      doc({ driveFileId: "f1", documentId: "d1", pending: true }),
      doc({ driveFileId: "f2", documentId: "d2" }),
      doc({ driveFileId: "f3", documentId: "d3", kind: "QUOTATION", date: null }),
      doc({ driveFileId: "f4", documentId: "d4", date: null }),
    ]);
    expect(p.proposals.map((x) => x.documentId)).toEqual(["d2", "d1"]);
    expect(p.summary.archived).toBe(4);
    expect(p.summary.onStandard + p.summary.toRename + p.summary.cannot).toBe(4);
    if (p.cannot.length > 1) expect(p.cannot[0].byDesign).toBe(false);
  });

  it("رقمٌ في الاسم يخالف المسجَّل: «المسجّل صحيح» يُخرجه، وتغيُّرُ الرقم يعيده", () => {
    const doc = (invoiceNumber: string) => ({
      driveFileId: "f1", documentId: "d1", fileName: "2026-11-01_Acme_Invoice_05730_SAR100.00.pdf", mimeType: "application/pdf", kind: "TAX_INVOICE",
      slug: "Acme", date: "2026-11-01", totalMinor: 10000, invoiceNumber, pending: false,
    });
    const [blocked] = renamePreview([doc("88120")]).cannot;
    expect(blocked?.settleKey).toMatch(/^drive-name:f1:/);
    const settled = new Set([blocked.settleKey!]);
    expect(renamePreview([doc("88120")], settled)).toMatchObject({ cannot: [], summary: { cannot: 0, onStandard: 1 } });
    expect(renamePreview([doc("88121")], settled).cannot).toHaveLength(1);
  });
});
