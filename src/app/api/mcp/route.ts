/**
 * بابُ Claude إلى الدفاتر — بروتوكول MCP، قراءةٌ فقط (`connector.service.ts`).
 *
 * بلا جلسةٍ ولا كعكة: الإذنُ مفتاحٌ في ترويسة الطلب أنشأه المالك من الإعدادات. وبلا مفتاحٍ قائم لا
 * يُقال شيء — ولا أسماءُ الأدوات. وطلبُ المتصفّح من موقعٍ آخر يردّه `proxy.ts` قبله.
 */
import { NextResponse, after } from "next/server";
import { describeError, logEvent } from "@/lib/log";
import { RPC, handleMcp, rpcError, type McpReply } from "@/lib/mcp/protocol";
import { connectorServer, keyFromHeaders, resolveConnectorKey, touchConnectorKey } from "@/services/connector.service";
import { consume, RateLimitedError } from "@/services/rate-limit.service";
import { recordServerError } from "@/services/server-errors.service";

export const runtime = "nodejs";
export const maxDuration = 60;

/** أطولُ سؤالٍ عندنا سطر — وما زاد ليس سؤالاً. */
const MAX_BODY = 32_768;

const send = (r: McpReply, headers: Record<string, string> = {}) => r.body === null
  ? new NextResponse(null, { status: r.status, headers })
  : NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store", ...headers } });

export async function POST(request: Request) {
  try {
    const key = await resolveConnectorKey(keyFromHeaders(request.headers));
    if (!key) {
      return send(
        rpcError(401, null, RPC.invalidRequest, "المفتاح غير صحيح أو أُلغي. أنشئ مفتاحاً من الإعدادات وضعه في Claude"),
        { "www-authenticate": 'Bearer realm="tph-books"' },
      );
    }
    await consume("connector", key.id);
    const text = await request.text();
    if (text.length > MAX_BODY) return send(rpcError(413, null, RPC.invalidRequest, "الطلب أطول من المقبول"));
    let message: unknown;
    try { message = JSON.parse(text); } catch { return send(rpcError(400, null, RPC.parse, "ليس JSON صحيحاً")); }
    const reply = await handleMcp(message, request.headers, connectorServer(key, new URL(request.url).origin));
    after(() => touchConnectorKey(key).catch((e: unknown) => logEvent("connector-touch", { ...describeError(e) }, "warn")));
    return send(reply);
  } catch (e) {
    if (e instanceof RateLimitedError) {
      return send(rpcError(429, null, RPC.internal, e.message), { "retry-after": String(e.retryAfterSeconds) });
    }
    const ref = crypto.randomUUID().slice(0, 8);
    const facts = describeError(e);
    logEvent("route-error", { route: "mcp", ref, ...facts });
    after(() => recordServerError({ source: "ROUTE", route: "mcp", ref, ...facts }));
    return send(rpcError(500, null, RPC.internal, `تعذّرت القراءة الآن. المرجع ${ref}`));
  }
}
