-- 126 — التجارب: ما غُيّر في المقهى ومتى، ليُقاس أثرُه على المبيعات.
--
-- صفٌّ لكلّ تغييرٍ يجرّبه صاحبُ المقهى (مدُّ ساعات، عرض، صنفٌ جديد): عنوانُه ويومُ بدئه،
-- والوقتُ الذي يُنتظر أن يغيّره إن خصّ ساعاتٍ أو أيّاماً. والأثرُ لا يُحفظ هنا: يُحسب من طلبات
-- فودكس عند كلّ قراءة (`lib/growth/experiment.ts`)، فلا رقمَ يشيخ في الجدول.
-- تُوقَف (`ended_on`) وتُحسم (`decision`) وتُلغى إن سُجّلت خطأً (`voided_at`)، ولا تُحذف.
-- لا مالَ فيها، والتواريخُ نصٌّ YYYY-MM-DD بتوقيت الرياض كما في `tasks`.
--
-- جدولٌ جديد: إضافةٌ خالصة، والشيفرةُ القديمة لا تعرفه.

create table if not exists experiments (
  id            text primary key,
  title         text not null check (length(btrim(title)) between 2 and 120),
  note          text check (note is null or length(note) <= 1000),
  started_on    text not null check (started_on ~ '^\d{4}-\d{2}-\d{2}$'),
  ended_on      text check (ended_on is null or ended_on ~ '^\d{4}-\d{2}-\d{2}$'),
  -- أيّامُ الأسبوع (0 الأحد … 6 السبت)؛ الفارغةُ كلُّ الأيّام
  weekdays      integer[] not null default '{}' check (weekdays <@ array[0,1,2,3,4,5,6]),
  -- من ساعةٍ إلى ساعةٍ لا تدخل، بترتيب يوم العمل؛ كلاهما أو لا شيء
  hour_from     integer check (hour_from between 0 and 23),
  hour_to       integer check (hour_to between 0 and 23),
  decision      text check (decision in ('KEEP', 'STOP')),
  decided_at    timestamptz,
  decided_by_id text references users(id),
  voided_at     timestamptz,
  created_by_id text references users(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint experiments_hours_together_check check ((hour_from is null) = (hour_to is null)),
  constraint experiments_hours_differ_check check (hour_from is null or hour_from <> hour_to),
  constraint experiments_ends_after_start_check check (ended_on is null or ended_on >= started_on),
  constraint experiments_decided_check check ((decision is null) = (decided_at is null))
);

create index if not exists experiments_started_idx on experiments (started_on) where voided_at is null;
