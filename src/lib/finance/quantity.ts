import { canonicalToQuantity } from "@/lib/inventory/units";
import { storedUnitLabel, type StoredUnit } from "@/lib/unit-conversion";

/** الوحدةُ التي يُقرأ بها الرقم: الكبرى حين يبلغها (٥٬٢٠٠ جرام تُقرأ «٥٫٢ كجم»)، والصغرى دونها («٠٫٠١ لتر» عشرةُ مل). */
function displayUnit(canonical: number, unit: StoredUnit): StoredUnit {
  const value = Math.abs(canonicalToQuantity(canonical, unit));
  if (unit === "G" && value >= 1000) return "KG";
  if (unit === "ML" && value >= 1000) return "L";
  if (unit === "KG" && value > 0 && value < 1) return "G";
  if (unit === "L" && value > 0 && value < 1) return "ML";
  return unit;
}

/** كمّيّةٌ معياريّة للقراءة — بفواصل الآلاف وخانتين على الأكثر، والحبّاتُ من المئة بلا كسر: «٥٬٣٨٣٫٤ غطاء» لا يوجد. `null` «غير معروف». */
export function readableQuantity(canonical: number | null, unit: StoredUnit): string {
  if (canonical === null) return "غير معروف";
  const shown = displayUnit(canonical, unit);
  const value = canonicalToQuantity(canonical, shown);
  const places = shown === "PIECE" && Math.abs(value) >= 100 ? 1 : 100;
  const rounded = Math.round(value * places) / places;
  const text = Math.abs(rounded).toLocaleString("en-US", { maximumFractionDigits: 2 });
  return `${rounded < 0 ? "−" : ""}${text} ${storedUnitLabel(shown)}`;
}
