/*
 * ── المرجعُ المصوَّر: كلُّ صفحةٍ في كلّ شكل، بأزرارها وروابطها وحقولها ──
 *
 *   npx next build                          (مرّةً بعد كلّ تغيير)
 *   npm run review:reference                كلُّ الصفحات × الأشكال الستّة × (١٢٨٠ داكن · ٣٩٠ داكن · ١٢٨٠ فاتح)
 *   npm run review:reference -- /bank /     صفحاتٌ بعينها: تُحدَّث وحدها ويبقى سائرُ المرجع
 *
 * طلبه أحمد (٢٣ ديسمبر ٢٠٢٦) كي تبدأ منه أيُّ مراجعةٍ في محادثةٍ أخرى. يخرج إلى `review-reference/` في المجلّد
 * الرئيسيّ: `index.html` للعين، و`PAGES.md` و`pages.json` للقراءة، و`shots/` للصور. **خارجَ Git**: المستودعُ عامّ
 * والصورُ بأرقام المقهى وأسماء الناس. قراءةٌ وحدها، على نسخةٍ محلّيّة (`local-copy.mjs`) — لا يمسّ الإنتاج.
 */
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { freePort } from "./lib/local-postgres.mjs";

const require = createRequire(import.meta.url);
const { Client } = require("pg");
const { chromium } = require("playwright-core");
const sharp = require("sharp");

const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error("يُشغَّل على النسخة المحلّيّة: npm run review:reference");
  process.exit(2);
}
if (!process.env.REVIEW_BASE && !existsSync(".next/BUILD_ID")) {
  console.error("لا بناءَ يُصوَّر. شغّل npx next build أوّلاً.");
  process.exit(2);
}

/** المجلّدُ الرئيسيّ ولو شُغِّل من نسخة عمل: المرجعُ واحدٌ لكلّ المحادثات. */
const main = dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
const OUT = process.env.REVIEW_OUT ?? join(main, "review-reference");
const LOOKS = [["now", "الحالي"], ["a", "أ · الدفتر"], ["b", "ب · المكتب"], ["c", "ج · المجرى"], ["d", "د · المكتب والمجرى"], ["e", "هـ · الجزيرة"]];
const SIZES = [["1280-dark", 1280, 800, "dark"], ["390-dark", 390, 844, "dark"], ["1280-light", 1280, 800, "light"]];
const MAX_H = 5200;

const db = new Client({ connectionString: url });
await db.connect();
const one = async (q) => (await db.query(q)).rows[0]?.v ?? null;
const supplier = await one("select s.slug v from suppliers s join invoices i on i.supplier_id = s.id group by 1 order by count(*) desc limit 1");
const samples = {
  "/purchases/invoices/[id]": await one("select invoice_id v from invoice_lines group by 1 order by count(*) desc limit 1"),
  "/suppliers/[slug]": supplier,
  "/suppliers/[slug]/statement": supplier,
  "/bank/tx/[id]": await one("select id v from bank_transactions where direction = 'DEBIT' order by value_date desc limit 1"),
  "/documents/file/[id]": await one("select id v from documents where status = 'ARCHIVED' order by created_at desc limit 1"),
  "/inventory/counts/[id]": await one("select count_id v from inventory_count_lines group by 1 order by count(*) desc limit 1"),
  "/inventory/items/[id]": await one("select product_id v from supplier_products where product_id is not null group by 1 order by count(*) desc limit 1"),
  "/payroll/employee/[id]": await one("select id v from employees limit 1"),
};
const stockItem = samples["/inventory/items/[id]"];
await db.end();

/** مساراتُ الصفحات من المجلّدات: `(مجموعة)` لا تُكتب، والمعترِضُ والمتوازي ليسا صفحاتٍ تُفتح. */
function routes(dir, path = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) {
      if (e.name.startsWith("@") || e.name.startsWith("(.") || e.name === "api" || e.name === "design") return [];
      return routes(join(dir, e.name), e.name.startsWith("(") ? path : `${path}/${e.name}`);
    }
    return e.name === "page.tsx" ? [{ route: path || "/", file: join(dir, e.name) }] : [];
  });
}
/** اسمُ الصفحة في المرجع: عنوانُها — و«اليوم» عنوانُها تحيّةٌ تتغيّر مع الساعة، والتي تُحوِّل تُسمّى بوجهتها. */
const titleOf = (p) => {
  const now = p.looks.now?.["1280-dark"] ?? {};
  const name = (now.landed ?? p.path) === "/" ? "اليوم" : now.title || p.route;
  return now.landed && now.landed !== p.path ? `${name} (تحويل)` : name;
};
/** غرضُ الصفحة كما كتبه من بناها: التعليقُ الذي فوقها في ملفّها. */
const purpose = (file) => (readFileSync(file, "utf8").match(/\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*export default/)?.[1] ?? "").replace(/\s*\n[\s*]*/g, " ").trim();
const all = routes("src/app").map((r) => ({
  ...r,
  purpose: purpose(r.file),
  path: samples[r.route] ? r.route.replace(/\[\w+\]/, encodeURIComponent(samples[r.route])) : r.route === "/finance/stock/item" && stockItem ? `/finance/stock/item?id=${stockItem}&month=all` : r.route,
}));
const asked = process.argv.slice(2).filter((a) => a.startsWith("/"));
const skipped = all.filter((r) => r.path.includes("["));
const pages = all.filter((r) => !r.path.includes("[") && (asked.length === 0 || asked.includes(r.route)));

let origin = process.env.REVIEW_BASE;
if (!origin) {
  const port = String(await freePort());
  origin = `http://localhost:${port}`;
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", port], {
    env: { ...process.env, AUTH_BYPASS: "true", VERCEL_ENV: "preview", AUTH_URL: origin },
    stdio: "ignore",
    detached: true,
  });
  process.on("exit", () => { try { process.kill(-app.pid, "SIGTERM"); } catch { /* انتهى وحده */ } });
  for (let i = 0; i < 300; i++) {
    try { await fetch(`${origin}/icon.png`); break; } catch { await new Promise((r) => setTimeout(r, 50)); }
  }
}
if (new URL(origin).hostname !== "localhost") throw new Error("المرجعُ يُبنى من الجهاز وحده");

const slug = (route) => (route === "/" ? "home" : route.slice(1).replace(/[/[\]]+/g, "_").replace(/_$/, ""));
const old = existsSync(join(OUT, "pages.json")) ? JSON.parse(readFileSync(join(OUT, "pages.json"), "utf8")) : { pages: [] };
const kept = new Map(old.pages.map((p) => [p.route, p]));
const records = new Map(pages.map((p) => [p.route, { route: p.route, path: p.path, file: p.file, purpose: p.purpose, looks: {} }]));

const inventory = () => {
  const root = document.querySelector("#main") ?? document.body;
  const shown = (e) => e.getClientRects().length > 0;
  const name = (e) => (e.getAttribute("aria-label") ?? e.innerText ?? e.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
  const uniq = (xs) => [...new Map(xs.map((x) => [JSON.stringify(x), x])).values()];
  const label = (e) => e.getAttribute("aria-label") ?? e.labels?.[0]?.innerText?.replace(/\s+/g, " ").trim().slice(0, 60) ?? e.placeholder ?? e.name ?? e.type;
  return {
    title: root.querySelector("h1")?.textContent?.trim() ?? document.title,
    tabs: uniq([...document.querySelectorAll("#main nav a[href], .page-tabs a[href]")].filter(shown).map(name)).slice(0, 12),
    sections: uniq([...root.querySelectorAll("h2")].filter(shown).map((h) => h.textContent.trim())),
    buttons: uniq([...root.querySelectorAll("button, summary, [role=tab]")].filter(shown).map(name)).filter(Boolean),
    links: uniq([...root.querySelectorAll("a[href]")].filter(shown).map((a) => [name(a), decodeURIComponent(a.getAttribute("href"))])).filter((x) => x[0]),
    fields: uniq([...root.querySelectorAll("input:not([type=hidden]), select, textarea")].filter(shown).map((e) => `${label(e)} (${e.tagName === "INPUT" ? e.type : e.tagName.toLowerCase()})`)),
    height: document.documentElement.scrollHeight,
  };
};

mkdirSync(join(OUT, "shots"), { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const jobs = SIZES.flatMap(([size, w, h, scheme]) => LOOKS.map(([look]) => ({ size, w, h, scheme, look })));
let shots = 0;
async function shoot({ size, w, h, scheme, look }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, locale: "ar", reducedMotion: "reduce", isMobile: w < 500, hasTouch: w < 500 });
  if (look !== "now") await ctx.addCookies([{ name: "tph.design", value: look, url: origin }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load")) errors.push(m.text().slice(0, 160)); });
  for (const p of pages) {
    errors.length = 0;
    await page.setViewportSize({ width: w, height: h });
    const file = `shots/${slug(p.route)}__${look}__${size}.webp`;
    const rec = { shot: file };
    try {
      const res = await page.goto(origin + p.path, { waitUntil: "load", timeout: 45_000 });
      rec.status = res?.status() ?? 0;
      await page.waitForFunction(() => !document.querySelector("#main[aria-busy=true], #main [data-page-skeleton]"), undefined, { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(350);
      Object.assign(rec, await page.evaluate(inventory));
      rec.landed = new URL(page.url()).pathname + new URL(page.url()).search;
      rec.overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));
      await page.evaluate(() => document.querySelector("[data-design-switcher]")?.remove());
      await page.setViewportSize({ width: w, height: Math.min(MAX_H, Math.max(h, rec.height)) });
      await page.waitForTimeout(200);
      await sharp(await page.screenshot()).webp({ quality: 72 }).toFile(join(OUT, file));
    } catch (e) {
      errors.push(e.message.split("\n")[0]);
    }
    rec.errors = [...new Set(errors)];
    ((records.get(p.route).looks[look] ??= {}))[size] = rec;
    if (++shots % 100 === 0) console.log(`  ${shots} من ${jobs.length * pages.length}`);
  }
  await ctx.close();
}
let next = 0;
await Promise.all(Array.from({ length: 6 }, async () => { while (next < jobs.length) await shoot(jobs[next++]); }));
await browser.close();

for (const r of records.values()) kept.set(r.route, r);
const list = all.map((r) => kept.get(r.route)).filter(Boolean);
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const made = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
const data = { made, commit, looks: LOOKS, sizes: SIZES.map(([id]) => id), skipped: skipped.map((s) => s.route), pages: list };
writeFileSync(join(OUT, "pages.json"), JSON.stringify(data, null, 1));

/* ── PAGES.md: لكلّ صفحةٍ ما فيها، وما نقص في شكلٍ عن الحالي ── */
const flat = (s) => s.replace(/[\d,.%٪−–-]+/g, "#").replace(/#+/g, "#");
const names = Object.fromEntries(LOOKS);
const md = [`# كل صفحة وما فيها`, ``, `أُخذ ${made} بتوقيت الرياض من الكوميت \`${commit}\` على نسخة من بيانات المقهى. الأزرار والروابط من الشكل الحالي بعرض 1280، وتحتها ما اختلف في غيره.`, ``];
for (const p of list) {
  const base = p.looks.now?.["1280-dark"];
  if (!base) continue;
  md.push(`## ${titleOf(p)}`, ``, `- المسار: \`${p.route}\`${base.landed && base.landed !== p.path ? ` ← يفتح \`${decodeURIComponent(base.landed)}\`` : ""}`, `- الملف: \`${p.file}\``, ...(p.purpose ? [`- الغرض: ${p.purpose}`] : []));
  if (base.sections?.length) md.push(`- الأقسام: ${base.sections.join(" · ")}`);
  if (base.buttons?.length) md.push(`- الأزرار (${base.buttons.length}): ${base.buttons.slice(0, 60).join(" · ")}${base.buttons.length > 60 ? " …" : ""}`);
  if (base.fields?.length) md.push(`- الحقول: ${base.fields.slice(0, 40).join(" · ")}`);
  if (base.links?.length) md.push(`- الروابط (${base.links.length}): ${base.links.slice(0, 60).map(([t, h]) => `${t} → \`${h.startsWith("/") || h.startsWith("#") ? h : h.split(/[?#]/)[0]}\``).join(" · ")}${base.links.length > 60 ? " …" : ""}`);
  const diffs = LOOKS.slice(1).flatMap(([look]) => {
    const n = p.looks[look]?.["1280-dark"];
    if (!n?.buttons) return [`${names[look]}: لم تُقرأ`];
    const has = new Set(n.links.map((l) => l[1]));
    const said = new Set([...n.buttons, ...n.links.map((l) => l[0])].map(flat));
    const lost = [...base.links.filter((l) => !has.has(l[1])).map((l) => l[1]), ...base.buttons.filter((b) => !said.has(flat(b)))];
    return lost.length ? [`${names[look]}: ليس ظاهراً أوّلَ ما تُفتح: ${lost.slice(0, 8).join(" ، ")}${lost.length > 8 ? ` و${lost.length - 8} غيرها` : ""}`] : [];
  });
  md.push(diffs.length ? `- الفرق: ${diffs.join(" — ")}` : `- الفرق: لا شيء ناقص في أي شكل`);
  const bad = LOOKS.flatMap(([look]) => SIZES.flatMap(([size]) => { const r = p.looks[look]?.[size]; return r && (r.status >= 400 || r.errors.length || r.overflow > 0) ? [`${names[look]} ${size}: ${[r.status, r.overflow ? `فيض ${r.overflow}` : "", ...r.errors].filter(Boolean).join(" ")}`] : []; }));
  if (bad.length) md.push(`- ملاحظات: ${bad.join(" — ")}`);
  md.push(`- الصور: ${LOOKS.map(([look, n]) => `${n} (${SIZES.map(([size]) => `[${size}](shots/${slug(p.route)}__${look}__${size}.webp)`).join(" ")})`).join(" · ")}`, ``);
}
if (skipped.length) md.push(`## صفحات لا تُفتح بلا رابط خاص`, ``, ...skipped.map((s) => `- \`${s.route}\` · \`${s.file}\``));
writeFileSync(join(OUT, "PAGES.md"), md.join("\n"));

const guide = "docs/reference/five-looks-review.md";
if (existsSync(guide)) copyFileSync(guide, join(OUT, "README.md"));
const flows = existsSync(join(OUT, "flows")) ? readdirSync(join(OUT, "flows")).filter((f) => /\.(webp|png)$/.test(f)).sort() : [];
const seen = JSON.stringify({ ...data, flows, pages: list.map((p) => ({ route: p.route, path: p.path, file: p.file, purpose: p.purpose, slug: slug(p.route), title: titleOf(p), buttons: p.looks.now?.["1280-dark"]?.buttons ?? [], links: p.looks.now?.["1280-dark"]?.links ?? [], fields: p.looks.now?.["1280-dark"]?.fields ?? [], sections: p.looks.now?.["1280-dark"]?.sections ?? [] })) }).replace(/</g, "\\u003c");
writeFileSync(join(OUT, "index.html"), readFileSync("scripts/lib/review-reference.html", "utf8").replace("/*DATA*/null", () => seen));

const broken = list.flatMap((p) => Object.values(p.looks).flatMap((l) => Object.values(l))).filter((r) => r.status >= 400 || r.overflow > 0);
console.log(`${list.length} صفحة · ${shots} صورة · معطوبٌ أو فائض: ${broken.length} → ${OUT}`);
process.exit(0);
