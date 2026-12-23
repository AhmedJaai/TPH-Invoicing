/*
 * ── المساراتُ الكاملة في كلّ شكل: مطابقةٌ وتراجعُها، وإقفال، وإقرار، ورفضُ مستند، وجرد — والأدوارُ والدخول ──
 *
 *   npx next build
 *   npm run review:flows              الأشكالُ الستّة
 *   npm run review:flows -- e b       أشكالٌ بعينها
 *
 * كلُّ شكلٍ يكتب في نسخته وحده: قاعدةٌ تُنسخ من النسخة المحلّيّة وتُحذف بعده، فيبدأ الجميعُ من بياناتٍ واحدة.
 * والنتيجةُ تُقرأ من القاعدة لا من الشاشة. الصورُ إلى `review-reference/flows/` (خارجَ Git: بأسماءٍ ومبالغ).
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { freePort } from "./lib/local-postgres.mjs";

const require = createRequire(import.meta.url);
const { Client } = require("pg");
const { chromium } = require("playwright-core");
const sharp = require("sharp");

const template = new URL(process.env.DATABASE_URL ?? "postgres://none/none");
if (!["localhost", "127.0.0.1"].includes(template.hostname)) {
  console.error("يُشغَّل على النسخة المحلّيّة: npm run review:flows");
  process.exit(2);
}
if (!existsSync(".next/BUILD_ID")) {
  console.error("لا بناءَ يُجرَّب. شغّل npx next build أوّلاً.");
  process.exit(2);
}
const at = (name) => { const u = new URL(template); u.pathname = `/${name}`; return u.toString(); };
const main = dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
const OUT = join(process.env.REVIEW_OUT ?? join(main, "review-reference"), "flows");
mkdirSync(OUT, { recursive: true });
const NAMES = { now: "الحالي", a: "أ · الدفتر", b: "ب · المكتب", c: "ج · المجرى", d: "د · المكتب والمجرى", e: "هـ · الجزيرة" };
const asked = process.argv.slice(2).filter((v) => v in NAMES);
const looks = asked.length > 0 ? asked : Object.keys(NAMES);

const admin = new Client({ connectionString: at("postgres") });
await admin.connect();
/** نسخُ القاعدة يرفضه اتّصالٌ واحد قائم على الأصل — يُقطع أوّلاً، ويُعاد إن عاد أحد. */
async function clone(name) {
  const from = template.pathname.slice(1);
  await admin.query(`drop database if exists ${name} with (force)`);
  for (let i = 0; ; i++) {
    await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()", [from]);
    try { return await admin.query(`create database ${name} template ${from}`); } catch (e) { if (i > 8) throw e; await new Promise((r) => setTimeout(r, 300)); }
  }
}
const servers = [];
process.on("exit", () => servers.forEach((s) => { try { process.kill(-s.pid, "SIGTERM"); } catch { /* انتهى وحده */ } }));
async function serve(url, extra = {}) {
  const port = String(await freePort());
  const origin = `http://localhost:${port}`;
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", port], {
    env: { ...process.env, DATABASE_URL: url, PREVIEW_DATABASE_URL: url, AUTH_BYPASS: "true", VERCEL_ENV: "preview", AUTH_SECRET: "review-only", AUTH_URL: origin, ...extra },
    stdio: "ignore",
    detached: true,
  });
  servers.push(app);
  for (let i = 0; i < 300; i++) {
    try { await fetch(`${origin}/icon.png`); break; } catch { await new Promise((r) => setTimeout(r, 50)); }
  }
  return { origin, stop: () => { try { process.kill(-app.pid, "SIGTERM"); } catch { /* انتهى وحده */ } } };
}
const browser = await chromium.launch({ channel: "chrome" });
const results = [];
const REASON = "تجربةُ مراجعة";

async function flows(look) {
  const name = `review_${look}`;
  await clone(name);
  const db = new Client({ connectionString: at(name) });
  await db.connect();
  const one = async (q, p = []) => Object.values((await db.query(q, p)).rows[0] ?? { none: null })[0];
  const { origin, stop } = await serve(at(name));

  /* ما يبدأ منه كلُّ مسار: من البيانات لا من رقمٍ مكتوب، فيعمل على نسخة أيّ يوم */
  const open = "to_char(value_date, 'YYYY-MM') not in (select left(month::text, 7) from month_closes where status = 'CLOSED')";
  const tx = await one(`select id from bank_transactions where match_status = 'MATCHED' and matched_payment_id is not null and direction = 'DEBIT' and ${open} order by value_date desc limit 1`);
  const month = await one("select to_char(m, 'YYYY-MM') from generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()) - interval '1 month', interval '1 month') m where to_char(m, 'YYYY-MM') not in (select left(month::text, 7) from month_closes where status = 'CLOSED') order by m desc limit 1");
  const count = await one("select id from inventory_counts where status = 'FINALISED' order by finalised_at desc nulls last limit 1");
  const quarter = await one("select to_char(now() - interval '3 months', 'YYYY-\"Q\"Q')");
  await db.query("set session_replication_role = replica");
  await db.query("delete from vat_filings where period_key = $1", [quarter]);
  const doc = await one("update documents set status = 'NEEDS_REVIEW' where id = (select id from documents where status in ('NEEDS_REVIEW', 'REJECTED') order by created_at desc limit 1) returning id");
  await db.query("set session_replication_role = origin");

  async function flow(key, title, path, want, steps) {
    const row = { look, key, title, path, want, got: null, ok: false, errors: [] };
    results.push(row);
    if (path === null) { row.got = "لا بيانات تصلح لهذا المسار في هذه النسخة"; return; }
    await db.query("delete from rate_limits");
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "ar", colorScheme: "dark" });
    if (look !== "now") await ctx.addCookies([{ name: "tph.design", value: look, url: origin }]);
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    page.on("pageerror", (e) => row.errors.push(e.message.slice(0, 160)));
    page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/api/document-file")) row.errors.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    const ready = async () => { await page.waitForSelector("#main:not([aria-busy])"); await page.waitForTimeout(450); };
    const button = (text) => page.locator("#main button:visible, dialog button:visible, [role=dialog] button:visible").filter({ hasText: text });
    const shot = async (n) => sharp(await page.screenshot()).webp({ quality: 74 }).toFile(join(OUT, `${look}_${key}_${n}.webp`));
    const tick = async () => { for (const c of await page.locator("#main input[type=checkbox]:visible, dialog[open] input[type=checkbox]:visible").all()) await c.check().catch(() => {}); };
    try {
      await page.goto(origin + path);
      await ready();
      await shot("1-قبل");
      row.got = String(await steps({ page, button, shot, tick, ready }));
      row.ok = row.got === want;
    } catch (e) {
      row.got = e.message.split("\n").slice(0, 2).join(" ").slice(0, 200);
      await shot("عطل").catch(() => {});
    }
    await ctx.close();
    console.log(`${row.ok ? "✓" : "✕"} ${NAMES[look]} · ${title}: ${row.got}${row.errors.length ? ` · ${row.errors.join(" ; ")}` : ""}`);
  }

  const status = () => one("select match_status from bank_transactions where id = $1", [tx]);
  await flow("undo-match", "التراجع عن مطابقة", tx && `/bank/tx/${tx}`, "UNMATCHED", async ({ page, button, shot, tick }) => {
    await button("تراجع عن المطابقة").first().click();
    await page.waitForTimeout(400);
    const why = page.locator("dialog[open], [role=dialog]").last().locator("textarea, input[type=text]");
    if (await why.count()) await why.first().fill(REASON);
    await tick();
    await button("فكّ المطابقة").last().click();
    await page.waitForTimeout(1600);
    await shot("2-بعد");
    return status();
  });
  await flow("match", "اعتماد المطابقة من صفحة البنك", tx && "/bank", "MATCHED", async ({ page, button, shot, tick }) => {
    const go = button(/سدّد على حساب|طابق|اعتمد/).first();
    await go.scrollIntoViewIfNeeded();
    await go.click();
    await page.waitForTimeout(700);
    await tick();
    await shot("2-لحظة");
    await page.waitForTimeout(1500);
    await shot("3-بعد");
    return status();
  });
  await flow("close", `إقفال شهر (${month})`, month && `/close?month=${month}`, "CLOSED", async ({ page, button, shot, tick }) => {
    const why = page.locator("#main textarea:visible, #main input[placeholder*='سجل التدقيق']:visible").first();
    if (await why.count()) await why.fill(REASON);
    await button(/^\s*أقفل .+ 20\d\d/).first().click();
    await page.waitForTimeout(400);
    await tick();
    await shot("2-تأكيد");
    await button(/^\s*أقفل .+ 20\d\d/).last().click();
    await page.waitForTimeout(1100);
    await shot("3-لحظة");
    await page.waitForTimeout(1200);
    return one("select status from month_closes where left(month::text, 7) = $1", [month]);
  });
  await flow("vat", `تسجيل إقرار (${quarter})`, `/close/vat?period=${quarter}`, "1", async ({ page, button, shot }) => {
    await button("قدّمته للهيئة").first().click();
    await page.waitForTimeout(500);
    await shot("2-تأكيد");
    await button("سجّل التقديم").last().click();
    await page.waitForTimeout(1100);
    await shot("3-لحظة");
    await page.waitForTimeout(900);
    return one("select count(*) from vat_filings where period_key = $1 and voided_at is null", [quarter]);
  });
  await flow("reject", "رفض مستند", doc && `/documents/file/${doc}`, "REJECTED", async ({ page, button, shot }) => {
    await button("ارفض المستند").first().click();
    await page.waitForTimeout(500);
    const why = page.locator("#main textarea:visible, dialog[open] textarea:visible, #main form input[type=text]:visible");
    if (await why.count()) await why.last().fill(REASON);
    const kind = page.locator("#main input[type=radio]:visible, dialog[open] input[type=radio]:visible");
    if (await kind.count()) await kind.first().check();
    await shot("2-تأكيد");
    await button(/ارفض/).last().click();
    await page.waitForTimeout(2000);
    await shot("3-بعد");
    return one("select status from documents where id = $1", [doc]);
  });
  await flow("count", "إعادة فتح جرد وتعديل عدٍّ فيه", count && `/inventory/counts/${count}`, "DRAFT · حُفظ العدد", async ({ page, button, shot, ready }) => {
    const sum = () => one("select sum(actual_milli)::text from inventory_count_lines where count_id = $1", [count]);
    const before = await sum();
    const why = page.locator("[aria-label='سبب إعادة فتح الجرد']:visible");
    if (!(await why.count())) await page.locator("#main button:visible, #main a:visible").filter({ hasText: /أعد فتح/ }).first().click();
    await why.fill(REASON);
    await button("أعد فتح الجرد").last().click();
    await page.waitForTimeout(2200);
    await page.goto(`${origin}/inventory/counts/${count}`);
    await ready();
    const cells = page.locator("#main input[inputmode=decimal]:visible, #main input[inputmode=numeric]:visible");
    if (!(await cells.count())) { await page.locator("#main button:visible, #main a:visible").filter({ hasText: "كم وجدنا" }).first().click(); await page.waitForTimeout(900); }
    await cells.first().fill("3");
    await cells.first().blur();
    await page.waitForTimeout(700);
    if (await button(/احفظ/).count()) await button(/احفظ/).first().click();
    await page.waitForTimeout(1800);
    await shot("2-بعد");
    return `${await one("select status from inventory_counts where id = $1", [count])} · ${(await sum()) === before ? "لم يُحفظ" : "حُفظ العدد"}`;
  });
  stop();
  await db.end();
  await admin.query(`drop database if exists ${name} with (force)`);
}

let next = 0;
await Promise.all(Array.from({ length: 2 }, async () => { while (next < looks.length) await flows(looks[next++]); }));

/* ── الأدوار: كلُّ دورٍ يُردّ في كلّ شكلٍ عمّا يُردّ عنه في الحاليّ. ومن لا دخولَ له يُحوَّل إلى الدخول ── */
const KEYS = ["/", "/attention", "/finance/sales", "/finance", "/suppliers", "/cash", "/bank", "/payments", "/documents", "/close", "/inventory", "/payroll", "/settings"];
const roles = [];
await clone("review_roles");
const seen = async (origin, look, path) => {
  const res = await fetch(origin + path, { redirect: "manual", headers: look === "now" ? {} : { cookie: `tph.design=${look}` } });
  const text = await res.text();
  return `${res.status} ${(res.headers.get("location") ?? "").replace(origin, "")}${/خارج صلاحيتك|لا يظهر لدورك|ليس من صلاحي/.test(text) ? " ممنوع" : ""}`;
};
for (const [role, extra] of [["PURCHASING", { AUTH_BYPASS_ROLE: "PURCHASING" }], ["ACCOUNTANT", { AUTH_BYPASS_ROLE: "ACCOUNTANT" }], ["بلا دخول", { AUTH_BYPASS: "false" }]]) {
  const { origin, stop } = await serve(at("review_roles"), extra);
  const want = await Promise.all(KEYS.map((p) => seen(origin, "now", p)));
  for (const look of looks) {
    const got = await Promise.all(KEYS.map((p) => seen(origin, look, p)));
    const bad = KEYS.filter((_, i) => got[i] !== want[i] || (role === "بلا دخول" && !got[i].includes("/login")));
    roles.push({ role, look, ok: bad.length === 0, bad });
  }
  console.log(`${roles.filter((r) => r.role === role).every((r) => r.ok) ? "✓" : "✕"} ${role}: ${looks.length} أشكال × ${KEYS.length} صفحة`);
  stop();
}
await admin.query("drop database if exists review_roles with (force)");
await browser.close();
await admin.end();

const titles = [...new Map(results.map((r) => [r.key, r])).values()];
const cell = (key, look) => { const r = results.find((x) => x.key === key && x.look === look); return r ? `${r.ok ? "✓" : "✕"} ${r.got}` : "—"; };
const made = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
writeFileSync(join(OUT, "flows.json"), JSON.stringify({ made, results, roles }, null, 1));
writeFileSync(join(OUT, "..", "FLOWS.md"), [
  "# المسارات الكاملة", "", `شُغّلت ${made} بتوقيت الرياض. كل شكل كتب في نسخته من البيانات، والنتيجة مقروءة من القاعدة.`, "",
  `| المسار | يبدأ من | ${looks.map((l) => NAMES[l]).join(" | ")} |`, `|---|---|${looks.map(() => "---").join("|")}|`,
  ...titles.map((t) => `| ${t.title} | \`${t.path}\` | ${looks.map((l) => cell(t.key, l)).join(" | ")} |`), "",
  "## الأدوار والدخول", "", `الصفحات: ${KEYS.map((k) => `\`${k}\``).join(" ")}`, "",
  ...roles.map((r) => `- ${r.ok ? "✓" : "✕"} ${r.role} في ${NAMES[r.look]}${r.bad.length ? `: يختلف في ${r.bad.join(" ")}` : ""}`), "",
].join("\n"));
const failed = results.filter((r) => !r.ok || r.errors.length > 0).length + roles.filter((r) => !r.ok).length;
console.log(`\n${results.length} مسار · ${roles.length} فحص دور · فشل ${failed} → ${join(OUT, "..", "FLOWS.md")}`);
process.exit(failed > 0 ? 1 : 0);
