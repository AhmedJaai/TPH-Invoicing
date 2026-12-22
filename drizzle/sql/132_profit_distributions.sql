-- 132 — توزيعُ الأرباح (أحمد، ٢٢ ديسمبر ٢٠٢٦: «١٥ الف حولتها لنفسي هذي توزيع ارباح وسيتم خصم ٨٥ الف اخرى»).
--
-- كانت كلُّ حوالةٍ إليه «تحويلاً شخصيّاً» يُطرح من الربح مصروفاً، فتوزيعُ ربحٍ متراكم يُظهر الشهرَ
-- خاسراً. فصار للتوزيع بابٌ في الكشف (`DIVIDEND`: يخرج من البنك ولا يُنقص الربح)، وجدولٌ يحمل ما
-- قرّره: كم يُوزَّع ومتى. وما وُزّع فعلاً يُحسب من الكشف ولا يُخزَّن هنا، وما بقي يدخل «النقد القادم».
--
-- إضافةٌ خالصة: قيمةٌ في التعداد وجدولٌ جديد، والكودُ القديم لا يكتب واحداً منهما.
ALTER TYPE tx_category ADD VALUE IF NOT EXISTS 'DIVIDEND';

create table if not exists profit_distributions (
  id            text primary key,
  amount_minor  integer not null check (amount_minor > 0),
  -- من أيّ يومٍ تُحسب حوالاتُه
  declared_on   text not null check (declared_on ~ '^\d{4}-\d{2}-\d{2}$'),
  -- متى يُحوَّل ما بقي؛ وفراغُه «لم يُحدَّد» فلا يُخترع له يوم
  due_on        text check (due_on is null or due_on ~ '^\d{4}-\d{2}-\d{2}$'),
  note          text check (note is null or length(note) <= 300),
  created_by_id text references users(id),
  created_at    timestamptz not null default now(),
  voided_at     timestamptz,
  constraint profit_distributions_due_after_check check (due_on is null or due_on >= declared_on)
);
create index if not exists profit_distributions_open_idx on profit_distributions (declared_on) where voided_at is null;
