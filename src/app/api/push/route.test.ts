import { beforeEach, describe, expect, it, vi } from "vitest";

/* الاشتراكُ في إشعار الصباح: بالحارس، وبطلبٍ مفحوص، وخاملٌ بلا مفاتيح — الخدمةُ مُحاكاة */
const guardMock = vi.fn();
vi.mock("@/services/guard", () => ({
  guard: (...a: unknown[]) => guardMock(...a),
  respondTo: (e: unknown) =>
    e instanceof Error && e.message === "forbidden" ? Response.json({ error: "x" }, { status: 403 }) : null,
}));
const saveMock = vi.fn();
const removeMock = vi.fn();
const statusMock = vi.fn();
const testMock = vi.fn();
vi.mock("@/services/push.service", async () => {
  class PushUnavailableError extends Error {}
  return {
    PushUnavailableError,
    saveSubscription: (...a: unknown[]) => saveMock(...a),
    removeSubscription: (...a: unknown[]) => removeMock(...a),
    deviceStatus: (...a: unknown[]) => statusMock(...a),
    sendTestPush: (...a: unknown[]) => testMock(...a),
  };
});

import { POST } from "./route";
import { PushUnavailableError } from "@/services/push.service";

const post = (body: unknown) => POST(new Request("http://localhost/api/push", {
  method: "POST",
  headers: { "content-type": "application/json", "user-agent": "iPhone Safari" },
  body: JSON.stringify(body),
}));
const sub = { endpoint: "https://web.push.apple.com/QAbc", keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } };

beforeEach(() => {
  guardMock.mockReset().mockResolvedValue({ id: "u1", role: "OWNER" });
  saveMock.mockReset().mockResolvedValue(undefined);
  removeMock.mockReset().mockResolvedValue(undefined);
  statusMock.mockReset().mockResolvedValue(null);
  testMock.mockReset().mockResolvedValue({ outcome: "sent", error: null });
});

describe("/api/push", () => {
  it("بصلاحية رؤية المبالغ — الإحاطةُ لمن يرى «اليوم»", async () => {
    await post({ action: "subscribe", subscription: sub });
    expect(guardMock).toHaveBeenCalledWith("push", "amounts:view");
  });

  it("من لا يملكها يُردّ ولا يُكتب شيء", async () => {
    guardMock.mockRejectedValue(new Error("forbidden"));
    expect((await post({ action: "subscribe", subscription: sub })).status).toBe(403);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("يحفظ الجهاز باسم صاحب الجلسة لا باسمٍ في الطلب", async () => {
    const res = await post({ action: "subscribe", subscription: sub, userId: "someone-else" });
    expect(res.status).toBe(200);
    expect(saveMock).toHaveBeenCalledWith("u1", { endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth }, "iPhone Safari");
  });

  it("بلا مفاتيح على الخادم: ٤٠٩ بسببه", async () => {
    saveMock.mockRejectedValue(new PushUnavailableError("إشعار الصباح غير مفعّل على الخادم بعد."));
    const res = await post({ action: "subscribe", subscription: sub });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("غير مفعّل");
  });

  it("الإيقافُ يمحو جهازَ صاحبه وحده", async () => {
    await post({ action: "unsubscribe", endpoint: sub.endpoint });
    expect(removeMock).toHaveBeenCalledWith("u1", sub.endpoint);
  });

  it("حالُ الجهاز: ما لا يعرفه الخادمُ يُقال، وما فشل يُقال بسببه", async () => {
    const ask = async () => (await post({ action: "status", endpoint: sub.endpoint })).json();
    expect(await ask()).toEqual({ status: null });
    expect(statusMock).toHaveBeenCalledWith("u1", sub.endpoint);
    statusMock.mockResolvedValue({ lastSentAt: null, failures: 50, lastError: "400 VapidPkHashMismatch" });
    expect((await ask()).status.failure).toContain("أعد التفعيل");
    statusMock.mockResolvedValue({ lastSentAt: new Date("2026-12-22T02:30:00Z"), failures: 0, lastError: null });
    expect(await ask()).toEqual({ status: { lastSentAt: "2026-12-22T02:30:00.000Z", failure: null } });
  });

  it("إشعارُ التجربة: لا يُقال «أُرسل» إلّا حين قبله المزوّد", async () => {
    const test = () => post({ action: "test", endpoint: sub.endpoint });
    expect((await test()).status).toBe(200);
    testMock.mockResolvedValue({ outcome: "failed", error: "400 BadDeviceToken" });
    const failed = await test();
    expect(failed.status).toBe(409);
    expect((await failed.json()).error).toContain("لم يعد صالحاً");
    testMock.mockResolvedValue(null);
    expect((await (await test()).json()).error).toContain("انتهى اشتراك هذا الجهاز");
  });

  it("الطلبُ المشوَّه يُردّ ٤٠٠", async () => {
    expect((await post({ action: "subscribe", subscription: { endpoint: "nope" } })).status).toBe(400);
    expect((await post({ action: "delete-all" })).status).toBe(400);
    expect(saveMock).not.toHaveBeenCalled();
  });
});
