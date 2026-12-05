-- 123 — موظّفٌ لا يسجّل حضوراً (أحمد، ٥ ديسمبر ٢٠٢٦: «مكرم، أحمد، أنس، منصور ما لهم نظام تسجيل حضور
-- لأنّ أوقات عملهم غير ثابتة، ولا فائدة من ظهور أسمائهم»).
--
-- لا يظهر في لوح الحضور ولا في بطاقة «حضور اليوم»، ولا يُحسب له تأخيرٌ ولا انصرافٌ مبكّر من تسجيلٍ
-- إن سجّل (رابطُه يبقى لفواتير الفريق ورسائله). إضافةٌ خالصة بقيمةٍ افتراضيّة: من لم يُذكر يبقى كما كان.

alter table employees add column if not exists tracks_attendance boolean not null default true;

update employees set tracks_attendance = false
 where tracks_attendance and left_on is null
   and name in ('مكرم', 'أحمد الجعيدي', 'أنس أمين سليمان محمد', 'منصور');
