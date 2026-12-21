-- 127 — فاتورةٌ هي مصروفُ تشغيلٍ لا بضاعةٌ ولا أصل.
--
-- كانت الفاتورةُ «مشتريات» (تكلفةُ مبيعات) أو «أصلاً ثابتاً» (خارج الربح كلّه)، فدفعةُ وكالة التسويق
-- ونباتاتُ الزينة إمّا تُنقص هامشَ القهوة وإمّا تختفي من الربح (أحمد، ٢٢ ديسمبر ٢٠٢٦: «شباك هذي وكالة
-- تسويق وقعنا عقد معهم»). وهذا العمودُ بابُها: يُكتب بيد إنسان، و`NULL` = كما كانت.
--
-- إضافةٌ خالصة: عمودٌ يقبل الفراغ وقيدان ودالّةٌ تُستبدل بمثلها وزيادةِ العمود — الكودُ القديم لا يراها.

alter table invoices add column if not exists operating_kind text;

alter table invoices drop constraint if exists invoices_operating_kind_known;
alter table invoices add constraint invoices_operating_kind_known
  check (operating_kind is null or operating_kind in ('MARKETING', 'UPKEEP', 'SERVICE', 'OTHER'));

-- لا تكون مصروفَ شهرٍ وأصلاً يبقى سنواتٍ معاً: الأوّلُ في الربح والثاني خارجه
alter table invoices drop constraint if exists invoices_one_cost_kind;
alter table invoices add constraint invoices_one_cost_kind
  check (not (is_fixed_asset and operating_kind is not null));

-- والنوعُ يغيّر ربحَ شهره كالأصل الثابت — فقفلُ الشهر يشمله (الدالّةُ نفسُها في ٠٨٨ وزيادةُ سطر)
CREATE OR REPLACE FUNCTION reject_closed_month_invoice() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF month_is_closed(NEW.period_month) THEN
      RAISE EXCEPTION 'الشهر % مقفل — أعِد فتحه قبل إضافة فاتورة إليه', NEW.period_month
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF month_is_closed(OLD.period_month) THEN
      RAISE EXCEPTION 'الشهر % مقفل — أعِد فتحه قبل حذف فاتورة منه', OLD.period_month
        USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;

  IF (NEW.total_minor IS DISTINCT FROM OLD.total_minor
      OR NEW.subtotal_minor IS DISTINCT FROM OLD.subtotal_minor
      OR NEW.vat_minor IS DISTINCT FROM OLD.vat_minor
      OR NEW.period_month IS DISTINCT FROM OLD.period_month
      OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id)
     AND (month_is_closed(OLD.period_month) OR month_is_closed(NEW.period_month)) THEN
    RAISE EXCEPTION 'الشهر مقفل — أعِد فتحه قبل تعديل مبلغ فاتورته أو شهرها'
      USING ERRCODE = 'P0001';
  END IF;

  IF (NEW.discount_minor IS DISTINCT FROM OLD.discount_minor
      OR NEW.charges_minor IS DISTINCT FROM OLD.charges_minor
      OR NEW.tax_status IS DISTINCT FROM OLD.tax_status
      OR NEW.input_vat_status IS DISTINCT FROM OLD.input_vat_status
      OR NEW.is_fixed_asset IS DISTINCT FROM OLD.is_fixed_asset
      OR NEW.operating_kind IS DISTINCT FROM OLD.operating_kind)
     AND month_is_closed(OLD.period_month) THEN
    RAISE EXCEPTION 'الشهر % مقفل — أعِد فتحه قبل تعديل خصم فاتورته أو رسومها أو حالها الضريبيّ', OLD.period_month
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
