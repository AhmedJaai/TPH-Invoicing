/** كلامُ «أنت والسوق» من مكانٍ واحد: «النموّ» والرئيسيّةُ والطابورُ والمستشار تقول الجملةَ نفسَها. */
import { pct } from "@/lib/growth/words";
import { FLAT_BP, type MarketCompare } from "./compare";

const moved = (bp: number) => (Math.abs(bp) < FLAT_BP ? "بقي قريباً مما كان" : bp > 0 ? `زاد ${pct(bp)}` : `نزل ${pct(bp)}`);

/** «إنفاق الناس … زاد ٢٪ في الأسابيع نفسها، فالنقص من عند المقهى لا من السوق.» */
export function marketVerdict(m: MarketCompare): string {
  const market = `إنفاق الناس في مطاعم المملكة ومقاهيها ${moved(m.marketBp)} في الأسابيع نفسها`;
  if (m.blame === "CAFE") return m.cafeBp < 0 ? `${market}، فالنقص من عند المقهى لا من السوق.` : `${market}، والمقهى لم يزد معه.`;
  if (m.blame === "MARKET") return `${market}، فالمقهى نزل مع السوق ولم ينزل وحده.`;
  if (m.blame === "BOTH") return `${market}، والمقهى نزل أكثر منه: جزء من النقص من السوق وأكثره أو بعضه من عند المقهى.`;
  if (m.blame === "AHEAD") return m.cafeBp < 0 ? `${market}، والمقهى نزل أقل منه.` : `${market}، والمقهى أحسن منه.`;
  return `${market}، والمقهى مثله.`;
}

/** «ومنذ أفضل أسابيعه نزل المقهى ٢٩٪، والسوق زاد ١٪.» — `null` لا يُقال حين يتقاربان. */
export function sinceBestLine(m: MarketCompare): string | null {
  const b = m.sinceBest;
  if (!b || b.cafeBp > b.marketBp - FLAT_BP * 2) return null;
  return `ومنذ أفضل أسابيع المقهى ${b.cafeBp < 0 ? "نزلت" : "زادت"} مبيعاته ${pct(b.cafeBp)}، والسوق ${moved(b.marketBp)}.`;
}
