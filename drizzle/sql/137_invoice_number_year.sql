-- رقمُ الفاتورة فريدٌ لمورّده في سنته لا إلى الأبد: كثيرٌ من المورّدين يبدأ العدَّ من جديد مع يناير،
-- فكانت فاتورةُ «85» من ٢٠٢٧ تُردّ لأنّ «85» مسجّلةٌ من ٢٠٢٦ — بلا مخرج.
--
-- ومن حكمُه «أفاتورةٌ أخرى أم يومٌ قُرئ خطأً؟» هو `renumbered` (`src/lib/invoice-number.ts`)، وهذا حدُّ القاعدة.
-- الجديدُ أوسعُ من القديم فلا صفَّ قائمٌ يخالفه، والشيفرةُ القديمة تعمل عليه (الإدراجُ `on conflict do nothing` بلا تسمية قيد).
create unique index if not exists invoice_supplier_number_year_uniq
  on invoices (supplier_id, invoice_number, (extract(year from invoice_date at time zone 'UTC')));

drop index if exists invoice_supplier_number_uniq;
