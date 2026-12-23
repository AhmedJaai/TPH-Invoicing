/**
 * لماذا ارتفعت المشتريات؟ — «+61٪» وحدَها تُقلق ولا تُجيب. فيُقال من أيّ شيءٍ هي: بضاعةٌ تكفي شهوراً بعد
 * هذا الشهر (١٢٬٥٠٠ كوبٍ بثمانية آلاف)، وتجهيزاتٌ وأدواتٌ ليست بضاعة. وما بقي مشترياتٌ معتادة لا تُشرح.
 *
 * وصفٌ لا اتّهام: شراءُ كمّيّةٍ أكبر بسعرٍ أقلّ قرارٌ صحيح؛ والمهمّ ألّا يُقرأ ارتفاعاً في كلفة ما يُباع.
 */
import type { BalanceItem } from "./stock-balance";
import { longCover } from "./stock-balance";

/** لا يُشرح ارتفاعٌ دون هذا، ولا جزءٌ دون عُشر المشتريات: الشرحُ يطول والأثرُ صغير. */
export const WHY_RISE_PCT = 10;
const WORTH_SHARE = 10;

export interface PurchaseWhy {
  /** ما اشتُري في الشهر ويكفي إلى ما بعد شهرين، وأكبرُه باسمه. `null` لا يستحقّ الذكر. */
  stockedUp: { minor: number; topName: string; topDays: number } | null;
  /** تجهيزاتٌ وأدواتٌ وصيانةٌ ومنظّفات. */
  notGoods: number | null;
}

export function explainPurchases(
  purchasesMinor: number,
  items: readonly Pick<BalanceItem, "productId" | "name" | "baseUnit" | "cover" | "purchasedMinor">[],
  notGoodsMinor: number,
): PurchaseWhy | null {
  const worth = (minor: number) => minor * WORTH_SHARE >= purchasesMinor;
  const bought = new Map(items.map((x) => [x.productId, x.purchasedMinor ?? 0] as const));
  /* ما على الرفّ من شراءٍ أقدم ليس من مشتريات هذا الشهر */
  const long = longCover(items).map((x) => ({ ...x, minor: Math.min(x.beyondMinor, bought.get(x.productId) ?? 0) }))
    .filter((x) => x.minor > 0).sort((a, b) => b.minor - a.minor);
  const minor = long.reduce((s, x) => s + x.minor, 0);
  const stockedUp = long.length > 0 && worth(minor) ? { minor, topName: long[0].name, topDays: long[0].daysLeft } : null;
  const notGoods = worth(notGoodsMinor) && notGoodsMinor > 0 ? notGoodsMinor : null;
  return stockedUp === null && notGoods === null ? null : { stockedUp, notGoods };
}
