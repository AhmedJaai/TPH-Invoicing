-- 131 — تنبيهاتُ المشتريات عند مسؤولها (أحمد، ٢٢ ديسمبر ٢٠٢٦).
--
-- سعرٌ ارتفع، وفاتورةٌ لم تدخل فودكس، وورقةٌ لم تصل: كلُّها كانت في «يحتاج قرارك» وحده، ومن يعالجها
-- مستلمُ الفواتير في «TPH Team». التنبيهُ نفسُه يُحسب ولا يُخزَّن؛ وهنا ما لا يُحسب وحده: متى وصله أوّلَ مرّة
-- (فيُنبَّه بالجديد، ويُقال للمالك ما مضى عليه أسبوع)، وماذا أجاب: عالجه، أو أعاده للإدارة بسببه.
--
-- إضافةٌ خالصة: لا يقرؤه الكودُ القديم ولا يمسّ جدولاً قائماً.
create table if not exists purchase_alert_states (
  alert_id text primary key,
  first_seen_at timestamptz not null default now(),
  answer text,
  note text,
  answered_by text references employees(id) on delete set null,
  answered_at timestamptz,
  constraint purchase_alert_states_id_check check (alert_id ~ '^[A-Z_]{3,24}/[^[:space:]]{3,200}$'),
  constraint purchase_alert_states_answer_check check (answer is null or answer in ('DONE', 'RETURNED')),
  constraint purchase_alert_states_answered_check check ((answer is null) = (answered_at is null)),
  -- ما أُعيد للإدارة بلا سببٍ لا يُفهم منه ماذا يُراد
  constraint purchase_alert_states_note_check check (answer is distinct from 'RETURNED' or length(btrim(coalesce(note, ''))) >= 3)
);
