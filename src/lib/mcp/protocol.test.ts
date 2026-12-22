import { describe, expect, it, vi } from "vitest";
import { LEGACY_VERSIONS, MODERN_VERSIONS, RPC, decodeHeader, handleMcp, type McpServer } from "./protocol";

const NOW = MODERN_VERSIONS[0];
const server = (call: McpServer["call"] = async () => ({ text: "- الإيراد: 10 ريال", isError: false })): McpServer => ({
  name: "tph-books", title: "دفاتر", version: "1.0.0", instructions: "اقرأ ولا تكتب", call,
  tools: [{ name: "month_pnl", title: "ربح شهر", description: "قائمة دخل", inputSchema: { type: "object", properties: {} } }],
});

const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => [
  { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": NOW } } },
  new Headers({
    "mcp-protocol-version": NOW, "mcp-method": method,
    ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
    ...headers,
  }),
] as const;

const errorOf = (r: Awaited<ReturnType<typeof handleMcp>>) => (r.body as { error: { code: number; data?: unknown } }).error;
const resultOf = (r: Awaited<ReturnType<typeof handleMcp>>) => (r.body as { result: Record<string, unknown> }).result;

describe("العميل الحديث: كل طلب يحمل نسخته، بلا مصافحة", () => {
  it("يكشف الخادم ونسخه وتعليماته", async () => {
    const r = await handleMcp(...modern("server/discover"), server());
    expect(r.status).toBe(200);
    expect(resultOf(r)).toMatchObject({ resultType: "complete", supportedVersions: [NOW], capabilities: { tools: {} }, instructions: "اقرأ ولا تكتب", cacheScope: "private" });
  });

  it("كل أداة معلنة للقراءة وحدها", async () => {
    const { tools } = resultOf(await handleMcp(...modern("tools/list"), server())) as { tools: { annotations: Record<string, unknown> }[] };
    expect(tools).toHaveLength(1);
    expect(tools[0].annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  it("ينفذ الأداة بمعاملاتها ويعيد نصها", async () => {
    const call = vi.fn(async () => ({ text: "نص", isError: false }));
    const r = await handleMcp(...modern("tools/call", { name: "month_pnl", arguments: { month: "2026-11" } }), server(call));
    expect(call).toHaveBeenCalledWith("month_pnl", { month: "2026-11" });
    expect(resultOf(r)).toMatchObject({ content: [{ type: "text", text: "نص" }], isError: false });
  });

  it("ترويسة لا تطابق الجسم تُردّ ولا تُنفذ — من يحرس بالترويسة ومن ينفذ بالجسم لا يختلفان", async () => {
    const call = vi.fn(async () => ({ text: "", isError: false }));
    for (const headers of [{ "mcp-method": "tools/list" }, { "mcp-name": "غيرها" }, { "mcp-protocol-version": "2025-11-25" }] as Record<string, string>[]) {
      const [msg, h] = modern("tools/call", { name: "month_pnl" });
      for (const [k, v] of Object.entries(headers)) h.set(k, k === "mcp-name" ? encodeURIComponent(v) : v);
      const r = await handleMcp(msg, h, server(call));
      expect(r.status).toBe(400);
      expect(errorOf(r).code).toBe(RPC.headerMismatch);
    }
    expect(call).not.toHaveBeenCalled();
  });

  it("نسخة لا نعرفها تُردّ بما نعرفه من نسخ", async () => {
    const msg = { jsonrpc: "2.0", id: 9, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2030-01-01" } } };
    const r = await handleMcp(msg, new Headers({ "mcp-protocol-version": "2030-01-01", "mcp-method": "tools/list" }), server());
    expect(r.status).toBe(400);
    expect(errorOf(r)).toMatchObject({ code: RPC.unsupportedVersion, data: { requested: "2030-01-01", supported: [...MODERN_VERSIONS, ...LEGACY_VERSIONS] } });
  });

  it("طريقة لا نعرفها ٤٠٤", async () => {
    const r = await handleMcp(...modern("resources/list"), server());
    expect(r.status).toBe(404);
    expect(errorOf(r).code).toBe(RPC.methodNotFound);
  });
});

describe("العميل الأقدم: يبدأ بمصافحة", () => {
  it("يُجاب بنسخته إن عرفناها، وبأحدث القديم إن لم نعرفها", async () => {
    const init = (protocolVersion: string) => handleMcp({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion } }, new Headers(), server());
    expect(resultOf(await init("2025-06-18"))).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "tph-books" } });
    expect(resultOf(await init("2024-11-05")).protocolVersion).toBe("2025-11-25");
  });

  it("إشعار «انتهت المصافحة» يُقبل بلا جسم، ثم تُسرد الأدوات", async () => {
    expect(await handleMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, new Headers(), server())).toEqual({ status: 202, body: null });
    const r = await handleMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, new Headers({ "mcp-protocol-version": "2025-11-25" }), server());
    expect(resultOf(r)).not.toHaveProperty("resultType");
    expect((resultOf(r).tools as unknown[]).length).toBe(1);
  });
});

describe("ما لا يُفهم يُقال ولا يُنفذ", () => {
  it.each([[null], [[]], [{ id: 1, method: "ping" }], [{ jsonrpc: "2.0", id: {}, method: "ping" }], [{ jsonrpc: "2.0", id: 1 }]])("%j", async (msg) => {
    const r = await handleMcp(msg, new Headers(), server());
    expect(r.status).toBe(400);
    expect(errorOf(r).code).toBe(RPC.invalidRequest);
  });

  it("أداة ليست في القائمة لا تصل إلى التنفيذ", async () => {
    const call = vi.fn(async () => ({ text: "", isError: false }));
    const r = await handleMcp(...modern("tools/call", { name: "save_plan_item" }), server(call));
    expect(errorOf(r).code).toBe(RPC.invalidParams);
    expect(call).not.toHaveBeenCalled();
  });

  it("ترويسة مرمّزة تُفك قبل مقارنتها", () => {
    expect(decodeHeader("=?base64?2YXYsdit2KjYpw==?=")).toBe("مرحبا");
    expect(decodeHeader("month_pnl")).toBe("month_pnl");
    expect(decodeHeader(null)).toBeNull();
  });
});
