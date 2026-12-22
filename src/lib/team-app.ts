/**
 * «TPH Team» — تطبيقُ الموظّف: رابطٌ شخصيّ واحد (`/a/<رمز>`) فيه ثلاثُ صفحات — الحضور،
 * وتصويرُ الفواتير، ورسائلُه للإدارة. يُثبَّت على شاشة الجوال باسمه هذا (`manifest.webmanifest`).
 */

import { countNoun, INVOICE } from "./arabic";

export const TEAM_APP_NAME = "TPH Team";

export type TeamTab = "attend" | "board" | "invoices" | "requests";

export const TEAM_TABS: readonly { id: TeamTab; label: string }[] = [
  { id: "attend", label: "الحضور" },
  { id: "board", label: "المرجع" },
  { id: "invoices", label: "الفواتير" },
  { id: "requests", label: "طلباتي" },
];

/** و«message» اسمُها القديم — رابطٌ محفوظ يفتح «طلباتي». */
export function asTeamTab(v: unknown): TeamTab {
  if (v === "message") return "requests";
  return v === "invoices" || v === "board" || v === "requests" ? v : "attend";
}

/** مسارُ التطبيق لرمز — هو `start_url` و`scope` في بيان تثبيته. */
export function teamAppPath(token: string): string {
  return `/a/${encodeURIComponent(token)}`;
}

/** رسالةُ إرسال الرابط للموظّف — ما فيه، وكيف يثبّته على شاشته. */
export function teamInvite(name: string, url: string): string {
  return [
    `أهلاً ${name}، هذا رابط تطبيق ${TEAM_APP_NAME} الخاص بك في ذا بوبليك هاوس.`,
    "منه تسجّل حضورك وانصرافك، وترجع للوصفات والطحنات، وتصوّر الفواتير، وتطلب إجازة أو تبديلاً، وترسل اقتراحاتك للإدارة.",
    "افتحه من سفاري، ثم اضغط زر المشاركة واختر «إضافة إلى الشاشة الرئيسية». ولا يحتاج تسجيل دخول.",
    "واسمح له بقراءة الموقع عند تسجيل الحضور.",
    url,
  ].join("\n");
}

/** الصورةُ التي أيقظت الجوال وصلت قبل دقائق — وما قبلها فالنداءُ لتنبيهات المشتريات. */
export const FRESH_INVOICE_MS = 30 * 60_000;

/**
 * نصُّ تنبيه المستلم ووجهتُه — النداءُ فارغٌ فلا يقول لماذا جاء، فيُقال ما هو قائمٌ الآن. وبلا أسماء
 * مورّدين ولا مبالغ: يظهر على شاشة القفل.
 */
export function teamPushBrief(token: string, f: { unentered: number; newestAt: Date | null; alerts: number }, now: Date): { title: string; body: string; url: string } {
  const invoices = `${teamAppPath(token)}?tab=invoices`;
  const fresh = f.newestAt !== null && now.getTime() - f.newestAt.getTime() <= FRESH_INVOICE_MS;
  if (f.alerts > 0 && !fresh) return { title: TEAM_APP_NAME, body: `تنبيهات مشتريات تنتظرك: ${f.alerts}.`, url: `${invoices}&view=alerts` };
  const left = f.unentered > 0 ? ` ${countNoun(f.unentered, INVOICE)} لم تُدخل في فودكس بعد.` : "";
  return { title: TEAM_APP_NAME, body: `وصلت فاتورة جديدة.${left}${f.alerts > 0 ? ` وتنبيهات مشتريات تنتظرك: ${f.alerts}.` : ""}`, url: invoices };
}
