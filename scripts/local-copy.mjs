#!/usr/bin/env node
/**
 * نسخةٌ من بياناتك على هذا الجهاز — `npm run local-copy [-- --fresh|--now|--from <مجلّد>] [أمرٌ يجري عليها…]`.
 *   npm run local-copy -- dev [3200]   التطبيقُ كاملاً عليها، بوضع التجربة
 *
 * يستعيد آخرَ نسخةٍ احتياطيّة (`~/TPH-Backups/days/…/db`) في Postgres محلّيّ ويطبّق عليها هجراتِ هذه الشيفرة،
 * ثمّ يُبقيها تعمل ويطبع سلسلتَها — أو يُجري الأمرَ المطلوب عليها ويُغلقها. فكلُّ تجربةٍ تكتب، وكلُّ شاشةٍ تُفحَص،
 * على أرقامٍ حقيقيّة بلا إنتاجٍ ولا شبكة. و`--now` يقرأ الإنتاجَ الآن بدل نسخة الليلة (قراءةٌ خالصة). وكلُّ تشغيلٍ بـ`--fresh` تجربةُ استعادةٍ حقيقيّة: يُقارَن كلُّ جدولٍ ببصمته.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";
import { CACHE, startPostgres } from "./lib/local-postgres.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const NAME = "tph_copy_test";
const readEnv = (file) => (existsSync(file) ? parse(readFileSync(file)) : {});
const argv = process.argv.slice(2);
const take = (flag) => { const i = argv.indexOf(flag); if (i >= 0) argv.splice(i, 1); return i; };
const now = take("--now") >= 0;
const at = take("--from");
const from = at >= 0 ? argv.splice(at, 1)[0] : null;
const fresh = take("--fresh") >= 0 || now || from !== null;
take("--");
const command = argv;
const days = join(process.env.BACKUP_ROOT ?? join(homedir(), "TPH-Backups"), "days");
const day = existsSync(days) ? readdirSync(days).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && existsSync(join(days, d, "db", "manifest.json"))).sort().at(-1) : undefined;
if (!day && !now && !from) { console.error("✕ لا نسخةَ احتياطيّة على هذا الجهاز — شغّل npm run backup:local"); process.exit(1); }

const home = join(CACHE, "copy");
const mark = join(home, "day");
const have = existsSync(mark) ? readFileSync(mark, "utf8") : null;
/* نسخةُ `--now` أحدثُ من نسخة يومها — فلا تُستبدَل إلّا بيومٍ بعدها */
const renew = fresh || !have || have < day;
if (renew) rmSync(home, { recursive: true, force: true });
mkdirSync(home, { recursive: true });
const source = from ?? (now ? join(home, "backup") : join(days, day ?? "", "db"));
if (now) {
  const r = spawnSync("npx", ["tsx", `--env-file=${process.env.TPH_ENV ?? ".env"}`, "scripts/backup.ts", source], { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) { console.error("✕ تعذّرت قراءةُ الإنتاج"); process.exit(1); }
}

const pg = await startPostgres(join(home, "data"));
const url = pg.url(NAME);
const run = (args, quiet) => spawnSync("npx", ["tsx", ...args], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url }, stdio: quiet ? "pipe" : "inherit", encoding: "utf8" });
let code = 0;
try {
  if (renew) {
    await pg.admin.query(`create database ${NAME}`);
    const r = spawnSync("npx", ["tsx", "scripts/restore-verify.ts", source, url], { cwd: ROOT, env: { ...process.env, DATABASE_URL: "" }, stdio: "inherit" });
    if (r.status !== 0) throw new Error("لم تُستعَد النسخة كما أُخذت");
    writeFileSync(mark, now || from ? `${new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)}~` : day);
  }
  const m = run(["scripts/migrate.ts"], true);
  if (m.status !== 0) throw new Error(m.stderr || m.stdout);
  if (command[0] === "dev") {
    const port = command[1] ?? "3200";
    /* المتغيّرُ القائم يغلب ملفّاتِ Next — فلا يبقى طريقٌ إلى قاعدةٍ أخرى */
    const env = { ...readEnv(join(ROOT, ".env")), ...process.env, DATABASE_URL: url, PREVIEW_DATABASE_URL: url, AUTH_BYPASS: "true", AUTH_URL: `http://localhost:${port}` };
    delete env.VERCEL_ENV;
    const child = spawn("npx", ["next", "dev", "-p", port], { cwd: ROOT, env, stdio: "inherit" });
    for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => child.kill(s));
    code = await new Promise((r) => child.once("exit", (c) => r(c ?? 0)));
  } else if (command.length > 0) {
    code = spawnSync(command[0], command.slice(1), { cwd: ROOT, env: { ...process.env, DATABASE_URL: url, PREVIEW_DATABASE_URL: url, TPH_LOCAL_COPY: "1" }, stdio: "inherit" }).status ?? 1;
  } else {
    console.log(`\nنسخةُ ${readFileSync(mark, "utf8")} تعمل:\n${url}\n(أوقفها بـCtrl+C — وما كُتب فيها يبقى حتى --fresh أو نسخةِ يومٍ جديد)\n`);
    await new Promise((r) => { process.once("SIGINT", r); process.once("SIGTERM", r); });
  }
} catch (e) { console.error(`✕ ${e.message}`); code = 1; }
await pg.admin.end().catch(() => undefined);
await pg.stop();
process.exit(code);
