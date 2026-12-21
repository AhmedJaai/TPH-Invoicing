/**
 * مراجعةُ قراءة بنود الفواتير — اسمٌ قُرئ بصيغةٍ أخرى، وكمّيّةٌ أو عبوةٌ لا يصدّقها تاريخ الصنف.
 *
 * طلبه أحمد (٣ ديسمبر ٢٠٢٦): «في قراءة منتجات غلط وتكون منتج معروف بس قرئه غلط، راجع كل حاجة
 * حتى المسجلة والمؤكدة». قيس على الإنتاج: «بنسوم طرة» (١٬٨٠٠ ريال) بقي بلا ربط وهو «بن سومطرة»
 * عند المحمصة نفسها؛ و«Brazil Chocolate» عند كوهي «١ × ٢٩٠» وهو ٢ × ١٤٥؛ و«كولوميب عنب ارياع»
 * رُبط بعبوة ٢٥٠ جراماً وسعرُه سعرُ الكيلو (١٦٠).
 *
 * هذا الملفّ **يقترح بدليل ولا يكتب**: الدمجُ والتصحيحُ بضغطة صاحبه، والخادمُ يعيد الاشتقاق.
 * والاسمُ ليس هويّة: لا يُقترح دمجٌ بالتشابه وحده — بل برمز الصنف، أو بالحروف نفسها بلا فراغ،
 * أو بالاسم القريب **والسعر** معاً. والسعرُ وحده لا يكفي (أكوابٌ وشوكٌ بالسعر نفسه).
 */
import { MILLI, toCanonical } from "./units";
import type { StoredUnit } from "@/lib/unit-conversion";

/* ───────────────────────── الاسم ───────────────────────── */

export interface SupplierItem {
  id: string;
  supplierId: string;
  /** الاسمُ المطبَّع (`normalizeItem`) — مفتاحُه عند المورّد */
  key: string;
  /** كما في الفاتورة */
  name: string;
  /** مربوطٌ بصنف جرد · قيل إنّه ليس مخزوناً · لم يُقرَّر بعد */
  state: "LINKED" | "NOT_STOCK" | "OPEN";
  /** أسعارُ وحدته في بنوده التي عُرفت كمّيّتها — بالهللة */
  unitPricesMinor: readonly number[];
}

export type MisreadReason = "CODE" | "SPACING" | "LETTERS" | "NAME_AND_PRICE";

export interface NameMisread<T extends SupplierItem = SupplierItem> {
  item: T;
  /** الصنفُ المعروف عند المورّد نفسه الذي يُرجَّح أنّه هو */
  known: T;
  reason: MisreadReason;
}

/** فرقُ السعر الذي يُعدّ «السعرَ نفسَه» بين صيغتين — الأسعارُ تتحرّك بين فاتورةٍ وأخرى. */
export const SAME_PRICE_RATIO = 0.1;

/** رمزُ الصنف عند المورّد: «ZFG0253» · «FBCL0070» — حروفٌ لاتينيّة ثمّ أرقام. */
function codesOf(name: string): Set<string> {
  return new Set((name.toUpperCase().match(/\b[A-Z]{2,5}\d{3,7}\b/g) ?? []));
}

const compact = (key: string) => key.replace(/\s+/g, "");
/** حروفُ الاسم وحدها — بلا فراغٍ ولا رقمٍ ولا رمز: «نا بكن ( 30*30 ) 40*50» و«(نابكن 30*30 )50*40» كلاهما «نابكن» */
const lettersOf = (key: string) => key.replace(/[^\p{L}]/gu, "");
const digitsOf = (key: string) => (key.match(/\d+(\.\d+)?/g) ?? []).sort();
/** الكلماتُ التي تميّز صنفاً: حروفٌ ثلاثةٌ فأكثر، لا أرقام */
const wordsOf = (key: string) => key.split(" ").filter((w) => w.length >= 3 && !/\d/.test(w));

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/** هيكلُ الكلمة بلا حروف المدّ والهمزة: القراءةُ تُسقطها وتزيدها — «ثاني» و«ثنائي» هيكلُهما «ثن». */
const skeleton = (w: string) => w.replace(/[اويئءؤى]/g, "");

/**
 * كلمتان قريبتان: الهيكلُ نفسه، أو حرفٌ في كلّ ثلاثة («مغلفة/مغلقة»). ولا يُعتدّ بما دون أربعة
 * أحرف («عنب/عنبر» صنفان)، ولا بحرفين في أربعة («قليل/حليب»، «قليل/كامل» — حليبان مختلفان).
 */
const nearWord = (a: string, b: string) => {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  const sa = skeleton(a);
  if (sa.length >= 2 && sa === skeleton(b)) return true;
  return editDistance(a, b) <= Math.floor(Math.max(a.length, b.length) / 3);
};

/** كلُّ أرقام الصيغة في الأصل: «مقاس 30» في «مقاس 30 10 kg» — لا «مقاس 30» في «مقاس 55». */
function digitsWithin(inner: readonly string[], outer: readonly string[]): boolean {
  const pool = [...outer];
  for (const d of inner) {
    const i = pool.indexOf(d);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}

/** الاسمان قريبان: كلُّ كلمةٍ مميِّزة في الصيغة لها نظيرٌ في الأصل، وأرقامُها فيه. */
export function namesNear(itemKey: string, knownKey: string): boolean {
  const iw = wordsOf(itemKey);
  const kw = wordsOf(knownKey);
  if (iw.length === 0 || kw.length === 0) return false;
  if (!digitsWithin(digitsOf(itemKey), digitsOf(knownKey))) return false;
  const shorter = iw.length <= kw.length ? iw : kw;
  const pool = [...(shorter === iw ? kw : iw)];
  /* كلمةٌ بكلمة — لا تُحسب كلمةُ الأصل نظيراً لكلمتين؛ والمساواةُ أوّلاً */
  const take = (w: string) => {
    const i = pool.indexOf(w) >= 0 ? pool.indexOf(w) : pool.findIndex((x) => nearWord(w, x));
    if (i < 0) return false;
    pool.splice(i, 1);
    return true;
  };
  return [...shorter].sort((a, b) => Number(pool.includes(b)) - Number(pool.includes(a))).every(take);
}

const median = (xs: readonly number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

export function samePrice(a: readonly number[], b: readonly number[]): boolean {
  const ma = median(a);
  const mb = median(b);
  if (ma === null || mb === null || ma <= 0 || mb <= 0) return false;
  return Math.abs(ma - mb) <= Math.max(100, Math.round(Math.max(ma, mb) * SAME_PRICE_RATIO));
}

const RANK: Record<MisreadReason, number> = { CODE: 3, SPACING: 2, LETTERS: 2, NAME_AND_PRICE: 1 };

/**
 * صيغٌ لم تُقرَّر بعد، ولها أصلٌ مقرَّرٌ (مربوطٌ أو «ليس مخزوناً») عند **المورّد نفسه**:
 *   - **رمزُ الصنف** نفسه: «كلوب [ZFG0253] ساندوتش» و«[ZFG0253] Club Sandwiches.Z2».
 *   - **الحروفُ نفسها** بلا فراغ: «بنسوم طرة» و«بن سومطرة».
 *   - **الحروفُ نفسها** بلا أرقام العبوة، وأرقامُ الصيغة كلُّها في الأصل: «اتو كات» و«اتوكات 6*1»،
 *     و«كاسات عصير 12» و«كاسات عصير 12 1000» — النموذجُ ينقل عددَ الكرتون من الاسم إلى الكمّيّة
 *     (زاكوباك، ديسمبر ٢٠٢٦). ولا «مقاس 30» في «مقاس 55»: الرقمُ يفرّق الصنفين.
 *   - **الاسمُ القريب والسعرُ نفسه**: «حامل اكواب ثاني» (٤٠) و«حامل اكواب ثنائي» (٣٩).
 * ولا يُقترح لصيغةٍ أصلان مختلفا القرار بالدرجة نفسها — يُترك لصاحبه.
 */
export function findNameMisreads<T extends SupplierItem>(items: readonly T[]): NameMisread<T>[] {
  const bySupplier = new Map<string, T[]>();
  for (const it of items) bySupplier.set(it.supplierId, [...(bySupplier.get(it.supplierId) ?? []), it]);

  const out: NameMisread<T>[] = [];
  for (const it of items) {
    if (it.state !== "OPEN") continue;
    const known = (bySupplier.get(it.supplierId) ?? []).filter((o) => o.id !== it.id && o.state !== "OPEN");
    const codes = codesOf(it.name);
    const found: { known: T; reason: MisreadReason }[] = [];
    for (const k of known) {
      if (codes.size > 0 && [...codesOf(k.name)].some((c) => codes.has(c))) found.push({ known: k, reason: "CODE" });
      else if (compact(k.key) === compact(it.key)) found.push({ known: k, reason: "SPACING" });
      else if (lettersOf(it.key).length >= 3 && lettersOf(k.key) === lettersOf(it.key) && digitsWithin(digitsOf(it.key), digitsOf(k.key))) {
        found.push({ known: k, reason: "LETTERS" });
      }
      else if (namesNear(it.key, k.key) && samePrice(it.unitPricesMinor, k.unitPricesMinor)) found.push({ known: k, reason: "NAME_AND_PRICE" });
    }
    if (found.length === 0) continue;
    const best = Math.max(...found.map((f) => RANK[f.reason]));
    const top = found.filter((f) => RANK[f.reason] === best);
    /* أصلان بالدرجة نفسها أحدُهما مربوطٌ والآخر «ليس مخزوناً» — لا يُحسم بالحدس */
    if (new Set(top.map((f) => f.known.state)).size > 1) continue;
    const pick = top.reduce((a, b) => (b.known.unitPricesMinor.length > a.known.unitPricesMinor.length ? b : a));
    out.push({ item: it, known: pick.known, reason: pick.reason });
  }
  return out;
}

/* ───────────────────────── الكمّيّة والعبوة ───────────────────────── */

export interface ReviewLine {
  id: string;
  supplierId: string;
  supplierItemId: string;
  productId: string;
  /** بالمِلّي — `null` لم تُقرأ */
  qtyMilli: number | null;
  unitMinor: number;
  totalMinor: number;
  /** سعرُ القائمة قبل الخصم إن خالف الفعليّ */
  listUnitMinor: number | null;
  pricingBasis: string | null;
  /** ما في وحدة الفاتورة الواحدة: عددُ العبوات × محتواها بوحدته — بالمِلّي */
  packSizeMilli: number;
  contentMilli: number;
  contentUnit: StoredUnit;
}

export type QtyProposal =
  /** المجموعُ عددٌ صحيح من سعر الوحدة المعتاد عند مورّده: «١ × ٢٩٠» ← «٢ × ١٤٥» */
  | { kind: "QTY"; qtyMilli: number; unitMinor: number }
  /** سعرُ الوحدة هو المعتاد وعبوةُ الربط خاطئة: «ارباع» ٢٥٠ جم بسعر الكيلو ← ١ × ١٠٠٠ جم */
  | { kind: "PACK"; packSizeMilli: number; contentMilli: number; contentUnit: StoredUnit };

export interface QtySuspect<T extends ReviewLine = ReviewLine> {
  line: T;
  /** سعرُ وحدة الأساس فيه ÷ وسيطِه في بنود الصنف الأخرى — ٢ ضعفان، ٠٫٥ نصف */
  ratio: number;
  /** سعرُ وحدة الفاتورة المعتاد بالعبوة نفسها، إن عُرف — للعرض */
  usualUnitMinor: number | null;
  proposal: QtyProposal | null;
}

/** ما بعده يُسأل عنه: ١٫٨ ضعفاً أو دونه — الأسعارُ تتحرّك، والقراءةُ الخاطئة ضعفان فأكثر. */
export const QTY_SUSPECT_RATIO = 1.8;
/** بنودُ الصنف الأخرى التي يُقاس بها — أقلُّ منها لا وسيطَ يُعتدّ به. */
export const QTY_MIN_PEERS = 3;
/** بعد التصحيح المقترح يجب أن يقترب من وسيط الصنف إلى هذا الحدّ، وإلّا فليس هو التصحيح. */
const FIXED_RATIO = 1.25;

/** ما في وحدة الفاتورة بأصغر وحدات عائلتها (مِلّي‑جرام · مِلّي‑مل · مِلّي‑حبّة). */
function contentPerUnit(l: Pick<ReviewLine, "packSizeMilli" | "contentMilli" | "contentUnit">): number {
  return toCanonical(Math.round((l.packSizeMilli * l.contentMilli) / MILLI), l.contentUnit);
}

/** السعرُ الذي يُقاس: ما دُفع فعلاً — خصمُ أفال الدائم (١٤٠ ← ٧٧) سعرُه، لا سعرُ قائمته. */
function paidUnit(l: ReviewLine): number | null {
  if (l.qtyMilli === null || l.qtyMilli <= 0 || l.unitMinor <= 0) return null;
  if (l.pricingBasis === "QTY_UNREAD" || l.pricingBasis === "INCONSISTENT") return null;
  return l.unitMinor;
}

const perBase = (unitMinor: number, l: Pick<ReviewLine, "packSizeMilli" | "contentMilli" | "contentUnit">) => {
  const c = contentPerUnit(l);
  return c > 0 ? unitMinor / c : null;
};

const sameContent = (a: ReviewLine, b: ReviewLine) => contentPerUnit(a) === contentPerUnit(b);
const off = (ratio: number) => ratio >= QTY_SUSPECT_RATIO || ratio <= 1 / QTY_SUSPECT_RATIO;
const near = (a: number, b: number) => Math.abs(a - b) <= Math.round(Math.max(a, b) * SAME_PRICE_RATIO);
/* الوسيطُ على أعدادٍ عشريّة صغيرة (هللةٌ لكلّ مِلّي‑جرام) — نسبةٌ للمقارنة لا مال */
const medianOf = (xs: readonly number[]) => {
  const m = median(xs.map((x) => x * 1e6));
  return m === null ? null : m / 1e6;
};

function pricedLines<T extends ReviewLine>(lines: readonly T[]) {
  return lines.flatMap((l) => {
    const unit = paidUnit(l);
    const pb = unit === null ? null : perBase(unit, l);
    return unit === null || pb === null || pb <= 0 ? [] : [{ l, unit, pb }];
  });
}

/**
 * بنودٌ سعرُ وحدة الأساس فيها (الريالُ للكيلو · للتر · للحبّة) ضعفا وسيطِ الصنف في بنوده الأخرى
 * أو نصفُه — **عبر الأشهر كلّها والمورّدين كلّهم**. كان الفحصُ (`qty-outlier`) بصنف المورّد وحده
 * وبثلاثة بنودٍ له فأكثر، فلا يرى صيغةً جديدة لها بندٌ واحد، ولا عبوةَ ربطٍ خاطئة.
 *
 * ولا يُسأل عن بندٍ يوافق سعرَ مورّده في بنوده الأخرى: ذاك سعرُ المورّد لا قراءةٌ خاطئة
 * (`findPriceContradictions` تسأل عنه)، ولا عن خصمٍ سعرُ قائمته معتاد (غاناش «٤ × ٥٠» وقائمتُه ١٠٠).
 * ومع كلّ بندٍ تصحيحُه إن قام عليه دليل، وإلّا فلا اقتراح ويُقارَن بالورقة.
 */
export function findQtySuspects<T extends ReviewLine>(lines: readonly T[]): QtySuspect<T>[] {
  const priced = pricedLines(lines);
  const byProduct = new Map<string, typeof priced>();
  for (const p of priced) byProduct.set(p.l.productId, [...(byProduct.get(p.l.productId) ?? []), p]);

  const flagged: QtySuspect<T>[] = [];
  for (const p of priced) {
    const peers = (byProduct.get(p.l.productId) ?? []).filter((o) => o.l.id !== p.l.id);
    /*
      صنفٌ قليلُ البنود يُقاس ببنود مورّده نفسه للصنف نفسه: كوهي «Colombia Natural ١ × ٧٠٠» ولها
      قبل أسبوعين ٥ × ١٠٠ — كان يُترك لأنّ للصنف بنداً واحداً آخر، فوجده فحصُ الكتالوج وحده.
    */
    const own = peers.filter((o) => o.l.supplierId === p.l.supplierId);
    const basis = peers.length >= QTY_MIN_PEERS ? peers : own.length >= 1 ? own : [];
    if (basis.length === 0) continue;
    const mid = medianOf(basis.map((o) => o.pb));
    if (mid === null || mid <= 0) continue;
    const ratio = p.pb / mid;
    if (!off(ratio)) continue;
    if (p.l.pricingBasis === "DISCOUNTED") {
      /* خصمٌ بلا سعر قائمةٍ يُقاس به لا يُعرف أهو خصمٌ أم قراءة */
      const list = p.l.listUnitMinor ? perBase(p.l.listUnitMinor, p.l) : null;
      if (list === null || !off(list / mid)) continue;
    }
    const sameSupplier = peers.filter((o) => o.l.supplierId === p.l.supplierId);
    const sameSpec = sameSupplier.filter((o) => sameContent(o.l, p.l));
    if (sameSpec.some((o) => near(o.unit, p.unit))) continue;

    /* المعتادُ عند مورّده للصنف نفسه بالعبوة نفسها — من بنوده الأخرى */
    const usual = median(sameSpec.map((o) => o.unit));
    const fits = (unitMinor: number, spec: Pick<ReviewLine, "packSizeMilli" | "contentMilli" | "contentUnit">) => {
      const v = perBase(unitMinor, spec);
      return v !== null && v / mid < FIXED_RATIO && v / mid > 1 / FIXED_RATIO;
    };

    let proposal: QtyProposal | null = null;
    if (usual !== null && usual > 0) {
      const n = Math.round(p.l.totalMinor / usual);
      const qtyMilli = n * MILLI;
      if (n >= 1 && n <= 10_000 && qtyMilli !== p.l.qtyMilli
        && Math.abs(p.l.totalMinor - n * usual) <= Math.max(100, Math.round(p.l.totalMinor * 0.01) /* ١٪ */)) {
        const unitMinor = Math.round(p.l.totalMinor / n);
        if (fits(unitMinor, p.l)) proposal = { kind: "QTY", qtyMilli, unitMinor };
      }
    }
    if (!proposal) {
      /* سعرُ الوحدة هو سعرُ صيغةٍ أخرى للصنف عند مورّده، وعبوتُها غيرُ عبوته — فالعبوةُ هي الخطأ */
      const other = sameSupplier
        .filter((o) => !sameContent(o.l, p.l) && near(o.unit, p.unit))
        .sort((a, b) => Math.abs(a.unit - p.unit) - Math.abs(b.unit - p.unit))[0];
      if (other && fits(p.unit, other.l)) {
        proposal = { kind: "PACK", packSizeMilli: other.l.packSizeMilli, contentMilli: other.l.contentMilli, contentUnit: other.l.contentUnit };
      }
    }
    /* بندان وحدهما كلٌّ منهما شاذٌّ عن الآخر — لا يُسأل إلّا عمّا قام له تصحيحٌ بدليل */
    if (basis !== peers && proposal === null) continue;
    flagged.push({ line: p.l, ratio, usualUnitMinor: usual, proposal });
  }

  /* عبوةُ الربط لصنف المورّد كلِّه: لا تُقترح إلّا إن خرجت بنودُه المسعّرة كلُّها — وإلّا أفسدت الصحيح منها */
  const pricedBySp = new Map<string, number>();
  for (const p of priced) pricedBySp.set(p.l.supplierItemId, (pricedBySp.get(p.l.supplierItemId) ?? 0) + 1);
  const flaggedBySp = new Map<string, number>();
  for (const f of flagged) flaggedBySp.set(f.line.supplierItemId, (flaggedBySp.get(f.line.supplierItemId) ?? 0) + 1);
  return flagged.map((f) => f.proposal?.kind === "PACK" && flaggedBySp.get(f.line.supplierItemId) !== pricedBySp.get(f.line.supplierItemId)
    ? { ...f, proposal: null }
    : f);
}

export interface PriceContradiction<T extends ReviewLine = ReviewLine> {
  supplierId: string;
  productId: string;
  /** وسيطُ سعر وحدة الأساس عند هذا المورّد ÷ وسيطِه عند غيره */
  ratio: number;
  lines: T[];
}

/**
 * ربطٌ يخالفه السعر: صنفُ الجرد عند هذا المورّد بنصف ما يُشترى به عند غيره أو بضعفه، في بنوده
 * كلّها — فإمّا أنّ الربطَ بصنفٍ آخر، أو أنّ العبوة خاطئة، أو أنّه أرخص حقّاً. لا اقتراحَ هنا:
 * يُقرّه صاحبُه أو يصحّحه. (محمصة أطلس: «قصب السكر — كولومبيا» ١٠٠ للكيلو، والمنزوعُ الكافيين ٢٠٤ عند غيرها.)
 */
export function findPriceContradictions<T extends ReviewLine>(lines: readonly T[], skipLineIds: ReadonlySet<string> = new Set()): PriceContradiction<T>[] {
  const priced = pricedLines(lines);
  const groups = new Map<string, typeof priced>();
  for (const p of priced) {
    const k = `${p.l.supplierId}\u0000${p.l.productId}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const all = [...groups.values()];
  const out: PriceContradiction<T>[] = [];
  for (const g of all) {
    const { supplierId, productId } = g[0].l;
    if (g.every((p) => skipLineIds.has(p.l.id))) continue;
    /*
      يُقاس بوسيط **المورّدين الآخرين** لا ببنودهم: مورّدٌ كثيرُ البنود لا يصير وحدَه المعيار. ومع
      مورّدٍ آخر واحد لا يُعرف أيُّهما الشاذّ — فلا يُسأل.
    */
    const others = all.filter((o) => o !== g && o[0].l.productId === productId);
    if (others.length < 2 || others.reduce((n, o) => n + o.length, 0) < QTY_MIN_PEERS) continue;
    const mine = medianOf(g.map((p) => p.pb));
    const theirs = medianOf(others.map((o) => medianOf(o.map((p) => p.pb)) ?? 0).filter((x) => x > 0));
    if (mine === null || theirs === null || theirs <= 0) continue;
    const ratio = mine / theirs;
    if (off(ratio)) out.push({ supplierId, productId, ratio, lines: g.map((p) => p.l) });
  }
  return out;
}
