/**
 * سجل التدقيق.
 *
 * الجدول نفسه يرفض التعديل والحذف والإفراغ عبر مشغّلات في قاعدة البيانات،
 * فما يُكتب هنا يبقى. لا تكتب في السجل أسراراً — يُكتب ما فُعل لا بماذا.
 */
import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import { parseRiyals } from "./money";
import { previewAllowed } from "./preview-mode";
import { systemActorLabel } from "./actor-context";

/**
 * مقبض الكتابة: القاعدة أو معاملةٌ جارية.
 *
 * القيد يُكتب **داخل** المعاملة التي كتبت المال حين تُمرَّر، فإن أُلغيت
 * أُلغي معها. وكان يُكتب بـ`db` دائماً، فبقي في السجلّ ١٤ «تعلّماً»
 * لجهاتٍ أُلغي إنشاؤها — سجلٌّ لا يُحذف منه شيء يشهد بما لم يقع.
 */
type AuditWriter = Pick<typeof db, "insert">;

export type AuditAction =
  | "DOCUMENT_UPLOADED"
  | "DOCUMENT_ARCHIVED"
  | "DOCUMENT_REJECTED"
  /* صورُ الفريق (081): رابطُ تصويرٍ أُنشئ أو أُلغي، وصورةٌ رُفضت بسببها */
  | "DOCUMENT_CAPTURE_LINK_CREATED"
  | "DOCUMENT_CAPTURE_LINK_REVOKED"
  | "DOCUMENT_CAPTURE_REJECTED"
  /* ربطُ Claude بالدفاتر للقراءة (130): مفتاحٌ أُنشئ أو أُلغي */
  | "CONNECTOR_KEY_CREATED"
  | "CONNECTOR_KEY_REVOKED"
  | "FIELD_CORRECTED"
  | "SUPPLIER_CREATED"
  | "SUPPLIER_UPDATED"
  | "ISSUE_WAIVED"
  | "MONTH_CLOSED"
  | "USER_ROLE_CHANGED"
  /* تعطيلُ مستخدمٍ أو إعادةُ تفعيله، وإنهاءُ جلساته — من «المستخدمون» في الإعدادات */
  | "USER_ACCESS_CHANGED"
  | "USER_SESSIONS_ENDED"
  | "USER_NAME_SET"
  | "DRIVE_SYNCED"
  | "BANK_IMPORTED"
  | "INVOICES_MARKED_PAID"
  /* تصحيحُ حقلٍ قرأه النموذج خطأً — بقيمته قبلَه وبعدَه */
  | "INVOICE_FIELDS_CORRECTED"
  /* كمّيّةُ بندٍ قرأها النموذج خطأً — وسعرُ وحدته يتبعها، ومجموعُه لا يتغيّر */
  | "INVOICE_LINE_CORRECTED"
  | "INVOICE_FIXED_ASSET_SET"
  /* بضاعةٌ أو تجهيزٌ أو مصروفُ تشغيل (١٢٧) — خلف «أصلٌ ثابت أو مشتريات» */
  | "INVOICE_KIND_SET"
  | "INVOICE_REPLACED"
  /* نسخةٌ مكرّرة دُمجت في أختها — أُسقطت وعاد سدادها رصيداً */
  | "INVOICE_MERGED"
  /* قيدُ فاتورةٍ حُذف بقرار المالك (ملفُّها حُذف أو استُبدل) — سدادُها عاد رصيداً أو انتقل إلى أخرى */
  | "INVOICE_ENTRY_REMOVED"
  | "SUPPLIER_ALIAS_LEARNED"
  | "STATEMENT_RECONCILED"
  | "STATEMENT_LINE_RELEASED"
  | "PRODUCT_LINKED"
  | "PACK_CHANGED"
  /* ما هو صنفُ المورّد: منظّفٌ أو أداةٌ أو تجهيزٌ أو بضاعةٌ لا تُجرد (١٢٩) */
  | "ITEM_KIND_SET"
  /* صيغةٌ أخرى لصنف المورّد نفسه — بنودُها نُقلت إليه (056) */
  | "SUPPLIER_ITEM_MERGED"
  | "SUPPLIER_ITEM_UNMERGED"
  /* اسمُ صنفٍ (أو بندٍ) قُرئ خطأً فصُحّح على ورقته — ولا يتغيّر مبلغ */
  | "SUPPLIER_ITEM_RENAMED"
  /* حوالةٌ أُعيد توزيعُها بالأقدم أوّلاً — بتخصيصها قبلُ وبعد */
  | "PAYMENT_REALLOCATED"
  /* فواتيرُ قُيِّدت من سطور كشف المورّد بلا ملفّ (057) */
  | "STATEMENT_INVOICES_RECORDED"
  /* رقمُ المورّد الضريبيّ تُعُلّم من فاتورتين تتّفقان عليه */
  | "SUPPLIER_VAT_LEARNED"
  | "PRODUCT_UNLINKED"
  | "EXPENSE_ADDED"
  | "BUDGET_SET"
  | "EXPENSE_REMOVED"
  | "EXPENSE_REACTIVATED"
  | "INVOICE_PAID_BY_OWNER"
  | "OWNER_PAYMENT_SOURCE_SET"
  | "DOCUMENT_BLOCKER_OVERRIDDEN"
  | "SUPPLIER_CREDIT_APPLIED"
  | "AI_ANALYSIS_RUN"
  | "AI_FINDING_DECIDED"
  | "COUNTERPARTY_CONFIRMED"
  | "BANK_RULE_LEARNED"
  | "BANK_RULE_DELETED"
  | "BANK_HELD_ROW_RESOLVED"
  | "BANK_ACCOUNT_UPDATED"
  | "MONTH_REOPENED"
  | "MATCH_CONFIRMED"
  | "MATCH_UNDONE"
  | "MATCH_REJECTED"
  | "PAYMENT_RECORDED"
  | "PAYMENT_VOIDED"
  | "DRIVE_FILE_RENAMED"
  /* أثرُ الملفّ الواحد: يُكتب قبل نداء الدرايف بمعرّفه واسمَيه — فلا تضيع تسميةٌ قُتل طلبُها */
  | "DRIVE_FILE_RENAME_INTENT"
  | "DRIVE_FILE_RENAME_FAILED"
  /* اسمٌ غُيّر في الدرايف بيدٍ فحُدّث ما عندنا — بالاسمين */
  | "DRIVE_NAME_CHANGED_EXTERNALLY"
  | "PAYMENT_RUN_EXPORTED"
  /* محجوزةٌ أدخلها المالكُ في الدفعة بقراره، أو أعادها إلى الحجز — بسببه وبالضريبة المعرّضة */
  | "PAYMENT_HOLD_OVERRIDDEN"
  | "PAYMENT_HOLD_RESTORED"
  /* العملُ الآليّ (الاستدراكُ والمزامنةُ الخلفيّة) أُوقف أو شُغّل بيد */
  | "DOCUMENT_AUTO_PAUSED"
  | "DOCUMENT_AUTO_RESUMED"
  /* حزمةُ المحاسب — شهرٌ كاملٌ في ملفّ يخرج من النظام، فتنزيلُه أثرٌ يُقيَّد */
  | "ACCOUNTANT_PACK_EXPORTED"
  | "EXPENSES_DERIVED"
  | "EXPENSE_RECLASSIFIED"
  | "RECONCILIATION_BALANCES_SET"
  | "RECONCILIATION_PERIOD_FIXED"
  | "DOCUMENT_STATUS_CHANGED"
  /* أُعيدت قراءةُ مستندٍ مؤرشف — بما قُرئ وبعدد ما كُتب من بنود */
  | "DOCUMENT_REREAD"
  | "DOCUMENT_RECORDED_BY_HAND"
  | "ALERT_RESOLVED"
  /* «طلبتُ الفواتير من المورّد» — أثرُ ضغطة واتساب، فيُعرف مَن طولب ومتى */
  | "SUPPLIER_REQUEST_SENT"
  /* وثيقةٌ لها تاريخُ انتهاء (رخصة · إقامة · عقد) — أُضيفت أو عُدّلت أو أُرشفت */
  | "DOCUMENT_EXPIRY_SAVED"
  | "DOCUMENT_EXPIRY_CLOSED"
  | "TASK_SAVED"
  /* حدثٌ يعرفه أحمد ولا تعرفه البيانات أُضيف إلى التنبّؤ (إغلاق · نفاد · فعاليّة) أو أُلغي */
  | "FORECAST_EVENT_SAVED"
  | "FORECAST_EVENT_VOIDED"
  | "TASK_CLOSED"
  /* تجربةٌ يُقاس أثرُها على المبيعات: سُجّلت أو عُدّلت · أُوقفت أو حُسمت أو أُلغيت */
  | "EXPERIMENT_SAVED"
  | "EXPERIMENT_DECIDED"
  /* حدُّ الرصيد الأدنى الذي يُنبَّه تحته «النقد القادم» */
  | "PAYMENT_CASH_FLOOR_SET"
  | "PROFIT_DISTRIBUTION_SAVED"
  | "PROFIT_DISTRIBUTION_VOIDED"
  | "PROFIT_DISTRIBUTION_TRANSFER_SET"
  | "CASH_CUSTODY_SET"
  /* ── الجرد وتسوية المخزون ── */
  | "SALES_IMPORTED"
  /* مورّدُ فودكس رُبط بمورّدنا أو فُكّ — قرارُ إنسانٍ تقوم عليه مقارنةُ المشتريات */
  | "SUPPLIER_FOODICS_LINKED"
  /* دمجُ مورّدٍ في آخر وتراجعُه وحذفُ مورّدٍ بلا مال (أحمد، ٢٤ أكتوبر ٢٠٢٦) — `supplier-merge.service.ts` */
  | "SUPPLIER_MERGED"
  | "SUPPLIER_MERGE_UNDONE"
  | "SUPPLIER_DELETED"
  /* المساحةُ الماليّة: إقرارُ المالك عمّا لا يراه الكشف، وتجميدُ تقرير الشهر المقفل */
  /* الموظّفون والرواتب (084) */
  | "EMPLOYEE_SAVED"
  | "EMPLOYEE_DELETED"
  | "EMPLOYEE_RATE_SET"
  | "EMPLOYEE_RATE_REMOVED"
  | "PAYROLL_ADJUSTMENT_ADDED"
  | "PAYROLL_ADJUSTMENT_VOIDED"
  | "PAYROLL_ATTENDANCE_SET"
  | "PAYROLL_ATTENDANCE_CLEARED"
  | "PAYROLL_ATTENDANCE_RESTORED"
  | "EMPLOYEE_SHIFT_SAVED"
  | "TEAM_MESSAGE_REPLIED"
  | "TEAM_MESSAGE_CLOSED"
  | "TEAM_MESSAGE_REOPENED"
  | "EMPLOYEE_INVOICE_RECEIVER_CHANGED"
  /* تنبيهُ مشتريات (131): أجاب عنه مسؤولُ المشتريات من رابطه · أعاده صاحبُ المقهى إليه */
  | "TEAM_PURCHASE_ALERT_ANSWERED"
  | "TEAM_PURCHASE_ALERT_SENT_BACK"
  | "EMPLOYEE_ATTENDANCE_TRACKING_CHANGED"
  | "TEAM_BOARD_SAVED"
  | "TEAM_BOARD_ARCHIVED"
  | "TEAM_REQUEST_APPROVED"
  | "TEAM_REQUEST_REJECTED"
  | "PAYROLL_SLIP_PUBLISHED"
  | "PAYROLL_OVERTIME_APPROVED"
  | "PAYROLL_OVERTIME_DISMISSED"
  | "PAYROLL_LATES_WAIVED"
  | "PAYROLL_LATES_UNWAIVED"
  | "PAYROLL_WEEK_SET"
  | "PAYROLL_WEEK_CLEARED"
  | "PAYROLL_LINKED"
  | "PAYROLL_UNLINKED"
  | "PAYROLL_VIOLATION_ADDED"
  | "PAYROLL_VIOLATION_VOIDED"
  | "PAYROLL_PENALTY_WAIVED"
  | "PAYROLL_PENALTY_RESTORED"
  | "EMPLOYEE_CHECKIN_LINK_ISSUED"
  | "EMPLOYEE_CHECKIN_LINK_REVOKED"
  | "EMPLOYEE_INVENTORY_ACCESS_CHANGED"
  | "INVENTORY_COUNT_TEAM_SENT"
  | "INVENTORY_COUNT_BRANCH_FIXED"
  | "ATTENDANCE_SETTINGS_SET"
  | "ATTENDANCE_CHECKIN_REVIEWED"
  | "ATTENDANCE_CHECKIN_SAID"
  | "FINANCE_DECLARATION_CREATED"
  | "FINANCE_DECLARATION_VOIDED"
  | "FINANCE_PNL_FROZEN"
  /* كتالوجُ فودكس: الأصنافُ والعبواتُ والوصفات */
  | "CATALOG_IMPORTED"
  | "POS_PRODUCT_MAPPED"
  | "POS_PRODUCT_UNMAPPED"
  | "RECIPE_CREATED"
  | "RECIPE_VERSION_SAVED"
  | "RECIPE_VERSION_ACTIVATED"
  /* تصحيحٌ في مكانه — يسري على ما مضى، ولا يقع على ما قُفل عليه جرد */
  | "RECIPE_VERSION_CORRECTED"
  /* دفعةُ وصفاتٍ قُرئت مصحَّحةً يوماً وكان خطؤها قبله: تسري من تاريخٍ أسبق، وتُردّ (`recipe-batch.service`) */
  | "RECIPE_BATCH_BACKDATED"
  | "RECIPE_BATCH_RESTORED"
  | "RECIPE_DELETED"
  | "STOCK_ITEM_RETIRED"
  | "STOCK_ITEM_RESTORED"
  | "PAYMENT_ECHO_MERGED"
  | "BANK_CREDIT_UNDRAWN"
  | "HAND_PAYMENT_LINKED"
  | "PAYMENT_CREDIT_NOTE_RECORDED"
  | "INVENTORY_COUNT_SCOPE_SET"
  | "INVENTORY_OPENING_SET"
  | "INVENTORY_OPENING_CLEARED"
  | "INVENTORY_RECEIPT_CREATED"
  | "INVENTORY_RECEIPT_UPDATED"
  | "INVENTORY_RECEIPT_VOIDED"
  | "INVENTORY_RECEIPT_RESOLVED"
  | "INVENTORY_INVOICE_RECEIVED_SET"
  | "INVENTORY_COUNT_STARTED"
  | "INVENTORY_COUNT_LINE_EDITED"
  | "INVENTORY_COUNT_FINALISED"
  | "INVENTORY_COUNT_REOPENED"
  | "INVENTORY_COUNT_DISCARDED"
  | "INVENTORY_MOVEMENT_RECORDED"
  | "WASTE_RECORDED"
  | "WASTE_VOIDED"
  /* حركةُ بنكٍ ضُمّت إلى إقرار الضريبة أو أُخرجت منه */
  | "VAT_TX_CHOSEN"
  /* فاتورةٌ أُقرّت ضريبيّةً فحُسبت في الخصم، أو أُخرجت منه */
  | "VAT_INVOICE_CHOSEN"
  /* الإقرارُ قُدِّم للهيئة فحُفظت لقطتُه، أو تُروجع عن اللقطة */
  | "VAT_RETURN_FILED"
  | "VAT_FILING_VOIDED"
  /* تصحيحٌ لإقرارٍ مقدَّم كُتب في إقرارٍ مفتوح بعده، أو أُلغي بسببه */
  | "VAT_CORRECTION_CREATED"
  | "VAT_CORRECTION_VOIDED"
  /* مبيعاتُ النقد غير المودَع كُتبت لشهرٍ في الإقرار */
  | "VAT_CASH_SALES_SET"
  /* سجلُّ الإقرار نُزِّل ملفّاً */
  | "VAT_RETURN_EXPORTED";

type AuditEntry = {
  actorId?: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
};

function auditRow(entry: AuditEntry) {
  return {
    actorId: entry.actorId ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: (entry.before ?? null) as never,
    /*
      وضعُ التجربة يستعير معرّف المالك لأنّ القيود مقيَّدةٌ بمفتاحٍ أجنبيّ —
      فيُوسَم القيد كي لا يُقرأ فعلاً وقع من المالك نفسه. والتشغيلُ المجدول
      يستعيره كذلك فيُوسَم باسمه (`lib/actor-context.ts`).
    */
    after: tagAuditAfter(entry.after, {
      ...(previewAllowed(process.env) ? { "وضع التجربة": true } : {}),
      ...(systemActorLabel() ? { "المنفّذ": systemActorLabel() } : {}),
    }) as never,
  };
}

export async function recordAudit(entry: AuditEntry, writer: AuditWriter = db): Promise<void> {
  await writer.insert(auditLogs).values(auditRow(entry));
}

/** قيودٌ كثيرة في إدراجٍ واحد — الكتابةُ على عشرات الصفوف دفعةٌ لا صفٌّ صفّاً. */
export async function recordAudits(entries: readonly AuditEntry[], writer: AuditWriter = db): Promise<void> {
  if (entries.length === 0) return;
  await writer.insert(auditLogs).values(entries.map(auditRow));
}

/** يضمّ الوسومَ إلى أثر القيد — وما ليس كائناً يُحفظ تحت «القيمة». بلا وسمٍ يبقى كما هو. */
export function tagAuditAfter(after: unknown, tags: Record<string, unknown>): unknown {
  if (Object.keys(tags).length === 0) return after ?? null;
  const base = after && typeof after === "object" && !Array.isArray(after)
    ? after as Record<string, unknown>
    : { القيمة: after ?? null };
  return { ...base, ...tags };
}

const AMOUNT_FIELDS: ReadonlySet<string> = new Set(["totalAmount", "vatAmount", "subtotalAmount"]);

/**
 * يقارن ما استُخرج آلياً بما اعتمده الإنسان، ويرجع الحقول المعدَّلة فقط.
 * هذا هو ما يجيب سؤال «أي حقل عُدّل يدوياً ومن عدّله».
 *
 * والمبلغُ يُقارَن قيمةً لا نصّاً: «SR 1,059.44» و«1059.44» رقمٌ واحد كتبه النموذجُ بعملته والشاشةُ بلاها؛ وإجماليُّ
 * كشف الحساب هو رصيدُه الختاميّ. كان الاثنان يُعدّان «تصحيحاً» فبدا أنّ كلَّ كشفٍ يُكتب إجماليُّه بيد (٢٣ ديسمبر ٢٠٢٦).
 */
export function diffCorrections(
  extracted: Record<string, unknown>,
  confirmed: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const normalize = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim());
  for (const key of Object.keys(confirmed)) {
    const before = key === "totalAmount" && normalize(extracted[key]) === "" ? extracted.closingBalance : extracted[key];
    const after = confirmed[key];
    const [was, is] = [normalize(before), normalize(after)];
    if (was === is) continue;
    if (AMOUNT_FIELDS.has(key)) {
      const minor = parseRiyals(was);
      if (minor !== null && minor === parseRiyals(is)) continue;
    }
    changes[key] = { from: before ?? null, to: after };
  }
  return changes;
}
