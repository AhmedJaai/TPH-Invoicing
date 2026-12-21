/**
 * نصُّ الـPDF بأعمدته — ما يراه القارئ في الجدول، لا سلسلةُ كلمات.
 *
 * كان النصُّ يُرسَل صفوفاً تفصل بين قطعها مسافتان، والقطعةُ ما يعطيه الملفّ: بعضُ أنظمة
 * المورّدين (كوهي · أوراق الزيتون · زاكوباك · المحمصة الغربية) يكتب **حرفاً حرفاً**، فتصل
 * الكلمةُ «ا  ل  ق  ه  و  ة» بترتيبٍ مقلوب، ولا يُعرف أين تنتهي خانةٌ وتبدأ أخرى — فتُقرأ
 * الكمّيّةُ من عمود السعر.
 *
 * والعرضُ معلومٌ لكلّ قطعة، فيُقاس الفراغُ بينها بارتفاع الخطّ: متلاصقان كلمة، ومتقاربان
 * خانة، وفراغٌ واسعٌ حدُّ عمود (« | »). والعربيُّ داخل خانته يعود إلى ترتيبه المنطقيّ وحده،
 * فيصحّ الصفُّ ثنائيُّ اللغة بطرفيه.
 *
 * ولا يُمَسّ `bank/parsers/pdf-text.ts`: كشوفُ البنك وهويّةُ حركاتها مبنيّةٌ على صفوفه.
 */
import { MAX_TEXT_PAGES } from "@/lib/bank/parsers/pdf-text";

/** قطعةُ نصٍّ كما كتبها الملفّ، بموضعها وعرضها وارتفاع خطّها. */
export interface PdfGlyph {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
}

export interface PdfGlyphs {
  glyphs: PdfGlyph[];
  pageCount: number;
  pagesRead: number;
}

/** ما بين حروف الكلمة الواحدة: دون سُدس ارتفاع الخطّ */
const GLUE_GAP = 0.16;
/** ما بين خانتين: قريبٌ من ارتفاع الخطّ فما فوق — والمسافةُ بين كلمتين نحو ربعه */
const CELL_GAP = 0.9;
/** أقربُ من هذا رأسيّاً صفٌّ واحد (نسبةً إلى ارتفاع الخطّ) */
const ROW_GAP = 0.45;
/** ارتفاعُ خطٍّ حين لا يصرّح به الملفّ */
const FALLBACK_HEIGHT = 8;

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;
const LATIN = /[A-Za-z]/;
/** ما يُقرأ يساراً إلى يمين ولو داخل كلمةٍ عربيّة: رقمٌ وفواصلُه ورمزٌ لاتينيّ */
const LTR_PIECE = /^\(?[\p{N}.,٫٬A-Za-z%/-]+\)?$/u;
const NUMBER_PIECE = /^[\p{N}.,٫٬-]+\)?$/u;

export async function extractPdfGlyphs(buffer: Buffer): Promise<PdfGlyphs> {
  const { getDocumentProxy } = await import("unpdf");
  const doc = await getDocumentProxy(new Uint8Array(buffer));
  const glyphs: PdfGlyph[] = [];
  const pagesRead = Math.min(doc.numPages, MAX_TEXT_PAGES);
  try {
    for (let page = 1; page <= pagesRead; page++) {
      const content = await (await doc.getPage(page)).getTextContent();
      for (const item of content.items) {
        if (!("str" in item) || item.str.trim() === "") continue;
        const [a, b, , d, x, y] = item.transform as number[];
        glyphs.push({
          text: item.str,
          x, y,
          width: item.width || 0,
          height: item.height || Math.hypot(a, b) || Math.abs(d) || FALLBACK_HEIGHT,
          page,
        });
      }
    }
    return { glyphs, pageCount: doc.numPages, pagesRead };
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}

interface Piece {
  text: string;
  /** ملتصقٌ بما قبله على الصفحة — جزءٌ من كلمته */
  glued: boolean;
}

/** يعكس قائمةً ويُبقي سلاسلَ ما يُقرأ يساراً بترتيبها. */
function reverseKeeping(items: readonly string[], keep: (s: string) => boolean, joiner: string): string {
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length > 0) out.push(run.reverse().join(joiner));
    run = [];
  };
  for (let i = items.length - 1; i >= 0; i--) {
    if (keep(items[i])) run.push(items[i]);
    else {
      flush();
      out.push(items[i]);
    }
  }
  flush();
  return out.join(joiner);
}

/** قوسٌ قبل رقمٍ جزءٌ منه: «(900.00)» مدفوعٌ، فإن لحق بالكلمة العربيّة قبله صار «900.00) ر.س(». */
function bracketNumbers(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const next = pieces[i + 1];
    if (pieces[i].text !== "(" || !next || !NUMBER_PIECE.test(next.text)) {
      out.push(pieces[i]);
      continue;
    }
    const closes = !next.text.endsWith(")") && pieces[i + 2]?.text === ")";
    out.push({ text: `(${next.text}${closes ? ")" : ""}`, glued: false });
    i += closes ? 2 : 1;
  }
  return out;
}

/** قطعُ خانةٍ واحدة من ترتيبها على الصفحة (يسارٌ إلى يمين) إلى ترتيب قراءتها. */
function cellText(pieces: readonly Piece[]): string {
  const words: string[][] = [];
  for (const p of bracketNumbers(pieces)) {
    if (p.glued && words.length > 0) words[words.length - 1].push(p.text);
    else words.push([p.text]);
  }
  /* حروفُ الكلمة العربيّة المفرَّقة تُعكَس، والرقمُ داخلها يبقى */
  const joined = words.map((w) =>
    w.some((t) => ARABIC.test(t)) ? reverseKeeping(w, (t) => LTR_PIECE.test(t), "") : w.join(""));
  if (!joined.some((w) => ARABIC.test(w))) return joined.join(" ");
  /* الخانةُ عربيّة: كلماتُها تُعكَس، والعبارةُ اللاتينيّة داخلها تبقى بترتيبها */
  const read = reverseKeeping(joined, (w) => !ARABIC.test(w) && LATIN.test(w), " ");
  /* والقوسان حول كلمةٍ عربيّة يُرسمان معكوسَين: «)فرع(» ← «(فرع)» */
  return /^[^(]*\)[^()]*\([^)]*$/.test(read) ? read.replace(/\)([^()]*)\(/, "($1)") : read;
}

/** صفوفُ المستند من أعلاه إلى أسفله، وخاناتُ الصفّ من يسار الصفحة إلى يمينها بينها « | ». */
export function layoutColumns(glyphs: readonly PdfGlyph[]): string {
  const out: string[] = [];
  for (const page of [...new Set(glyphs.map((g) => g.page))].sort((a, b) => a - b)) {
    /*
      NFKC: ملفّاتٌ كثيرة تخزّن العربيّة بأشكال العرض (ﻣﺆﺳﺴﺔ) لا بحروفها — نصّان مختلفان
      بايتاً، والمطابقةُ كلُّها على الأسماء. وهو توحيدُ مدخَلٍ يُقرأ لا كتابةٌ فوق دليل.
    */
    const sorted = glyphs.filter((g) => g.page === page)
      .map((g) => ({ ...g, text: g.text.normalize("NFKC") }))
      .sort((a, b) => b.y - a.y || a.x - b.x);

    const rows: { y: number; height: number; glyphs: PdfGlyph[] }[] = [];
    for (const g of sorted) {
      const row = rows.find((r) => Math.abs(r.y - g.y) <= Math.max(2, Math.min(r.height, g.height) * ROW_GAP));
      if (row) row.glyphs.push(g);
      else rows.push({ y: g.y, height: g.height, glyphs: [g] });
    }

    for (const row of rows.sort((a, b) => b.y - a.y)) {
      const cells: string[] = [];
      let pieces: Piece[] = [];
      let end = -Infinity;
      for (const g of row.glyphs.sort((a, b) => a.x - b.x)) {
        const gap = g.x - end;
        if (pieces.length > 0 && gap > g.height * CELL_GAP) {
          cells.push(cellText(pieces));
          pieces = [];
        }
        pieces.push({ text: g.text.trim(), glued: pieces.length > 0 && gap < g.height * GLUE_GAP && !/^\s/.test(g.text) });
        end = Math.max(end, g.x + g.width);
      }
      if (pieces.length > 0) cells.push(cellText(pieces));
      out.push(cells.join(" | "));
    }
  }
  return out.join("\n");
}
