-- 124 — دفعةٌ تُنسب إلى شهرٍ غير شهر دفعها تغيّر ربحَ شهر الدفع أيضاً.
--
-- المرافقُ تُدفع بعد شهرها (أحمد، ٦ ديسمبر ٢٠٢٦)، فيخرج مبلغُها من شهر الدفع إلى شهر الاستهلاك.
-- والحارسُ في ٠٩٦ ينظر إلى مدّة الإضافة وحدها؛ فيُضاف شهرُ حركتها. وكلُّ إضافةٍ قائمةٍ قبلها
-- شهرُ دفعها داخلَ مدّتها، فلا يتغيّر حكمٌ على شيءٍ منها.
-- إضافةٌ خالصة: دالّةٌ تُستبدل، لا جدولَ ولا عمود.

create or replace function reject_closed_month_declaration() returns trigger as $$
declare
  d record;
  m date;
  paid text;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    d := old;
  else
    d := new;
  end if;
  m := to_date(d.from_month || '-01', 'YYYY-MM-DD');
  while to_char(m, 'YYYY-MM') <= d.to_month loop
    if month_is_closed(to_char(m, 'YYYY-MM')) then
      raise exception 'الشهر % مقفل — أعِد فتحه قبل تغيير ما أضفته إليه', to_char(m, 'YYYY-MM') using errcode = 'P0001';
    end if;
    m := m + interval '1 month';
  end loop;
  if d.kind = 'SPREAD' and d.bank_transaction_id is not null then
    select to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') into paid
      from bank_transactions where id = d.bank_transaction_id;
    if paid is not null and month_is_closed(paid) then
      raise exception 'الشهر % مقفل — دفعتُه تُحسب فيه، فأعِد فتحه قبل نسبتها إلى غيره', paid using errcode = 'P0001';
    end if;
  end if;
  if tg_op = 'UPDATE' and (new.from_month <> old.from_month or new.to_month <> old.to_month) then
    m := to_date(new.from_month || '-01', 'YYYY-MM-DD');
    while to_char(m, 'YYYY-MM') <= new.to_month loop
      if month_is_closed(to_char(m, 'YYYY-MM')) then
        raise exception 'الشهر % مقفل — أعِد فتحه قبل تغيير ما أضفته إليه', to_char(m, 'YYYY-MM') using errcode = 'P0001';
      end if;
      m := m + interval '1 month';
    end loop;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$ language plpgsql;
