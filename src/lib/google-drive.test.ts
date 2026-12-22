import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleApiError, googleAccessToken, googleDrive, multipartBody, ResponseTooLargeError } from "./google-drive";
import { DriveAuthExpiredError, DriveFileTooLargeError, downloadFile, findOrCreateFolder, getFileMeta, isDriveAuthError, isDriveNotFound, probeFile } from "./drive";

/**
 * عميلُ الدرايف المكتوبُ بدل مكتبة جوجل. قورن بها نداءً نداءً قبل حذفها (٢٢ ديسمبر ٢٠٢٦: عشرةٌ
 * متطابقة، ومنها جسمُ الرفع)، وهذه تحفظ ما تعتمد عليه بقيّةُ النظام: ما يُعاد وما لا يُعاد، وشكلُ الخطأ.
 */
const APP = { clientId: "id", clientSecret: "sec" };
let n = 0;
/** رمزُ تجديدٍ جديد لكلّ اختبار — فلا يرث رمزَ وصولٍ من الذي قبله. */
const drive = () => googleDrive(APP, `refresh-${++n}`);

interface Call { url: URL; method: string; headers: Record<string, string>; body: unknown }
let calls: Call[] = [];
let answers: (() => Response | Error)[] = [];
let tokenAnswers: (() => Response)[] = [];
const json = (body: object, status = 200) => () => new Response(JSON.stringify(body), { status });
const googleError = (status: number, message: string, reason = "x") => json({ error: { code: status, message, errors: [{ reason }] } }, status);
const apiCalls = () => calls.filter((c) => c.url.hostname === "www.googleapis.com");

beforeEach(() => {
  calls = []; answers = []; tokenAnswers = [];
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    calls.push({ url: u, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body });
    if (u.hostname === "oauth2.googleapis.com") return (tokenAnswers.shift() ?? json({ access_token: `AT${calls.length}`, expires_in: 3600 }))();
    const a = (answers.shift() ?? json({}))();
    if (a instanceof Error) throw a;
    return a;
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("ما ليس في العميل لا يقع", () => {
  it("لا حذفَ ولا نقلَ ولا نداءً عامّاً — أسماءُ الأفعال كلُّها هنا", () => {
    const d = drive();
    expect(Object.keys(d)).toEqual(["about", "files"]);
    expect(Object.keys(d.files).sort()).toEqual(["createFolder", "download", "get", "list", "rename", "stream", "upload"]);
  });

  it("ولا في نصّه: لا DELETE ولا تغييرُ مجلّدٍ ولا سلّة", () => {
    const code = readFileSync("src/lib/google-drive.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/DELETE|addParents|removeParents|emptyTrash|trashed:\s*true/);
    expect(code.match(/method: "PATCH"/g)).toHaveLength(1);
  });

  it("والتسميةُ لا تحمل إلّا الاسم", async () => {
    await drive().files.rename("F1", "2026-12-01_مورّد.pdf");
    const [c] = apiCalls();
    expect(c.method).toBe("PATCH");
    expect(c.url.pathname).toBe("/drive/v3/files/F1");
    expect(JSON.parse(c.body as string)).toEqual({ name: "2026-12-01_مورّد.pdf" });
  });
});

describe("الإعادة", () => {
  it("القراءةُ تُعاد عند العطب العابر وانقطاع الشبكة", async () => {
    answers = [googleError(503, "Backend Error"), () => new TypeError("fetch failed"), googleError(403, "slow down", "userRateLimitExceeded"), json({ id: "F1", name: "أ" })];
    await expect(drive().files.get({ fileId: "F1", fields: "id" })).resolves.toEqual({ data: { id: "F1", name: "أ" } });
    expect(apiCalls()).toHaveLength(4);
  });

  it("وتقف بعد أربع محاولاتٍ بالخطأ نفسه", async () => {
    answers = Array.from({ length: 9 }, () => googleError(500, "Backend Error"));
    await expect(drive().files.list({ q: "x", fields: "files(id)" })).rejects.toThrow("Backend Error");
    expect(apiCalls()).toHaveLength(4);
  });

  it("والكتابةُ لا تُعاد أبداً — رفعٌ أُعيد ملفّان", async () => {
    answers = [googleError(503, "Backend Error"), json({ id: "ثانٍ" })];
    await expect(drive().files.upload({ folderId: "p", fileName: "a.pdf", mimeType: "application/pdf", data: Buffer.from("x") })).rejects.toThrow("Backend Error");
    answers = [() => new TypeError("fetch failed"), json({ id: "ثانٍ" })];
    await expect(drive().files.createFolder({ parentId: "p", name: "2026-12", mimeType: "f" })).rejects.toThrow("fetch failed");
    expect(apiCalls()).toHaveLength(2);
  });

  it("وما رُدّ لسببٍ مفهوم لا يُعاد", async () => {
    answers = [googleError(404, "File not found: F1."), json({})];
    const e = await drive().files.get({ fileId: "F1", fields: "id" }).catch((x: unknown) => x);
    expect(isDriveNotFound(e)).toBe(true);
    expect(isDriveAuthError(e)).toBe(false);
    expect(apiCalls()).toHaveLength(1);
  });
});

describe("التفويض", () => {
  it("رمزُ الوصول يُطلب مرّةً لنداءاتٍ كثيرة ومتزامنة", async () => {
    const d = drive();
    await Promise.all([d.files.get({ fileId: "1", fields: "id" }), d.files.get({ fileId: "2", fields: "id" })]);
    await d.files.get({ fileId: "3", fields: "id" });
    expect(calls.filter((c) => c.url.hostname === "oauth2.googleapis.com")).toHaveLength(1);
  });

  it("والمردودُ (٤٠١) يُجدَّد مرّةً ثمّ يُقال", async () => {
    answers = [googleError(401, "Invalid Credentials"), json({ id: "F1" })];
    await expect(drive().files.get({ fileId: "F1", fields: "id" })).resolves.toEqual({ data: { id: "F1" } });
    expect(apiCalls()[0].headers.authorization).not.toBe(apiCalls()[1].headers.authorization);

    answers = [googleError(401, "Invalid Credentials"), googleError(401, "Invalid Credentials"), json({})];
    const e = await drive().files.get({ fileId: "F1", fields: "id" }).catch((x: unknown) => x);
    expect(isDriveAuthError(e)).toBe(true);
  });

  it("المُلغى يصل باسمه، ولا يبقى مُلغىً بعد أن يتجدّد", async () => {
    tokenAnswers = [json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400)];
    const e = await googleAccessToken(APP, "نفسه").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GoogleApiError);
    expect((e as Error).message).toBe("invalid_grant");
    expect(isDriveAuthError(e)).toBe(true);
    await expect(googleAccessToken(APP, "نفسه")).resolves.toMatch(/^AT/);
  });

  it("وفحصُ الصحّة يطلب رمزاً جديداً ولو كان المحفوظُ صالحاً", async () => {
    await googleAccessToken(APP, "فحص");
    tokenAnswers = [json({ error: "invalid_grant" }, 400)];
    await expect(googleAccessToken(APP, "فحص", { fresh: true })).rejects.toThrow("invalid_grant");
  });
});

describe("وما تبنيه بقيّةُ النظام عليه", () => {
  it("جسمُ الرفع يحفظ المحتوى بايتاً بايتاً والاسمَ العربيّ", () => {
    const data = Buffer.from([0, 255, 13, 10, 45, 45, 66]);
    const body = multipartBody({ name: "فاتورة.pdf" }, "application/pdf", data, "B");
    expect(body.includes(Buffer.from('{"name":"فاتورة.pdf"}', "utf8"))).toBe(true);
    const start = body.indexOf("application/pdf\r\n\r\n") + "application/pdf\r\n\r\n".length;
    expect(body.subarray(start, start + data.length).equals(data)).toBe(true);
    expect(body.subarray(start + data.length).toString()).toBe("\r\n--B--");
  });

  it("التنزيلُ يقف عند السقف ولو كذب الحجمُ المعلَن", async () => {
    answers = [() => new Response(new Uint8Array(50))];
    await expect(drive().files.download("F", 20)).rejects.toBeInstanceOf(ResponseTooLargeError);
    answers = [json({ mimeType: "video/mp4", size: String(90 * 1024 * 1024) })];
    await expect(downloadFile(drive(), "F")).rejects.toBeInstanceOf(DriveFileTooLargeError);
    answers = [json({ mimeType: "application/pdf", size: "3" }), () => new Response(new Uint8Array([1, 2, 3]))];
    await expect(downloadFile(drive(), "F")).resolves.toEqual({ data: Buffer.from([1, 2, 3]), mimeType: "application/pdf" });
  });

  it("الغائبُ «غاب»، والعطبُ «لا يُعرف»، والتفويضُ المنتهي يُرمى", async () => {
    answers = [googleError(404, "File not found")];
    await expect(probeFile(drive(), "F")).resolves.toEqual({ state: "gone" });
    answers = [googleError(400, "Bad")];
    await expect(probeFile(drive(), "F")).resolves.toEqual({ state: "unknown" });
    tokenAnswers = [json({ error: "invalid_grant" }, 400)];
    await expect(getFileMeta(drive(), "F")).rejects.toBeInstanceOf(DriveAuthExpiredError);
  });

  it("المجلّدُ القائم لا يُنشأ ثانيةً، واسمُه يُهرَّب في السؤال", async () => {
    answers = [json({ files: [{ id: "قائم" }] })];
    await expect(findOrCreateFolder(drive(), "p", "L'Uva \\ x")).resolves.toBe("قائم");
    expect(apiCalls()).toHaveLength(1);
    expect(apiCalls()[0].url.searchParams.get("q")).toContain("name = 'L\\'Uva \\\\ x'");
    expect(apiCalls()[0].url.searchParams.get("supportsAllDrives")).toBe("true");
  });
});
