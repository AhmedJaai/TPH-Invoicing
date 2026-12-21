-- 125 — دمجُ مورّدٍ له استلامٌ في أسبوع جردٍ مقفل كان يسقط كلُّه.
--
-- الدمجُ ينقل `supplier_id` في `inventory_receipts` (وفي التراجع يعيده)، ومؤثِّرُ ٠٤١ يرفض
-- كلَّ تعديلٍ على استلامٍ يقع في جردٍ مقفل. لكنّ نسبةَ الاستلام إلى مورّدٍ لا تمسّ ما عُدّ:
-- الكمّيّةُ وتاريخُها وفرعُها وكلفتُها كما هي. فيمرّ التعديلُ الذي لا يغيّر إلّا المورّدَ
-- (ومعه ختمُ من عدّل ومتى)، ويبقى كلُّ ما سواه مرفوضاً كما كان.
-- إضافةٌ خالصة: دالّةٌ تُستبدل، لا جدولَ ولا عمود.

create or replace function inventory_receipts_locked() returns trigger
language plpgsql as $$
declare hit text;
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'supplier_id' - 'updated_at' - 'updated_by_id')
       = (to_jsonb(old) - 'supplier_id' - 'updated_at' - 'updated_by_id') then
    return new;
  end if;
  select c.id into hit
    from inventory_counts c
   where c.status = 'FINALISED'
     and (
       (tg_op <> 'DELETE' and new.received_on between c.period_start and c.period_end
         and coalesce(c.branch_id, '~') = coalesce(new.branch_id, coalesce(c.branch_id, '~')))
       or
       (tg_op <> 'INSERT' and old.received_on between c.period_start and c.period_end
         and coalesce(c.branch_id, '~') = coalesce(old.branch_id, coalesce(c.branch_id, '~')))
     )
   limit 1;
  if hit is not null then
    raise exception 'هذا الاستلام يقع في أسبوعٍ جردُه مقفَل — أعِد فتحَ الجرد أوّلاً'
      using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;
