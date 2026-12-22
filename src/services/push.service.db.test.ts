import { createECDH } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { pushSubscriptions, users } from "@/db/schema";
import { deviceStatus, loadSilentPush, saveSubscription, sendMorningPush, sendTestPush } from "./push.service";

/* حالُ جهازٍ في إشعار الصباح من أوّله: يفشل فيُعدّ بسببه، ثمّ يصل فيُصفَّر، ثمّ ينتهي فيُمحى */
const OWNER = "push-test-owner", ENDPOINT = "https://web.push.apple.com/Qpush-test";
const answer = (status: number, reason?: string): typeof fetch => async () => new Response(status === 201 ? null : JSON.stringify({ reason }), { status });

beforeAll(async () => {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", pair.getPublicKey().toString("base64url"));
  vi.stubEnv("VAPID_PRIVATE_KEY", pair.getPrivateKey().toString("base64url").padStart(43, "A"));
  vi.stubEnv("VAPID_SUBJECT", "mailto:a@b.c");
  await db.insert(users).values({ id: OWNER, name: "مالك تجربة", email: "push-test@example.com", role: "OWNER", isActive: true });
});
afterAll(async () => {
  await db.delete(users).where(eq(users.id, OWNER));
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, OWNER));
  await saveSubscription(OWNER, { endpoint: ENDPOINT, p256dh: "B".repeat(87), auth: "a".repeat(22) }, "iPhone");
});

describe("إشعارُ الصباح: الصمتُ يُعرف", () => {
  it("ثلاثةُ صباحاتٍ بلا وصولٍ تُقال، وأقلُّ منها عطلُ شبكة", async () => {
    for (let i = 0; i < 2; i++) await sendMorningPush(answer(400, "VapidPkHashMismatch"));
    expect(await loadSilentPush()).toBeNull();
    const third = await sendMorningPush(answer(400, "VapidPkHashMismatch"));
    expect(third).toEqual({ enabled: true, sent: 0, gone: 0, failed: 1, reasons: ["400 VapidPkHashMismatch"] });
    expect(await loadSilentPush()).toEqual({ failures: 3, lastSentAt: null, lastError: "400 VapidPkHashMismatch" });
  });

  it("إشعارُ التجربة يصل فيُصفَّر العدّاد ويزول التنبيه", async () => {
    for (let i = 0; i < 3; i++) await sendMorningPush(answer(400, "BadTtl"));
    expect(await sendTestPush(OWNER, ENDPOINT, answer(201))).toEqual({ outcome: "sent", error: null });
    const status = await deviceStatus(OWNER, ENDPOINT);
    expect(status?.failures).toBe(0);
    expect(status?.lastSentAt).toBeInstanceOf(Date);
    expect(await loadSilentPush()).toBeNull();
  });

  it("جهازُ غيره لا يُجرَّب ولا تُعرف حالُه، وما انتهى اشتراكُه يُمحى", async () => {
    expect(await sendTestPush("someone-else", ENDPOINT, answer(201))).toBeNull();
    expect(await deviceStatus("someone-else", ENDPOINT)).toBeNull();
    expect((await sendTestPush(OWNER, ENDPOINT, answer(410)))?.outcome).toBe("gone");
    expect(await deviceStatus(OWNER, ENDPOINT)).toBeNull();
  });
});
