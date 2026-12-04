import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  APPEARANCE_KEY,
  APPEARANCE_OPTIONS,
  DEFAULT_APPEARANCE,
  appearanceAttributes,
  appearancePrimerScript,
  isDefaultAppearance,
  parseAppearance,
} from "./appearance";

describe("parseAppearance", () => {
  it("لا شيء في التخزين ← الأصل", () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("")).toEqual(DEFAULT_APPEARANCE);
  });

  it("نصٌّ تالف أو مصفوفة ← الأصل بلا رمي", () => {
    expect(parseAppearance("{not json")).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("[1,2]")).toEqual(DEFAULT_APPEARANCE);
  });

  it("قيمةٌ مجهولة تسقط وحدها ويبقى ما سواها", () => {
    const a = parseAppearance(JSON.stringify({ accent: "navy", font: "comic-sans", radius: "sharp", extra: "x" }));
    expect(a).toEqual({ ...DEFAULT_APPEARANCE, accent: "navy", radius: "sharp" });
  });
});

describe("appearanceAttributes", () => {
  it("الأصلُ لا يكتب سمةً واحدة", () => {
    expect(appearanceAttributes(DEFAULT_APPEARANCE)).toEqual({});
    expect(isDefaultAppearance(DEFAULT_APPEARANCE)).toBe(true);
  });

  it("ما خالف الأصلَ وحده يُكتب", () => {
    expect(appearanceAttributes({ ...DEFAULT_APPEARANCE, accent: "burgundy", density: "compact" }))
      .toEqual({ "data-accent": "burgundy", "data-density": "compact" });
  });
});

/* النصُّ الأوّل يعمل قبل React: يُشغَّل هنا على `<html>` مصطنع وتخزينٍ مصطنع. */
function runPrimer(stored: string | null) {
  const attrs: Record<string, string> = {};
  const document = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; } } };
  const localStorage = { getItem: (k: string) => (k === APPEARANCE_KEY ? stored : null) };
  new Function("document", "localStorage", appearancePrimerScript())(document, localStorage);
  return attrs;
}

describe("نصّ ما قبل الرسم", () => {
  it("يكتب الاختيارات الصحيحة سماتٍ", () => {
    expect(runPrimer(JSON.stringify({ accent: "navy", frame: "light", font: "plex" })))
      .toEqual({ "data-accent": "navy", "data-frame": "light", "data-font": "plex" });
  });

  it("لا يكتب قيمةً ليست في القائمة ولا الأصلَ", () => {
    expect(runPrimer(JSON.stringify({ accent: "\"><script>", font: "thmanyah", radius: 3 }))).toEqual({});
  });

  it("تخزينٌ تالف لا يرمي", () => {
    expect(runPrimer("{oops")).toEqual({});
  });
});

/* كلُّ خيارٍ غير الأصل له قاعدةٌ في `appearance.css` — وإلّا كان زرّاً لا يفعل شيئاً. */
describe("كلّ خيار له أثر", () => {
  const css = readFileSync("src/app/appearance.css", "utf8");
  for (const [key, values] of Object.entries(APPEARANCE_OPTIONS)) {
    for (const v of values) {
      if (v === DEFAULT_APPEARANCE[key as keyof typeof DEFAULT_APPEARANCE]) continue;
      it(`data-${key}="${v}"`, () => {
        expect(css).toContain(`[data-${key}="${v}"]`);
      });
    }
  }
});
