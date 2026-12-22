/**
 * Postgres على هذا الجهاز — بإصدار الإنتاج نفسِه، بلا تثبيتٍ ولا سحابة.
 *
 * يُنزَّل أوّل مرّةٍ إلى `~/.cache/tph-postgres` (لا يدخل `package.json`: النشرُ لا يحتاجه)، ويسمع على
 * الجهاز وحده. يستعمله `test:db:local` بقاعدةٍ تُرمى، و`test-env -- local` بنسخةٍ من آخر نسخةٍ احتياطيّة.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";

/** إصدارُ الإنتاج (Neon 18.7) — يُرفع معه. */
const VERSION = "18.7.0-beta.19";
export const CACHE = join(homedir(), ".cache", "tph-postgres");

function binaries() {
  const home = join(CACHE, VERSION);
  const vendor = join(home, "node_modules", "@embedded-postgres");
  const find = () => (existsSync(vendor) ? readdirSync(vendor).map((d) => join(vendor, d, "native", "bin")).find((d) => existsSync(join(d, "postgres"))) : undefined);
  if (!find()) {
    console.log(`تنزيلُ Postgres ${VERSION} (مرّةً واحدة)…`);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "package.json"), '{"private":true}');
    const r = spawnSync("npm", ["install", `embedded-postgres@${VERSION}`, "--no-audit", "--no-fund", "--loglevel=error"], { cwd: home, stdio: "inherit" });
    if (r.status !== 0) throw new Error("تعذّر تنزيل Postgres");
  }
  const bin = find();
  if (!bin) throw new Error("لا خادمَ Postgres لهذا الجهاز في الحزمة");
  return bin;
}

export const freePort = () => new Promise((done, fail) => {
  const s = createServer();
  s.once("error", fail);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); });
});

/**
 * يبدأ خادماً على مجلّد البيانات (ويؤسّسه إن كان جديداً).
 * بلا أمانِ انقطاع الكهرباء: قاعدةٌ تُعاد من نسختها في ثوانٍ لا تستحقّ ثمنَه.
 */
export async function startPostgres(data) {
  const bin = binaries();
  if (!existsSync(join(data, "PG_VERSION"))) {
    const init = spawnSync(join(bin, "initdb"), ["-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C", "--no-sync"], { encoding: "utf8" });
    if (init.status !== 0) throw new Error(init.stderr || "initdb");
  }
  const port = await freePort();
  const server = spawn(join(bin, "postgres"), ["-D", data, "-p", String(port), "-k", "", "-h", "127.0.0.1", "-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off", "-c", "max_connections=200", "-c", "shared_buffers=256MB"], { stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  server.stderr.on("data", (d) => { log = (log + d).slice(-4000); });
  const url = (name) => `postgresql://postgres@127.0.0.1:${port}/${name}`;
  const stop = async () => {
    if (server.exitCode !== null) return;
    const gone = new Promise((r) => server.once("close", r));
    server.kill("SIGINT");
    await gone;
  };
  for (let i = 0; i < 150; i++) {
    const c = new Client({ connectionString: url("postgres") });
    try {
      await c.connect();
      return { url, stop, admin: c };
    } catch {
      if (server.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  await stop();
  throw new Error(`لم يبدأ الخادم:\n${log}`);
}
