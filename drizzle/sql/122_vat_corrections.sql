-- 122 — تصحيحاتُ الفترات السابقة في إقرار الضريبة.
--
-- الإقرارُ المقدَّم لقطةٌ لا تتغيّر (`vat_filings`، 062). فإن ظهر بعده خطأٌ فيه — ضريبةُ رسمٍ
-- بنكيّ لم تُخصم، أو نقدٌ لم يُدخَل — فالهيئةُ تقبل تصحيحه في الإقرار التالي إن كان صافيه
-- دون ٥٬٠٠٠ ريال، وما بلغها أو زاد يُصحَّح بإقرارٍ معدّل للفترة نفسها.
-- فيُكتب هنا سطرُ التصحيح: من أيّ ربعٍ مقدَّم (`source_period`)، وفي أيّ إقرارٍ مفتوح يُطبَّق
-- (`target_period`)، وفي أيّ جانب (`OUTPUT` مخرجات · `INPUT` مدخلات)، وبكم من الضريبة
-- بالهللات (موجبٌ يزيد ذلك الجانب، سالبٌ ينقصه)، وسببُه ودليلُه.
--
-- والقيودُ في القاعدة لا في الشيفرة وحدها:
--   • المالُ عددٌ صحيح، والتصحيحُ لا يكون صفراً.
--   • الهدفُ بعد المصدر، والمصدرُ إقرارٌ مقدَّم قائم.
--   • إقرارُ الهدف إن قُدِّم لا يُكتب فيه سطرٌ ولا يُلغى منه — كما تُقفَل اختياراتُه.
--   • صافي تصحيحات الفترة الواحدة دون ٥٬٠٠٠ ريال (٥٠٠٬٠٠٠ هللة)، وإلّا فالإقرارُ المعدَّل.
--   • لا حذف ولا تعديل: التراجعُ إلغاءٌ بسببه (`voided_at` · `void_reason`).
--
-- جدولٌ جديد: إضافةٌ آمنة على الكود القديم.
create table if not exists vat_corrections (
  id text primary key,
  source_period text not null check (source_period ~ '^\d{4}-Q[1-4]$'),
  target_period text not null check (target_period ~ '^\d{4}-Q[1-4]$'),
  side text not null check (side in ('OUTPUT', 'INPUT')),
  /* `DRIFT` ما حسبه الخادم من فرق اللقطة عن حساب اليوم · `MANUAL` ما كتبه صاحبُ المقهى */
  origin text not null check (origin in ('DRIFT', 'MANUAL')),
  vat_minor integer not null,
  /* المبلغُ قبل الضريبة إن عُرف — `null` غير معروف، لا صفر */
  base_minor integer,
  reason text not null,
  evidence jsonb not null default '{}'::jsonb,
  created_by_id text references users(id),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by_id text references users(id),
  void_reason text,
  constraint vat_corrections_nonzero check (vat_minor <> 0),
  constraint vat_corrections_target_after_source check (target_period > source_period),
  constraint vat_corrections_reason check (length(btrim(reason)) >= 3),
  constraint vat_corrections_void_reason check ((voided_at is null) = (void_reason is null))
);

/* سطرٌ قائمٌ واحد لكلّ (مصدر · هدف · جانب · أصل) — الضغطةُ الثانية تُردّ هنا إن فاتت الخادم */
create unique index if not exists vat_corrections_live_uniq
  on vat_corrections (source_period, target_period, side, origin) where voided_at is null;
create index if not exists vat_corrections_target_idx on vat_corrections (target_period) where voided_at is null;

create or replace function vat_corrections_guard() returns trigger language plpgsql as $$
declare
  net bigint;
begin
  if tg_op = 'DELETE' then
    raise exception 'تصحيح الفترة السابقة لا يُحذف، بل يُلغى بسببه' using errcode = 'P0001';
  end if;

  if tg_op = 'UPDATE' then
    if (new.source_period, new.target_period, new.side, new.origin, new.vat_minor, new.base_minor,
        new.reason, new.evidence, new.created_by_id, new.created_at)
       is distinct from
       (old.source_period, old.target_period, old.side, old.origin, old.vat_minor, old.base_minor,
        old.reason, old.evidence, old.created_by_id, old.created_at) then
      raise exception 'تصحيح الفترة السابقة لا يُعدَّل: ألغِه واكتب غيره' using errcode = 'P0001';
    end if;
    if old.voided_at is not null then
      raise exception 'أُلغي هذا التصحيح من قبل' using errcode = 'P0001';
    end if;
  end if;

  if exists (select 1 from vat_filings f where f.period_key = new.target_period and f.voided_at is null) then
    raise exception 'إقرار % قُدّم، فلا يُكتب فيه تصحيح ولا يُلغى منه', new.target_period using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    if not exists (select 1 from vat_filings f where f.period_key = new.source_period and f.voided_at is null) then
      raise exception 'لا يُصحَّح إقرار % لأن تقديمه غير مسجّل', new.source_period using errcode = 'P0001';
    end if;
    /* تزاحمُ سطرين للفترة نفسها لا يتجاوز الحدَّ بالجمع قبل أن يرى أحدُهما الآخر */
    perform pg_advisory_xact_lock(hashtext('vat_corrections:' || new.source_period));
    select coalesce(sum(case when c.side = 'OUTPUT' then c.vat_minor else -c.vat_minor end), 0) into net
      from vat_corrections c where c.source_period = new.source_period and c.voided_at is null;
    net := net + case when new.side = 'OUTPUT' then new.vat_minor else -new.vat_minor end;
    if abs(net) >= 500000 then
      raise exception 'صافي تصحيح % يبلغ 5,000 ريال أو يزيد، فيلزم إقرار معدّل لتلك الفترة', new.source_period
        using errcode = 'P0001';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists vat_corrections_guard on vat_corrections;
create trigger vat_corrections_guard before insert or update or delete on vat_corrections
  for each row execute function vat_corrections_guard();
