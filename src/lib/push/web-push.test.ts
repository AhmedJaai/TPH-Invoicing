import { describe, expect, it } from "vitest";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { deliverPush, isPushEndpoint, pushBriefText, pushConfig, pushFailureText, pushOutcome, pushReason, pushRequest, PUSH_TOPIC, vapidJwt } from "./web-push";

/* زوجٌ بصيغة `npx web-push generate-vapid-keys`: النقطةُ غيرُ المضغوطة (٦٥ بايتاً) والسرُّ (٣٢) */
function vapidPair() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]);
  return { pub: point.toString("base64url"), priv: jwk.d!, jwk };
}

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";
const NOW = new Date("2026-10-24T02:30:00Z");

describe("pushConfig — خاملٌ حتى يوجد المفتاحان", () => {
  it("بلا مفتاحين أو بأحدهما: لا إشعار", () => {
    const { pub, priv } = vapidPair();
    expect(pushConfig({})).toBeNull();
    expect(pushConfig({ VAPID_PUBLIC_KEY: pub, VAPID_SUBJECT: "mailto:a@b.c" })).toBeNull();
    expect(pushConfig({ VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: "mailto:a@b.c" })).toBeNull();
  });

  it("مفتاحٌ مقطوعٌ أو من زوجٍ آخر يُردّ هنا لا عند أوّل صباح", () => {
    const a = vapidPair();
    const b = vapidPair();
    expect(pushConfig({ VAPID_PUBLIC_KEY: a.pub.slice(0, 40), VAPID_PRIVATE_KEY: a.priv, VAPID_SUBJECT: "mailto:a@b.c" })).toBeNull();
    expect(pushConfig({ VAPID_PUBLIC_KEY: a.pub, VAPID_PRIVATE_KEY: b.priv, VAPID_SUBJECT: "mailto:a@b.c" })).toBeNull();
  });

  it("المرسِلُ من `VAPID_SUBJECT` أو عنوانِ الإنتاج، ولا يُقبل غيرُ mailto/https", () => {
    const { pub, priv } = vapidPair();
    expect(pushConfig({ VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VERCEL_PROJECT_PRODUCTION_URL: "tph.example.com" })?.subject).toBe("https://tph.example.com");
    expect(pushConfig({ VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv })).toBeNull();
    expect(pushConfig({ VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: "ahmed" })).toBeNull();
  });
});

describe("vapidJwt — توقيعٌ يتحقّق منه المزوّد بالمفتاح العامّ", () => {
  it("ES256 على أصل المزوّد، صالحٌ اثنتي عشرة ساعة", () => {
    const { pub, priv, jwk } = vapidPair();
    const config = pushConfig({ VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: "mailto:a@b.c" })!;
    const jwt = vapidJwt(ENDPOINT, config, NOW);
    const [h, c, sig] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: NOW.getTime() / 1000 + 43200, sub: "mailto:a@b.c" });
    const publicKey = createPublicKey({ key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"))).toBe(true);
  });

  it("النداءُ فارغ: لا جسمَ يحمل رقماً، والمفتاحُ العامّ في الترويسة", () => {
    const { pub, priv } = vapidPair();
    const config = pushConfig({ VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: "mailto:a@b.c" })!;
    const init = pushRequest(ENDPOINT, config, NOW);
    const headers = init.headers as Record<string, string>;
    expect(init.body).toBeUndefined();
    expect(headers["Content-Length"]).toBe("0");
    expect(headers.Authorization).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${pub}$`));
    expect(headers.TTL).toBe("43200");
  });
});

describe("الإرسال: السببُ يُحفظ، والصيغةُ المرفوضة تُعاد بأبسطها", () => {
  const setup = () => {
    const { pub, priv } = vapidPair();
    return pushConfig({ VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: "mailto:a@b.c" })!;
  };
  const provider = (...answers: Response[]) => {
    const sent: Record<string, string>[] = [];
    const impl: typeof fetch = async (_url, init) => {
      sent.push(Object.fromEntries(new Headers(init?.headers)));
      return answers.shift() ?? new Response(null, { status: 500 });
    };
    return { impl, sent };
  };
  const refuse = (reason: string) => new Response(JSON.stringify({ reason }), { status: 400 });
  const APPLE = "https://web.push.apple.com/QAbc";

  it("الوسمُ ترميزُ base64url صحيح: بحروفه وبطوله", () => {
    expect(PUSH_TOPIC).toMatch(/^[\w-]{1,32}$/);
    expect(Buffer.from(PUSH_TOPIC, "base64url").toString("base64url")).toBe(PUSH_TOPIC);
  });

  it("رفضُ الصيغة يُعاد مرّةً بلا وسمٍ ولا أولويّة، فيصل", async () => {
    const p = provider(refuse("BadWebPushTopic"), new Response(null, { status: 201 }));
    expect(await deliverPush(p.impl, APPLE, setup(), NOW)).toEqual({ outcome: "sent", error: null });
    expect(p.sent[0].topic).toBe(PUSH_TOPIC);
    expect(Object.keys(p.sent[1]).sort()).toEqual(["authorization", "content-length", "ttl"]);
  });

  it("وإن رُفضت الثانيةُ حُفظ السببُ كما سمّاه المزوّد", async () => {
    const p = provider(refuse("BadTtl"), refuse("BadTtl"));
    expect(await deliverPush(p.impl, APPLE, setup(), NOW)).toEqual({ outcome: "failed", error: "400 BadTtl" });
    expect(p.sent).toHaveLength(2);
  });

  it("المفتاحُ الذي تغيّر لا يُصلحه تكرار: محاولةٌ واحدة، ويُقال «أعد التفعيل»", async () => {
    const p = provider(refuse("VapidPkHashMismatch"));
    const r = await deliverPush(p.impl, APPLE, setup(), NOW);
    expect(r).toEqual({ outcome: "failed", error: "400 VapidPkHashMismatch" });
    expect(p.sent).toHaveLength(1);
    expect(pushFailureText(r.error)).toContain("تغيّر مفتاح الإشعار");
  });

  it("عطلُ المزوّد (٥٠٠) لا يُكرَّر عليه، و٤١٠ انتهاء، وانقطاعُ الشبكة يُقال", async () => {
    const down = provider(new Response("oops", { status: 503 }));
    expect(await deliverPush(down.impl, APPLE, setup(), NOW)).toEqual({ outcome: "failed", error: "503" });
    expect(down.sent).toHaveLength(1);
    expect((await deliverPush(provider(new Response(null, { status: 410 })).impl, APPLE, setup(), NOW)).outcome).toBe("gone");
    const cut: typeof fetch = async () => { throw new Error("fetch failed"); };
    expect(await deliverPush(cut, APPLE, setup(), NOW)).toEqual({ outcome: "failed", error: "fetch failed" });
  });

  it("الانقطاعُ والعطلُ لا يُسمّيان رفضاً، وما حُفظ قبل السبب يُقرأ رفضاً", () => {
    for (const down of ["fetch failed", "503", "connect ECONNREFUSED 17.188.1.4:443", null]) expect(pushFailureText(down)).toContain("لم تستجب");
    for (const refused of ["400 BadTtl", "403", "ردّ مزوّد الإشعار 400"]) expect(pushFailureText(refused)).toContain("رفضت شركة الجوال");
  });

  it("لا يُحفظ من ردّ المزوّد إلّا اسمُ السبب", () => {
    expect(pushReason('{"reason":"BadUrgency"}')).toBe("BadUrgency");
    expect(pushReason('{"reason":"<script>alert(1)</script>"}')).toBeNull();
    expect(pushReason("null")).toBeNull();
    expect(pushReason("not json")).toBeNull();
  });
});

describe("isPushEndpoint — لا يطرق الخادمُ إلّا مزوّدي الإشعار", () => {
  it("المعروفون يُقبلون", () => {
    for (const u of [ENDPOINT, "https://web.push.apple.com/QAbc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"]) {
      expect(isPushEndpoint(u)).toBe(true);
    }
  });
  it("ما سواهم يُردّ: عنوانٌ داخليّ، أو http، أو منفذ، أو مضيفٌ يتنكّر", () => {
    for (const u of ["http://fcm.googleapis.com/x", "https://169.254.169.254/latest", "https://fcm.googleapis.com:8443/x", "https://fcm.googleapis.com.evil.com/x", "https://evilpush.apple.com.attacker.io/", "not a url", "https://user@fcm.googleapis.com/x"]) {
      expect(isPushEndpoint(u)).toBe(false);
    }
  });
});

describe("pushOutcome", () => {
  it("٢٠١ وصل، و٤٠٤/٤١٠ انتهى الاشتراك، وغيرُهما تعذّر", () => {
    expect(pushOutcome(201)).toBe("sent");
    expect(pushOutcome(410)).toBe("gone");
    expect(pushOutcome(404)).toBe("gone");
    expect(pushOutcome(429)).toBe("failed");
    expect(pushOutcome(500)).toBe("failed");
  });
});

describe("pushBriefText — يظهر على شاشة القفل، فلا مبالغ فيه", () => {
  it("يقول ما ينتظر بالجملة التي على «اليوم»", () => {
    expect(pushBriefText({ knowsNothing: false, pending: 0, runReady: false }).body).toBe("لا شيء يحتاج قرارك اليوم.");
    expect(pushBriefText({ knowsNothing: false, pending: 5, runReady: true }).body).toBe("5 بنود بانتظار قرارك. ودفعة المورّدين جاهزة للتحويل.");
    expect(pushBriefText({ knowsNothing: true, pending: 0, runReady: false }).body).toContain("لم يقرأ");
  });
  it("لا رقمَ بالريال", () => {
    expect(pushBriefText({ knowsNothing: false, pending: 12, runReady: true }).body).not.toMatch(/ريال|SAR|\d+\.\d\d/);
  });
});

describe("ملخّصُ حضور الأسبوع في إشعار الأحد", () => {
  it("يعدّ بلا أسماءٍ ولا مبالغ", async () => {
    const { attendanceLine } = await import("./web-push");
    expect(attendanceLine({ late: 3, early: 0, absent: 1 })).toBe("وحضور الأسبوع الماضي: تأخير 3 مرّات، وغياب يوم.");
    expect(attendanceLine({ late: 0, early: 0, absent: 0 })).toBe("وحضور الأسبوع الماضي بلا تأخير ولا غياب.");
  });
});

describe("مبيعات أمس في إحاطة الصباح", () => {
  it("نسبةٌ بلا مبلغ، وما قارب المعتاد يُقال كذلك", async () => {
    const { pushBriefText } = await import("./web-push");
    expect(pushBriefText({ knowsNothing: false, pending: 0, runReady: false, salesVsUsualBp: 1800 }).body).toMatch(/^مبيعات أمس أعلى من معتادها بـ18٪\./);
    expect(pushBriefText({ knowsNothing: false, pending: 0, runReady: false, salesVsUsualBp: -150 }).body).toMatch(/^مبيعات أمس قريبة من معتادها\./);
    expect(pushBriefText({ knowsNothing: false, pending: 0, runReady: false }).body).not.toMatch(/مبيعات/);
  });
});
