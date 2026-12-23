import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * «كلُّ واجهةٍ تبدأ بـ`guard(route, capability)`، والكتابةُ بصلاحيةٍ غير صلاحية
 * القراءة» — مفحوصةً لكلّ مسار لا بالثقة.
 *
 * لا اختبارَ يستدعي معالجاً (يلزمه جلسةٌ وقاعدة)، فكان مسارٌ جديد ينسى الحارس، أو
 * يحرس كتابةً بـ`bank:view`، يمرّ من كلّ فحص. فتُقرأ شجرةُ كلّ `route.ts`: لكلّ
 * معالجٍ مصدَّر تُجمَع نداءاتُ `guard` فيه وفي الدوالّ المحلّيّة التي يستدعيها.
 */
const API = path.join("src", "app", "api");
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const METHODS = new Set(["GET", "HEAD", ...MUTATING]);

function routes(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) routes(full, out);
    else if (name === "route.ts") out.push(full);
  }
  return out.sort();
}

export interface HandlerGuards {
  method: string;
  /** صلاحيّاتُ نداءات `guard` التي يبلغها المعالج — `null` لما ليس نصّاً حرفيّاً */
  capabilities: (string | null)[];
  /** صلاحيّاتُ نداءات `cronGuard` (سرُّ التشغيل المجدول بدل الجلسة) — مساراتُ `api/cron/` وحدها */
  cronCapabilities: (string | null)[];
}

/** لكلّ معالجٍ مصدَّر: ما يبلغه من نداءات `guard`، مباشرةً أو عبر دوالّ الملفّ. */
export function handlerGuards(source: string, fileName = "route.ts"): HandlerGuards[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

  /* دوالُّ الملفّ بأسمائها: تصريحٌ أو ثابتٌ قيمتُه دالّة */
  const local = new Map<string, ts.Node>();
  const exported = new Map<string, ts.Node>();
  const isExported = (n: ts.Node) =>
    ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      local.set(stmt.name.text, stmt);
      if (isExported(stmt) && METHODS.has(stmt.name.text)) exported.set(stmt.name.text, stmt);
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        local.set(d.name.text, d.initializer);
        if (isExported(stmt) && METHODS.has(d.name.text)) exported.set(d.name.text, d.initializer);
      }
    }
  }

  const reach = (start: ts.Node, guardName: "guard" | "cronGuard"): (string | null)[] => {
    const caps: (string | null)[] = [];
    const seen = new Set<ts.Node>();
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === guardName) {
        const cap = n.arguments[1];
        caps.push(cap && ts.isStringLiteralLike(cap) ? cap.text : null);
      }
      /* اسمُ دالّةٍ محلّيّة — مستدعاةً أو ممرَّرةً (`withDeadline(handle)`، `export const POST = handle`) */
      if (ts.isIdentifier(n)) {
        const target = local.get(n.text);
        if (target && !seen.has(target)) {
          seen.add(target);
          visit(target);
        }
      }
      ts.forEachChild(n, visit);
    };
    seen.add(start);
    visit(start);
    return caps;
  };

  return [...exported.entries()].map(([method, node]) => ({
    method, capabilities: reach(node, "guard"), cronCapabilities: reach(node, "cronGuard"),
  }));
}

/**
 * مساراتٌ بلا `guard` — ولكلٍّ سببُه.
 */
const UNGUARDED: Record<string, string> = {
  "src/app/api/health/route.ts": "فحص الحياة علنيّ عمداً: المجهول يرى «حيّ أو لا» وحده، والتفصيل بـaudit:view داخله",
  "src/app/api/auth/[...nextauth]/route.ts": "باب الدخول نفسه — Auth.js",
  /* رابطُ الباريستا بلا جلسة: الرمزُ إذنُه (`resolveLink`) والعدُّ لكلّ رابط (`consume`)، ولا يملك إلّا وضعَ صورةٍ في الانتظار */
  "src/app/api/capture/scan/check/route.ts": "فحصُ وضوح صورة الباريستا — برمز رابطه لا بجلسة",
  "src/app/api/capture/scan/submit/route.ts": "إرسالُ صورة الباريستا إلى الانتظار — برمز رابطه لا بجلسة",
  /* رابطُ حضور الموظّف بلا جلسة: الرمزُ إذنُه (`resolveCheckinToken`) والعدُّ لكلّ موظّف، ولا يملك إلّا تسجيلَ حضور صاحبه */
  "src/app/api/attend/route.ts": "تسجيلُ حضور الموظّف وانصرافه — برمز رابطه لا بجلسة",
  /* «TPH Team»: الرمزُ نفسُه إذنُه، والعدُّ لكلّ موظّف، ولا يملك إلّا إضافةَ رسالةٍ للإدارة */
  "src/app/api/team/message/route.ts": "رسالةُ الموظّف للإدارة من TPH Team — برمز رابطه لا بجلسة",
  "src/app/api/team/invoices/route.ts": "مستلمُ الفواتير يعلّم «أدخلتها في فودكس» — برمز رابطه وصلاحيّته (invoices_since)",
  "src/app/api/team/purchase-alerts/route.ts": "جوابُ مستلم الفواتير عن تنبيه مشتريات — برمز رابطه وصلاحيّته (invoices_since)، ولا يمسّ الدفاتر",
  "src/app/api/team/invoice-file/route.ts": "صورةُ فاتورة الفريق لمستلم الفواتير — برمز رابطه وصلاحيّته، قراءةٌ لا كتابة",
  "src/app/api/team/push/route.ts": "اشتراكُ جوال الموظّف في تنبيه TPH Team — برمز رابطه",
  "src/app/api/team/push-brief/route.ts": "نصُّ تنبيه TPH Team بلا أسماءٍ ولا مبالغ — برمز رابطه",
  /* ربطُ Claude: مفتاحٌ في الترويسة أنشأه المالك (`resolveConnectorKey`)، والعدُّ لكلّ مفتاح، وأدواتُه كلُّها قراءة */
  "src/app/api/mcp/route.ts": "قراءةُ الدفاتر من Claude — بمفتاح المالك في ترويسة الطلب، ولا أداةَ تكتب",
  "src/app/api/team/said-time/route.ts": "وقتٌ نسي الموظّفُ تسجيلَه من TPH Team — برمز رابطه، ولا يُكتب إلّا لِما نقص من أسبوعه",
  "src/app/api/team/request/route.ts": "طلبُ الموظّف (إجازة · تبديل · تالف · تعديل مرجع) من TPH Team — برمز رابطه، ولا يُنفَّذ إلّا بإقرار",
};

/**
 * كتابةٌ تُحرَس بصلاحيّة قراءة — ولكلٍّ سببُه. ما ليس هنا فيلزمه `:edit` أو ما فوقها.
 */
const WRITE_WITH_VIEW: Record<string, string> = {
  "src/app/api/notifications/route.ts POST": "يكتب حدّ القراءة للمستخدم نفسه وحده — لا مال ولا قرار",
  "src/app/api/push/route.ts POST": "يحفظ اشتراكَ جهاز صاحب الجلسة في إشعار الصباح أو يمحوه — لا مال ولا قرار، وما يُرسَل إليه نصُّ ما يراه بالصلاحية نفسها",
};

/**
 * التشغيلُ المجدول (`src/app/api/cron/`) بلا جلسة: يدخل بسرّ `CRON_SECRET` في `Authorization: Bearer`
 * عبر `cronGuard` — لا بـ`guard` — ثمّ يعمل باسم المالك بصلاحيّةٍ حرفيّة تُسأل بـ`can()`.
 * فلكلّ معالجٍ فيه نداءُ `cronGuard` بصلاحيّةٍ حرفيّة، ولا `guard` (لا جلسةَ تُطلب)، والكتابةُ
 * بغير صلاحيّة قراءة كبقيّة المسارات. وأنّ `cronGuard` يرفض بلا السرّ مفحوصٌ سلوكاً هنا
 * وفي `cron.service.test.ts`.
 */
const CRON_DIR = "src/app/api/cron/";
const CRON_WRITE_WITH_VIEW: Record<string, string> = {
  "src/app/api/cron/daily/route.ts POST": "يقرأ المبالغ ويكتب لقطتها اليوميّة وحدها (`daily_figures`) — لا مال ولا قرار",
  "src/app/api/cron/brief/route.ts POST": "ينادي الأجهزةَ المشتركة ويكتب متى وصلها الإشعار وحده — لا مال ولا قرار",
  "src/app/api/cron/forecast/route.ts POST": "يكتب ما تنبّأ به المحرّكُ الليليّ في جداول `forecast_*` وحدها — صفحةٌ منعزلة لا مالَ فيها ولا قرار",
};

const isReadOnly = (capability: string) => /:view$/.test(capability);
const posix = (file: string) => file.split(path.sep).join("/");

describe("كلّ مسار يبدأ بحارس، والكتابة بغير صلاحية القراءة", () => {
  const files = routes(API);

  it("الحارس يرى المسارات فعلاً", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  for (const file of files) {
    const key = posix(file);
    const handlers = handlerGuards(readFileSync(file, "utf8"), file);

    /* باب الدخول يصدّر معالجَيه تفكيكاً من Auth.js — لا دالّةً تُقرأ هنا */
    if (!(key in UNGUARDED)) {
      it(`${key} يصدّر معالجاً`, () => {
        expect(handlers.length).toBeGreaterThan(0);
      });
    }

    if (key.startsWith(CRON_DIR)) {
      for (const h of handlers) {
        it(`${key} ${h.method} — بسرّ التشغيل المجدول لا بجلسة`, () => {
          expect(h.capabilities, "مسارُ التشغيل المجدول لا يطلب جلسة — guard() لا يعمل بلا كعكة").toEqual([]);
          expect(h.cronCapabilities.length, `${h.method} لا يبلغ نداء cronGuard(request, capability)`).toBeGreaterThan(0);
          expect(h.cronCapabilities, "الصلاحيّة تكتب نصّاً حرفيّاً").not.toContain(null);
          if (!MUTATING.has(h.method)) return;
          const writes = h.cronCapabilities.filter((c): c is string => c !== null && !isReadOnly(c));
          const exemption = `${key} ${h.method}`;
          if (exemption in CRON_WRITE_WITH_VIEW) {
            expect(writes, `${exemption} في CRON_WRITE_WITH_VIEW وله صلاحيّة كتابة — احذفه منها`).toEqual([]);
            return;
          }
          expect(writes.length, `${h.method} يكتب وحارسه صلاحيّة قراءة`).toBeGreaterThan(0);
        });
      }
      continue;
    }

    for (const h of handlers) {
      it(`${key} ${h.method}`, () => {
        if (key in UNGUARDED) {
          expect(h.capabilities, `${key} في UNGUARDED وهو يحمل حارساً — احذفه منها`).toEqual([]);
          return;
        }
        expect(h.cronCapabilities, "cronGuard لمسارات api/cron/ وحدها — السرُّ لا يفتح بابَ شاشة").toEqual([]);
        expect(h.capabilities.length, `${h.method} لا يبلغ نداء guard(route, capability)`).toBeGreaterThan(0);
        expect(h.capabilities, "الصلاحيّة تكتب نصّاً حرفيّاً — لا متغيّراً لا يقرأ هنا").not.toContain(null);

        if (!MUTATING.has(h.method)) return;
        const exemption = `${key} ${h.method}`;
        const writes = h.capabilities.filter((c): c is string => c !== null && !isReadOnly(c));
        if (exemption in WRITE_WITH_VIEW) {
          expect(writes, `${exemption} في WRITE_WITH_VIEW وله صلاحيّة كتابة — احذفه منها`).toEqual([]);
          return;
        }
        expect(
          writes.length,
          `${h.method} يكتب وحارسه صلاحيّة قراءة (${h.capabilities.join("، ")}) — الكتابة لا تحرس بصلاحية قراءة`,
        ).toBeGreaterThan(0);
      });
    }
  }

  it("ولا استثناء لمسار لم يعد موجوداً", () => {
    const known = new Set(files.map(posix));
    for (const k of Object.keys(UNGUARDED)) expect(known, `${k} في UNGUARDED وليس في المستودع`).toContain(k);
    for (const k of Object.keys(WRITE_WITH_VIEW)) expect(known).toContain(k.split(" ")[0]);
    for (const k of Object.keys(CRON_WRITE_WITH_VIEW)) expect(known).toContain(k.split(" ")[0]);
  });

  it("والقارئ يبلغ الحارس عبر دالّة محلّيّة، ويفرّق معالجاً عن آخر", () => {
    const source = `
      import { guard } from "@/services/guard";
      async function handle(request: Request) { const user = await guard("x", "bank:edit"); return user; }
      export async function GET() { await guard("x", "bank:view"); }
      export const POST = (request: Request) => withDeadline(() => handle(request));
      export async function DELETE() { return new Response(null); }
      export async function PATCH() { await guard("x", capabilityFor()); }
    `;
    expect(handlerGuards(source)).toEqual([
      { method: "GET", capabilities: ["bank:view"], cronCapabilities: [] },
      { method: "POST", capabilities: ["bank:edit"], cronCapabilities: [] },
      { method: "DELETE", capabilities: [], cronCapabilities: [] },
      { method: "PATCH", capabilities: [null], cronCapabilities: [] },
    ]);
  });

  it("ويرى cronGuard منفصلاً عن guard", () => {
    const source = `
      export async function POST(request: Request) { const a = await cronGuard(request, "document:upload"); return run(a); }
    `;
    expect(handlerGuards(source)).toEqual([{ method: "POST", capabilities: [], cronCapabilities: ["document:upload"] }]);
  });

  it("ومساراتُ التشغيل المجدول موجودةٌ ويرفض حارسُها بلا السرّ", async () => {
    const files = routes(API).map(posix).filter((f) => f.startsWith(CRON_DIR));
    expect(files.length).toBeGreaterThanOrEqual(3);
    const { cronGuard, CronRefusal } = await import("@/services/cron.service");
    const owner = async () => [{ id: "owner", role: "OWNER" as const }];
    const req = (auth?: string) => new Request("https://x/api/cron/drive", { method: "POST", headers: auth ? { authorization: auth } : {} });
    const status = async (p: Promise<unknown>) => p.then(() => 200, (e: unknown) => (e instanceof CronRefusal ? e.status : 500));
    expect(await status(cronGuard(req(), "document:upload", { secret: "s3cret", loadOwners: owner }))).toBe(401);
    expect(await status(cronGuard(req("Bearer s3cret"), "document:upload", { secret: undefined, loadOwners: owner }))).toBe(503);
    expect(await status(cronGuard(req("Bearer s3cret"), "document:upload", { secret: "s3cret", loadOwners: owner }))).toBe(200);
  });
});

describe("ما يغيّر رقماً ماليّاً يُحرس بصلاحيّة المال", () => {
  it("نوعُ الفاتورة (أو صنفٍ فيها) يُخرجها من تكلفة المبيعات — invoice:edit لا document:upload (دورُ المشتريات يملك الرفع)", () => {
    for (const route of ["invoice-kind", "item-kind"]) {
      const source = readFileSync(path.join(API, route, "route.ts"), "utf8");
      expect(handlerGuards(source).find((h) => h.method === "POST")?.capabilities).toEqual(["invoice:edit"]);
    }
  });
});
