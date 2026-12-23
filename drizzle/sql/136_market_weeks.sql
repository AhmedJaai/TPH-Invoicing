-- إنفاقُ الناس في المطاعم والمقاهي كلَّ أسبوع، كما ينشره البنكُ المركزيّ — ليُعرف أنزلت المبيعاتُ مع السوق أم وحدها.
--
-- رقمٌ عامٌّ منشور لا مالَ للمقهى فيه: لا يدخل دفتراً ولا يُصحَّح به مبلغ. والأسبوعُ من الأحد إلى السبت كأسابيعنا.
create table if not exists market_weeks (
  week_start date primary key,
  cafes_minor bigint not null,
  cafes_transactions bigint not null,
  city_minor bigint not null,
  city_transactions bigint not null,
  report_url text not null,
  read_at timestamptz not null default now(),
  constraint market_weeks_sunday check (extract(dow from week_start) = 0),
  constraint market_weeks_positive check (cafes_minor > 0 and cafes_transactions > 0 and city_minor > 0 and city_transactions > 0)
);
