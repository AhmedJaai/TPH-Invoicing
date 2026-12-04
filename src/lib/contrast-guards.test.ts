import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
  التباينُ مضمونٌ في الرموز لا في العين.

  نظامُ التصميم الثاني ألوانٌ لا أبيضُ وأسودُ خالصان — والنصُّ الخافت على
  الأرضيّة الورقيّة أقربُ الأزواج إلى السقوط. فيُقرأ `globals.css` نفسُه،
  ويُحسب تباينُ كلّ زوجٍ يُكتب به نصٌّ في الواجهة، بالفاتح والداكن معاً،
  على حدّ WCAG AA: ٤٫٥ للنصّ، و٣ لحدود الحقول. فمن غيّر رمزاً فأسقط زوجاً
  سقط هذا قبل أن تسقط عينُ صاحب المقهى.
*/
const css = readFileSync("src/app/globals.css", "utf8");

function block(selector: string): string {
  const i = css.indexOf(selector);
  if (i < 0) throw new Error(`لا كتلة ${selector} في globals.css`);
  const open = css.indexOf("{", i);
  let depth = 0;
  for (let k = open; k < css.length; k++) {
    if (css[k] === "{") depth++;
    else if (css[k] === "}" && --depth === 0) return css.slice(open + 1, k);
  }
  throw new Error(`كتلة ${selector} لا تنغلق`);
}

function tokens(body: string): Map<string, string> {
  return new Map([...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const light = tokens(block(":root {"));
const dark = new Map([...light, ...tokens(block(':root[data-theme="dark"]'))]);

/** [النصّ، الخلفيّة، الحدّ الأدنى] — كلُّ زوجٍ يُكتب به نصٌّ أو يُرسم به حدُّ حقل. */
const PAIRS: readonly (readonly [string, string, number])[] = [
  ["ink", "surface", 4.5], ["ink-soft", "surface", 4.5],
  ["muted", "surface", 4.5], ["muted", "raised", 4.5], ["muted", "sunken", 4.5], ["muted", "hover", 4.5],
  ["accent", "raised", 4.5], ["accent", "surface", 4.5], ["accent-ink", "accent", 4.5], ["accent", "accent-soft", 4.5],
  ["ok", "ok-bg", 4.5], ["warn", "warn-bg", 4.5], ["danger", "danger-bg", 4.5], ["info", "info-bg", 4.5],
  ["ok", "raised", 4.5], ["warn", "raised", 4.5], ["danger", "raised", 4.5], ["info", "raised", 4.5],
  ["frame-ink", "frame", 4.5], ["frame-muted", "frame", 4.5], ["frame-accent", "frame", 4.5],
  /* حلقةُ التركيز فوق الإطار — مكوّنُ واجهةٍ لا نصّ: ‎3:1‎ */
  ["frame-ring", "frame", 3],
  ["line-input", "raised", 3],
];

describe("تباين الرموز على حدّ AA", () => {
  for (const [name, set] of [["الفاتح", light], ["الداكن", dark]] as const) {
    for (const [fg, bg, min] of PAIRS) {
      it(`${name}: ${fg} على ${bg} ≥ ${min}`, () => {
        const a = set.get(fg);
        const b = set.get(bg);
        expect(a, `الرمز --${fg} غائب`).toBeDefined();
        expect(b, `الرمز --${bg} غائب`).toBeDefined();
        expect(contrast(a!, b!)).toBeGreaterThanOrEqual(min);
      });
    }
  }
});

/*
  كسرُ الهللات يُبهَّت بشفافيّة (`.nums-frac`) — والشفافيّةُ فوق لونٍ تُنزل تباينَه.
  فيُحسب اللونُ الممزوج فعلاً على كلّ أرضيّةٍ يقع عليها مبلغ، بالوضعين: كان ‎0.55‎
  يعطي ‎3.89:1‎ على الأبيض. والملوَّنُ والخافت لا يُبهَّتان أصلاً (قاعدةٌ ثانية تعيد
  شفافيّتَهما ‎1‎) — فإن حُذفت سقط هذا.
*/
function blend(fg: string, bg: string, alpha: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return "#" + [1, 3, 5].map((i) => Math.round(ch(fg, i) * alpha + ch(bg, i) * (1 - alpha)).toString(16).padStart(2, "0")).join("");
}

describe("كسر الهللات لا ينزل تحت AA", () => {
  const m = /\.nums-frac\s*\{\s*opacity:\s*([\d.]+)/.exec(css);
  const alpha = m ? Number(m[1]) : NaN;

  it("الشفافيّة مقروءة من globals.css", () => {
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThanOrEqual(1);
  });

  for (const [name, set] of [["الفاتح", light], ["الداكن", dark]] as const) {
    for (const bg of ["raised", "surface", "sunken", "hover"]) {
      it(`${name}: كسر الحبر على ${bg} ≥ 4.5`, () => {
        const ink = set.get("ink")!;
        const ground = set.get(bg)!;
        expect(contrast(blend(ink, ground, alpha), ground)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("الملوّن والخافت لا يبهّتان — قاعدة تعيد شفافيّتهما كاملة", () => {
    const rule = /:is\(([^{]*)\)\s*\.nums-frac\s*\{([^}]*)\}/.exec(css);
    expect(rule, "قاعدة الكسر الملوّن غائبة").not.toBeNull();
    for (const cls of [".text-danger", ".text-warn", ".text-ok", ".text-info", ".text-muted", ".text-ink-soft", ".text-accent", ".nums-solid"]) {
      expect(rule![1]).toContain(cls);
    }
    expect(rule![2]).toMatch(/opacity:\s*1\s*;/);
  });
});

/*
  والداكنُ يُكتب مرّتين: لمن يتبع نظامَ جهازه (`prefers-color-scheme`) ولمن
  اختاره بزرّه (`data-theme`). فإن اختلفت الكتلتان رأى صاحبُ الجهاز الداكن
  لوناً غير الذي رآه من ضغط الزرّ — وسقط تباينٌ لا يفحصه أحد.
*/
describe("الداكن واحد بطريقيه", () => {
  it("كتلة نظام الجهاز تطابق كتلة الزرّ رمزاً رمزاً", () => {
    const media = tokens(block(':root:not([data-theme="light"]) {'));
    const button = tokens(block(':root[data-theme="dark"] {'));
    expect(media.size).toBeGreaterThan(10);
    expect(Object.fromEntries(media)).toEqual(Object.fromEntries(button));
  });
});

/*
  ── لوحاتُ «المظهر» (ديسمبر ٢٠٢٦) ──

  كلُّ لونِ علامةٍ وكلُّ أرضيّةٍ يختارها صاحبُ الجهاز تُقاس كما يُقاس الأصل: بالفاتح
  والداكن، وفي كلّ تركيبٍ مع الأرضيّتين — فلا يختار أحدٌ لوناً يُسقط نصّاً. والداكنُ
  بطريقيه (النظام والزرّ) واحدٌ لكلّ لوحة، وكلُّ كتلةٍ تكتب الرموزَ كلَّها التي تكتبها
  أختُها الفاتحة، وإلّا بقي رمزٌ فاتحٌ في الداكن.
*/
const appearanceCss = readFileSync("src/app/appearance.css", "utf8");

function blockIn(src: string, selector: string): string {
  const i = src.indexOf(selector);
  if (i < 0) throw new Error(`لا كتلة ${selector} في appearance.css`);
  const open = src.indexOf("{", i);
  return src.slice(open + 1, src.indexOf("}", open));
}

const ACCENTS = ["espresso", "navy", "burgundy", "graphite"] as const;
const SURFACES = { warm: null, neutral: '[data-surface="neutral"]' } as const;

describe("لوحات المظهر على حدّ AA", () => {
  const withSurface = (base: Map<string, string>, surface: keyof typeof SURFACES, mode: "light" | "dark") => {
    const sel = SURFACES[surface];
    if (!sel) return base;
    const s = mode === "light" ? `:root${sel} {` : `:root${sel}[data-theme="dark"] {`;
    return new Map([...base, ...tokens(blockIn(appearanceCss, s))]);
  };

  for (const accent of [null, ...ACCENTS]) {
    for (const surface of Object.keys(SURFACES) as (keyof typeof SURFACES)[]) {
      for (const mode of ["light", "dark"] as const) {
        const base = withSurface(mode === "light" ? light : dark, surface, mode);
        const set = accent
          ? new Map([...base, ...tokens(blockIn(appearanceCss, mode === "light" ? `:root[data-accent="${accent}"] {` : `:root[data-accent="${accent}"][data-theme="dark"] {`))])
          : base;
        for (const [fg, bg, min] of PAIRS) {
          it(`${accent ?? "olive"} · ${surface} · ${mode}: ${fg} على ${bg} ≥ ${min}`, () => {
            expect(contrast(set.get(fg)!, set.get(bg)!)).toBeGreaterThanOrEqual(min);
          });
        }
      }
    }
  }

  for (const sel of [...ACCENTS.map((a) => `[data-accent="${a}"]`), '[data-surface="neutral"]']) {
    it(`${sel}: الداكن بطريقيه واحد ويكتب كلَّ رموز الفاتح`, () => {
      const lightKeys = [...tokens(blockIn(appearanceCss, `:root${sel} {`)).keys()].sort();
      const media = tokens(blockIn(appearanceCss, `:root${sel}:not([data-theme="light"]) {`));
      const button = tokens(blockIn(appearanceCss, `:root${sel}[data-theme="dark"] {`));
      expect(Object.fromEntries(media)).toEqual(Object.fromEntries(button));
      expect([...media.keys()].sort()).toEqual(lightKeys);
    });
  }
});

/*
  شارةُ العدد في الشريط الجانبيّ (`AreaDot`): نصُّ الإطار على مسحةٍ ٢٠٪ من إبرازه فوق
  الإطار، وفوق الصفّ الحاليّ (`frame-raised`). كانت كريميّاً على مسحته فسقطت إلى ‎3.54:1‎
  في كلّ صفحة ولم يرها اختبارُ الرموز — لأنّ الشفافيّةَ لا تُقاس بالرمز وحده.
*/
describe("شارة العدد في الشريط على حدّ AA", () => {
  const badge = /AreaDot[\s\S]*?bg-frame-accent\/(\d+)[^"]*text-(frame-[a-z]+)/.exec(readFileSync("src/components/nav.tsx", "utf8"));
  const alpha = badge ? Number(badge[1]) / 100 : NaN;
  const fg = badge?.[2] ?? "";

  it("الشارة مقروءة من nav.tsx", () => {
    expect(alpha).toBeGreaterThan(0);
    expect(fg).toMatch(/^frame-/);
  });

  const sets: [string, Map<string, string>][] = [["olive · فاتح", light], ["olive · داكن", dark]];
  for (const accent of ACCENTS) {
    sets.push([`${accent} · فاتح`, new Map([...light, ...tokens(blockIn(appearanceCss, `:root[data-accent="${accent}"] {`))])]);
    sets.push([`${accent} · داكن`, new Map([...dark, ...tokens(blockIn(appearanceCss, `:root[data-accent="${accent}"][data-theme="dark"] {`))])]);
  }
  for (const [name, set] of sets) {
    for (const ground of ["frame", "frame-raised"]) {
      it(`${name}: على ${ground}`, () => {
        const bg = blend(set.get("frame-accent")!, set.get(ground)!, alpha);
        expect(contrast(set.get(fg)!, bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
