/**
 * ترجمةُ الواجهة إلى الإنجليزية — دالّةٌ نقيّة تأخذ نصّاً عربياً كما رُسم
 * وتعيد مقابله من القاموس (`public/i18n/en.json`).
 *
 * النصوص في الشيفرة عربيّةٌ مكتوبة في مواضعها، فلا تُستبدَل بمفاتيح؛ القاموسُ
 * يُستخرَج منها (`scripts/i18n/ar-strings.mjs extract`) ويُطابَق على ما يُرسم:
 *   ١. النصّ كاملاً كما هو.
 *   ٢. قالبٌ فيه قيم (`${n} فواتير`) ← `{0} فواتير`، وكلّ قيمةٍ تُترجَم وحدها.
 *   ٣. وإلّا قُسّم على الفواصل (« — »، « · »، «، ») وتُرجم كلّ جزءٍ يُعرف.
 * وما لا يُعرف يبقى كما هو — بياناتٌ (اسمُ مورّد، نصٌّ من المستند) لا تُخترَع ترجمتُها.
 */

export type Dictionary = Record<string, string>;

const ARABIC = /[\u0621-\u064A\u0671-\u06D3]/; // حروفٌ لا أرقام
const SLOT = /\{(\d+)\}/g;
const HAS_SLOT = /\{\d+\}/;

/** الأرقامُ الهنديّة وعلاماتُ الترقيم العربيّة إلى مقابلها اللاتينيّ. */
export function latinize(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٬/g, ",")
    .replace(/٫/g, ".")
    .replace(/٪/g, "%")
    .replace(/،/g, ",")
    .replace(/؛/g, ";")
    .replace(/؟/g, "?")
    .replace(/[«»]/g, "\"")
    .replace(/ـ/g, "");
}

/**
 * «←» بعد زرٍّ أو رابطٍ في العربيّة تعني «إلى الأمام»، واتّجاهها في الإنجليزيّة «→».
 * و«→» تُترك: هي في النصوص سهمُ مدى («{0} → {1}») يُقرأ كذلك في الاتّجاهين.
 */
export function flipArrows(s: string): string {
  return s.replace(/←/g, "→");
}

export function hasArabic(s: string): boolean {
  return ARABIC.test(s);
}

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** بلا تشكيلٍ ولا تطويل — نصٌّ قديم محفوظ بتشكيله يطابق مفتاحه الحاليّ. */
function fold(s: string): string {
  return normalize(s).replace(/[\u064B-\u0652\u0640]/g, "");
}

interface Template {
  re: RegExp;
  en: string;
  /** ترتيبُ الخانات في النصّ العربيّ — `{1}` قد تسبق `{0}`. */
  order: number[];
  /** كم حرفاً ثابتاً فيه — الأدقُّ يُجرَّب قبل الأعمّ. */
  letters: number;
}

/** نهايةُ جملةٍ تتبعها أخرى — «… قبلها. السبب …». */
const SENTENCE_END = /[.؟!] (?=\S)/;
const SENTENCE_SPLIT = /(?<=[.؟!]) (?=\S)/;
const arabicLetters = (s: string) => s.match(/[\u0621-\u064A]/g)?.length ?? 0;

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export class Translator {
  private exact = new Map<string, string>();
  private folded = new Map<string, string>();
  /** الجملُ ذوات الخانات بنصّها — لـ`<T>` التي تحمل الجملة كاملةً بخاناتها */
  private slotted = new Map<string, string>();
  private byHead = new Map<string, Template[]>();
  private byTail = new Map<string, Template[]>();
  /** قوالب طرفاها أقصر من حرفين («{0} … ({1})») — قليلة، فتُفحص كلّها */
  private loose: Template[] = [];
  private cache = new Map<string, string>();

  constructor(dict: Dictionary) {
    for (const [ar, en] of Object.entries(dict)) {
      const key = normalize(ar);
      if (!HAS_SLOT.test(key)) {
        this.exact.set(key, en);
        if (!this.folded.has(fold(key))) this.folded.set(fold(key), en);
        continue;
      }
      this.slotted.set(key, en);
      if (!this.slotted.has(fold(key))) this.slotted.set(fold(key), en);
      const order: number[] = [];
      const parts = key.split(SLOT);
      /* خانةٌ أخيرة تُترك فارغةً أحياناً («…دفعة واحدة{0}.») — يُسجَّل النصّ بدونها أيضاً */
      if (parts.length === 3 && /^[.،:)]?$/.test(parts[2]) && parts[0].trim() && !this.exact.has(normalize(parts[0] + parts[2]))) {
        this.exact.set(normalize(parts[0] + parts[2]), en.replace(SLOT, ""));
      }
      /* قالبٌ نصُّه الثابت أقلّ من ثلاثة أحرف («ال{0}»، «لـ{0}») يطابق كلَّ شيءٍ فيفسد غيره */
      const letters = parts.filter((_, i) => i % 2 === 0).join("").match(/[\u0621-\u064A]/g)?.length ?? 0;
      if (letters < 3) continue;
      let src = "^";
      parts.forEach((p, i) => {
        if (i % 2 === 0) src += escapeRe(p);
        else {
          order.push(Number(p));
          src += "(.+?)";
        }
      });
      const t: Template = { re: new RegExp(src + "$"), en, order, letters };
      const head = parts[0];
      const tail = parts[parts.length - 1];
      if (head.length >= 2) push(this.byHead, head.slice(0, 2), t);
      else if (tail.length >= 2) push(this.byTail, tail.slice(-2), t);
      else this.loose.push(t);
    }
    /* «رواتب {0}، لم تُحوَّل كاملة» قبل «رواتب {0}»: الأعمُّ يبتلع بقيّة الجملة في خانته */
    for (const list of [...this.byHead.values(), ...this.byTail.values(), this.loose]) list.sort((a, b) => b.letters - a.letters);
  }

  /** يترجم نصّاً كما رُسم، ويُبقي مسافاته في طرفيه. */
  translate(raw: string): string {
    if (!hasArabic(raw)) return flipArrows(latinize(raw));
    const cached = this.cache.get(raw);
    if (cached !== undefined) return cached;
    const lead = raw.match(/^\s*/)![0];
    const trail = raw.slice(lead.length).match(/\s*$/)![0];
    const out = lead + flipArrows(this.core(normalize(raw), 0)) + trail;
    if (this.cache.size > 20000) this.cache.clear();
    this.cache.set(raw, out);
    return out;
  }

  /**
   * جملةُ `<T>` بخاناتها («سجّلت دفعة لـ{0} بمبلغ {1}») ← قالبُها الإنجليزيّ بالخانات نفسها.
   * فإن لم تُعرف كاملةً تُرجمت قطعُها النصّيّة كلٌّ وحده، والخاناتُ في مواضعها.
   */
  template(s: string): string {
    const lead = s.match(/^\s*/)![0];
    const trail = s.slice(lead.length).match(/\s*$/)![0];
    const key = normalize(s);
    const hit = this.slotted.get(key) ?? this.slotted.get(fold(key)) ?? this.exact.get(key) ?? this.folded.get(fold(key));
    if (hit !== undefined) return lead + flipArrows(hit) + trail;
    return s
      .split(/(\{\d+\})/)
      .map((p) => (/^\{\d+\}$/.test(p) ? p : this.translate(p)))
      .join("");
  }

  private core(s: string, depth: number): string {
    if (!s) return s;
    if (!hasArabic(s)) return latinize(s);
    const hit = this.exact.get(s) ?? this.folded.get(fold(s));
    if (hit !== undefined) return hit;
    if (depth > 5) return latinize(s);

    const cands = [...(this.byHead.get(s.slice(0, 2)) ?? []), ...(this.byTail.get(s.slice(-2)) ?? []), ...this.loose].sort((a, b) => b.letters - a.letters);
    const fill = (t: Template, m: RegExpExecArray) => {
      const values: string[] = [];
      t.order.forEach((slot, i) => (values[slot] = this.core(m[i + 1].trim(), depth + 1)));
      return t.en.replace(SLOT, (_, n) => values[Number(n)] ?? "");
    };
    /* قالبٌ تبتلع خانتُه جملةً كاملة بعدها («آخر {0} مقابل {1}» على فقرةٍ من جملتين) يُؤجَّل: تُجرَّب الجملُ واحدةً واحدة أوّلاً */
    let greedy: string | null = null;
    for (const t of cands) {
      const m = t.re.exec(s);
      if (!m) continue;
      if (m.slice(1).every((v) => !SENTENCE_END.test(v))) return fill(t, m);
      greedy ??= fill(t, m);
    }
    if (SENTENCE_END.test(s)) {
      const done = s.split(SENTENCE_SPLIT).map((p) => this.core(p.trim(), depth + 1));
      const whole = done.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join(" ");
      if (greedy === null ? done.some((d) => !hasArabic(d)) : arabicLetters(whole) < arabicLetters(greedy)) return whole;
    }
    if (greedy !== null) return greedy;

    if (s.startsWith("ثم ")) {
      const rest = this.core(s.slice(3), depth + 1);
      if (rest !== s.slice(3)) return `then ${/^(After|Before|Early|Late|Rest|Night|Morning|Noon)\b/.test(rest) ? rest.charAt(0).toLowerCase() + rest.slice(1) : rest}`;
    }

    /* واو العطف في أوّل الكلمة: «وقواعد التصنيف» ← «and» + المعروف */
    let joined: string | null = null;
    if (s.length > 2 && s.startsWith("و")) {
      const rest = this.core(s.slice(1), depth + 1);
      if (rest !== s.slice(1)) {
        if (!hasArabic(rest)) return `and ${rest}`;
        joined = `and ${rest}`;
      }
    }

    /* تقسيمٌ على الفواصل — كلُّ جزءٍ يُترجَم وحده إن عُرف */
    for (const sep of [" — ", " · ", "؛ ", "، ", ": ", " – "]) {
      if (!s.includes(sep)) continue;
      const pieces = s.split(sep);
      const done = pieces.map((p) => this.core(p.trim(), depth + 1));
      if (done.some((d, i) => hasArabic(pieces[i]) && d !== pieces[i].trim())) {
        return done.join(latinize(sep));
      }
    }
    /* نصٌّ قصير كلُّ كلمةٍ عربيّة فيه معروفة: «٤–١٠ أكتوبر ٢٠٢٦» */
    const words = s.split(" ");
    if (words.length <= 5) {
      /* «الخميس والجمعة» — المعطوفُ المعرَّف كلمةٌ معروفة وقبلها واو */
      const word = (w: string) => this.exact.get(w) ?? (w.startsWith("وال") && this.exact.has(w.slice(1)) ? `and ${this.exact.get(w.slice(1))}` : undefined);
      const done = words.map((w) => (hasArabic(w) ? word(w) : latinize(w)));
      if (done.every((w) => w !== undefined)) return done.join(" ");
    }
    /* لاحقةٌ أو سابقةٌ رمزيّة: «… (٣)» أو «٣ …» */
    const wrapped = s.match(/^([\d٠-٩٬٫.,%+−\-()\s×·:#…]*)(.*?)([\d٠-٩٬٫.,%+−\-()\s×·:#…]*)$/);
    if (wrapped && (wrapped[1] || wrapped[3]) && wrapped[2]) {
      const mid = this.exact.get(normalize(wrapped[2]));
      if (mid !== undefined) return latinize(wrapped[1]) + mid + latinize(wrapped[3]);
    }
    return joined ?? s;
  }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}
