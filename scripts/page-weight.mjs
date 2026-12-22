/*
 * ── وزنُ كلّ صفحة وزمنُها على نسخةٍ من البيانات الحقيقيّة ──
 *
 *   npx next build                                   (مرّةً بعد كلّ تغيير)
 *   npm run measure:pages                            كلُّ الصفحات
 *   npm run measure:pages -- /close/vat /bank        صفحاتٌ بعينها
 *
 * «الإقرار الضريبي» كان يرسل ١١ ميجابايت في كلّ فتحةٍ ولا يُنبّه أحد: الخادمُ سريع، والاختباراتُ خضراء،
 * والجوالُ وحده يدفع. فكلُّ صفحةٍ تُفتح هنا مرّتين وتُقاس، وما جاوز `LIMIT_KB` يُسقط الأمر (رمز ١).
 * قراءةٌ وحدها، على نسخةٍ محلّيّة (`local-copy.mjs`) — لا يمسّ الإنتاج.
 */
import { spawn } from "node:child_process";
import { readdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { freePort } from "./lib/local-postgres.mjs";

/** أكبرُ صفحةٍ اليوم ٧٣٠ كيلوبايت (صفوفُ الربح، مئتا سطر) — وما فوق هذا قائمةٌ تُقسَّم أو تُطوى (`LazyFold`). */
const LIMIT_KB = 900;

if (!process.env.TPH_LOCAL_COPY) {
  console.error("يُشغَّل على النسخة المحلّيّة: npm run measure:pages");
  process.exit(2);
}
if (!existsSync(".next/BUILD_ID")) {
  console.error("لا بناءَ يُقاس. شغّل npx next build أوّلاً.");
  process.exit(2);
}

const { Client } = createRequire(import.meta.url)("pg");
const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const one = async (q) => (await db.query(q)).rows[0]?.v ?? null;
const supplier = await one("select s.slug v from suppliers s join invoices i on i.supplier_id = s.id group by 1 order by count(*) desc limit 1");
const samples = {
  "/purchases/invoices/[id]": await one("select invoice_id v from invoice_lines group by 1 order by count(*) desc limit 1"),
  "/suppliers/[slug]": supplier,
  "/suppliers/[slug]/statement": supplier,
  "/bank/tx/[id]": await one("select id v from bank_transactions where direction = 'DEBIT' order by value_date desc limit 1"),
  "/inventory/counts/[id]": await one("select count_id v from inventory_count_lines group by 1 order by count(*) desc limit 1"),
  "/inventory/items/[id]": await one("select product_id v from supplier_products where product_id is not null group by 1 order by count(*) desc limit 1"),
  "/payroll/employee/[id]": await one("select id v from employees limit 1"),
};
await db.end();

/** مساراتُ الصفحات من المجلّدات: `(مجموعة)` لا تُكتب، والمعترِضُ والمتوازي ليسا صفحاتٍ تُفتح. */
function routes(dir, path = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) {
      if (e.name.startsWith("@") || e.name.startsWith("(.") || e.name === "api") return [];
      return routes(join(dir, e.name), e.name.startsWith("(") ? path : `${path}/${e.name}`);
    }
    return e.name === "page.tsx" ? [path || "/"] : [];
  });
}
const asked = process.argv.slice(2).filter((a) => a.startsWith("/"));
const pages = asked.length > 0 ? asked : routes("src/app")
  .map((p) => (samples[p] ? p.replace(/\[\w+\]/, encodeURIComponent(samples[p])) : p))
  .filter((p) => !p.includes("["));

const port = String(await freePort());
const origin = `http://localhost:${port}`;
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", port], {
  env: { ...process.env, AUTH_BYPASS: "true", VERCEL_ENV: "preview", AUTH_URL: origin },
  stdio: "ignore",
  detached: true,
});
const stop = () => { try { process.kill(-app.pid, "SIGTERM"); } catch { /* انتهى وحده */ } };
process.on("exit", stop);
for (let i = 0; i < 300; i++) {
  try { await fetch(`${origin}/icon.png`); break; } catch { await new Promise((r) => setTimeout(r, 50)); }
}

async function open(path) {
  const t = performance.now();
  const res = await fetch(origin + path, { redirect: "manual" });
  const body = await res.arrayBuffer();
  return { status: res.status, ms: performance.now() - t, kb: body.byteLength / 1024 };
}

const seen = [];
for (const path of pages) {
  const cold = await open(path);
  const warm = await open(path);
  seen.push({ path, cold: cold.ms, ...warm });
}
stop();

seen.sort((a, b) => b.kb - a.kb);
console.log("  KB     أوّل    ثانٍ   حالة  الصفحة");
for (const p of seen) {
  console.log(`${p.kb.toFixed(0).padStart(5)} ${p.cold.toFixed(0).padStart(6)}ms ${p.ms.toFixed(0).padStart(5)}ms   ${p.status}   ${decodeURIComponent(p.path)}${p.kb > LIMIT_KB ? "   ← ثقيلة" : ""}`);
}
const heavy = seen.filter((p) => p.kb > LIMIT_KB);
const broken = seen.filter((p) => p.status >= 400);
console.log(`\n${seen.length} صفحة، مجموعُها ${(seen.reduce((s, p) => s + p.kb, 0) / 1024).toFixed(1)} ميجابايت · فوق ${LIMIT_KB} كيلوبايت: ${heavy.length} · معطوبة: ${broken.length}`);
process.exit(heavy.length + broken.length > 0 ? 1 : 0);
