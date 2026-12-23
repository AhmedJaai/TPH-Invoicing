-- كم كان في الوحدة قبل أن يغيّرها المورّد؟ — كرتونُ العلب كان ٣٠٠ حبّةٍ فصار ٥٠٠.
--
-- `supplier_products` يحمل عبوةً واحدة لكلّ الأوقات، فمن صحّحها إلى ٥٠٠ قال إنّ كراتين مايو ٥٠٠ أيضاً:
-- ظهر «مفقودٌ» لم يُشترَ أصلاً، وارتفاعُ سعرٍ والحبّةُ نزل ثمنُها. فالعبوةُ القديمة تُحفظ بيومِ انتهائها:
-- بندٌ يومُه **قبل** `until_day` يُقرأ بها، وما بعده بعبوة `supplier_products`. والجدولُ الفارغ لا يغيّر رقماً.
create table if not exists supplier_pack_history (
  id text primary key,
  supplier_product_id text not null references supplier_products(id) on delete cascade,
  until_day date not null,
  pack_size numeric(12, 3) not null,
  content_unit base_unit not null,
  content_quantity numeric(12, 3) not null,
  created_by_id text references users(id),
  created_at timestamptz not null default now(),
  constraint supplier_pack_history_positive check (pack_size > 0 and content_quantity > 0),
  constraint supplier_pack_history_once unique (supplier_product_id, until_day)
);
