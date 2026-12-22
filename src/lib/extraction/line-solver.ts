/**
 * حلُّ بنود الفاتورة من خاناتها — حسابٌ لا نموذج.
 *
 * النموذجُ كان يُسأل عن ثلاث خانات (الكمّيّة · السعر · المجموع) والورقةُ تطبع ثماني:
 * «حبّاتُ الكرتون» و«كرتون/حبّة» والخصمُ والصافي والضريبةُ والشامل. فيختار هو أيَّها يضع،
 * ويخطئ: نادك تُقرأ ٦ (حبّاتُ الكرتون) مكانَ ١٥ في كلّ فاتورة، ورفاهية القهوة تطبع
 * «المبلغ الخاضع» للحبّة لا للسطر. فصار النموذجُ ينقل كلَّ خانةٍ من عمودها كما طُبعت
 * (`lineCellsSchema`)، وهنا يُحسَم أيُّها الكمّيّةُ وأيُّها السعر: القيمُ التي **يستقيم بها
 * الحسابُ كلُّه معاً** — الكمّيّة × السعر − الخصم = الصافي، والصافي + الضريبة = الشامل،
 * ومجموعُ البنود = صافي الفاتورة.
 *
 * لا يخترع رقماً: كلُّ قيمةٍ إمّا مطبوعةٌ في خانة أو ناتجةٌ من مطبوعَين. وما لم يستقم يبقى
 * كما نُسخ (`PRINTED`) ليراه من يراجع. أعدادٌ صحيحة: المال بالهللات والكمّيّة بالمِلّي.
 */
import type { z } from "zod";
import { latinDigits } from "../digits";
import { formatRiyals, parseRiyals } from "../money";
import { discountShares, linesSlack, parseLineQuantity } from "../line-pricing";
import { VAT_PERCENT, netInsideGross } from "../vat";
import type { askedLineSchema, LINE_CHECKS } from "./schema";

/** خاناتُ السطر كما نسخها النموذج، كلُّ خانةٍ من عمودها. */
export type LineCells = Omit<z.infer<typeof askedLineSchema>, "knownItem">;

export interface InvoiceAnchor {
  /** صافي الفاتورة قبل الضريبة */
  subtotalMinor: number | null;
  /** خصمٌ على مستوى الفاتورة — قد تُطبع البنودُ قبله */
  discountMinor: number | null;
  vatMinor: number | null;
  totalMinor: number | null;
}

/**
 * `PROVEN`  — الضربُ يستقيم على الخانات المطبوعة، ومجموعُ البنود صافي الفاتورة.
 * `BALANCED`— الضربُ يستقيم، ومجموعُ البنود لم يُطابَق (أو لا صافيَ يُقابَل به).
 * `PRINTED` — لم يستقم؛ الخاناتُ كما نُسخت.
 */
export type SolvedStatus = (typeof LINE_CHECKS)[number];

export interface SolvedLine {
  description: string;
  /** كما كانت حقولُ البند دائماً — نصوصٌ يقرؤها كلُّ مستهلك */
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  /** خصمُ السطر بالمبلغ: الكمّيّة × السعر − المجموع. فارغٌ إن لا خصم */
  lineDiscount: string;
  status: SolvedStatus;
}

/* ───────────────────────── قراءةُ الخانة ───────────────────────── */

const NUMBER = /[-−]?\d[\d,]*(?:\.\d+)?/g;

/** أرقامُ الخانة كما طُبعت: بلا عملةٍ ولا «+»، والفاصلةُ العربيّة نقطة. */
function numbersIn(raw: string): string[] {
  const s = latinDigits(raw).replace(/٫/g, ".").replace(/٬/g, ",").replace(/−/g, "-");
  return (s.match(NUMBER) ?? []).map((n) => n.replace(/,(?=\d{3}(?:\D|$))/g, ""));
}

/** مبلغٌ بالهللات — وثلاثُ خاناتٍ تُقرَّب (سعرُ وحدةٍ ناتجٌ من قسمة)، وما سواه لا يُقرأ. */
function minorOf(n: string): number | null {
  const strict = parseRiyals(n);
  if (strict !== null) return strict;
  const m = n.match(/^(-?)(\d{1,9})\.(\d{3,})$/);
  if (!m) return null;
  const thousandths = Number(m[2] + m[3].slice(0, 3));
  const minor = Math.round(thousandths / 10);
  return m[1] ? -minor : minor;
}

/** خانةُ مبلغٍ واحد: «SAR 750.00 .ر.س» · «+91.00» · «1,540.00 SR». عددان فأكثر لا يُختار بينهما. */
export function cellMinor(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const all = numbersIn(raw);
  return all.length === 1 ? minorOf(all[0]) : null;
}

const milliOf = (n: string): number | null => {
  const q = parseLineQuantity(n);
  return q === null ? null : Math.round(Number(q) * 1000);
};
const quantityText = (milli: number): string => (milli / 1000).toFixed(3).replace(/\.?0+$/, "");
const moneyText = (minor: number): string => formatRiyals(minor).replace(/,/g, "");

/** «… (2.00) حبة» في آخر الاسم: كمّيّةٌ مطبوعةٌ فيه لا عمودَ لها. و«(750)» وحدها رقمُ صنفٍ لا كمّيّة. */
const COUNTED = "(?:حبة|حبه|قطعة|قطعه|وحدة|وحده|كرتون|كيس|علبة|pcs?|units?)";
const TAIL_QTY = new RegExp(
  /* والقوسُ يضيع أحياناً في الطباعة الباهتة — فتكفي المنزلتان مع الوحدة: «(2.00 حبة» */
  `(?:[(（]\\s*(\\d+[.\\u066B]\\d{1,3})\\s*[)）]\\s*${COUNTED}?|(?:^|[\\s(（])(\\d+[.\\u066B]\\d{2})\\s*${COUNTED}|[(（]\\s*(\\d+)\\s*[)）]\\s*${COUNTED})\\s*$`, "iu");

/** «+1 / 5» عند نادك: كرتونٌ وخمسُ حبّات. */
function casesAndPieces(raw: string): [number, number] | null {
  const nums = numbersIn(raw).map(Number);
  return nums.length === 2 && /[/\\|]/.test(raw) && nums.every((n) => Number.isInteger(n) && n >= 0) ? [nums[0], nums[1]] : null;
}

/* ───────────────────────── الفرضيّات ───────────────────────── */

interface Hypothesis {
  qtyMilli: number | null;
  unitMinor: number | null;
  netMinor: number;
  discountMinor: number;
  score: number;
  /** الكمّيّة × السعر − الخصم = الصافي، ولا خانةَ مطبوعةً تكذّبه */
  balanced: boolean;
}

interface Weighted { value: number; weight: number }

const push = (list: Weighted[], value: number | null, weight: number) => {
  if (value === null) return;
  const same = list.find((w) => w.value === value);
  if (same) same.weight = Math.max(same.weight, weight);
  else list.push({ value, weight });
};

/** حبّاتُ الكرتون من عمودها، أو من سعرَيْ الخانة («54.60 / 9.10» ← ٦). */
function packOf(cells: LineCells, prices: readonly number[]): number | null {
  /* العمودان متجاوران عند نادك وتُبدَّل خانتاهما: «٦» في الكمّيّة و«+2 / 0» في الكرتون */
  const swapped = casesAndPieces(cells.packSize ?? "") !== null;
  const printed = numbersIn((swapped ? cells.quantity : cells.packSize) ?? "").map(Number).filter((n) => Number.isInteger(n) && n > 1 && n <= 5000);
  if (printed.length === 1) return printed[0];
  if (prices.length === 2) {
    const [hi, lo] = [...prices].sort((a, b) => b - a);
    if (lo > 0 && hi % lo === 0 && hi / lo >= 2) return hi / lo;
  }
  return null;
}

/** ما قد تكونه الكمّيّة، بوزن دليلها. */
function quantityCandidates(cells: LineCells, pack: number | null, priced: boolean): Weighted[] {
  const out: Weighted[] = [];
  const nums = numbersIn(cells.quantity ?? "");
  const cartons = casesAndPieces(cells.quantity ?? "") ?? casesAndPieces(cells.packSize ?? "");
  if (cartons) {
    if (pack) push(out, (cartons[0] * pack + cartons[1]) * 1000, 3);
  } else if (nums.length === 1) {
    push(out, milliOf(nums[0]), 3);
  } else if (nums.length === 2) {
    /* «20.000 kg 1» أو «2 (750)»: الأوّلُ أرجح، والحسابُ يحكم */
    push(out, milliOf(nums[0]), 1.5);
    push(out, milliOf(nums[1]), 1);
  }
  const name = latinDigits(cells.description ?? "");
  const tail = name.match(TAIL_QTY);
  if (tail) {
    /* «هاريو 02 عدد 100 (10.00)» وفي خانة الكمّيّة «02»: نُسخت من الاسم، ولا سعرَ يفصل */
    const fromName = !priced && nums.length === 1 && name.slice(0, tail.index).split(/[^\d.]+/).includes(nums[0]);
    push(out, milliOf(tail[1] ?? tail[2] ?? tail[3]), nums.length === 0 ? 2.5 : fromName ? 3.5 : 0.5);
  }
  return out.filter((w) => w.value > 0).sort((a, b) => b.weight - a.weight);
}

/** تقريبُ سعر الوحدة إلى الهللة يتراكم بقدر الكمّيّة: نصفُ هللةٍ لكلّ وحدة، وهللةٌ للسطر. */
function roundingSlack(qtyMilli: number): number {
  return Math.max(2, Math.ceil(qtyMilli / 2000) + 1);
}
const times = (qtyMilli: number, unitMinor: number): number => Math.round((qtyMilli * unitMinor) / 1000);
const near = (a: number, b: number, slack: number): boolean => Math.abs(a - b) <= slack;

/** ما قد يكونه صافي السطر من خاناته وحدها. */
function netCandidates(cells: LineCells, taxed: boolean): { list: Weighted[]; net: number | null; vat: number | null; gross: number | null } {
  const net = cellMinor(cells.lineNet);
  const vat = cellMinor(cells.lineVat);
  const gross = cellMinor(cells.lineGross);
  const list: Weighted[] = [];
  push(list, net, 2);
  if (gross !== null && vat !== null && Math.abs(vat) < Math.abs(gross)) push(list, gross - vat, 2);
  if (gross !== null) push(list, taxed ? netInsideGross(gross) : gross, vat === null ? 1.5 : 0.5);
  /* عمودُ مجموعٍ واحد لا يُعرف أصافٍ هو أم شامل */
  if (net !== null && gross === null && taxed) push(list, netInsideGross(net), 0.5);
  if (gross !== null && net === null) push(list, gross, 0.5);
  return { list, net, vat, gross };
}

/** خصمُ السطر بكلّ ما قد تعنيه خانتُه: مبلغٌ للسطر، أو للوحدة، أو نسبة. */
function discountCandidates(raw: string, product: number, qtyMilli: number): number[] {
  const nums = numbersIn(raw ?? "");
  if (nums.length !== 1) return [0];
  const amount = minorOf(nums[0]);
  if (amount === null || amount === 0) return [0];
  const abs = Math.abs(amount);
  const out = [0];
  /* النسبةُ «45» أو «45.00%»: ٤٥٠٠ جزءاً من عشرة آلاف */
  if (abs <= 10_000) out.push(Math.round((product * abs) / 10_000));
  if (!/%|٪/.test(raw)) out.push(abs, times(qtyMilli, abs));
  return [...new Set(out)];
}

function hypotheses(cells: LineCells, taxed: boolean, invoiceDiscount: number): Hypothesis[] {
  const priceNums = numbersIn(cells.unitPrice ?? "").map(minorOf).filter((n): n is number => n !== null);
  const pack = packOf(cells, priceNums);
  const quantities = quantityCandidates(cells, pack, priceNums.length > 0 || cellMinor(cells.unitPriceWithVat) !== null);
  const nets = netCandidates(cells, taxed);

  const units: Weighted[] = [];
  for (const p of priceNums) push(units, p, priceNums.length === 1 ? 2 : 1.5);
  const withVat = cellMinor(cells.unitPriceWithVat);
  if (withVat !== null) push(units, netInsideGross(withVat), 1.5);
  /* سعرٌ يطبعه البائعُ شاملاً الضريبة — إيصالاتُ البقالة */
  if (taxed) for (const p of priceNums) push(units, netInsideGross(p), 0.5);

  const out: Hypothesis[] = [];
  /*
    كمّيّةٌ مطبوعةٌ لا يستقيم بها الضرب ولا يفسّرها كرتون: «١٥ × ١٥٫٠٠ = ٢٤٠» — أخطأت الكمّيّةُ أم
    السعر؟ (كان السعرُ ١٦). المجموعُ ÷ السعر يقترح ولا يُثبت، فيُعاد السؤالُ عن السطر.
  */
  const denied = quantities.length > 0 && pack === null;
  const discountPrinted = (numbersIn(cells.lineDiscount ?? "").map(minorOf)[0] ?? 0) !== 0;
  const consider = (q: Weighted, u: Weighted, derivedQty: boolean) => {
    const product = times(q.value, u.value);
    const slack = roundingSlack(q.value);
    for (const d of discountCandidates(cells.lineDiscount, product, q.value)) {
      const expected = product - d;
      /* الصافي المطبوع إن وافق الحساب، وإلّا فالحسابُ نفسُه: خانةٌ واحدة قُرئت خطأً لا تُسقط البقيّة */
      const matches = nets.list.filter((n) => near(n.value, expected, slack)).sort((a, b) => b.weight - a.weight);
      for (const n of matches.length > 0 ? matches.slice(0, 1) : [{ value: expected, weight: -2 }]) {
        let score = q.weight + u.weight + n.weight + 3;
        if (nets.net !== null && near(nets.net, n.value, 1)) score += 1;
        if (nets.vat !== null && nets.gross !== null && near(nets.gross - nets.vat, n.value, slack)) score += 1;
        if (nets.gross !== null && taxed && near(nets.gross, Math.round((n.value * (100 + VAT_PERCENT)) / 100), slack + 1)) score += 1;
        if (nets.vat !== null && near(nets.vat * 100, n.value * VAT_PERCENT, (slack + 1) * 100)) score += 1;
        if (d !== 0) score += 0.5;
        else if (discountPrinted) score -= 1;
        if (derivedQty) score -= 1;
        out.push({ qtyMilli: q.value, unitMinor: u.value, netMinor: n.value, discountMinor: Math.max(0, product - n.value > slack ? product - n.value : 0), score, balanced: matches.length > 0 && !(derivedQty && denied) });
      }
    }
  };
  for (const q of quantities) for (const u of units) consider(q, u, false);

  /*
    خصمٌ لم يُطبع في خانة السطر: «4 × 100.00 = 200.00» عند غاناش وخصمُ الفاتورة 200.00.
    تُقبل حين تطبع الفاتورةُ خصماً يسعه — وإلّا فخانةٌ قُرئت خطأً هي المتّهمة: «1 × 269.00 = 209.00»
    وخصمُ الفاتورة 31.35 سعرٌ مغلوط لا خصم. وما طُبع خصمُه في سطره جُرّب ولا يُخترَع غيرُه.
  */
  if (!out.some((h) => h.balanced) && !discountPrinted && invoiceDiscount > 0) {
    for (const q of quantities) for (const u of units) for (const n of nets.list) {
      const product = times(q.value, u.value);
      if (n.value > 0 && product > n.value && product - n.value <= invoiceDiscount + roundingSlack(q.value)) {
        out.push({ qtyMilli: q.value, unitMinor: u.value, netMinor: n.value, discountMinor: product - n.value, score: q.weight + u.weight + n.weight + 2, balanced: true });
      }
    }
  }

  /* الكمّيّةُ من المجموع ÷ السعر حين يكون عدداً صحيحاً — والخانةُ فارغةٌ أو لا يستقيم بها الضرب */
  if (!out.some((h) => h.balanced)) {
    for (const u of units) for (const n of nets.list) {
      if (u.value <= 0 || n.value <= 0) continue;
      const pieces = Math.round(n.value / u.value);
      if (pieces >= 1 && pieces <= 10_000 && near(pieces * u.value, n.value, Math.max(2, Math.ceil(pieces / 2)))) {
        consider({ value: pieces * 1000, weight: pieces === 1 && quantities.length > 0 ? -1 : 0.5 }, u, true);
      }
    }
  }

  /* والصافي المطبوعُ وحده فرضيّةٌ دائماً: الضربُ لا يستقيم، أو لا سعرَ مطبوعاً */
  for (const n of nets.list) {
    const q = quantities[0] ?? null;
    out.push({
      qtyMilli: q?.value ?? null,
      unitMinor: units[0]?.value ?? null,
      netMinor: n.value,
      discountMinor: 0,
      score: n.weight + (q?.weight ?? 0) + (units.length === 0 && q ? 2 : 0),
      /* لا سعرَ مطبوعاً فلا ضربَ يُفحَص: يشهد له مجموعُ البنود وحده */
      balanced: units.length === 0,
    });
  }
  if (out.length === 0 && quantities[0] && units[0]) {
    out.push({ qtyMilli: quantities[0].value, unitMinor: units[0].value, netMinor: times(quantities[0].value, units[0].value), discountMinor: 0, score: 1, balanced: false });
  }

  /* الأعلى درجةً لكلّ (كمّيّة، صافٍ)، وخمسٌ على الأكثر */
  const best = new Map<string, Hypothesis>();
  for (const h of out.sort((a, b) => b.score - a.score)) {
    const key = `${h.qtyMilli}|${h.netMinor}|${h.discountMinor > 0}`;
    if (!best.has(key)) best.set(key, h);
  }
  return [...best.values()].slice(0, 6);
}

/* ───────────────────────── الفاتورةُ كلُّها ───────────────────────── */

/** أقصى ما يُحمل من مجاميع جزئيّة — فواتيرُ المقهى دون الستّين بنداً */
const BEAM = 400;

/**
 * يختار لكلّ بندٍ فرضيّةً بحيث يبلغ المجموعُ صافيَ الفاتورة بأعلى درجة — وإن لم يبلغه
 * أيُّ اختيارٍ أُخذ الأعلى لكلّ بندٍ وحده.
 */
function chooseTogether(perLine: Hypothesis[][], targets: number[], slack: number): { picks: Hypothesis[]; anchored: boolean } {
  let states = new Map<number, { score: number; picks: Hypothesis[] }>([[0, { score: 0, picks: [] }]]);
  for (const options of perLine) {
    const next = new Map<number, { score: number; picks: Hypothesis[] }>();
    for (const [sum, state] of states) {
      for (const h of options) {
        const s = sum + h.netMinor;
        const score = state.score + h.score;
        const seen = next.get(s);
        if (!seen || seen.score < score) next.set(s, { score, picks: [...state.picks, h] });
      }
    }
    states = next.size <= BEAM ? next : new Map([...next].sort((a, b) => b[1].score - a[1].score).slice(0, BEAM));
  }
  const alone = [...states.values()].reduce((a, b) => (b.score > a.score ? b : a));
  const hits = [...states].filter(([sum]) => targets.some((t) => near(sum, t, slack))).map(([, s]) => s);
  if (hits.length === 0) return { picks: alone.picks, anchored: false };
  return { picks: hits.reduce((a, b) => (b.score > a.score ? b : a)).picks, anchored: true };
}

/**
 * خصمُ كلّ سطرٍ كما طُبع، بالمعنى الذي يبلغ به مجموعُ العمود `owed`: مبلغٌ للسطر، أو نسبة، أو مبلغٌ للوحدة.
 * وفارغةٌ إن لم يبلغه أيٌّ منها — والسطرُ الذي طُرح خصمُه في حسمه لا يُطرح منه ثانية.
 */
function printedDiscounts(cells: readonly LineCells[], picks: readonly Hypothesis[], owed: number): number[] {
  const column = (meaning: (amount: number, pick: Hypothesis) => number) => cells.map((c, i) => {
    const nums = numbersIn(c.lineDiscount ?? "");
    const amount = nums.length === 1 && picks[i].discountMinor === 0 ? minorOf(nums[0]) : null;
    return amount === null ? 0 : meaning(Math.abs(amount), picks[i]);
  });
  return [
    column((a) => a),
    column((a, p) => Math.round((p.netMinor * a) / 10_000)),
    column((a, p) => (p.qtyMilli === null ? 0 : times(p.qtyMilli, a))),
  ].find((c) => near(c.reduce((x, y) => x + y, 0), owed, linesSlack(cells.length))) ?? [];
}

export function solveInvoiceLines(cells: readonly LineCells[], anchor: InvoiceAnchor): SolvedLine[] {
  const { subtotalMinor, vatMinor, totalMinor } = anchor;
  /* مورّدٌ بلا ضريبة (أوراق الزيتون) لا يطبع سطرَها أصلاً — فغيابُها ليس «شاملاً لم يُقرأ» */
  const taxed = vatMinor !== null ? vatMinor !== 0 : subtotalMinor !== null && totalMinor !== null && totalMinor > subtotalMinor;
  const subtotal = subtotalMinor ?? (totalMinor !== null ? totalMinor - (vatMinor ?? 0) : null);

  const options = cells.map((c) => hypotheses(c, taxed, Math.abs(anchor.discountMinor ?? 0)));
  const solvable = options.map((o, i) => ({ o, i })).filter((x) => x.o.length > 0);
  const targets = subtotal === null ? [] : [subtotal];
  if (subtotal !== null && anchor.discountMinor) targets.push(subtotal + Math.abs(anchor.discountMinor));
  const slack = linesSlack(cells.length);
  const { picks, anchored } = chooseTogether(solvable.map((x) => x.o), targets, slack);

  /*
    بلغت الصافيَ + الخصم: مطبوعةٌ قبله، فيُطرح من كلّ سطرٍ نصيبُه — ما دُفع هو سعرُ الصنف. وإن كان في
    الورقة سطرٌ لا يستقيم بقيت كما نُسخت ليراها من يراجع، ويطرحه القيدُ (`resolveReadLines`).
  */
  const owed = anchored && subtotal !== null && picks.every((p) => p.balanced) ? picks.reduce((s, p) => s + p.netMinor, 0) - subtotal : 0;
  const shares = owed > slack ? discountShares(picks.map((p) => p.netMinor), printedDiscounts(solvable.map((x) => cells[x.i]), picks, owed), owed) : [];
  const chosen = new Map(solvable.map((x, k) => [x.i, shares.length === 0 ? picks[k] : {
    ...picks[k], netMinor: picks[k].netMinor - shares[k], discountMinor: picks[k].discountMinor + shares[k],
  }]));
  return cells.map((c, i) => {
    const h = chosen.get(i);
    const description = (c.description ?? "").trim();
    if (!h) return { description, quantity: c.quantity ?? "", unitPrice: c.unitPrice ?? "", lineTotal: "", lineDiscount: "", status: "PRINTED" as const };
    return {
      description,
      quantity: h.qtyMilli === null ? "" : quantityText(h.qtyMilli),
      unitPrice: h.unitMinor === null ? "" : moneyText(h.unitMinor),
      lineTotal: moneyText(h.netMinor),
      lineDiscount: h.balanced && h.discountMinor > 0 ? moneyText(h.discountMinor) : "",
      status: !h.balanced ? ("PRINTED" as const) : anchored ? ("PROVEN" as const) : ("BALANCED" as const),
    };
  });
}
