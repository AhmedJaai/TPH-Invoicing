-- 129 — ما هو هذا الصنف؟ نوعُ الشراء على صنف المورّد لا على الفاتورة وحدها.
--
-- فاتورةُ «زاكوباك» الواحدة فيها كاساتٌ (بضاعة) ومنظّفاتٌ وأكياسُ نفايات (مستلزمات) وعربةُ مسح (أداة)،
-- وكان جوابُ النوع للفاتورة كلِّها. فثمنُ الصابون يُقرأ من تكلفة القهوة، ويظهر «فرقاً غير مفسَّر» لأنّ
-- الجرد لا يعدّه (أحمد، ٢٢ ديسمبر ٢٠٢٦: «سوِّ نفس المراجعة على كل الشهور والفواتير والتصنيفات»).
--
-- `NULL` = لم يُحكم عليه (يُحسب بضاعةً كما كان) · `GOODS` = بضاعةٌ لا تُجرد (جبنٌ لساندويش، رسمُ توصيل).
-- والربطُ بصنف مخزونٍ هو نفسُه الحكم، فلا يجتمعان.
--
-- إضافةٌ خالصة: عمودٌ يقبل الفراغ، وقائمتا قيدٍ أوسع. الكودُ القديم لا يرى العمود.

alter table supplier_products add column if not exists purchase_kind text;

alter table supplier_products drop constraint if exists supplier_products_purchase_kind_known;
alter table supplier_products add constraint supplier_products_purchase_kind_known
  check (purchase_kind is null or purchase_kind in ('GOODS', 'ASSET', 'SUPPLIES', 'TOOL', 'MARKETING', 'UPKEEP', 'SERVICE', 'OTHER'));

-- وبابان جديدان لمصروف التشغيل: مستلزماتٌ تُستهلك، وأدواتٌ صغيرة
alter table invoices drop constraint if exists invoices_operating_kind_known;
alter table invoices add constraint invoices_operating_kind_known
  check (operating_kind is null or operating_kind in ('SUPPLIES', 'TOOL', 'MARKETING', 'UPKEEP', 'SERVICE', 'OTHER'));

-- «ليس مخزوناً» كانت قراراً في `alert_resolutions`: تصير حكماً على الصنف بالأثر نفسه (بضاعةٌ لا تُجرد)
update supplier_products sp set purchase_kind = 'GOODS'
 where sp.purchase_kind is null and sp.product_id is null
   and exists (select 1 from alert_resolutions ar where ar.key = 'stock-link:sp-' || sp.id and ar.decision = 'DISMISSED');

-- الربطُ يغلب: ما رُبط بصنف مخزونٍ لا نوعَ له
alter table supplier_products drop constraint if exists supplier_products_kind_or_link;
alter table supplier_products add constraint supplier_products_kind_or_link
  check (purchase_kind is null or product_id is null);

-- ومن يربط لا يحتاج أن يمحو النوع بيده: الربطُ الجديد يرفعه من أيّ باب (الشاشة، الدمج، الكودُ القديم)
create or replace function supplier_product_link_clears_kind() returns trigger as $$
begin
  if new.product_id is not null and old.product_id is null and new.purchase_kind is not distinct from old.purchase_kind then
    new.purchase_kind := null;
  end if;
  return new;
end $$ language plpgsql;

drop trigger if exists supplier_products_link_clears_kind on supplier_products;
create trigger supplier_products_link_clears_kind before update of product_id on supplier_products
  for each row execute function supplier_product_link_clears_kind();
