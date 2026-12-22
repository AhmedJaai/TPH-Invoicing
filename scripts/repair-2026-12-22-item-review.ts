/**
 * مراجعةُ أصناف الفواتير كلِّها (٢٢ ديسمبر ٢٠٢٦) — بطلب أحمد: «سوّ نفس المراجعة على كلّ الشهور والفواتير والتصنيفات».
 *
 * ٤٤١ صنفَ مورّدٍ في ٥١٠ فواتير، قوبل كلٌّ منها بورقته. فيُكتب ثلاثةُ أشياء، ولا يتغيّر مبلغٌ ولا كمّيّةٌ في فاتورة:
 *
 * ١. **ما هو**: صابونٌ أو أداةٌ أو طاحونةٌ أو بضاعة (`setItemKind`) — ليذهب ثمنُه إلى بابه في الربح.
 * ٢. **ربطُ الجرد**: ماءُ أوسكا كان مربوطاً بصنف القائمة لا بصنف المخزون، وحليبُ اللوز بالشوفان… (`savePurchaseLink`).
 * ٣. **الاسمُ الواحد**: للحليب عشرةُ أسماء وللماء خمسةَ عشر، بحسب من قرأ الفاتورة (`renameSupplierItem`).
 *    وحليبان منها كُتبت عبوتُهما لتراً ونصفاً وعلى الورقة ١٫٧٥ — يصحّان بالدمج في صنفهما.
 * ٤. **حوالةٌ واحدة** (١٨ أغسطس، ٦٩١ ريالاً) دفعتُها لـ«مختبرات القهوة» وحركةُ البنك باسم مورّدٍ آخر — الاسمُ وحده يُصحَّح.
 *    نسبُ مالٍ في شهرٍ مقفل، فلا يُكتب إلّا بإذنه: `--with-bank-name`.
 *
 * يُعطي النتيجةَ نفسها إن شُغّل مرّتين: ما غاب دُمج من قبل، وما حكم فيه إنسانٌ بعدنا لا يُمسّ. وبلا العلم يقرأ ولا يكتب.
 *   npx tsx --env-file=.env scripts/repair-2026-12-22-item-review.ts [--i-know-this-is-production]
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, bankTransactions, counterparties, invoiceLines, payments, supplierProducts } from "@/db/schema";
import type { ItemKind } from "@/lib/finance/item-kind";
import { ITEM_KIND_LABEL, ITEM_KINDS } from "@/lib/finance/item-kind";
import { normalizeItem } from "@/lib/items";
import type { StoredUnit } from "@/lib/unit-conversion";
import { recordAudit } from "@/lib/audit";
import { savePurchaseLink } from "@/services/inventory-purchase-link.service";
import { setItemKind } from "@/services/item-kind.service";
import { moveInvoiceLineToItem, renameSupplierItem } from "@/services/supplier-item-merge.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const WHY = "قُوبل بورقته في مراجعة ٢٢ ديسمبر ٢٠٢٦ (بطلب أحمد، نفّذه Claude)";

/** ما هو كلُّ صنف — قُرئت فاتورتُه أوّلاً، ولم يُحكم عليه باسم مورّده. */
const KINDS: Readonly<Record<ItemKind, readonly string[]>> = {
  SUPPLIES: [
    "7ad94ee1-4d47-42e2-b096-f8d129751591", // اتوكات 6*1
    "6c17a382-41d3-41c5-9fe0-99318ecd9b2f", // أكياس نفايات مقاس 30 10كيلو
    "19dd89e2-bc18-4da0-8569-e33b74c2fdf5", // (نابكن 30*30 )50*40
    "7aface96-09ed-40c2-b850-41c539edfaa9", // أكياس نفايات مقاس 55 10كيلو
    "03b14efc-aefc-4eef-9502-08a532bba267", // مناديل 1*6
    "954bbad4-eaee-4d37-b1c3-bd2484a42966", // رول كاشير 10*10
    "73ec166c-1bf1-4cb5-a7a5-8b2daf1f5291", // موب شعر
    "1698a7d1-53ff-455d-ac2d-cbd8c22b3582", // رول ازرق 475قطعة 5كيلو
    "7e4b1559-4cba-4169-b0ae-780bc6bbed5f", // اتوکات 6*1
    "edb9f82a-f250-4e09-81fc-3cc30d1a8f39", // اسود بشفين تعبئة 70 ل قفازات
    "dc9b1045-ae54-4d81-b56a-249dacf18639", // اسود يشفين تعبئة 70 L قفازات
    "453e9dc8-389a-49bf-93f3-040af55ba6a0", // نايكن 30*30 (50*40)
    "2edb8fa1-c892-4f28-a768-0d1c1cefeef5", // ورق زبدة رول مقاس 45
    "350a303d-9f51-4959-9d72-a6448b01125f", // قفازات يشفي ناسود L 100 تعبئة
    "a96fe6a4-9ce5-403f-a899-587d65c56e63", // معطر جو ml
    "0839ffdc-11bb-472a-b9d0-22ece063b58b", // زاكو 1000 اسود تعبئھ
    "fb9faa13-6bae-4a61-b72b-f408d59bb541", // رول كاشير10*10
    "f837bf32-0cf0-4896-ab33-9b3384be0b97", // اكياس نفايات مقاس 55*10 جالون
    "7c9e8325-cc2e-446d-86dd-ece75d831414", // اسود شيفن تعبئة 1.70 قلات
    "b93c2aa3-2ef5-4c25-b7a8-b5a196731dc7", // نابكن (50*30) 30*40
    "8a594a35-a030-4215-8216-bf7d98b90a94", // رول أزرق 475 قطعه 9كيلو
    "ca77423a-b743-4a33-8998-efdceb05b4af", // نايلون (30*30) 40*50
    "8a7338b8-841f-4faa-ae0c-995647e4b754", // تغليف (40*50) 30*30
    "62f46e5b-c770-433f-b2c9-c32c57979237", // داك 3لتر 6*4
    "05490314-d470-49b9-a8a5-84ece03932f1", // موبي 1*12 صابون يد
    "d58e0bd6-9268-4bff-a0a7-dc0288d1b183", // اسود بشقين تعبئة 1.70 قفازات
    "4e330bd8-7b43-41d2-8f22-b3d2a475844e", // مكنسة ناعم
    "87d09471-cfd1-483a-9fb8-6ca90950b54d", // مظهر الحرم كلير لتر 3*6
    "4153e532-9171-4be5-aa27-265df2d4cff1", // مطهر الحرم كلينر 3لتر 6*3
    "5c018021-6e0d-49cb-9e0f-34e4e6abece5", // أكياس نفايات مقاس 70 10 كيلو
    "35934c49-5186-4426-b1dc-f265913137b4", // منظف زجاج 4*4 مع بخاخ لكل جالون مجاني
    "a9ac6498-8ccf-4341-9705-3159c7a33017", // مساحات زجاج مع العصا
    "d24b4669-4a61-4617-8e15-ff62856fb6af", // جنتو مطهر ومنظف 3لتر
    "b21f6308-4c89-4f61-8aa4-bead0bb5c512", // صابون رغوه
    "349c7130-8594-4094-862b-d59a847de5e4", // سيترس بخاخ المزيل الشامل
    "5e9d223a-45f7-4a74-8043-26311d2498b5", // سنك اخضر
    "2332def2-c59f-4e67-9332-f48187ac6467", // Espresso Clean Machine 150 Tablets / ماكينة اسبريسو 150 قرص
    "72849671-133c-4069-96c4-6b4cb795ff53", // Cafetto Espresso Clean Powder 1K / بودره تنظيف المكائن 1 كافيتو
    "4585a88d-a29c-4852-83e1-cb48a6ac9f69", // Mask/ ك م ا م ة ا س و د
    "2a9a4f4f-2cf9-4e00-b4d7-7eb5771cce35", // LAFFETTO كوب منقط 450 مل
    "20707483-485f-4b76-81ab-71e483606a8f", // ركة تنظيف مكان 1 كج - CAFETTO
    "13604c71-5b3a-48ab-815b-3f1070766627", // PULY - بنك 1 كجم
    "c1142785-44ea-482c-82d1-cddcbd0283d0", // PULY - منطقة، بولي ستيم 1 لتر
    "d772e627-6032-48b8-b802-c0d3a623d458", // زبلة تشغيل مقاس 20x20 من ميدرو 2.00 حبه
    "1fdbe0e2-3480-4564-b65d-2ce7f318026b", // طباعة لاصق
    "77893e86-ec9c-49c2-8742-07b738bff87a", // طباعة لاصق يوفي
  ],
  TOOL: [
    "b2226b1c-e710-4883-8629-3cea22730a7b", // مكينة صابون فوم
    "7efc5a89-f62b-4726-afc6-3818d856d214", // عربية موب
    "c861eef4-5641-4af5-8c42-7ab43c84cbf6", // حجر تقديم مربع MSI.2020-USS
    "dcfc217c-ec33-496f-8992-dd08d3f03aec", // حبه طقم مفكات اصفر تقبل 5042/6833
    "0518e264-116f-44a1-9efb-f628d98df643", // ( 450302 لتر ) 8 + 8 حبة حافظة عصير
    "1125763a-dd9c-4487-85f8-c0103621e3af", // سخان ساندويش مفرد 33 سم ماليزي
    "730cc190-c960-4a63-aace-c69e6e49d376", // ميزان تايمور بيتك ٦ اسود (2.00 حبة)
    "6bb7270f-7994-4890-8c52-c0b4ff0e23b9", // حافظة قهوة و شاي IVlife للمشروبات الحارة و الباردة مع ميزان لتر 10/6 ح
    "15ee3fff-1bb4-4e44-9264-4a166a77422c", // كابست تشارلز دريبك تقديم TC5 750 (750 مل)
    "8d0d3e9a-cd35-4f2c-bfb6-c15e5e1a0686", // باسكت احترافي 20-18 جراب مقاس 58 ملم من ميدرو 3.00 حبه
    "9723ff87-6e01-47b6-bc83-c08c37019c45", // ميزان رقمي دقيق لتحضير القهوة المختصة - ميبو (2.00) حبة
    "457e8d44-a458-4668-b4d3-fe192cd631e6", // Coffee ceramic cups set of 6pcs K-2983 ( 1.00 ) حبة
    "fc3370a9-cd68-4f9b-8e75-2fd1b247081e", // مزيان لتحضير قهوة الكروم مع موكا لون أبيض (١٢٠٠) حبة
    "f3726b63-d26b-4974-92fa-42308d931e90", // موزع قهوة اسود 58مم / Coffee Distributer 58mm
    "29d5edc2-bff2-403c-9d43-3c0dba00d483", // مبخار برجلين 2 شوت / Double Spout 2 Shot Glass 699 مصبب
    "aca6bb90-5824-43a5-85b9-09ed65ec8058", // فرشة تنظيف وجهين / Double Head Coffee Brush
    "b714612d-6f9f-44f3-a057-d6e53c1ff2f5", // فرشاة تنظيف / Grounhead Cleaning Brush 58mm
    "cb5035ef-a044-4997-9d30-ba0cd0b8b21f", // قارورة كتشب 16 اونز ابيض / Squeeze Bottle White 16Oz
    "7d8958e9-6a32-4ec6-ae4d-cc7f099559fd", // حامل فلتر بلاستيك / Plastic Filter Box
    "86e2751a-4dbc-4dbd-a604-34461ca47109", // جلدة تنظيف بار القهوة 30*15 / Bar Mat 30x15 Black
    "488b8bb0-e4ae-4276-b82c-72ce2a2f36c6", // جلدة تنظيف بار القهوة 8*60 / Bar Mat 60*8
    "b4f4c091-b131-4ccd-b9cc-564163e2e147", // ملعقة بار 32مل ستانلس ستيل / Bar Spoon Twist 32ml Stainless Steel
    "502c733d-1f4d-40c1-8ee6-80512496f6ad", // كوب سيفون ولطله / Logo Cup/Insulated Coffee Mug CF-M1017 / CF-M1017
    "d16c1b06-a7d0-48f5-9916-1cff23c58306", // رجاجة بخاخ حبوب القهوة / Coffee Bean Spray Bottle
    "47849597-e1fa-4b96-b5a0-21933dbf13fe", // تباسي 20*30سم
    "e780787d-51dd-436a-bd61-f3ce19d24e38", // تباسي خشب 33*25سم
    "7f54add5-cf8a-4568-8a4a-51935999c00f", // تبسي تقديم خشب
    "b9cc3bfa-7b27-4e93-9c59-ab3456ae832d", // V60 اسبريسو 58
    "daa03c2c-ada7-4e64-b140-1e07fef92db4", // فنج هاريو V60 مقاس 02 سوين اسود
    "ab5e9a8f-211f-4a4b-854e-4ba45c923dff", // سيرفر قهوة CAFEC 750 مل
    "04850d91-b801-41a4-bd11-9cce4a287978", // بوكس دبل شوت
    "a81fa7cd-8c78-4a12-9d89-93b3693fde08", // تامور - قهوة ٤٢ بالبن السود الشفاف
    "775740ed-78e7-4858-8d60-7c342dc2fbbc", // PUMP AIR
    "d15373de-0e53-48d8-b62d-68fb0bcd4267", // شيكر اسنابل 750 مل
    "a7639101-ef65-4875-a857-6199cecc1861", // بين العربي
    "c1eb7a41-7dfe-4e97-8e37-49fc49c3af4d", // وسط وملون ماشا W5062-CF
    "ef054248-776c-478c-aa33-52d9512a5e54", // كيك وسادة مانشا CF W062
    "ec18e166-d2b7-467a-9301-21da0f0a4302", // صفائح Davinci
    "54632466-a2c7-4d8f-9029-4a6977dac71e", // فنجان BK 02/V019 - CF
    "7e84fc28-9567-4e87-b339-4b00cdd0b932", // حبوب باسفيك BK 02/V019 - CF
    "d786facb-70e2-4a91-b862-edc95e9b0ed5", // قهوة - تاديه الاحترافي برو لون اسود
  ],
  UPKEEP: [
    "67a37072-2441-42c3-9cf9-fc14b4c24c5a", // 16.20L BASE C جرين مت GREEN MATT -BASE C- 16.20L
    "81a7d994-1118-456a-a58d-93f34d8fd94a", // Autumn Leaves OR-0394
    "c102fcc1-aa12-49fb-8b82-2a053f848251", // 3.0L BASE C-1 جازيت الفلات JAZETAL FLAT -BASE C-1- 3.0L
    "d1b2092e-0a3a-48bf-adc6-784ec2462705", // 25.0 سكيمو KG WHITE SKIMO -WHITE- 25.0KG
    "58f39041-8605-4f91-a4d9-bfc729030d1a", // 13000344 2.50L 507 ثينر THINNER 507 2.50L 448
    "026f88ab-cb7a-4d94-af08-f7f476b29a12", // 8015 رول دهانات مائية نورسين ROLL PAINT WATER NORSEEN 8015
    "f9e262c8-8e43-4f32-a329-ecb7f9ab0afc", // بوصة 3 فرشة دهان بريميوم يد ازرق PAINTING BRUSH BLUE HAND 3
    "9884b5d1-eb12-408e-95c1-da52f044f180", // 12000842 150 ورق صنفرة الشرق الاوسط مقاس GRINGING PAPER MIDLE EAST 150
    "b45c6b54-11d3-4bd4-840c-f6401579e61c", // 12000841 180 ورق صنفرة الشرق الاوسط مقاس GRINGING PAPER MIDLE EAST 180
    "602d30c9-795e-4f35-8601-76b90115d6a9", // غيار رول زاوية أصفر خط نم ر ()(--)(PIECE) MINI ROLL YELLOW TIGER
    "bd182e2d-7f21-437f-bcb7-542293825d16", // ستائر معدنية الزهراء 2.5 م ALZAHRA-50
    "219f5516-9313-4cdf-8d0a-83e4f04c2639", // توصيل و تركيب 02
    "16cec0f0-faec-4cf9-b940-70f2235a0f48", // كاسات بلاستيك 8 اونص
    "b5e39d1c-0e44-4b5c-b27e-f24812b0540f", // كوب 1 كركند 15 عود
    "9ffc3c6d-4a86-4d88-a63f-bbd38a840b79", // كركند 1386 كوب 2
    "d2fb82ba-239a-45a5-b5ae-e19ce861a249", // سنجان اسود 31 كركند 3
    "8e2a3113-0d1d-4c3c-bdde-e2d797e9da9a", // تراب مخلوط
    "87027f8c-37c1-413a-9dd4-7a4872455508", // زهرة الرجل
    "487c4891-671f-4820-8261-1ca3ff6cc5fa", // شاي زينة
  ],
  ASSET: [
    "a0992de5-7fdd-4a5c-b21c-c3862215c37c", // طاحونة اود من عليو الجيل الثاني اسود
    "e0096845-aac4-416d-bdd8-a03b1fdc1e4a", // مالكونيق S43EKاللون اسود مطحنة
    "9cb980c0-32aa-4273-995d-67c64bce712f", // ثالجة حفظ أسفل كاونتر مقفلة بباب واحد 70×77×93سم (LMT0.1 L1-CHL)
    "fd378388-5ecc-4587-9685-71ec4c7eae2a", // طاوله استيل
    "693f451d-f933-41cf-9c1b-f905de945b42", // Cliché
  ],
  SERVICE: [
    "e70fad23-b361-46a2-8e40-167dc8f09fa7", // QSR/ Coffeeshop Basic – مطاعم خدمة الطاولة السريعة الباقة الاساسية 08/
    "db33be1a-576c-40a7-978e-445424a5a07c", // Foodics Accounting - Main License فودكس المحاسبي – الرخصة الرئيسية 08/
  ],
  GOODS: [
    "ca00d729-f1df-45e9-8ac5-ad585a49248d", // Delivery Charges
    "c06eddf2-c760-4b65-a1b3-e173ae8d9a80", // Delivery Charges - قطعة I
    "4b710eed-2fc4-4aba-918b-29f742a1273b", // Online Delivery [10175] / شحن اون لاين
    "340b8078-e86f-44f5-8827-ca2181ae0900", // خردل ديجون 350ج ع نوي NATAND D/ MU 350G
    "4a425afe-162a-4960-91e3-ab9ad22e828b", // البطل قائق بالملح 12*23 ALBATAL CHPS SALT
    "8548aab4-8f24-4114-9196-f93e425aa4bb", // جبن شيدر أحمر ويكسفود WEXFORD RED CHEDR
    "9d7f6e04-f180-4b42-8cbc-3e1e4d030a14", // جبن شيدر ابيض ويكسفو WEXFORD WHITE CHEDR
    "4ed0eb92-6a76-4dd0-b270-f80c1f090998", // تركي بيبي BIBI SMOKED TURKEY
    "268c5c0b-1a08-4e06-915a-cd5e31e40ccf", // المراعي شبيهة جبنة كر ALMARAI JAR BL500G
    "85be1fde-0dca-4e60-88a3-51b1dc5e023e", // فرشلي توابل طازجة ايط FRHSLY ITALIAN34G
    "1d1f525a-7824-4c21-b137-cbb2175fadc4", // مشكالتولو بيوندو 150ج LOLLO BIONDO 150G
    "8d502a62-49b1-4c09-b6e6-9ba91f78bc68", // اكياس تسالي بنكهة كمون وليمون
    "fd55e11f-b59a-4d29-bca7-2092a7880e24", // Steviana Sugar 100*1.5Gm / سكر ستيفيانا 100*1.5جم
    "92882d79-57c0-4150-83aa-9d0b7eb645bd", // ورق ساندويش عادي SANDWICH PAPER PE - 12x12 - The Public Hous
    "41ec75fa-c2b4-4e8a-88c9-aadd01cbdfda", // برشمان تغلیف بطبقة عازلة كرافت 500*4 بني 35*25
    "32c4c3a5-9fd0-4757-bc7e-018b3b3ca576", // ورق برزيلي ابيض مقاس 7 كيلو
    "1d6bdf1f-ba88-442d-af39-401bd5a6ccc4", // اوراق بيض تعبئة 12 علبة 250 اونز مع غطاء
    "0fc4057e-2d9f-45b0-bf14-849199ae7ae0", // كاسات 4 اونز اسود 500
    "ea7c95a8-d255-4f61-990b-957a6531c386", // كاسات 4 اونز ابيض املس
    "0554ab3c-3a3a-46e1-996e-36e6167ef196", // كاسات 8 اونز ابيض دبل 500
    "2f44d792-a5ab-4c36-bc2f-37d84fdc59c8", // اغطية 8 اونز اسود 1000
    "80fae6d9-45e7-4990-b894-9f18596f5163", // ساندويتش تونة 50
    "fd0e1bf0-e07a-4211-bcf0-54b368525610", // سالتد نوتيلا 50
    "08235e3e-dd50-41cc-8ce3-2c6d8f9cb83a", // London Cake
    "7b23cf3f-93e2-4a19-b570-1aa612bc56fe", // Chocolate Crunchy Pudding Cup
    "7aa1cb83-e79a-49d7-bbc0-5bacff67eadd", // عينة ليقرو - قهوة كولومبيا g كرز , توت أحمر , بطيخ , زهرة الشاي , شوكو
    "b4d33cf5-fdbe-4ab3-b56b-5dc38c487fc4", // عينة حراز عديني - اليمن - مجفف لا هوائي g فانيلا ، فواكة استوائية ، لو
    "12b5a7b9-c874-41fe-99b1-0faf8d9530e8", // BUNN Coffee Filter Paper Medium Size White / فلتر قهوة بنن ورق للمكائن
  ],
  MARKETING: [], OTHER: [],
};

/** أصنافُ جردٍ بلا ربط (أو بربطٍ إلى غير صنفها) — الصنفُ وما في الوحدة من الورقة. */
const LINKS: readonly (readonly [id: string, productId: string, content: string, unit: StoredUnit, what: string])[] = [
  ["815c1018-7b42-4a52-8f9c-7ff53fcb756b", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "USR-624X3SOMI GLS SHRT 24*330ML = مياه معدنية"],
  ["1b4029d8-fdaf-407e-9197-05a0fdf22497", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "اوالكا 24×330 مل زجاج كرتون = مياه معدنية"],
  ["52271a97-80aa-41be-969a-396c2b9893e8", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "اوسكا 330مل زجاج-عادي كرتون = مياه معدنية"],
  ["aac78313-003b-4e13-8488-a93c059b66f2", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "اوسكا 330مل*24 ريجاج-عادي-كرتون = مياه معدنية"],
  ["7f3a8af7-4953-4e5d-8c8d-b915293ed30d", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "اوشكا 24*330مل رمان رجالي عادي كرتون = مياه معدنية"],
  ["91dcd46c-27f7-4e77-a006-0548c736d0cc", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "اوشكا 24*330مل صالح عادي كرتو = مياه معدنية"],
  ["a9fdcfaa-8724-4e51-ad22-c9f7c48175d8", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "اوكسا 24*330 مل رمان عادي كرتون = مياه معدنية"],
  ["10511560-dbbe-4849-9cf6-21a47ab9968b", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "اوكسا 330 مل × 24 رصاص حامي كرتون = مياه معدنية"],
  ["86557562-b600-4980-9082-fa7e22d8460c", "382d7399-3b8c-4ae4-8f48-0efeb65767fd", "24", "PIECE", "اوكسا 330مل زجاج كرتون 24 قارورة = مياه معدنية"],
  ["967285f1-1c7b-4ec6-a86e-74c05b8ba257", "eabe9f42-ffb6-4ed4-a995-bb5ce1264939", "200", "PIECE", "كيس ورق بني تعبئة 200 = كيس ورق بني"],
  ["5de793ec-b042-4c57-a45b-3ab514a2a3c6", "cb256666-a914-420d-885d-6602637ab598", "1000", "PIECE", "كاسات 7 اونز سنقل = كاسات ورق ٧ اونص"],
  ["c07965d2-6a87-4bf8-ae92-6698f2c670cf", "1637d57d-957d-4b16-8cd6-0b2eeb581960", "454", "G", "شاي الكبوس 454 غرام = شاي كابوس فرط"],
  ["f3c1b593-859e-409c-9977-e4676aab824d", "92e2c74b-003c-4ffa-be52-1a93df195cf1", "5", "KG", "سكر الاسرة 5 كيلو خيشه = سكر"],
  ["a109ae58-af9c-425f-81fe-2ce2a02ddd2e", "0b2d1216-0a57-47a7-a41a-b9b73ab9830f", "500", "PIECE", "غطاء ورق لبس كرتون = علب تيكاوي"],
  ["49cfdabf-dd00-4986-bd3a-e0b43e246846", "54e45c0b-f663-46c0-940c-67e772038f03", "4000", "PIECE", "اكواب 4 اونز = مصاصات"],
  ["aa4e8ba7-af65-4dd7-bd51-72c36d46d02f", "54e45c0b-f663-46c0-940c-67e772038f03", "4000", "PIECE", "mlصاصات 4 = مصاصات"],
  ["77999788-d9bb-46c7-b2d6-ee469b95eded", "2c3bfc41-3f56-465d-a0cf-d5581840b424", "100", "PIECE", "شاي كركديه 02 عدد SR 191.00 = فلتر  قهوة مقطرة"],
  ["b4d5084a-0ba5-4ca0-a5e9-487d8aaa2bae", "11e9015b-eb24-478e-83c9-474fe07670c4", "5000", "PIECE", "محراك مغلف 5000 = محراك خشبي"],
  ["cb8bcfa7-1349-42d2-bced-ba9d3fb78fe6", "b5aa5694-bb66-49a1-80b7-d19b1b869390", "1000", "ML", "كريمة الخفق 1 لتر المراعي = كريمة خفق"],
  ["9fe2da51-8f47-4b66-9a7c-08a65b6a7124", "b5aa5694-bb66-49a1-80b7-d19b1b869390", "1000", "ML", "المراعي كريمة الخفق 1ل = كريمة خفق"],
  ["5ccf46d4-bbd7-48f9-877a-edc1124f079d", "d269bc46-80c5-4ead-9866-9ee5f3781085", "1000", "G", "عسل الشفاء 1 كيلو = عسل"],
  ["ef4f6ad2-4be7-4ad3-8df3-71010a95206b", "45f6d640-bf27-478e-979a-8f94bd24aeb3", "1000", "ML", "تكية جبنار 6.00 48.00 0.00 43.20 288.00  = سيرب خوخ"],
  ["e2181291-81e4-4eb9-80da-62953e78cf02", "b6201b4a-cbf8-4124-b2a5-5781e04a3a68", "1000", "ML", "تكية جبنار 6.00 48.00 0.00 43.20 288.00  = سيرب موهيتو"],
  ["5e6a82b2-d344-4162-ba73-36d0127b6664", "3f5cec12-01bc-4f81-9b22-38045b37d7df", "1000", "ML", "كيكه جوزب عادي 1 قطعه = سيرب فانيلا"],
  ["3860e88c-5660-497a-82e8-aa6edab45c5a", "3f5cec12-01bc-4f81-9b22-38045b37d7df", "1000", "ML", "دكة جوز 1 كيلو = سيرب فانيلا"],
  ["e6d0bdb7-5bde-4baf-81f6-a17196dbc993", "a73e2a65-2748-4b53-a864-769f5cef5f35", "1000", "G", "نسكافيه - جوزب واكف حجري 1 كيلو = نستله"],
  ["417c4c1a-37f0-40a4-83be-470eb981df76", "94a29801-9346-4c16-ac68-5d576b9106d2", "1", "L", "مشروب الشاي الاخضر = حليب فري لاكتوز"],
  ["42465e23-3a55-469b-a3a9-4133a487c567", "94a29801-9346-4c16-ac68-5d576b9106d2", "1", "L", "مشروب الشاي الاحمر = حليب فري لاكتوز"],
  ["fbd53547-539b-4eee-9d69-3ae228ac56ea", "b9aca2ff-9023-4aaa-840c-0ba6fa489bc5", "250", "G", "كوب بلاستيك 250 مل = Colombia decaf"],
  ["682b65f1-3f7f-4b96-ab17-0abe7bb8c5eb", "aa8e2d48-f636-4f35-a488-ac29eafa0847", "1", "L", "حليب البارد بالفانيلا = حليب لوز"],
];

/** أسماءٌ تعدّدت للصنف الواحد: الاسمُ كما على الورقة، ثمّ أصنافُه. و`!` اسمٌ لم يُطبع على ورقة. */
const NAMES: readonly (readonly [name: string, ...ids: string[]])[] = [
  ["Delivery Charges", "ca00d729-f1df-45e9-8ac5-ad585a49248d", "c06eddf2-c760-4b65-a1b3-e173ae8d9a80"],
  ["الصين - لاو سو زاي 1kg - SINGLE ORIGIN - China - Lao Xu Zhai", "1497e7d0-4c15-4a13-81c6-f364c8db30c2", "5ee25cc8-b1b5-4894-972f-7ae4e1de37c4"],
  ["اليمن - عديني لاهوائي 1KG - SINGLE ORIGIN - Yemen - Odaini Anaerobic", "79fd0615-e0b7-453c-a11a-042f8f0fbaeb", "f4e06155-e025-4fb1-ade7-1ad9d4746b4e"],
  ["Yemen Harazi Single Origin V60", "05b3de8e-6cfb-460b-9144-425d05f43b0f"],
  ["[ZFG0238] Ceasar Wrap.Z2", "092ac5e0-68bc-4634-9783-9326d91d7a51", "58b1ca5d-a53d-47d1-9eba-ba7e2f4a4125", "c44f43e9-eb1b-4b72-9130-f4fabfecebbb", "739a6d7f-986c-4d9d-9320-85e758dc487b", "4d1a0b06-fa6b-4841-a5c6-06e3f93cba89", "d852679d-8bdf-4ac4-af10-852a6bed0480", "aff6edf9-a728-478a-bb95-25d34094b424", "37bff0ad-c0d2-445a-9c9e-a2a393d85943"],
  ["[ZFG0253] Club Sandwiches.Z2", "fe0df74f-5735-4c89-ba0c-62a99f044d39", "4ab938a9-732b-4dea-94be-9c8932d232e5", "b5150e96-882e-4dc4-b6b1-719084dc3b77", "c6c86679-3e4d-4580-8927-3f2ea584ce7e", "f2fc4a68-07ed-43fe-8960-2f38d810a684"],
  ["[ZFG0254] Feta Cheese.Z2", "6042aef0-7496-4c82-8ab8-d355c6b8f173", "64c962a3-04ad-4a47-8a64-3d1cc1c99b92"],
  ["[ZFG0056] Mozarella Sandwich.Z2", "ee046b46-dcc7-4403-bf5e-b70212c341cb", "2ed6a4ba-297f-4faf-8ab6-a0e6f0a14aa0"],
  ["[100051] Blend Fusion – Medium Roast 1 KG / بلند فيوجن – وسط 1 كجم", "5ef8effb-fac8-433f-abe6-653249c89dbb", "2801a919-6e46-4f3d-be52-7d8a0d52677c", "6a8ecafc-ef4a-4d22-9f12-8bc95d91b487", "!6d538fd6-c78a-4ec3-80ad-82e546f5a4a3", "!9e2b0726-78de-4df7-9cb6-35dc88facdd4", "09e2091c-4839-4b3c-9c9c-76d03713bb45", "88af79a7-45d7-4f60-8c3a-03446b6e24f1"],
  ["[100411] Brazil Teera – Medium Roast 1 KG / برازيل تيرا – وسط 1 كجم", "83183627-2274-43cf-a580-895ff546818d", "0f15a245-4c52-4ff0-81e0-109149bd4607", "9345c269-dffe-4617-9975-b4b63574d04f"],
  ["[100541] Colombia Margo – Medium Roast 1 KG / كولومبيا مارقو – وسط 1 كجم", "8c96d137-20d1-46c8-99fb-7324e38b9bfb", "10e2c2c5-06f8-4910-8f72-e4a8ed87cbd1", "9adf1262-6211-4bdb-b3a3-18cabde1a2d2", "c50bbd9e-8e5a-48f2-be2a-3dba89df3d43", "6a0d0ff5-2392-41ae-814a-ab833a42a67d", "1cc1f916-5cb3-4ec9-9e85-67920a0dc966"],
  ["[100791] Ethiopia Guji – Medium Roast 1 KG / إثيوبيا قوجي – وسط 1 كجم", "c5a56c05-3846-4e13-bbb6-95817fbdea26", "f1494268-7a74-422b-ada6-56da6386ebb3", "408745b6-89fb-42d0-ae79-1c0237ae77e3", "d1da7729-f6c4-48c4-ad51-9c9de0d28a44", "!52e08ac4-bfd5-4442-a083-a456c48c6061", "!dba650e4-9d18-4a1f-b22c-2dca3adcdd94", "5f9bd107-4f3b-4ef9-bbd4-7b589aa97fd5", "14ffc1ed-34fc-41fa-8725-25e133bdd2a4", "66864080-b30c-4712-88ff-fdc9ab94cd69"],
  ["[101291] Uganda Orko – Medium Roast 1 KG / أوغندا أوركو – وسط 1 كجم", "5af2e2de-18b1-433a-8e79-fac23d785961", "4372f763-9041-4812-997a-84e594542687", "!c6726bc9-e4d6-4dbe-86fb-d0e6d9d859a7", "6b061c8a-3b5d-4a5f-a0cd-b02af074376a", "30cc9e60-27bc-4136-a366-d2fb50883f7c"],
  ["1001 ترافل المانجو", "36fc808a-1fdc-4927-b5a6-395e364320b8", "aee3d467-d2bd-4c6c-bddd-70aab51d05c1", "d856b7b3-8f27-4c59-9959-cb4427ef5073"],
  ["1003 دولتشي", "af2269d2-9892-463f-a8da-90ac9e24d920", "69ab2b5b-afcc-4a42-90ea-dad8acd1010d", "b44d0cf0-d382-4a94-9e1b-98a27261db16", "e75a4d03-c23b-4c10-bc51-306a87a83771", "311a1fbf-1cbf-4d56-b133-21357925d762"],
  ["1006 كرانشي", "569ecacb-c1bf-4510-ba4b-ce21f966da08", "faf856d3-b6a7-4492-8341-f94216a7646d"],
  ["اوسكا 24*330مل زجاج-عادي-كرتون", "1a819c14-f665-40ac-81f6-0d0424785890", "a681962e-06c4-41e1-89f4-44a06dd6932e", "815c1018-7b42-4a52-8f9c-7ff53fcb756b", "1b4029d8-fdaf-407e-9197-05a0fdf22497", "53ff0b3e-2306-43cf-8753-d804560e6469", "b4ba6334-f6fd-4aad-bf50-cb200637b6fc", "d5b3e789-e018-4b2a-8270-24d3467aacc4", "52271a97-80aa-41be-969a-396c2b9893e8", "aac78313-003b-4e13-8488-a93c059b66f2", "7f3a8af7-4953-4e5d-8c8d-b915293ed30d", "91dcd46c-27f7-4e77-a006-0548c736d0cc", "ff616bff-99b2-4ea7-86e3-69580ad5c95f", "a9fdcfaa-8724-4e51-ad22-c9f7c48175d8", "10511560-dbbe-4849-9cf6-21a47ab9968b", "86557562-b600-4980-9082-fa7e22d8460c"],
  ["اوسكا 24*330مل زجاج-فوار-كرتون", "f7aea873-d32e-406c-bd3e-40e7c42344af", "02d902f9-edce-4806-8bd5-0712472f1b8e"],
  ["بلند اسبريسو", "e9c3eaf5-7491-4f9a-90c8-dc37cff3bec6"],
  ["بن سومطرة", "331fdf2e-82ce-4f12-8b9b-64763a802644", "bc809714-fb79-4674-842a-c2ad068d267d"],
  ["كولومبي عنب", "90d52519-6f85-424c-b8ba-f2324fb96c65", "3b7fbdcb-e4bc-4280-bcec-6627b46da1ee", "a8c72d21-94bd-45bc-ac45-9d31d5046ebc", "c4f1bd2d-7438-48d2-b713-6c0647cdc102", "2d176ffc-19d9-470b-9564-fa94a083c1c3", "591fc618-2efe-4ce2-8781-0cf85fd07c0f", "fda68377-4a3d-4eaa-9382-767758050a98", "95c424a2-b2cf-4a84-ab76-16c776cef759", "a0cc9200-745d-4947-907b-d04b9b94d7f1"],
  ["كريمة الخفق 1 لتر المراعي", "cb8bcfa7-1349-42d2-bced-ba9d3fb78fe6", "9fe2da51-8f47-4b66-9a7c-08a65b6a7124"],
  ["المراعي خالي من اللاكتوز 1 لتر", "9569fad4-622b-46af-860b-182067079e04", "98a0d7a9-b872-43d6-927f-dbde1064680a"],
  ["سكر الأسرة 5 كيلو خيشة", "b395a1e1-8743-4b3e-a7a5-f8772ba93475", "f3c1b593-859e-409c-9977-e4676aab824d"],
  ["1 كيلو جوز الهند مقطرة اكياس بيضاء اضافة استيكرات", "6b0d542b-ac18-4f7a-835f-0b4cfbffd3fe", "e425ee86-75fb-4b61-be5a-14ea6cf7156e", "d78eeb4f-80df-4cd4-9cbd-9859075e6bff"],
  ["نابكن 30*30 (40*50)", "453e9dc8-389a-49bf-93f3-040af55ba6a0", "19dd89e2-bc18-4da0-8569-e33b74c2fdf5", "!8a7338b8-841f-4faa-ae0c-995647e4b754", "!ca77423a-b743-4a33-8998-efdceb05b4af", "b93c2aa3-2ef5-4c25-b7a8-b5a196731dc7"],
  ["مصاص 4ml", "aa4e8ba7-af65-4dd7-bd51-72c36d46d02f", "!49cfdabf-dd00-4986-bd3a-e0b43e246846"],
  ["أكياس نفايات مقاس 55 10كيلو", "7aface96-09ed-40c2-b850-41c539edfaa9", "f837bf32-0cf0-4896-ab33-9b3384be0b97"],
  ["اتوكات 6*1", "7ad94ee1-4d47-42e2-b096-f8d129751591", "7e4b1559-4cba-4169-b0ae-780bc6bbed5f", "!03b14efc-aefc-4eef-9502-08a532bba267"],
  ["قفازات يشفين اسود L تعبئة 70", "dc9b1045-ae54-4d81-b56a-249dacf18639", "edb9f82a-f250-4e09-81fc-3cc30d1a8f39", "d58e0bd6-9268-4bff-a0a7-dc0288d1b183", "!7c9e8325-cc2e-446d-86dd-ece75d831414"],
  ["رول ازرق 475قطعة 5كيلو", "1698a7d1-53ff-455d-ac2d-cbd8c22b3582", "8a594a35-a030-4215-8216-bf7d98b90a94"],
  ["رول كاشير 10*10", "954bbad4-eaee-4d37-b1c3-bd2484a42966", "fb9faa13-6bae-4a61-b72b-f408d59bb541"],
  ["سبورت مغلفة 1000 حبة", "d3705098-ac27-4b0c-97cc-ad8860b30629", "dc0f4542-7ca4-4147-a2ea-e32aade9a1f4", "3e78fe58-8f7e-4363-baeb-a16126adf094", "d95c2109-9eb0-4357-b0e4-02af6d19a723"],
  ["علب برجر قصب سكر", "974808ca-0878-468a-b4cd-6aa3d7e67332", "!a109ae58-af9c-425f-81fe-2ce2a02ddd2e"],
  ["كاسات عصير 12 1000", "ff3930ce-6c6d-4711-a1da-4b2b10e25bb4", "047d43e0-992c-4268-a838-5ecff3085a22", "!c53f432c-640e-4163-8016-0928f8b60bd9"],
  ["كيس ورق بني تعبئة 200", "967285f1-1c7b-4ec6-a86e-74c05b8ba257", "e577f797-d055-429b-8db2-f49982293ef0"],
  ["مطهر الحرم كلينر 3لتر 3*6", "4153e532-9171-4be5-aa27-265df2d4cff1", "87d09471-cfd1-483a-9fb8-6ca90950b54d"],
  ["علب ورقية 12 اونز مع غطا ورقي ابيض تعبئة 250", "!1d6bdf1f-ba88-442d-af39-401bd5a6ccc4"],
  ["ورق برازيلي ابيض مقاس 7 5 كيلو", "32c4c3a5-9fd0-4757-bc7e-018b3b3ca576"],
  ["Ceremonial grade matcha ماتشا درجة احتفالية فاخرة", "0472f3c0-3382-49e7-b788-cef9e43303c7", "b73416d9-02fb-4f2f-95d7-320123e80b3c"],
  ["Matcha Powder 401 1kg", "02a1a4a7-1f36-49cb-9740-e373e278ed27", "ea403165-5e35-4bb1-8756-917094ce6316"],
  ["مالكونيق EK43S اللون اسود مطحنة", "e0096845-aac4-416d-bdd8-a03b1fdc1e4a"],
  ["[KR012120] فلاتر ترشيح هاريو 02 عدد 100 فلتر", "2592d244-c14a-48c4-a92b-4a8b7284719a", "!77999788-d9bb-46c7-b2d6-ee469b95eded", "4ce1f91c-dfe9-444e-b841-1943017729ab", "78720ad9-5cda-4b0a-b2b8-1f552353f33f"],
  ["ميزان لتحضير قهوة الكتروني مع مؤقت لون أبيض", "!fc3370a9-cd68-4f9b-8e75-2fd1b247081e"],
  ["ALPRO COCONUT BARISTA (1X8)", "5f302db0-f113-4863-b375-8004ff1d4818", "a8e6085f-c7dc-4bf8-ba89-115671bfc882", "5f7a895b-41de-4a0d-87e9-b4e5283abcf3"],
  ["Cheesecake Date Brulee L", "df556523-5338-45e4-869f-6e97e8284a83", "a265546a-6784-4ce6-a3ed-e2291214e1bb"],
  ["Crunchy Chocolate Cake L", "04776381-4257-419a-8a4e-15e765b5ddc0", "ddfb4687-78ac-4b19-8dcf-38086b2c07a9"],
  ["بن برازيلي تشوكليت Brazil Chocolate", "d3b73cc6-6338-4bcc-ba63-f63ef19bf650", "147c8ea2-21d9-4c28-a8aa-d755e2992a2b", "3090143e-73f0-44a4-8b6a-1bf5d2f6ea6e"],
  ["بن كولومبي مجفف Colombia Natural", "d8c91a8d-7c27-4de4-8a3e-9cfa9e883fe7", "5bae2e60-d273-42a2-862f-42d66b35ee03"],
  ["منجا زنجبيل كركم", "b61b0166-c764-44e6-9cc2-a20c3ee8569e", "76c1e64a-4567-4254-bd2d-419498cd9c22", "7c262d1c-a894-478c-a0de-ee718d080677", "66f97f98-dda1-4cef-80dd-ad0149b205d6", "57460240-e745-47b5-9b7f-58d9ed6094bf"],
  ["توت رمان", "97b521eb-71b0-4e41-8b35-d12dab460c08", "817f8bb8-ec50-4348-abf3-60f980f40904", "79ab1f41-41ad-42c8-b7b4-c393ff92b61e", "33f3f03a-8116-4c2f-bf65-91a33a9fdd83"],
  ["تمر هندي", "69cdb1d5-82f0-4b26-92b2-b840dc4a0098", "1f89f9ce-ff8a-4fc4-bf4b-c005ce3027c8"],
  ["كركديه", "a407c271-b2c9-4d8f-b9d0-41bd05d28d4e", "674a7b25-837a-4967-88e6-ea160476e286"],
  ["عنب", "bac7b07f-c4fc-4594-bf7b-0c2fb61c5b3d", "63a24c17-6c57-4398-be72-8585e2a3649a"],
  ["تشيز كيك مدريد صينية", "48d2c120-ddd6-4cc7-b7fb-971a61269796", "5d2445c5-f6da-4d33-b20b-e493dac2886a", "!8a4945c3-e323-4d34-836a-3a961e300363", "!e634fa45-a02c-49b3-82ae-f07cbac2c6f4"],
  ["تشيز كيك البرتزل صينية", "bda50769-013b-4d62-8376-968451036dc4", "!ff2cd4ad-b287-402c-a438-c167e7eec9a1", "abf01398-53dd-4045-aa9d-509327f5df4b"],
  ["ترافل مانجو قطعة", "a7940d29-d6bd-4ed4-8a4e-32092a649514", "394ae105-9c15-4a59-979c-5bbf772214c3"],
  ["سيجنتشر كراميل صينية", "20a6cff4-1704-4e62-8007-5fe89918e800", "0e626195-4337-4521-960c-4753a9a151ab"],
  ["كرامبل دولتشي صينية", "5cdab885-7714-4b0d-b943-0f4186669b54", "!79cbe240-8924-4370-988d-e9108f7207c8"],
  ["قصب السّكر - كولومبيا", "04305059-1265-4e21-8e8e-b92232e4470d", "b4059071-1df3-4d4c-bf1f-f90ed871cba2"],
  ["Alpro Barista Almond 1L / ألبرو باريستا اللوز 1 لتر", "57c1e99b-93a3-4396-8af7-802fd1c9ddde", "d3009e9f-86ae-4b73-8a86-e89a40a91ab2", "7f4c95a3-9d08-41b7-816c-a2ccee3eb75a", "6a87860b-f7ad-4f3a-aef5-23ba1d3d9c95", "8cff3de9-d2ef-48be-89c9-12c284983a8d"],
  ["Alpro Barista Coconut Milk 8x1L / ألبرو باريستا حليب جوز الهند 1 لتر", "c64b0bd1-5c8f-41a0-a8f6-4613a572a2a2", "b8582553-700e-43d0-95f7-f2f517724afb"],
  ["Alpro Barista Coconut Milk 1L / ألبرو باريستا حليب جوز الهند 1 لتر", "7fb1e074-67fe-4a48-b44f-4129de13cbe6", "57d3c56d-b06d-456c-9df7-67251f58a05f", "35fa01e0-dc39-43bb-aee5-a45a4e332d29", "7604cbc1-168b-4841-a064-a68ab02d1bdf"],
  ["GF Mojito Syrup 1L / شراب المجيتو جيفارد 1 لتر", "8295a184-7c8f-4f2d-af3c-30fb0aa3b2a5", "8c41aa14-868f-4029-ba23-be7cc26e8c8a"],
  ["Nestle Milk 48x370g / نستله حليب مكثف محلي 48*370ج", "48d6d407-bc57-4712-b2fd-32507695345b", "0abce1d2-8e9d-4393-8eee-dbda9acc4dfb", "e076e60f-e995-439c-ad2d-0e00b37fbe64", "a608c8b9-9633-48b8-aa92-4d44257293e8", "93bc6962-9172-482a-863d-ac3cb078b3a7"],
  ["Mask / كمامة اسود", "4585a88d-a29c-4852-83e1-cb48a6ac9f69", "4156d3dd-d008-4575-9bb5-eb9ad88a85ac"],
  ["ASG Straw 4mm 4000PCs / مصاص 4مل اسود 4000حبة", "d0773999-a855-4563-92bc-aeeaacea627b"],
  ["Grouphead Cleaning Brush 58mm / فرشة تنظيف بروتافلتر بلاستيك اسود", "b714612d-6f9f-44f3-a057-d6e53c1ff2f5"],
  ["Coffee Bean Spray Bottle / زجاجة بخاخ حبوب القهوة", "d16c1b06-a7d0-48f5-9916-1cff23c58306"],
  ["Double Spout 2 Shot Glass 699 / معيار زجاجي 2 شوت", "!29d5edc2-bff2-403c-9d43-3c0dba00d483"],
  ["DW 12oz - The Public House / دبل 12 اونز - ذا بوبليك هاوس", "ee713189-cf89-48b5-a81f-fa4624ada357", "7e32508c-1955-4281-a43c-5ccc06b66365", "51c072ff-b38d-4408-a07b-4594ff397b1d"],
  ["DW 9oz - The Public House / دبل 9 اونز - ذا بوبليك هاوس", "841a8dee-ae42-4c30-8493-b53d40d54fea"],
  ["Coffee Lid 12Oz 90mm Black / غطا 12 اونز 90 ملم اسود", "6b717c0b-a50f-4d9e-9246-8ec4ccbba2fc"],
  ["فلاتر 02 cafec", "!80745937-fac4-406d-ba3e-66a6cd2e4a69", "!ce0aa3aa-9df7-4add-a143-1967aa87f212"],
  ["PourMate مخروطي 02 - 100 حبة", "!33e1ba2f-6253-4cd6-afe8-da4fd857e569", "!ecb22491-971c-47c9-a928-e8a66b918d07"],
  ["فلاتر V60 02 HARIO", "0b694215-cd71-4159-8ee4-bc7ac9b2350b", "!0492a906-20b3-4ccd-ba86-1dc2e919db88", "!bc06c02c-e309-418a-91ea-5585b6fba1c7"],
  ["اوتلي - حليب الشوفان", "!7eebd860-9dd2-4302-936f-0ae547fb8a04", "1e650ba9-e66e-44a9-ac71-5e0802c487e1", "!fb7d72af-fc75-4812-ae3f-311bf7efe917", "!dca6812a-f655-423b-96b2-4dbeb5356799"],
  ["حليب البرو باللوز", "584f378c-c7ff-4f27-bdbf-362606ba8814", "!682b65f1-3f7f-4b96-ab17-0abe7bb8c5eb"],
  ["حليب البرو جوز الهند", "4f4d8800-d7da-4103-b705-8739d1cad6fc"],
  ["بلاك نايت - كولومبيا ديكاف 250 جرام", "c894f395-9f8e-46b8-b745-7c5d16ef2f29", "777dc8dc-6916-48bc-80ce-f79e7b16180d", "54cf19c6-7426-4b8e-916b-19687b63f70a", "eef9f044-b665-46aa-b0de-4409cfe0a059", "ae0ce39a-b529-4f1b-b66c-8769b9fe26dd", "24007efd-9de9-4a61-81e1-0a6a866c5df2", "!fbd53547-539b-4eee-9d69-3ae228ac56ea"],
  ["نكهة جيفارد خوخ 1 لتر", "!ef4f6ad2-4be7-4ad3-8df3-71010a95206b"],
  ["نكهة جيفارد ماجيتو 1 لتر", "!e2181291-81e4-4eb9-80da-62953e78cf02"],
  ["نكهة جيفارد فانيلا 1 لتر", "!5e6a82b2-d344-4162-ba73-36d0127b6664", "!3860e88c-5660-497a-82e8-aa6edab45c5a"],
  ["نستله - حليب مكثف محلي 1 كيلو", "!e6d0bdb7-5bde-4baf-81f6-a17196dbc993"],
  ["حليب المراعي فري لاكتوز 1 لتر", "!417c4c1a-37f0-40a4-83be-470eb981df76", "!42465e23-3a55-469b-a3a9-4133a487c567"],
  ["كافيلات - ربلة قروب هيد 8 ملم E61", "!16cec0f0-faec-4cf9-b940-70f2235a0f48"],
  ["CAFETTO منظف مطحنة 450 جرام", "!2a9a4f4f-2cf9-4e00-b4d7-7eb5771cce35"],
  ["PULY - منظف بولي ستيم 1 لتر", "c1142785-44ea-482c-82d1-cddcbd0283d0", "!13604c71-5b3a-48ab-815b-3f1070766627"],
  ["CAFETTO بودرة تنظيف مكائن 1 كيلو", "!20707483-485f-4b76-81ab-71e483606a8f"],
  ["AIR PUMP Nuttii - 1 حافظة حجم متوسط", "775740ed-78e7-4858-8d60-7c342dc2fbbc"],
  ["بورتافلتر 58 E61 اسود", "!b9cc3bfa-7b27-4e93-9c59-ab3456ae832d"],
  ["تايمور دوغلاس مقاس 58.5", "!04850d91-b801-41a4-bd11-9cce4a287978"],
  ["بتشر الحليب 380 مل", "!a7639101-ef65-4875-a857-6199cecc1861"],
  ["تايمور - قمع 02 باللون الاسود الشفاف", "!a81fa7cd-8c78-4a12-9d89-93b3693fde08"],
  ["قمع بلاستيك BK 02/V019 - CF", "!54632466-a2c7-4d8f-9029-4a6977dac71e", "!7e84fc28-9567-4e87-b339-4b00cdd0b932"],
  ["ويسك وملاعق ماتشا W6062-CF", "!c1eb7a41-7dfe-4e97-8e37-49fc49c3af4d", "!ef054248-776c-478c-aa33-52d9512a5e54"],
  ["ضغاط Davinci", "!ec18e166-d2b7-467a-9301-21da0f0a4302"],
  ["شيكر استيل 750 مل", "d15373de-0e53-48d8-b62d-68fb0bcd4267"],
  ["قمع هاريو V60 نيو ون اسود مقاس 02", "!daa03c2c-ada7-4e64-b140-1e07fef92db4"],
  ["فينو - غلاية الاحترافي برو لون أسود", "!d786facb-70e2-4a91-b862-edc95e9b0ed5"],
  ["Davinci شوكولاتة البيضاء 2.6 ك", "28836990-92ab-4e9e-8550-3ec73d3ae59d"],
  ["دراسينا ماسنجانا 3 فروع مركن 31", "!d2fb82ba-239a-45a5-b5ae-e19ce861a249"],
  ["مركن ديكور كبير 1386 اسود", "!9ffc3c6d-4a86-4d88-a63f-bbd38a840b79"],
  ["يوكا كبير 1 عود - مركن 15 لتر", "!b5e39d1c-0e44-4b5c-b27e-f24812b0540f"],
  ["رجلة الزهور", "!87027f8c-37c1-413a-9dd4-7a4872455508"],
  ["MLK FF 1.75L", "2758084c-3f78-4a01-be05-a8c20141f00f", "2d36d788-ab8d-41e1-b21e-baf2589a4d25", "1765bbb8-17f2-4dd0-a9dc-17be21c662ee", "2e76c65b-96a8-452a-839d-a89ea4a94a32", "234b670e-9e20-4067-9c32-cf22535767c8", "6fc45b56-4815-4fda-9866-f34f514a5c07", "7eb6c7e5-d933-4f59-8a7e-0b1da596d987", "e929fb9a-cb11-4d4a-8112-4564dc98142f", "a35e590a-1cb4-4a3b-9d31-f3cc1cddecf0", "dfe2e924-22bd-4a03-92c6-770ede8822d2"],
  ["MLK LF 1.75L", "1b4e95d2-f1c3-4bf7-b20e-45d298b43a89", "9747fee2-a71d-4000-9bba-af526055f362", "639427da-2fae-4881-8e94-c5c01f852608", "470702d7-6f50-4bfd-9287-55062e63d560", "cd98207d-4d82-4b57-8365-d093712aab55"],
  ["سالتد نوتيلا 50", "fd0e1bf0-e07a-4211-bcf0-54b368525610", "!80fae6d9-45e7-4990-b894-9f18596f5163", "75531f96-d418-4c7d-ab6b-5bfbda5c36c1", "1d163197-aa03-4676-a6b5-46e5238774e9"],
];

/** بنودٌ قُرئ فيها اسمان مختلفان اسماً واحداً: البندُ، والاسمُ الذي على الورقة. */
const LINES: readonly (readonly [lineId: string, name: string])[] = [
  ["f1cfa676-dbfd-4544-add4-1f52dcd7f779", "نكهة جيفارد خوخ 1 لتر"], // ٤٧١٤٤: حبّتان خوخ وستٌّ فانيلا
  ["5e5649a4-3786-462a-806d-3190890e5e89", "MLK LF 1.75L"], // قليلُ الدسم كُتب كاملَه
  ["a76b385e-e316-444e-bea4-bf945050ed94", "MLK LF 1.75L"],
  ["ee71c512-e18e-4b90-b09c-67e464d6424c", "اوسكا 24*330مل زجاج-فوار-كرتون"], // ١٣ مايو: ١٥ عادي (100078) و٣ فوار (100080) قُرئت كلُّها عاديّة
  ["e2bc7e66-e37c-414d-bd86-c07622e7e65d", "اوسكا 24*330مل زجاج-فوار-كرتون"], // ١٢ يوليو: مثلُها
];

/**
 * حركةُ البنك التي يخالف مورّدُها مورّدَ دفعتها: رقمُ السجلّ ورقمُ الحساب في سطر البنك هما المطبوعان على
 * فاتورة المورّد الذي سُدّدت له. والجهةُ التي أنشأها ذلك التأكيدُ الخاطئ لا حركةَ لها غيرُها — تُوقَف ولا تُحذف.
 */
const BANK_TX = "3672c74a-5d1f-4ce0-8c7c-c981cac1294b";

interface Item { id: string; supplierId: string; key: string; name: string; productId: string | null; kind: string | null; pack: string | null }

async function snapshot() {
  const [items] = (await db.execute<{ items: number; linked: number; kinds: number; lines: number; total: string }>(sql`
    select (select count(*) from supplier_products)::int as items,
           (select count(*) from supplier_products where product_id is not null)::int as linked,
           (select count(*) from supplier_products where purchase_kind is not null)::int as kinds,
           (select count(*) from invoice_lines)::int as lines,
           (select sum(line_total_minor)::text || ':' || sum(qty)::text from invoice_lines) as total`)).rows;
  return items;
}

async function inBatches<T>(items: readonly T[], size: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x); }));
}

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);
  const write = writeAllowed();
  const before = await snapshot();
  console.log("قبل", before);

  const rows = await db.select({
    id: supplierProducts.id, supplierId: supplierProducts.supplierId, key: supplierProducts.normalizedDescription, name: supplierProducts.displayName,
    productId: supplierProducts.productId, kind: supplierProducts.purchaseKind,
    pack: sql<string | null>`(${supplierProducts.packSize} * ${supplierProducts.contentQuantity})::text || ${supplierProducts.contentUnit}::text`,
  }).from(supplierProducts);
  const items = new Map<string, Item>(rows.map((r) => [r.id, r]));
  const decided = new Set((await db.select({ id: auditLogs.entityId }).from(auditLogs)
    .where(inArray(auditLogs.action, ["ITEM_KIND_SET"]))).map((r) => r.id));

  /* ── تُفحص الخريطةُ كلُّها قبل أوّل كتابة ── */
  const kinds = ITEM_KINDS.flatMap((kind) => KINDS[kind].map((id) => ({ id, kind })));
  const groups = NAMES.map(([name, ...ids]) => ({ name, key: normalizeItem(name), members: ids.map((x) => ({ id: x.replace(/^!/, ""), misread: x.startsWith("!") })) }));
  for (const g of groups) {
    const here = g.members.flatMap((m) => items.get(m.id) ?? []);
    if (new Set(here.map((i) => i.supplierId)).size > 1) throw new Error(`«${g.name}» يجمع مورّدين — لا يُكتب شيء`);
  }
  const linkTo = new Map(LINKS.map((l) => [l[0], l[1]]));
  const kindTo = new Map(kinds.map((k) => [k.id, k.kind]));
  for (const g of groups) {
    const ends = new Set(g.members.flatMap((m) => {
      const i = items.get(m.id);
      if (!i) return [];
      const end = kindTo.get(m.id) ?? linkTo.get(m.id) ?? i.productId;
      return end ? [end] : [];
    }));
    if (ends.size > 1) throw new Error(`«${g.name}» يجمع صنفين مختلفين: ${[...ends].join(" · ")} — لا يُكتب شيء`);
  }

  const todoKinds = kinds.filter((k) => items.has(k.id) && items.get(k.id)!.kind !== k.kind && !decided.has(k.id));
  const todoLinks = LINKS.filter((l) => items.has(l[0]) && items.get(l[0])!.productId !== l[1]);
  const todoNames = groups.map((g) => ({ ...g, members: g.members.filter((m) => items.has(m.id) && (items.get(m.id)!.name !== g.name || items.get(m.id)!.key !== g.key)) })).filter((g) => g.members.length > 0);
  console.log(`يُكتب: ${todoKinds.length} نوعاً · ${todoLinks.length} ربطاً · ${todoNames.reduce((s, g) => s + g.members.length, 0)} اسماً في ${todoNames.length} صنفاً`);
  for (const kind of ITEM_KINDS) {
    const n = todoKinds.filter((k) => k.kind === kind).length;
    if (n > 0) console.log(`  ${ITEM_KIND_LABEL[kind]}: ${n}`);
  }
  if (process.argv.includes("--list")) {
    for (const g of todoNames) console.log(`• ${g.name}  ⟵  ${[...new Set(g.members.map((m) => items.get(m.id)!.name))].join("  |  ")}`);
  }
  if (!write) { console.log("تجربة: لا شيء كُتب. أضف --i-know-this-is-production للكتابة."); return; }

  await inBatches(todoKinds, 4, async (k) => {
    await db.transaction((t) => setItemKind(t, { supplierProductId: k.id, kind: k.kind, reason: WHY }, OWNER));
  });
  await inBatches(todoLinks, 4, async ([id, productId, content, unit]) => {
    await savePurchaseLink({ supplierProductId: id, productId, packSize: "1", contentQuantity: content, contentUnit: unit }, OWNER);
  });

  /* الدمجُ يُعرض على صاحبه أوّلاً (CLAUDE.md، القيد ٦) — ولا يقع إلّا بخياره */
  const withNames = process.argv.includes("--with-names");
  /* الأصلُ يأخذ اسمَ الورقة أوّلاً، ثمّ تُدمج فيه أخواتُه — وكلُّ مورّدٍ في عاملٍ واحد فلا يتزاحم الصفّان */
  const bySupplier = new Map<string, typeof todoNames>();
  for (const g of withNames ? todoNames : []) {
    const supplierId = items.get(g.members[0].id)!.supplierId;
    bySupplier.set(supplierId, [...(bySupplier.get(supplierId) ?? []), g]);
  }
  await inBatches([...bySupplier.values()], 4, async (supplierGroups) => {
    for (const g of supplierGroups) {
      await db.transaction(async (t) => {
        for (const m of g.members) await renameSupplierItem(t, { supplierProductId: m.id, name: g.name, misread: m.misread, reason: WHY }, OWNER);
      });
    }
  });
  for (const [lineId, name] of withNames ? LINES : []) {
    await db.transaction(async (t) => {
      const [line] = await t.select({ supplierId: invoiceLines.supplierId }).from(invoiceLines).where(eq(invoiceLines.id, lineId));
      if (!line?.supplierId) throw new Error(`البند ${lineId} غير موجود`);
      const [target] = await t.select({ id: supplierProducts.id }).from(supplierProducts)
        .where(and(eq(supplierProducts.supplierId, line.supplierId), eq(supplierProducts.normalizedDescription, normalizeItem(name))));
      if (!target) throw new Error(`لا صنفَ باسم «${name}» عند مورّد البند`);
      await moveInvoiceLineToItem(t, { lineId, supplierProductId: target.id, reason: WHY }, OWNER);
    });
  }

  if (process.argv.includes("--with-bank-name")) await db.transaction(async (t) => {
    const [tx] = await t.select({ was: bankTransactions.supplierId, party: bankTransactions.counterpartyId, now: payments.supplierId })
      .from(bankTransactions).innerJoin(payments, eq(payments.id, bankTransactions.matchedPaymentId)).where(eq(bankTransactions.id, BANK_TX));
    if (!tx?.now || tx.was === tx.now) return;
    await t.update(bankTransactions).set({ supplierId: tx.now, counterpartyId: null }).where(eq(bankTransactions.id, BANK_TX));
    if (tx.party) {
      const others = await t.select({ id: bankTransactions.id }).from(bankTransactions).where(eq(bankTransactions.counterpartyId, tx.party)).limit(1);
      if (others.length === 0) await t.update(counterparties).set({ isActive: false, updatedAt: new Date() }).where(eq(counterparties.id, tx.party));
    }
    await recordAudit({ actorId: OWNER, action: "EXPENSE_RECLASSIFIED", entityType: "bank_transaction", entityId: BANK_TX, before: { supplierId: tx.was, counterpartyId: tx.party }, after: { supplierId: tx.now, counterpartyId: null, السبب: "رقمُ السجلّ ورقمُ الحساب في سطر البنك هما المطبوعان على فاتورته" } }, t);
  });

  const after = await snapshot();
  console.log("بعد", after);
  if (after.total !== before.total || after.lines !== before.lines) throw new Error("تغيّر مجموعُ البنود أو كمّيّاتُها — راجع فوراً");
  const [left] = (await db.execute<{ n: number; names: string | null }>(sql`
    select count(*)::int as n, string_agg(sp.display_name, ' · ') as names from supplier_products sp
     where sp.product_id is null and sp.purchase_kind is null and exists (select 1 from invoice_lines il where il.supplier_product_id = sp.id and il.line_total_minor > 0)`)).rows;
  console.log("بلا ربطٍ ولا نوع وله بنود:", left.n, left.names ?? "");
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
