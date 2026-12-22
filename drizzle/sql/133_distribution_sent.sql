-- 133 — «حوّلتُ الباقي» قبل أن يصل كشفُه (أحمد، ٢٢ ديسمبر ٢٠٢٦: «حولت ال٨٥ اليوم»).
--
-- كان النظامُ لا يعرف أنّ التوزيع خرج إلّا من الكشف، والكشفُ يتأخّر أيّاماً: فيُقال «فات موعده» عن
-- مالٍ خرج. صار لِما قال المالكُ إنّه حوّله يومٌ، ويُطرح من آخر رصيدٍ معروف، ويربطه الكشفُ حين يصل.
--
-- إضافةٌ خالصة: عمودٌ يقبل الفراغ، والكودُ القديم لا يقرؤه.
alter table profit_distributions add column if not exists sent_on text;
alter table profit_distributions drop constraint if exists profit_distributions_sent_on_check;
alter table profit_distributions add constraint profit_distributions_sent_on_check
  check (sent_on is null or (sent_on ~ '^\d{4}-\d{2}-\d{2}$' and sent_on >= declared_on));
