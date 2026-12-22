/**
 * لا سرَّ في المستودع — يُفحَص كلُّ ملفٍّ يتتبّعه Git مع كلّ تشغيلٍ للاختبارات.
 *
 * المفتاحُ الذي يدخل Git مرّةً يبقى في تاريخه وإن حُذف من الملفّ: فموضعُ منعه قبل الرفع لا بعده.
 * والأنماطُ لما نستعمله أو جرّبناه: جوجل، وNeon، وDeepSeek، وGitHub، وVercel، ومفاتيحُ ربط Claude.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SECRETS: readonly [string, RegExp][] = [
  ["مفتاح جوجل", /AIza[0-9A-Za-z_-]{35}/],
  ["سرّ تطبيق جوجل", /GOCSPX-[0-9A-Za-z_-]{20,}/],
  ["رمز دخول جوجل", /\b1\/\/0[0-9A-Za-z_-]{30,}/],
  ["مفتاح نموذج", /\bsk-[A-Za-z0-9_-]{20,}/],
  ["كلمة مرور Neon", /\bnpg_[A-Za-z0-9]{8,}/],
  ["رمز GitHub", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/],
  ["رمز Vercel", /\bvc[apikr]_[A-Za-z0-9]{20,}/],
  ["مفتاح ربط Claude", /\btph_[A-Za-z0-9_-]{43}\b/],
  ["رمز JWT", /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/],
  ["مفتاح خاصّ", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
];

/*
  رقمُ الهويّة والإقامة عشرُ خاناتٍ تبدأ بواحدٍ أو اثنين، وآخرُها خانةُ تحقّق (Luhn): فالحقيقيُّ يُعرف
  بحسابه، والمخترَعُ للاختبار يُكتب بخانةٍ خاطئة عمداً (`1000000018`).
*/
const NOT_AN_ID: ReadonlySet<string> = new Set(["1360000119"]); // رقمُ فاتورةٍ في certify-flow
function identity(text: string): string | undefined {
  for (const [n] of text.matchAll(/(?<![\d.\-\w])[12]\d{9}(?![\d\w])/g)) {
    if (NOT_AN_ID.has(n)) continue;
    const sum = [...n].reduce((t, c, i) => {
      const d = i % 2 === 0 ? Number(c) * 2 : Number(c);
      return t + (d > 9 ? d - 9 : d);
    }, 0);
    if (sum % 10 === 0) return n;
  }
  return undefined;
}

const found = (text: string) => SECRETS.filter(([, re]) => re.test(text)).map(([name]) => name);

describe("لا سرّ في ملفّات المستودع", () => {
  it("كلّ ما يتتبّعه Git نظيف", () => {
    const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 32_000_000 }).split("\0")
      .filter((f) => f && !/\.(?:png|jpe?g|webp|ico|woff2?|pdf|onnx|wasm|xlsx|mp4)$/i.test(f));
    expect(files.length).toBeGreaterThan(500);
    const leaks: string[] = [];
    for (const f of files) {
      let text: string;
      /* ملفٌّ حُذف ولم يُسجَّل حذفُه بعد */
      try { text = readFileSync(f, "utf8"); } catch { continue; }
      /* يُقال الملفُّ والنوع — لا السرُّ نفسُه: ناتجُ الاختبار يُقرأ في سجلّ CI */
      for (const name of found(text)) leaks.push(`${f}: ${name}`);
    }
    expect(leaks).toEqual([]);
  });

  it("ولا رقمَ هويّةٍ أو إقامةٍ حقيقيّاً", () => {
    const files = execFileSync("git", ["ls-files", "-z", "src", "scripts", "docs", "drizzle/sql", "forecast"], { encoding: "utf8", maxBuffer: 32_000_000 })
      .split("\0").filter((f) => /\.(?:tsx?|mts|mjs|md|sql|py|csv|html)$/.test(f));
    const leaks: string[] = [];
    for (const f of files) {
      try { if (identity(readFileSync(f, "utf8"))) leaks.push(f); } catch { continue; }
    }
    expect(leaks, "فيها رقمُ هويّةٍ صحيحُ خانة التحقّق — اكتب رقماً مخترَعاً، أو ضع البيانات في .private/").toEqual([]);
    expect(identity(`BEN ID:${"10000000"}16`)).toBe(`${"10000000"}16`);
    expect(identity("BEN ID:1000000018")).toBeUndefined();
  });

  it("والفاحصُ يرى ما وُضع له", () => {
    expect(found(`KEY=${"AIza"}${"x".repeat(35)}`)).toEqual(["مفتاح جوجل"]);
    expect(found(`postgresql://u:${"npg"}_Abc12345xyz@host/db`)).toEqual(["كلمة مرور Neon"]);
    expect(found(`Bearer ${"tph"}_${"a".repeat(43)}`)).toEqual(["مفتاح ربط Claude"]);
    expect(found("postgresql://user:pass@localhost:5432/db")).toEqual([]);
  });
});
