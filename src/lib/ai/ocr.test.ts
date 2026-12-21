import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withDeadline } from "./deadline";
import { cleanOcrText, ocrDocument } from "./ocr";

vi.mock("@/services/ai-usage.service", () => ({
  aiBudgetVerdict: vi.fn(async () => ({ allowed: true })),
  recordAiUsage: vi.fn(async () => undefined),
}));

const { aiBudgetVerdict, recordAiUsage } = await import("@/services/ai-usage.service");
const reply = (body: string, status = 200) => ({ ok: status < 400, status, text: async () => body }) as Response;
const page = (text: string) => `\n\n${JSON.stringify({ pages: [{ index: 0, text }], usage: { input_tokens: 5, output_tokens: 7 } })}`;
const read = () => ocrDocument(Buffer.from("x"), "image/jpeg");

beforeEach(() => vi.stubEnv("DEEPSEEK_API_KEY", "test-key"));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("قارئُ الحروف", () => {
  it("يُسقط علامات المواضع ويُبقي الجدول", () => {
    expect(cleanOcrText(["<｜ref｜>table<｜/ref｜><｜box｜>[[1,2]]<｜/box｜><table><tr><td>2</td></tr></table>\n\n\n<u>المجموع</u>", "  "]))
      .toBe("<table><tr><td>2</td></tr></table>\nالمجموع");
  });

  it("يقرأ الجواب وإن سبقته أسطرٌ فارغة، ويقيّد كلفتَه", async () => {
    const f = vi.fn(async (url: string, init: RequestInit) => (url && init.body ? reply(page("طلب 85803")) : reply("", 400)));
    vi.stubGlobal("fetch", f);
    expect(await read()).toEqual({ ok: true, text: "طلب 85803", pages: 1 });
    expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ task: "OCR", estimatedCostUsd: 0.000225 }));
    /* حقلان لا غير — وما زاد يردّه المزوّد، واسمُ الملفّ عندنا لا يخرج */
    const form = f.mock.calls[0][1].body as FormData;
    expect([...form.keys()].sort()).toEqual(["file", "purpose"]);
    expect((form.get("file") as File).name).toBe("document.jpg");
  });

  it("الخطأُ برمز ٢٠٠ خطأٌ لا قراءةٌ فارغة", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(JSON.stringify({ error: { message: "bad file" } }))));
    expect((await read()).ok).toBe(false);
  });

  it("الضغطُ اللحظيّ يُعاد عليه مرّةً، والرصيدُ النافد لا يُعاد عليه", async () => {
    vi.useFakeTimers();
    const busy = vi.fn().mockResolvedValueOnce(reply("busy", 429)).mockResolvedValueOnce(reply(page("نصّ")));
    vi.stubGlobal("fetch", busy);
    const pending = read();
    await vi.runAllTimersAsync();
    expect((await pending).ok).toBe(true);
    const empty = vi.fn(async () => reply("", 402));
    vi.stubGlobal("fetch", empty);
    const second = read();
    await vi.runAllTimersAsync();
    expect((await second).ok).toBe(false);
    expect(empty).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("لا يرمي حين ينقطع الاتّصال", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    const pending = read();
    await vi.runAllTimersAsync();
    expect((await pending).ok).toBe(false);
    vi.useRealTimers();
  });

  it("ولا يُنادى بعد سقف اليوم، ولا حين لا يبقى من مهلة المسار ما يكفيه", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    vi.mocked(aiBudgetVerdict).mockResolvedValueOnce({ allowed: false, reason: "بلغ السقف" });
    expect(await read()).toEqual({ ok: false, reason: "بلغ السقف" });
    expect((await withDeadline(500, read)).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});
