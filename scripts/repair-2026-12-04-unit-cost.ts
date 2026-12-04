/**
 * «سعر الوحدة من الفواتير لا يُصدَّق» (أحمد، ٤ ديسمبر ٢٠٢٦: «حل المشكلة هذي»):
 *
 *   • Colombia natural ٧٠٠ للكيلو والكتالوج ١٠٠: كوهي INV1895 قُرئ «1 × 700»، ونصُّ الفاتورة فيه
 *     «100.00» و«kg» — فهو ٧ كيلو × ١٠٠ والمجموعُ كما هو (`correctInvoiceLine`).
 *   • Colombia grabes ٦٤٠ للكيلو والكتالوج ١٥٥: «كولوميب عنب ارياع» ٢ × ١٦٠ رُبط بعبوة ٢٥٠ جم،
 *     و١٦٠ سعرُ الكيلو عند المحمصة نفسها في الشهر نفسه («عنبر»). أحمد طلب أرباعاً — فالوحدةُ
 *     كيلو في أربعة أرباع: ٤ × ٢٥٠ جم (`savePurchaseLink`).
 *
 * ثمّ يُعاد الفحصُ الصباحيّ (`checkUnitCosts`). بلا العلم قراءةٌ وحدها، والتشغيلُ الثاني لا يغيّر شيئاً.
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { invoiceLines, supplierProducts } from "@/db/schema";
import { checkUnitCosts } from "@/services/daily-checks.service";
import { savePurchaseLink } from "@/services/inventory-purchase-link.service";
import { correctInvoiceLine } from "@/services/invoice-correction.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const NATURAL_LINE = "5bd8183b-c302-47de-934e-014ad2afa85a";
const QUARTERS_SP = "a0cc9200-745d-4947-907b-d04b9b94d7f1";

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "").host);
  const write = writeAllowed();

  const [line] = await db.select({ qty: invoiceLines.qty, unit: invoiceLines.unitPriceMinor, total: invoiceLines.lineTotalMinor })
    .from(invoiceLines).where(eq(invoiceLines.id, NATURAL_LINE));
  console.log("Colombia Natural INV1895:", line);
  if (line && line.qty !== "7.000") {
    if (write) console.log("  ←", await db.transaction((tx) => correctInvoiceLine(tx, { lineId: NATURAL_LINE, quantity: "7" }, OWNER)));
    else console.log("  سيصير ٧ × ١٠٠");
  }

  const [sp] = await db.select({ productId: supplierProducts.productId, pack: supplierProducts.packSize, q: supplierProducts.contentQuantity, u: supplierProducts.contentUnit, name: supplierProducts.displayName })
    .from(supplierProducts).where(eq(supplierProducts.id, QUARTERS_SP));
  console.log("الأرباع:", sp);
  if (sp?.productId && !(sp.pack === "4.000" && sp.q === "250.000" && sp.u === "G")) {
    if (write) console.log("  ←", await savePurchaseLink({ supplierProductId: QUARTERS_SP, productId: sp.productId, packSize: "4", contentQuantity: "250", contentUnit: "G" }, OWNER));
    else console.log("  سيصير ٤ × ٢٥٠ جرام");
  }

  if (write) console.log("الفحصُ الصباحيّ الآن:", await checkUnitCosts());
  else console.log("\nقراءةٌ وحدها. للكتابة أضف --i-know-this-is-production");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
