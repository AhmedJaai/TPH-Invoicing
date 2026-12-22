/**
 * ما هي هذه الفاتورة؟ — بضاعةٌ، أم تجهيزٌ يبقى سنوات، أم مصروفُ تشغيل.
 *
 * كان الجوابُ اثنين: «مشتريات» تدخل تكلفةَ المبيعات، و«أصلٌ ثابت» يخرج من الربح كلّه. فدفعةُ وكالة
 * التسويق (٣٬٧٥٠، ديسمبر ٢٠٢٦) إمّا تُنقص هامشَ القهوة وليست منها، وإمّا تختفي فيُضخَّم الربح.
 * فالثالثُ يُبقيها في الربح باسمها، ويُخرجها من تكلفة ما بِيع (هجرة ١٢٧).
 *
 * والحكمُ بيد إنسان وحده: لا اسمُ المورّد ولا المبلغُ يكتبه. نقيّ: لا قاعدةَ هنا.
 */

/** أبوابُ مصروف التشغيل الذي يأتي بفاتورة — كما يقيّدها `invoices_operating_kind_known`. */
export const OPERATING_KINDS = ["SUPPLIES", "TOOL", "MARKETING", "UPKEEP", "SERVICE", "OTHER"] as const;
export type OperatingKind = (typeof OPERATING_KINDS)[number];

export const INVOICE_KINDS = ["GOODS", "ASSET", ...OPERATING_KINDS] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

export const INVOICE_KIND_LABEL: Record<InvoiceKind, string> = {
  GOODS: "بضاعة",
  ASSET: "تجهيز يبقى سنوات",
  SUPPLIES: "منظفات ومستلزمات",
  TOOL: "أدوات صغيرة",
  MARKETING: "تسويق وإعلان",
  UPKEEP: "ديكور وصيانة",
  SERVICE: "خدمة أو اشتراك",
  OTHER: "مصروف آخر",
};

/** أين تقع في الربح — تُقال بجانب النوع فلا يُسأل «وماذا يغيّر هذا؟». */
export function kindEffect(kind: InvoiceKind): string {
  if (kind === "GOODS") return "تدخل تكلفة المبيعات";
  if (kind === "ASSET") return "خارج حساب الربح، لأنها أصل ثابت أو من رأس مال الافتتاح";
  return "مصروف تشغيل: داخل الربح وخارج تكلفة المبيعات";
}

export function isOperatingKind(v: string | null | undefined): v is OperatingKind {
  return OPERATING_KINDS.some((k) => k === v);
}

export interface KindColumns { isFixedAsset: boolean; operatingKind: OperatingKind | null }

/** النوعُ من عمودَي الفاتورة — وقيمةٌ لا نعرفها بضاعةٌ كما كانت. */
export function invoiceKindOf(inv: { isFixedAsset: boolean; operatingKind: string | null }): InvoiceKind {
  if (inv.isFixedAsset) return "ASSET";
  return isOperatingKind(inv.operatingKind) ? inv.operatingKind : "GOODS";
}

export function kindColumns(kind: InvoiceKind): KindColumns {
  return { isFixedAsset: kind === "ASSET", operatingKind: isOperatingKind(kind) ? kind : null };
}
