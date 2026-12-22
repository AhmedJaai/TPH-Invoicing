import { describe, expect, it } from "vitest";
import { asTeamTab, TEAM_APP_NAME, teamAppPath, teamInvite, teamPushBrief } from "./team-app";

describe("TPH Team", () => {
  it("اسمُ التطبيق على الشاشة", () => {
    expect(TEAM_APP_NAME).toBe("TPH Team");
  });
  it("المسارُ من الرمز — هو بدايةُ التطبيق المثبَّت ونطاقُه", () => {
    expect(teamAppPath("abc_DEF-123")).toBe("/a/abc_DEF-123");
  });
  it("صفحةٌ غير معروفة تعود إلى الحضور", () => {
    expect(asTeamTab("invoices")).toBe("invoices");
    expect(asTeamTab("message")).toBe("requests");
    expect(asTeamTab("board")).toBe("board");
    expect(asTeamTab("payroll")).toBe("attend");
    expect(asTeamTab(undefined)).toBe("attend");
  });
  it("رسالةُ الدعوة تحمل الرابط وطريقةَ التثبيت ولا تطلب دخولاً", () => {
    const text = teamInvite("أنس", "https://x.test/a/tok");
    expect(text).toContain("https://x.test/a/tok");
    expect(text).toContain("إضافة إلى الشاشة الرئيسية");
    expect(text).toContain("لا يحتاج تسجيل دخول");
  });
  it("تنبيهُ المستلم يقول ما هو قائمٌ الآن: فاتورةٌ وصلت للتوّ، أو تنبيهاتُ مشترياتٍ تفتح صفحتها", () => {
    const now = new Date("2026-12-22T07:00:00Z");
    const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
    expect(teamPushBrief("tok", { unentered: 4, newestAt: at(600), alerts: 8 }, now)).toEqual({ title: "TPH Team", body: "تنبيهات مشتريات تنتظرك: 8.", url: "/a/tok?tab=invoices&view=alerts" });
    expect(teamPushBrief("tok", { unentered: 4, newestAt: at(1), alerts: 8 }, now)).toMatchObject({ body: "وصلت فاتورة جديدة. 4 فواتير لم تُدخل في فودكس بعد. وتنبيهات مشتريات تنتظرك: 8.", url: "/a/tok?tab=invoices" });
    expect(teamPushBrief("tok", { unentered: 0, newestAt: null, alerts: 0 }, now).body).toBe("وصلت فاتورة جديدة.");
  });
});
