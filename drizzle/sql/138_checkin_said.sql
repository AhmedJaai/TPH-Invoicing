-- ما نسي الموظّفُ تسجيلَه يقوله بعد وقته: «لم تسجّل انصرافك أمس. متى انصرفت؟» — في ٥٤ من ١٦٤ يومَ
-- عملٍ (٨ نوفمبر – ٢٣ ديسمبر ٢٠٢٦) لم يُسجَّل انصرافٌ، ولم يُسأل عنه أحد.
--
-- `SAID`: وقتٌ قاله ولم يشهد له جوالُه لحظتَها، و`said_at` متى قاله. قيدٌ أوسعُ من قبله فلا صفَّ يخالفه،
-- والشيفرةُ القديمة لا تكتب القيمةَ الجديدة ولا تراها حتى يصل الإصدارُ الذي يكتبها.
alter table attendance_checkins add column if not exists said_at timestamptz;

alter table attendance_checkins drop constraint if exists attendance_checkins_verdict_check;
alter table attendance_checkins add constraint attendance_checkins_verdict_check
  check (verdict in ('IN_PLACE', 'ON_NETWORK', 'FAR', 'NO_LOCATION', 'SAID'));

-- وقتُ القول لِما قيل وحده، ولِما قيل دائماً
alter table attendance_checkins drop constraint if exists attendance_checkins_said_check;
alter table attendance_checkins add constraint attendance_checkins_said_check
  check ((verdict = 'SAID') = (said_at is not null));
