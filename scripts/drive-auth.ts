/**
 * يحصل على refresh token لجوجل درايف عبر تدفّق OAuth محلي.
 *
 *   npm run drive:auth            ← صلاحية قراءة فقط (الافتراضي)
 *   npm run drive:auth -- --write ← صلاحية القراءة والكتابة (للمراحل اللاحقة)
 *
 * الافتراضي قراءة فقط عمداً: أدوات الجرد والترحيل لا تحتاج أكثر،
 * ومنع الكتابة تقنياً أأمن من الاعتماد على انضباط الكود.
 */
import http from "node:http";
import path from "node:path";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { DRIVE_SCOPE_FULL, DRIVE_SCOPE_READONLY, googleApp } from "@/lib/drive";
import { exchangeGoogleCode, googleConsentUrl } from "@/lib/google-drive";

const PORT = 53682;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;

async function main() {
  const wantsWrite = process.argv.includes("--write");
  const scope = wantsWrite ? DRIVE_SCOPE_FULL : DRIVE_SCOPE_READONLY;

  const app = googleApp();
  /* الموافقةُ إجباريّةٌ في كلّ مرّة (`prompt=consent`) — بلاها لا يصل refresh token */
  const url = googleConsentUrl(app, REDIRECT, [scope, "openid", "email", "profile"]);

  console.log(`\nالصلاحية المطلوبة: ${wantsWrite ? "قراءة وكتابة" : "قراءة فقط"}`);
  console.log("\nافتح هذا الرابط في المتصفح وسجّل الدخول بحساب جوجل الذي يملك الأرشيف:\n");
  console.log(url);
  console.log(`\nثم أضف إلى ملف .env سطر GOOGLE_DRIVE_REFRESH_TOKEN الذي سيُطبع هنا.\n`);

  const code = await new Promise<string>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const requestUrl = new URL(req.url ?? "/", REDIRECT);
      if (requestUrl.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      const code = requestUrl.searchParams.get("code");
      const error = requestUrl.searchParams.get("error");

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<html dir="rtl"><body style="font-family:system-ui;text-align:center;padding:4rem">
         <h2>${code ? "تم — أغلق هذه الصفحة وارجع إلى الطرفية" : "فشل التفويض"}</h2>
         </body></html>`,
      );
      server.close();
      if (code) resolve(code);
      else reject(new Error(error ?? "لم يصل رمز التفويض"));
    });
    server.listen(PORT);
    setTimeout(() => { server.close(); reject(new Error("انتهت المهلة")); }, 5 * 60_000);
  });

  const tokens = await exchangeGoogleCode(app, code, REDIRECT);
  if (!tokens.refresh_token) {
    console.error("\nلم يصل refresh token. احذف صلاحية التطبيق من حسابك وأعد المحاولة.");
    process.exit(1);
  }

  /*
    يُكتب في `.env` بنفسه — كان يُطبع ليُلصق بيد، فبقي التفويضُ القديمُ المُلغى ثلاثةً وعشرين يوماً
    وسقطت نسخةُ الدرايف الاحتياطيّة. السطرُ القائم يُستبدل، والملفُّ السابق يبقى `.env.before-drive-auth`.
  */
  const line = `GOOGLE_DRIVE_REFRESH_TOKEN="${tokens.refresh_token}"`;
  const envPath = path.join(process.cwd(), ".env");
  const before = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  if (before) copyFileSync(envPath, `${envPath}.before-drive-auth`);
  const next = /^GOOGLE_DRIVE_REFRESH_TOKEN=.*$/m.test(before)
    ? before.replace(/^GOOGLE_DRIVE_REFRESH_TOKEN=.*$/m, line)
    : `${before.replace(/\n?$/, "\n")}${line}\n`;
  writeFileSync(envPath, next, { mode: 0o600 });
  console.log("\n✓ كُتب التفويض الجديد في .env (والسابق محفوظ في .env.before-drive-auth).");
  console.log("  تُستكمل مرآة الدرايف في النسخة الاحتياطيّة في الساعة التالية.");
  console.log(`\nالنطاقات الممنوحة: ${tokens.scope}\n`);
}

main().catch((e) => { console.error("\nخطأ:", e.message); process.exit(1); });
