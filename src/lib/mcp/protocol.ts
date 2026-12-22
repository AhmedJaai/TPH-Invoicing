/**
 * بروتوكولُ MCP كما يلزم خادماً يقرأ ولا يكتب — خالصٌ من القاعدة ومن Next.
 *
 * النسخةُ الجارية (`2026-07-28`) بلا جلسةٍ ولا مصافحة: كلُّ طلبٍ يحمل نسختَه وترويساتِه. والعملاءُ
 * الأقدم يبدؤون بـ`initialize`، فيُجابون بلغتهم على العنوان نفسه. والجوابُ جسمٌ واحد (JSON) لا
 * بثّ: كلُّ أداةٍ عندنا تجيب في ثوانٍ ولا تُشعِر بتقدّم.
 *
 * وحزمةُ البروتوكول الرسميّة تجرّ معها خادمَي ويب وعشرَ حزم — وما يلزم منها هذا الملفّ. ويُثبت توافقَه
 * عميلاها الرسميّان (القديمُ والجديد) في التحقّق لا قراءتُنا للمواصفة وحدها.
 */

export const MODERN_VERSIONS = ["2026-07-28"] as const;
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_SERVER = "io.modelcontextprotocol/serverInfo";

/** قائمةُ الأدوات تُعاد قراءتُها كلَّ خمس دقائق: نشرٌ جديد قد يزيد أداة. */
const LIST_TTL_MS = 300_000;

export const RPC = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  headerMismatch: -32020,
  unsupportedVersion: -32022,
} as const;

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServer {
  name: string;
  title: string;
  version: string;
  instructions: string;
  tools: readonly McpTool[];
  call: (name: string, args: Record<string, unknown>) => Promise<{ text: string; isError: boolean }>;
}

export interface McpReply {
  status: number;
  /** `null`: إشعارٌ قُبل ولا جسمَ لجوابه (٢٠٢). */
  body: Record<string, unknown> | null;
}

type RpcId = string | number | null;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function rpcError(status: number, id: RpcId, code: number, message: string, data?: Record<string, unknown>): McpReply {
  return { status, body: { jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } } };
}

/** ترويسةٌ بغير ASCII تأتي مرمَّزة: `=?base64?…?=`. */
export function decodeHeader(value: string | null): string | null {
  if (value === null) return null;
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(value);
  return m ? Buffer.from(m[1], "base64").toString("utf8") : value;
}

/** جوابُ رسالةٍ واحدة. والهويّةُ فُحصت قبله: لا يصل إليه إلّا صاحبُ مفتاح. */
export async function handleMcp(message: unknown, headers: Pick<Headers, "get">, server: McpServer): Promise<McpReply> {
  if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(400, null, RPC.invalidRequest, "طلب غير مفهوم: رسالة JSON-RPC واحدة في كل طلب");
  }
  const { method } = message;
  if (!("id" in message)) return { status: 202, body: null };
  const id = message.id;
  if (typeof id !== "string" && typeof id !== "number") return rpcError(400, null, RPC.invalidRequest, "معرّف الطلب نص أو رقم");
  const params = isRecord(message.params) ? message.params : {};
  const meta = isRecord(params._meta) ? params._meta : {};
  const asked = meta[META_VERSION];
  const headerVersion = headers.get("mcp-protocol-version");
  const modern = typeof asked === "string" || MODERN_VERSIONS.some((v) => v === headerVersion);

  if (modern) {
    if (typeof asked !== "string" || headerVersion !== asked) {
      return rpcError(400, id, RPC.headerMismatch, "نسخة البروتوكول في الترويسة لا تطابق نسخة الطلب");
    }
    if (!MODERN_VERSIONS.some((v) => v === asked)) return unsupported(id, asked);
    if (headers.get("mcp-method") !== method) return rpcError(400, id, RPC.headerMismatch, "ترويسة Mcp-Method لا تطابق الطلب");
    if (method === "tools/call" && decodeHeader(headers.get("mcp-name")) !== params.name) {
      return rpcError(400, id, RPC.headerMismatch, "ترويسة Mcp-Name لا تطابق اسم الأداة");
    }
  } else if (headerVersion !== null && !LEGACY_VERSIONS.some((v) => v === headerVersion)) {
    return unsupported(id, headerVersion);
  }

  const serverInfo = { name: server.name, title: server.title, version: server.version };
  const reply = (result: Record<string, unknown>, cacheable = false): McpReply => ({
    status: 200,
    body: {
      jsonrpc: "2.0",
      id,
      result: modern
        ? { resultType: "complete", ...result, ...(cacheable ? { ttlMs: LIST_TTL_MS, cacheScope: "private" } : {}), _meta: { [META_SERVER]: serverInfo } }
        : result,
    },
  });

  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools: server.tools.map(describeTool) }, true);
  if (method === "tools/call") {
    const tool = server.tools.find((t) => t.name === params.name);
    if (!tool) return rpcError(200, id, RPC.invalidParams, `لا أداة باسم ${String(params.name).slice(0, 80)}`);
    if (params.arguments !== undefined && !isRecord(params.arguments)) return rpcError(200, id, RPC.invalidParams, "معاملات الأداة كائن");
    const out = await server.call(tool.name, isRecord(params.arguments) ? params.arguments : {});
    return reply({ content: [{ type: "text", text: out.text }], isError: out.isError });
  }
  if (modern && method === "server/discover") {
    return reply({ supportedVersions: [...MODERN_VERSIONS], capabilities: { tools: {} }, instructions: server.instructions }, true);
  }
  if (!modern && method === "initialize") {
    const wanted = LEGACY_VERSIONS.find((v) => v === params.protocolVersion) ?? LEGACY_VERSIONS[0];
    return reply({ protocolVersion: wanted, capabilities: { tools: {} }, serverInfo, instructions: server.instructions });
  }
  return rpcError(modern ? 404 : 200, id, RPC.methodNotFound, `لا يعرف هذا الخادم ${method.slice(0, 80)}`);
}

function unsupported(id: RpcId, requested: string): McpReply {
  return rpcError(400, id, RPC.unsupportedVersion, "نسخة بروتوكول غير مدعومة", {
    supported: [...MODERN_VERSIONS, ...LEGACY_VERSIONS],
    requested: requested.slice(0, 40),
  });
}

function describeTool(t: McpTool): Record<string, unknown> {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  };
}
