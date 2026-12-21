/**
 * الصلاحيات.
 *
 * تُفرض على الخادم دائماً. إخفاء عنصر في الواجهة ليس صلاحية —
 * مدير المشتريات الذي يستدعي واجهة الأرقام مباشرةً يجب أن يُرفض بـ403.
 */

/**
 * «المراجع» (AUDITOR) يرى ولا يغيّر: المحاسبُ القانونيّ الخارجيّ أو الشريك في موسم
 * الإقرار. لا قدرةَ كتابةٍ له واحدة — يحرسه `permissions.writes.test.ts`.
 */
export type Role = "OWNER" | "ACCOUNTANT" | "PURCHASING" | "AUDITOR";

export const ROLES: readonly Role[] = ["OWNER", "ACCOUNTANT", "PURCHASING", "AUDITOR"];

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && ROLES.some((r) => r === v);
}

export const ROLE_LABEL: Record<Role, string> = {
  OWNER: "المالك",
  ACCOUNTANT: "المحاسب",
  PURCHASING: "مدير المشتريات",
  AUDITOR: "المراجع (قراءة فقط)",
};

/** كل قدرة في النظام، مفصولة عن الأدوار حتى تُراجَع الجداول لا الشروط المتناثرة. */
export type Capability =
  | "document:upload"
  | "document:view"
  | "supplier:view"
  | "supplier:edit"
  /**
   * دمجُ مورّدٍ في آخر وحذفُ مورّدٍ بلا مال — للمالك وحده (أحمد، ٢٤ أكتوبر ٢٠٢٦):
   * ينقل مالاً تاريخيّاً بين حسابين، فلا يُعار من «تعديل المورّدين».
   */
  | "supplier:merge"
  /**
   * حذفُ قيد فاتورةٍ أو نقلُ سدادها إلى أخرى — للمالك وحده (أحمد، ٢٥ أكتوبر ٢٠٢٦):
   * يُخرج فاتورةً من المستحقّ ويحرّك مالاً تاريخيّاً بين فواتير. `invoice-removal.service.ts`.
   */
  | "invoice:remove"
  | "amounts:view"
  /**
   * تصحيحُ مبالغ الفاتورة ومورّدها — كتابةٌ لا تُعار من «رؤية المبالغ».
   * اليومَ يملكها كلُّ من يرى؛ وأوّلُ دورٍ «قراءة فقط» لا يرث الكتابةَ بالاسم.
   */
  | "invoice:edit"
  | "reports:view"
  /** تنزيلُ حزمة المحاسب وملفّ الإقرار — قراءةٌ لا تُعار من «إقفال الشهر». */
  | "reports:export"
  | "bank:view"
  | "bank:edit"
  | "expense:edit"
  /**
   * الموظّفون والرواتب والحضور (084): للمالك وحده، قراءةً وكتابة — ومنحُها للمحاسب قرارُ أحمد.
   * (وحوالاتُ الرواتب ما زالت تُرى في كشف البنك لمن يملك `bank:view` — انظر `SECURITY.md` §٥.)
   */
  | "payroll:view"
  | "payroll:edit"
  | "payment:approve"
  | "month:close"
  | "month:reopen"
  | "users:manage"
  | "audit:view"
  /*
    الجرد: القراءةُ غير الكتابة، والوصفةُ غير العدّ.

    ومديرُ المشتريات يعدّ الرفّ ولا يرى كلفةَ الفرق — فهو يقف عند
    الميزان لا عند الدفتر. و«الأرقام المالية» تبقى محروسةً
    بـ`amounts:view` كما هي.
  */
  | "inventory:view"
  | "inventory:count"
  /**
   * إعادةُ فتح جردٍ مقفَل — فعلٌ مستقلّ لا يُعار من إقفال الشهر.
   *
   * إقفالُ الشهر المحاسبيّ وإقفالُ الجرد فعلان على بياناتٍ مختلفة،
   * ومن ملك أحدَهما لا يلزم أن يملك الآخر. والصلاحيّةُ المشتركة
   * تُوسّع الأذن بلا قصد.
   */
  | "inventory:reopen"
  | "recipe:edit"
  /** قائمةُ المهام والتذكيرات: يراها كلُّ دور، ويكتبها من يعمل (لا المراجع). */
  | "task:view"
  | "task:edit"
  /** أحداثُ التنبّؤ (إغلاق · نفاد · فعاليّة): تمسّ صفحةَ التنبّؤ وحدها، ولا مالَ فيها. */
  | "forecast:edit"
  /** التجارب في «النموّ»: تسجيلُ ما غُيّر وإيقافُه وحسمُه — وأثرُه مبيعات، فلمن يرى المبالغ وحده. */
  | "growth:edit";

const MATRIX: Record<Role, readonly Capability[]> = {
  OWNER: [
    "document:upload", "document:view", "supplier:view", "supplier:edit", "supplier:merge", "invoice:remove",
    "amounts:view", "invoice:edit", "reports:view", "reports:export", "bank:view", "bank:edit", "payroll:view", "payroll:edit",
    "expense:edit", "payment:approve", "month:close", "month:reopen", "users:manage", "audit:view",
    "inventory:view", "inventory:count", "inventory:reopen", "recipe:edit",
    "task:view", "task:edit", "forecast:edit", "growth:edit",
  ],
  // المحاسب يرى كل المالية ولا يدير المستخدمين
  ACCOUNTANT: [
    "document:upload", "document:view", "supplier:view", "supplier:edit",
    "amounts:view", "invoice:edit", "reports:view", "reports:export", "bank:view", "bank:edit",
    "expense:edit", "month:close", "audit:view",
    "inventory:view", "inventory:count", "recipe:edit",
    "task:view", "task:edit", "forecast:edit", "growth:edit",
  ],
  // مدير المشتريات يرفع ويتابع الناقص فقط — لا أرقام مالية ولا بنك ولا رواتب
  PURCHASING: ["document:upload", "document:view", "supplier:view", "inventory:view", "inventory:count", "task:view", "task:edit"],
  // المراجع يقرأ المالية كلَّها وينزّل حزمة المحاسب — ولا يكتب شيئاً، ولا يرى الرواتب
  AUDITOR: [
    "document:view", "supplier:view", "amounts:view", "reports:view", "reports:export",
    "bank:view", "audit:view", "inventory:view", "task:view",
  ],
};

/**
 * قدراتُ القراءة — وما عداها كتابة. «المراجع» لا يملك إلّا منها.
 * (`reports:export` تنزيلٌ يُقيَّد في السجلّ ولا يغيّر بياناً.)
 */
export const READ_CAPABILITIES: readonly Capability[] = [
  "document:view", "supplier:view", "amounts:view", "reports:view", "reports:export",
  "bank:view", "payroll:view", "audit:view", "inventory:view", "task:view",
];

export function can(role: Role | undefined | null, capability: Capability): boolean {
  if (!role) return false;
  return MATRIX[role]?.includes(capability) ?? false;
}

export function capabilitiesOf(role: Role): readonly Capability[] {
  return MATRIX[role];
}

/** اسمُ القدرة لقارئ الرسالة — لا «payment:approve» لمن يُحجَب. */
export const CAPABILITY_LABEL: Record<Capability, string> = {
  "document:upload": "رفع المستندات",
  "document:view": "عرض المستندات",
  "supplier:view": "عرض المورّدين",
  "supplier:edit": "تعديل المورّدين والأصناف",
  "supplier:merge": "دمج المورّدين وحذفهم",
  "invoice:remove": "حذف قيد فاتورة ونقل سدادها",
  "amounts:view": "رؤية المبالغ",
  "invoice:edit": "تصحيح مبالغ الفاتورة ومورّدها",
  "reports:view": "عرض التقارير",
  "reports:export": "تنزيل ملفّات المحاسب والإقرار",
  "bank:view": "عرض كشف البنك",
  "bank:edit": "تصنيف حركات البنك",
  "expense:edit": "تعديل المصروفات",
  "payroll:view": "عرض الرواتب",
  "payroll:edit": "تعديل الموظفين والرواتب والحضور",
  "payment:approve": "اعتماد السداد",
  "month:close": "إقفال الشهر",
  "month:reopen": "إعادة فتح الشهر",
  "users:manage": "إدارة المستخدمين",
  "audit:view": "عرض سجلّ التدقيق",
  "inventory:view": "عرض الجرد",
  "inventory:count": "إدخال الجرد وإقفاله",
  "inventory:reopen": "إعادة فتح جرد مقفل",
  "recipe:edit": "تعديل الوصفات",
  "task:view": "عرض المهام والتذكيرات",
  "task:edit": "كتابة المهام والتذكيرات",
  "forecast:edit": "تسجيل أحداث التنبّؤ",
  "growth:edit": "تسجيل التجارب وحسمها",
};

/** يُرمى داخل الواجهات البرمجية ليُترجم إلى 403. */
export class ForbiddenError extends Error {
  readonly capability: Capability;
  constructor(capability: Capability) {
    super(`هذا الإجراء يحتاج إلى صلاحية «${CAPABILITY_LABEL[capability]}». اطلبها من مالك الحساب.`);
    this.name = "ForbiddenError";
    this.capability = capability;
  }
}

export function require_(role: Role | undefined | null, capability: Capability): void {
  if (!can(role, capability)) throw new ForbiddenError(capability);
}

/**
 * قائمة الدخول البيضاء وأدوارها، من متغيّر البيئة.
 * الصيغة: "ahmed@x.com:OWNER,acc@x.com:ACCOUNTANT,buy@x.com:PURCHASING,cpa@x.com:AUDITOR"
 */
export function parseAllowlist(raw: string | undefined): Map<string, Role> {
  const map = new Map<string, Role>();
  if (!raw) return map;
  for (const entry of raw.split(",")) {
    const [email, role] = entry.split(":").map((s) => s?.trim());
    if (!email) continue;
    const normalized = email.toLowerCase();
    const resolved: Role = isRole(role) ? role : "PURCHASING";
    map.set(normalized, resolved);
  }
  return map;
}

/**
 * أيُدخَل بهذه الهويّة؟ — البريدُ في القائمة **وجوجل يشهد أنّه بريدُ صاحبه**.
 *
 * كان `signIn` يقرأ `user.email` وحده. وجوجل يُرجع معه `email_verified`، ووثائقُ
 * Auth.js توصي بفحصه: هويّةٌ لم يُتحقَّق بريدُها لا يُبنى عليها بابُ المال كلّه.
 * وما ليس جوجل (لا مزوّدَ غيرُه اليوم) لا يُدخَل — الإضافةُ قرارٌ لا افتراض.
 */
export function identityAllowed(
  input: { email: string | null | undefined; provider: string | undefined; emailVerified: unknown },
  list: Map<string, Role>,
): boolean {
  const email = input.email?.toLowerCase();
  if (!email || !list.has(email)) return false;
  return input.provider === "google" && input.emailVerified === true;
}

export function allowlist(): Map<string, Role> {
  return parseAllowlist(process.env.ALLOWED_EMAILS);
}
