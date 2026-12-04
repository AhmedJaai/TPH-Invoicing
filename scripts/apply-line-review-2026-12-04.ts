/**
 * تطبيقُ «مراجعة القراءة» بإذن أحمد (٤ ديسمبر ٢٠٢٦): «طبّق الاقتراحات كلها، بالنسبة للكولومبي العنب
 * انا فعلا طلبت ارباع».
 *
 * بالأبواب التي تستدعيها الأزرار نفسها — مسجَّلةً وقابلةً للتراجع:
 *   • كلُّ اسمٍ قُرئ بصيغةٍ أخرى ← `mergeSupplierItems` (يُفكّ بـ«فصل الصيغة»).
 *   • «Brazil Chocolate» في INV1856 ← `correctInvoiceLine` بكمّيّة ٢ (المجموعُ كما هو).
 *   • «كولوميب عنب ارياع» لا يُمسّ: يُسكَت سؤالُه بقرارٍ مكتوب (`alert_resolutions`) كما يفعل «القراءة صحيحة».
 * والمقفلان بلا اقتراح يُتركان. والتشغيلُ الثاني لا يغيّر شيئاً: الاقتراحُ يُعاد اشتقاقُه من القاعدة.
 *
 *   npx tsx scripts/apply-line-review-2026-12-04.ts                         ← قراءةٌ وحدها
 *   npx tsx scripts/apply-line-review-2026-12-04.ts --i-know-this-is-production
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { alertResolutions } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { DISMISSED } from "@/lib/signal-decisions";
import { correctInvoiceLine } from "@/services/invoice-correction.service";
import { loadLineReview, type LineReview } from "@/services/line-review.service";
import { mergeSupplierItems } from "@/services/supplier-item-merge.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const APPROVAL = "أحمد، ٤ ديسمبر ٢٠٢٦: «طبّق الاقتراحات كلها، بالنسبة للكولومبي العنب انا فعلا طلبت ارباع»";

/** ما عُرض على أحمد فأذن فيه — وما ظهر بعده («بلند» ← «بلند سربيس و») يبقى له في التبويب. */
const APPROVED_NAMES = new Set([
  "بنسوم طرة", "النكات 1*6", "1000 سبورت مغلفة", "أكياس نفايات مقاس 30", "أكياس نفايات مقاس 55",
  "حامل اكواب ثاني تعبئة 250", "كلوب [ZFG0253] ساندوتش [ZFG0253] Club Sandwiches.Z2", "حليب قليل الدسم J1.75 لتر",
]);

const summary = (r: LineReview) =>
  `أسماء ${r.nameMisreads.length} · كمّيّات ${r.qtySuspects.length} (المفتوح ${r.qtySuspects.filter((s) => !s.closed).length}) · ربطٌ يخالفه السعر ${r.priceContradictions.length}`;

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "").host);
  const write = writeAllowed();
  const before = await loadLineReview();
  console.log("قبل:", summary(before));

  for (const m of before.nameMisreads) {
    if (!APPROVED_NAMES.has(m.fromName)) {
      console.log(`يُترك (لم يُعرض على أحمد): ${m.supplierName} · «${m.fromName}» ← «${m.intoName}»`);
      continue;
    }
    console.log(`${write ? "دمج" : "سيُدمج"}: ${m.supplierName} · «${m.fromName}» ← «${m.intoName}»`);
    if (write) {
      const out = await db.transaction((tx) => mergeSupplierItems(tx, { supplierId: m.supplierId, from: m.fromKey, into: m.intoKey }, OWNER));
      console.log(`   نُقل ${out.linesMoved}`);
    }
  }

  for (const s of before.qtySuspects) {
    if (s.invoiceNumber === "INV1856" && s.proposal?.kind === "QTY" && !s.closed) {
      const qty = String(s.proposal.qtyMilli / 1000);
      console.log(`${write ? "تصحيح" : "سيُصحَّح"}: ${s.supplierName} · ${s.invoiceNumber} · «${s.description}» ${s.qtyText} ← ${qty}`);
      if (write) {
        const out = await db.transaction((tx) => correctInvoiceLine(tx, { lineId: s.lineId, quantity: qty }, OWNER));
        console.log(`   الكمّيّة ${out.qty} · سعر الوحدة ${out.unitPriceMinor}`);
      }
    } else if (s.invoiceNumber === "301785150" && s.proposal?.kind === "PACK") {
      console.log(`${write ? "إسكات" : "سيُسكَت"}: «${s.description}» — العبوةُ ٢٥٠ جم صحيحة، طُلبت أرباعاً`);
      if (write) {
        await db.transaction(async (t) => {
          const [prev] = await t.select().from(alertResolutions).where(eq(alertResolutions.key, s.key)).for("update");
          await t.insert(alertResolutions)
            .values({ key: s.key, decision: DISMISSED, note: APPROVAL, userId: OWNER })
            .onConflictDoUpdate({ target: alertResolutions.key, set: { decision: DISMISSED, note: APPROVAL, userId: OWNER, at: new Date() } });
          await recordAudit({
            actorId: OWNER, action: "ALERT_RESOLVED", entityType: "alert", entityId: s.key,
            before: prev ? { القرار: prev.decision, الملاحظة: prev.note } : null,
            after: { الملاحظة_المحسوبة: "كمية غير معتادة", القرار: "أسكتت", السبب: APPROVAL },
          }, t);
        });
      }
    } else {
      console.log(`يُترك: ${s.supplierName} · ${s.invoiceNumber} · «${s.description}»${s.closed ? " (شهر مقفل، بلا اقتراح)" : ""}`);
    }
  }

  if (write) console.log("بعد:", summary(await loadLineReview()));
  else console.log("\nقراءةٌ وحدها. للكتابة أضف --i-know-this-is-production");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
