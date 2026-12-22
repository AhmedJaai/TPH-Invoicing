#!/usr/bin/env node
/**
 * اختباراتُ القاعدة على هذا الجهاز — `npm run test:db:local [ملفّات…]`.
 *
 * على فرع Neon كلُّ ذهابٍ إلى القاعدة ١٦٠ مللي ثانية، والملفّاتُ واحداً بعد واحد لأنّها تتشارك قاعدةً
 * واحدة: ثلاثةُ أرباع الساعة، فصار الاختبارُ يُؤجَّل. وهنا لكلّ عاملٍ قاعدتُه — نسخةٌ من قالبٍ أُسِّس مرّةً
 * بالهجرات كلِّها — فتجري معاً في نحو عشرين ثانية. والقاعدةُ في مجلّدٍ مؤقّت يُحذف في الآخر.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { startPostgres } from "./lib/local-postgres.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const t0 = performance.now();
const say = (m) => console.log(`${((performance.now() - t0) / 1000).toFixed(1).padStart(5)}ث  ${m}`);

function dbTests(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? dbTests(p) : e.name.endsWith(".db.test.ts") ? [p] : [];
  });
}

const run = (cmd, args, env) => new Promise((done) => {
  const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { out += d; });
  child.on("close", (code) => done({ code: code ?? 1, out }));
});

const args = process.argv.slice(2);
const home = mkdtempSync(join(tmpdir(), "tph-pg-"));
let pg;

async function main() {
  pg = await startPostgres(join(home, "data"));
  await pg.admin.query("create database tph_template_test");
  const boot = await run("npx", ["tsx", "scripts/bootstrap-schema.ts"], { DATABASE_URL: pg.url("tph_template_test") });
  if (boot.code !== 0) throw new Error(boot.out.slice(-1500));
  say("أُسِّس المخطّط بالهجرات كلِّها");

  const given = args.filter((a) => a.endsWith(".ts"));
  const extra = args.filter((a) => !a.endsWith(".ts"));
  /* الأكبرُ أوّلاً: ملفٌّ طويلٌ في الآخر يُبقي عاملاً وحدَه يعمل */
  const files = (given.length ? given.map((f) => join(ROOT, f)) : dbTests(join(ROOT, "src"))).sort((a, b) => statSync(b).size - statSync(a).size);
  const workers = Math.min(files.length, Math.max(1, Math.min(6, availableParallelism() - 2)));
  for (let i = 0; i < workers; i++) await pg.admin.query(`create database tph_w${i}_test template tph_template_test`);
  await pg.admin.end();

  const queue = [...files];
  const failed = [];
  let tests = 0;
  await Promise.all(Array.from({ length: workers }, async (_, i) => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const name = relative(ROOT, f);
      const r = await run("npx", ["vitest", "run", "--config", "vitest.db.config.mts", name, ...extra], { TEST_DATABASE_URL: pg.url(`tph_w${i}_test`), TEST_DATABASE_NEON_ENDPOINT: "", NO_COLOR: "1", FORCE_COLOR: "0" });
      tests += Number(/Tests\s+.*?(\d+) passed/.exec(r.out)?.[1] ?? 0);
      if (r.code !== 0) { failed.push(name); console.log(`\n✕ ${name}\n${r.out.trim()}\n`); }
    }
  }));
  say(failed.length ? `✕ سقط ${failed.length} من ${files.length}: ${failed.join(" · ")}` : `✓ الملفّات ${files.length} · الاختبارات الناجحة ${tests}`);
  return failed.length ? 1 : 0;
}

let code = 1;
try { code = await main(); } catch (e) { console.error(`✕ ${e.message}`); } finally {
  await pg?.stop();
  rmSync(home, { recursive: true, force: true });
}
process.exit(code);
