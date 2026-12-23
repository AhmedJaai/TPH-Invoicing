-- 139 — فحصٌ خامس: ما غاب عن البيع (٢٤ ديسمبر ٢٠٢٦).
--
-- صنفٌ لم يُبع قد يكون غير موجودٍ لا غير مرغوب، ولا يسجّل فودكس متى نفد. يُعرف من البيع نفسِه
-- (`lib/growth/absence.ts`) بعد كلّ مزامنة، ويُحفظ صفّاً تقرؤه «القائمة» و«يحتاج قرارك».
-- إضافةٌ خالصة: قيمةٌ جديدة في القيد، وما قبلها كما هو.

alter table daily_checks drop constraint if exists daily_checks_kind_check;
alter table daily_checks add constraint daily_checks_kind_check check (kind in ('SEAL_DRIFT', 'AI_BALANCE', 'UNIT_COST', 'COUNT_JUMP', 'ABSENT'));
