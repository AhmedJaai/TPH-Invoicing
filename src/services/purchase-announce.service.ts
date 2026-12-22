/**
 * «وصلك جديد» لمسؤول المشتريات — مع إشعار الصباح، وبالجديد وحده.
 *
 * ما وصله من قبل لا يُرنّ له ثانيةً: `purchase_alert_states` تحفظ متى رآه أوّلَ مرّة، ومنها يُعرف ما مضى
 * عليه أسبوع. ويُكتب ذلك ولو لم يفعّل التنبيه على جواله — وإلّا لم يُعرف أنّه أُهمل.
 */
import { purchaseDesk } from "@/lib/work";
import { markPurchaseAlertsSeen } from "./purchase-desk.service";
import { notifyInvoiceReceivers } from "./team-invoices.service";

/** ما وقع — سطرٌ في سجلّ التشغيل، أو `null` لا جديدَ ولا مستلم. */
export async function announcePurchaseAlerts(): Promise<string | null> {
  const desk = await purchaseDesk();
  if (!desk) return null;
  const fresh = await markPurchaseAlertsSeen(desk.waiting.map((a) => a.id));
  if (fresh === 0) return null;
  const rang = await notifyInvoiceReceivers(null);
  return `تنبيهات جديدة لمسؤول المشتريات: ${fresh}${rang === 0 ? " (لم يصل تنبيه إلى جواله)" : ""}`;
}
