-- 130 — مفاتيحُ ربط Claude بالدفاتر: قراءةٌ فقط، ومغلقٌ حتى يُنشئ المالكُ مفتاحاً.
--
-- المفتاحُ يُرسَل في ترويسة الطلب لا في الرابط (الروابطُ تُحفظ في السجلّات)، ولا تُحفظ هنا إلّا
-- بصمتُه. ويُلغى ولا يُحذف، فيبقى متى أُنشئ ومن ألغاه. والرواتبُ بأسمائها لا تدخله إلّا باختيارٍ صريح.
--
-- إضافةٌ خالصة: جدولٌ جديد لا يعرفه الكودُ القديم.

create table if not exists connector_keys (
  id text primary key,
  label text not null,
  key_hash text not null unique,
  includes_payroll boolean not null default false,
  created_by_id text not null references users(id),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by_id text references users(id),
  constraint connector_keys_label_present check (length(btrim(label)) between 1 and 60),
  constraint connector_keys_hash_shape check (key_hash ~ '^[0-9a-f]{64}$')
);
