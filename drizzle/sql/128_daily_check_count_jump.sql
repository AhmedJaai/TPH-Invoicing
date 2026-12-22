-- 128 — فحصُ الصباح الرابع: عدٌّ لا يُصدَّق (٢٢ ديسمبر ٢٠٢٦).
--
-- كيسُ ورقٍ عُدّ «٩٬٠٠٠» وكان ٨٨ قبلها بأسبوع، وبودرةٌ كُتبت «٨٠ كيلو» وهي ٨٠ جراماً. الحسابُ يستبعد
-- العدَّ الذي قفز عن دفتر صنفه بلا شراء (`lib/finance/shelf.ts`)، وهذا الصفُّ يقوله لصاحبه ليصحّحه في
-- فودكس. إضافةٌ خالصة: قيمةٌ جديدة في القيد، وما قبلها كما هو.

alter table daily_checks drop constraint if exists daily_checks_kind_check;
alter table daily_checks add constraint daily_checks_kind_check check (kind in ('SEAL_DRIFT', 'AI_BALANCE', 'UNIT_COST', 'COUNT_JUMP'));
