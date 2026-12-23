# المخطّط والهجرات

الحَكَم هو `src/db/schema.ts` ومجلّد `drizzle/sql/`. **اقرأ هذا** قبل أن تكتب هجرة.

## الجداول — ١١٩

`users` `accounts` `sessions` `verification_tokens` · `documents` `invoices` `invoice_lines` `issues`
`suppliers` `supplier_aliases` `supplier_products` `supplier_pack_history` `supplier_item_aliases` `supplier_merges` · `payments` `payment_allocations` `payment_hold_overrides`
`bank_imports` `bank_transactions` `bank_held_rows` `bank_rules` · `statements` `statement_lines` · `month_closes` `month_seals` · `experiments` · `job_state` `daily_figures` `daily_checks` `push_subscriptions`
`products` `recurring_expenses` · `sales` `sale_lines` `sales_sources` `pos_products`
`audit_logs` `rate_limits` `ai_usage` `expenses` `budget_lines` `profit_distributions` · `obligations` `app_settings`
`counterparties` `counterparty_evidence` · `branches` `bank_accounts` `reconciliation_periods`
`sale_payments` `refunds` `refund_lines` `settlement_batches`
`adjudications` `decision_history` · `ai_findings` · `extraction_cache` · `alert_resolutions` · `vat_tx_choices` `vat_invoice_choices` `vat_filings` `vat_period_inputs` `vat_corrections`
`recipes` `recipe_versions` `recipe_ingredients` · `sales_imports` `sales_import_rows`
`inventory_counts` `inventory_count_lines` `inventory_count_snapshots` `inventory_movements` `waste_records`
`inventory_count_openings` `inventory_receipts`
`foodics_orders` `foodics_order_payments` `foodics_suppliers` `foodics_purchases` `foodics_purchase_items` `foodics_tills` `foodics_sync_runs`
`foodics_stock_counts` `foodics_stock_count_items` `foodics_item_moves` `foodics_move_days`
`finance_declarations` `finance_snapshots` `finance_readings`
`capture_links` `captures` `connector_keys`
`employees` `employee_rates` `payroll_adjustments` `payroll_attendance` `payroll_weeks` `payroll_links` `attendance_checkins` `payroll_violations`
`advisor_threads` `advisor_messages` `advisor_plan_items` · `tasks` · `team_messages` · `employee_shifts` `employee_shift_plans` · `team_board` `team_requests` `team_push_subscriptions` `purchase_alert_states` · `server_errors`
`forecast_runs` `forecast_points` `forecast_day_context` `forecast_backtests` `forecast_events` `forecast_periods` · `market_weeks`

التعريف في `src/db/schema.ts`.

## الهجرات: SQL صريح، لا `drizzle-kit push`

الملفات في `drizzle/sql/` ويشغّلها `npm run db:migrate` (`scripts/migrate.ts`).

**السبب:** `drizzle-kit push` يطلب طرفيّة تفاعلية — فيتعذّر في CI — ولا يترك أثراً يُراجَع.

**وتُطبَّق مع النشر**: `vercel-build` هو `migrate && next build`، بـ`&&` لا
بـ`;` — فالهجرةُ الساقطة توقف النشر، ونشرٌ لم يقع خيرٌ من نشرٍ يقرأ عموداً
غير موجود. ويحرسه `deploy-guards.test.ts`.

> **وكان الادّعاء قائماً والفعل غائباً.** قالت هذه الوثيقة «تُطبَّق مع كلّ
> نشر» ولم يكن ثمّة `vercel-build` ولا `postbuild` ولا خطوةٌ في CI، فبقيت
> قاعدةُ الإنتاج عند ٣٤ والمستودعُ عند ٣٥. ولم يظهر إلّا عند نشرٍ يقرأ
> عمودين جديدين — **ونشرُه قبل الهجرة كان يكسر كلّ استعلامِ مورّد**.
> والوثيقةُ التي تصف ما لا يقع أسوأ من ألّا تُكتب.

**ولذلك: الهجرةُ تسبق الكودَ الذي يحتاجها بنشرةٍ كاملة.** لأنّها تجري في
**البناء**، أي قبل أن يُرفَع الكودُ الجديد — فبين الاثنين نافذةٌ يعمل فيها
**الكودُ القديم على المخطّط الجديد**. فالإضافةُ آمنة (عمودٌ بقيمةٍ
افتراضيّة، جدولٌ جديد)، و**الحذفُ وإعادةُ التسمية ليسا كذلك**: يُقسَّمان
على نشرتين — تُضاف الأولى ويُقرأ الاثنان، ثمّ يُحذف القديم.

| الملف | ماذا يفعل |
|---|---|
| `001_audit_log_immutable.sql` | مؤثِّرات تمنع تعديل سجلّ التدقيق أو حذفه أو تفريغه |
| `002_tax_status_and_idempotency.sql` | حالات الضريبة، ومفاتيح منع التكرار الثلاثة |
| `003_transaction_type.sql` | `bank_transactions.transaction_type` |
| `004_rate_limits.sql` | جدول حدّ الطلبات |
| `005_products_and_sales_domain.sql` | الأصناف والمصروفات المتكرّرة ومجال المبيعات |
| `006_expenses.sql` | المصروف الفعلي، وقيدٌ يمنع تكراره عن حركة أو فاتورة |
| `007_financial_invariants.sql` | قيود المال في القاعدة: التخصيص والفاتورة والمصروف |
| `008_bank_kinds.sql` | أبواب حركة البنك: تسوية الشبكة ورسومها وضريبتها |
| `009_match_evidence.sql` | أدلّة المطابقة وقرارها ودرجتها — كي يُعرَض «لماذا؟» ويُتراجَع |
| `010_counterparties.sql` | ذاكرة المستفيدين: هويّة الجهة وأدلّتها |
| `011_branches_and_accounts.sql` | الفروع والحسابات وفترات التسوية |
| `012_sales_domain.sql` | طرق دفع البيعة والمرتجعات ودفعات التسوية |
| `013_decision_provenance.sql` | أثر القرار: من صنّف، وأيّ نموذجٍ حكَم، وكيف تطوّر |
| `014_identity_scoping.sql` | فرادة الحركة مقيَّدة بحسابها، وفرادة الدليل بحسب نوعه |
| `015_payment_lifecycle.sql` | سبعُ حالاتٍ للدفعة، ورسمُ التحويل، والردّ لا يحذف |
| `016_lifecycle_and_expense_events.sql` | طبقات الحركة، وبصمةُ حدث المصروف |
| `017_sales_identity_and_units.sql` | فرعُ البيعة وهويّتها، ومحتوى عبوة الصنف |
| `018_statement_balances_nullable.sql` | رصيدا الكشف يقبلان المجهول — والصفر كان يقول «لا يطالبنا بشيء» |
| `019_pattern_identity.sql` | النمط دليلٌ على الجهة — ظنّيٌّ كالاسم، وبه تُعرَف الحركة التي لا اسم لها ولا حساب |
| `020_natural_transaction_key.sql` | المنع على المفتاح الطبيعيّ لا على بصمةٍ تُحسَب — و`occurrence` جزءٌ منه |
| `021_amount_classification.sql` | `AMOUNT` مصدرَ تصنيف — المقدار دلّ حين صمت الوصف |
| `022_bank_vat_category.sql` | `BANK_VAT` — ضريبةُ الرسم بابٌ غير باب الرسم |
| `023_operation_reference.sql` | مرجع العمليّة فريد — من تطابق مرجعُه تطابقت عمليّته |
| `024_identity_key.sql` | الهويّة تُخزَّن وتُقيَّد: `REF` بالمرجع أو `FACT` بالوقائع |
| `025_identity_supersedes_natural.sql` | قيدٌ واحد للهويّة — لا قيدان بتوحيدين مختلفين |
| `026_allocation_bounds_serialize.sql` | مؤثِّر التخصيص يقفل الفاتورة والدفعة قبل الجمع — فلا يُخدَع بالتزاحم |
| `027_owner_account_and_ai_findings.sql` | `OWNER_ACCOUNT` طريقةَ سداد، وجدول `ai_findings` لاقتراحات تحليل الذكاء وقرار الإنسان فيها |
| `028_month_lock.sql` | الشهر المقفل لا يُكتب فيه: مؤثِّرات على الفواتير والدفعات والتخصيصات — وتحديث الحال مقبول |
| `029_ops_indexes.sql` | فهارس ناقصة: `payment_allocations.invoice_id` و`matched_payment_id` و`bank_import_id` و`user_id` |
| `030_extraction_cache.sql` | `extraction_cache` — ما قرأه النموذج بيد الخادم ببصمة الملفّ، لا من المتصفّح |
| `031_extraction_text_source.sql` | مصدرُ القراءة (نصّ · صورة مضمَّنة · صورة) يُحفَظ مع ما قُرئ ويُنقل إلى `documents.text_source` |
| `032_payment_month_stable.sql` | `payment_month` تُوسَم `STABLE` لا `IMMUTABLE` — `to_char(timestamptz)` يتبع منطقة الجلسة |
| `033_document_drive_md5.sql` | `documents.drive_md5` — بصمةُ الدرايف لما قيّدته المزامنةُ بالاسم، يقابلها `/api/analyze` قبل القراءة |
| `034_alert_resolutions.sql` | قرارُ الإنسان في تنبيه «سُدّد مرّتين»: طالبتُ · استُردّ · ليس ازدواجاً — بمفتاحٍ يُشتقّ من الحركات |
| `035_supplier_document_policy.sql` | سياسةُ مستندات المورّد: `contract_required` و`paper_invoices` — يكتبهما الإنسان ولا يُشتقّان، وقيدٌ يمنع «ورقيّة» مع «لا يصدر فواتير» |
| `036_inventory_reconciliation.sql` | الجرد: الوصفةُ بنسخها المؤرَّخة، واستيرادُ المبيعات بصفوفه الخام، وجلسةُ الجرد وأسطرُها ولقطتُها، والحركاتُ اليدويّة وسجلُّ الهدر — ومؤثِّران: لا نسختا وصفةٍ ساريتان معاً، ولا كتابةَ في جردٍ مقفَل |
| `037_foodics_real_semantics.sql` | ما أثبته تصديرُ فودكس الحقيقيّ: حالُ البند خاماً، والخيارُ صفٌّ مرتبطٌ بأصله، وبصمةُ المحتوى، و`REVISED`، ونسبةُ الفرق إلى الاستهلاك، وأساسُ التقييم، و`received_on`، ومؤثِّرٌ يمنع تداخلَ فترتَي جرد |
| `038_foodics_catalog.sql` | كتالوج فودكس: **نطاقا الرمز منفصلان** (‏٣٩ من ٦٠ تحمل معنيين)، والعبوةُ بمعامِلها وكلفتِها تُحفَظ ولا تُحفَظ قسمتُها، وتقييمٌ بكلفة الكتالوج، ومصدرُ نسخة الوصفة |
| `039_first_recipe_version_covers_history.sql` | أوّلُ نسخةٍ لأيّ وصفة تسري **منذ البداية** — كانت تبدأ يوم رفعها، فخرج كلُّ بيعٍ قبلها بلا وصفة |
| `040_count_scope.sql` | نطاقُ الجرد: `in_scope` على سطر الصنف — الخارجُ تُحسَب وقائعُه ولا فرقَ له، ولا يُقرأ صفراً على الرفّ |
| `041_inventory_manual_inputs.sql` | ما يُدخله الإنسان حين لا تعرفه الوثائق: `scope_source` (موروث · صريح)، والافتتاحيُّ اليدويّ بتاريخه لا يُكتَب فوقه، والكمّيّةُ المستلَمة وعلاقتُها ببند الفاتورة، ومصدرُ الافتتاحيّ على السطر — ومؤثِّراتٌ ترفض الكتابةَ في أسبوعٍ جردُه مقفَل |
| `042_posted_supplier_category.sql` | الحوالةُ المقيَّدة آلياً لمورّد بابُها `SUPPLIER` لا `UNKNOWN` — كان الاستيراد يكتب الدفعة ويترك الباب، فتُعرَض «غير مصنّفة» بجانب «طُوبقت» |
| `043_human_confirmed_source.sql` | ما أقرّه إنسانٌ مصدرُه `HUMAN` لا `UNKNOWN` — كان في 042 أُضيف بعد تطبيقها، فسقط كلُّ نشرٍ عند `migrate` |
| `044_supplier_issues_statements.sql` | `suppliers.issues_statements` — «كشوف الحساب مو كلّهم يصدرونها»: يكتبه الإنسان، ومن لا يصدره لا يُطلَب منه كشف |
| `045_notifications_seen.sql` | `users.notifications_seen_at` — حدُّ ما قرأه المستخدم من مركز الإشعارات. الإشعاراتُ تُشتقّ ولا تُخزَّن؛ الحدُّ وحده لا يُشتقّ |
| `046_drive_checked.sql` | `users.drive_checked_at` · `drive_failed_at` · `drive_failed_reason` — آخرُ فحصٍ للدرايف نجح وآخرُ فحصٍ تعثّر وسببُه. كان الأثرُ يُكتب إن وُجد جديدٌ وحده، فلا يُعرف أتعمل المزامنةُ الآليّة أم توقّفت |
| `047_invoice_line_qty_unknown.sql` | `invoice_lines.qty` يقبل الفراغ — الكمّيّةُ غيرُ المقروءة «غير معروفة» لا ١؛ وسطرُها `pricing_basis = QTY_UNREAD` لا يدخل تتبّعَ الأسعار |
| `048_payment_bounds.sql` | التخصيصُ حدُّه **صافي** الدفعة (المبلغ − الرسم)؛ ومؤثِّران يرفضان خفضَ مبلغ الدفعة أو إجماليّ الفاتورة تحت ما خُصّص؛ وقفلُ الشهر على **حذف** الدفعة؛ و`bank_tx_matched_payment_uniq` (حركةُ بنكٍ واحدة لكلّ دفعة)؛ وفهرسا `sale_lines.pos_product_id` و`statement_lines.matched_invoice_id`. قيس على الإنتاج قبلها: صفرُ مخالفات |
| `049_credit_note_method.sql` | `payment_method` += `CREDIT_NOTE` — الإشعارُ الدائن (مرتجع/خصم) تسويةٌ تُخصَّص على فاتورتها ولا تمرّ ببنك |
| `050_inventory_inputs_locked.sql` | `waste_records` و`inventory_movements` لا تُكتب ولا تُعدَّل ولا تُحذف في أسبوعٍ جردُه مقفَل (كالاستلام في 041) |
| `051_bank_held_rows.sql` | `bank_held_rows` — صفوفُ الكشف الملتبسة والمتضاربة تُحفظ بوقائعها والحركة التي تشبهها حتّى يقرّر إنسان («هي نفسها» · «أضِفها» · «تحقّقتُ»)؛ فريدةٌ على الوقائع فلا تُكرّرها إعادةُ الاستيراد |
| `052_alert_resolution_bounce.sql` | قيدُ `alert_resolutions.decision` يقبل `BOUNCED` و`NOT_BOUNCE` (قرارُ الحوالة المرتدّة، مفتاح `bounce:`) — توسيعٌ بقيمتين مسمّاتين |
| `053_job_state.sql` | `job_state` — بصمةُ آخر تشغيلٍ لعملٍ خلفيّ (الاستدراك): لا يُعاد ما لم يتغيّر ما يعمل عليه أو يمضِ حدُّه |
| `054_invoice_post_vat_discount.sql` | `invoices.discount_minor` — الخصمُ **بعد** الضريبة (يُنقص المستحقّ لا الوعاء)، يحكم به `checkInvoiceTotals`؛ و`invoices_parts_sum_to_total` صار «الصافي + الضريبة − الخصم ≈ الإجماليّ» بتسامح الريال |
| `055_invoice_post_vat_charges.sql` | `invoices.charges_minor` — الرسومُ **بعد** الضريبة (توصيل · شحن · خدمة)، يحكم بها `checkInvoiceTotals`؛ والقيدُ صار «الصافي + الضريبة − الخصم + الرسوم ≈ الإجماليّ» |
| `056_supplier_item_aliases.sql` | `supplier_item_aliases` — صيغةٌ أخرى لاسم صنف المورّد يُقرّها إنسان، فتُطبَّع إليها بنودُ كلّ فاتورةٍ بعدها (`replaceLines`) |
| `057_document_origin_statement.sql` | `documents.origin` و`origin_statement_id` — فاتورةٌ قُيِّدت من سطر كشف المورّد بلا ملفّ (`STATEMENT_LINE`، ولا `drive_file_id` لها)؛ ويتبنّاها ملفُّها حين يصل |
| `058_bank_held_missing_from_file.sql` | `bank_held_rows`: نوعٌ ثالث `MISSING_FROM_FILE` (حركةٌ عندنا وليست في كشف البنك الذي يغطّي يومها) وقرارُ `REMOVED` — تُحذف هي ومصروفُها ما لم تُطابَق بدفعة |
| `059_bank_account_opened_on.sql` | `bank_accounts.opened_on` (YYYY-MM-DD) — يومُ فتح الحساب؛ تغطيةُ الكشف في شهر الفتح تبدأ منه (إقفال مايو ٢٠٢٦) |
| `060_vat_tx_choices.sql` | `vat_tx_choices` — أيُّ حركات البنك تُعدّ في إقرار الضريبة، ما خالف الأصلَ وحده (`lib/vat-return.ts`) |
| `061_vat_invoice_choices.sql` | `vat_invoice_choices` — فاتورةٌ يُقرّ صاحبُها أنّها ضريبيّةٌ على الورقة فتُحسب في خصم الإقرار، بلا تعديلها (الشهرُ المقفل) |
| `062_vat_filings.sql` | `vat_filings` — لقطةُ الإقرار كما قُدِّم للهيئة؛ تُبطَل بسببها ولا تُحذف، ولكلّ فترةٍ لقطةٌ قائمة واحدة |
| `063_vat_period_inputs.sql` | `vat_period_inputs` — مبيعاتُ النقد التي لم تُودَع، شهراً شهراً؛ وغيابُ الصفّ «لم يُكتب» لا صفر |
| `064_waste_void_and_request_key.sql` | `waste_records`: إبطالٌ بسببه (`voided_at` …) ومفتاحُ طلبٍ فريد يمنع سطرين من ضغطتين |
| `065_sale_line_parent_line.sql` | `sale_lines.parent_line_external_id` — خيارُ الإضافة يُربَط بسطر أصله لا برمزه |
| `066_document_intake_trace.sql` | `documents`: أثرُ الدخول والقراءة (المصدر · محاولاتُ القراءة وسببُ فشلها · الاسمُ الأصليّ · نسخةُ ماذا) وفهرسُ `drive_md5` |
| `067_supplier_profile.sql` | `suppliers`: `payment_terms_days` (فراغُه «غير معروف» لا صفر) · `phone_e164` · `email` · `contact_name` · `iban` المكتوب بيد ومن كتبه ومتى؛ وقيدان على العمودين الجديدين وحدهما |
| `068_extraction_evidence.sql` | `documents.extraction_evidence` و`extraction_prompt_version`، و`extraction_cache`: `evidence` · `prompt_version` · `schema_version` · `provider` — ما قوبل به اقتراحُ النموذج (رمزُ QR ومصدرُ كلّ حقل) |
| `069_lookup_indexes.sql` | فهارس: `documents(supplier_id, created_at desc)` · `invoice_lines(supplier_id, normalized_description)` · `bank_transactions(rule_id)` الجزئيّ |
| `070_ai_usage.sql` | `ai_usage` — سجلُّ نداءات الذكاء برموزها وكلفتها التقديريّة (ميكرو دولار)؛ للسقف اليوميّ الاختياريّ وبطاقة الإنفاق |
| `071_role_auditor.sql` | `role`: قيمةٌ جديدة `AUDITOR` — دورُ قراءةٍ لا يملك صلاحيّةَ كتابة |
| `072_payment_hold_overrides.sql` | `payment_hold_overrides` — فاتورةٌ محجوزة أدخلها صاحبُها الدفعةَ بسببٍ مكتوب؛ غيابُ الصفّ «لا قرار» |
| `073_search_trgm.sql` | امتدادُ `pg_trgm` وسبعةُ فهارس GIN على ما يُبحث فيه بـ«يحتوي»: وصفُ حركة البنك ومستفيدُها ومرجعُها، اسمُ الملفّ، رقمُ الفاتورة، واسمُ صنف المورّد |
| `074_obligations.sql` | `obligations` — وثائقُ المقهى وتراخيصُه بتاريخ انتهائها (سجلٌّ تجاريّ، رخص، إقامات، إيجار)؛ تُجدَّد وتُؤرشَف ولا تُحذف |
| `075_app_settings.sql` | `app_settings` — إعداداتٌ بمفتاحٍ وقيمة يكتبها صاحبُ المقهى (أرضيّةُ النقد)؛ غيابُ المفتاح «لم يُكتب» |
| `076_foodics_mirror.sql` | مرآةُ فودكس: `foodics_orders` · `foodics_order_payments` · `foodics_suppliers` · `foodics_purchases` · `foodics_purchase_items` · `foodics_tills` · `foodics_sync_runs` — بمعرّف فودكس مفتاحاً؛ شاهدٌ يُقارَن به ولا يُحسَب منه مال |
| `077_alert_resolution_signals.sql` | يوسّع قيدَ `alert_resolutions.decision` بـ`DISMISSED` و`SNOOZED:YYYY-MM-DD` — كان «أسكِتها» يُردّ بـ٥٠٠ |
| `078_alert_resolution_signal_keys.sql` | يوسّع قيدَ `alert_resolutions.key` بصيغة مفاتيح الملاحظات (`pos-missing:…` · `foodics-purchase:…`) — تتمّةُ 077 |
| `079_foodics_stock_witness.sql` | شاهدُ المخزون من فودكس: `foodics_stock_counts` · `foodics_stock_count_items` (ما عُدّ على الرفّ — واقعةٌ كتبها إنسان) · `foodics_item_moves` (صرفُه مجموعاً يوماً بصنفٍ بنوع) · `foodics_move_days` (يومٌ قُرئ كلُّه)؛ و`foodics_tills.user_name` · `device_name` |
| `080_finance.sql` | المساحةُ الماليّة: `finance_declarations` (إقرارُ المالك: توزيعُ دفعةٍ على أشهر · مصروفٌ خارج الكشف · «لا يوجد») · `finance_snapshots` (قائمةُ دخل الشهر المقفل مجمَّدةً) · `finance_readings` (قراءةُ النموذج بمدخلاتها وبصمتها) — طبقةُ قراءةٍ لا دفتر |
| `081_team_captures.sql` | صورُ الفريق: `capture_links` (رابطُ تصويرٍ شخصيّ بلا دخول، تُحفظ بصمةُ رمزه ويُلغى ولا يُحذف) · `captures` (صورةُ الفاتورة الورقيّة تنتظر في القاعدة لا في الدرايف حتّى تُعتمد بالأرشفة أو تُرفض بسببها) — إضافةٌ خالصة |
| `082_capture_drafts.sql` | مسودّةُ صورة الباريستا (`captures.status = 'DRAFT'`): يحفظها الفحصُ فيقلبها «أرسل» «تنتظر» بمعرّفها بلا رفعٍ ثانٍ؛ لا يراها أحد، وتُمحى إن لم تُرسَل في يوم. والقيدان المسمّيان `captures_file_while_open_check` · `captures_decided_check` بدلَ المجهولَي الاسم — إضافةٌ خالصة |
| `083_owner_transfer_payments.sql` | `payments.from_owner_transfers`: سدادٌ من مال المالك (`OWNER_ACCOUNT`) خرج من تحويلات المقهى إليه، فيُخصم منها في قائمة الدخل كي لا يُحسب مرّتين — يعلّمه أحمد لكلّ سدادٍ بعينه وأصلُه «لا»، والقيدُ `payments_owner_transfers_check` يمنعه على غير `OWNER_ACCOUNT` — إضافةٌ خالصة |
| `084_payroll.sql` | الموظّفون والرواتب والحضور: `employees` (شهريّ أو جزئيّ، رقمُ المستفيد في البنك، الدوام، رابطُ الحضور ببصمة رمزه) · `employee_rates` (الراتبُ من شهرٍ يبدأ منه) · `payroll_adjustments` (خصم · مخالفة · سلفة · قسط · مكافأة · إضافيّ · بدل، يُسحب ولا يُحذف) · `payroll_attendance` (تأخير · انصراف مبكّر · غياب · إجازة، بيدٍ أو من الحضور) · `payroll_weeks` (أسبوعُ الجزئيّ) · `payroll_links` (حوالةٌ أو جزؤها لموظّفٍ **بغرضها**؛ المؤثِّرُ `payroll_link_guard` يرفض ما يتجاوز الحوالة وغيرَ الخارجة وغيرَ «راتب»/«تحويل للمالك» والشهرَ المقفل) · `attendance_checkins` (الحضورُ بموقعه وشبكته وحكمه) · `obligations.employee_id` — إضافةٌ خالصة |
| `085_payroll_saudi_rules.sql` | الخصمُ بلائحة تنظيم العمل: `payroll_attendance.disrupted` (التأخيرُ عطّل غيره) و`penalty_waived` (عفا عن جزائه)، و`payroll_violations` (مخالفةٌ من بقيّة الجدول برقم بندها) — الجزاءُ يُحسب ولا يُخزَّن — إضافةٌ خالصة |
| `086_payroll_paid_outside.sql` | `payroll_adjustments.kind` يقبل `PAID_OUTSIDE`: راتبٌ دُفع نقداً أو من حساب المالك بلا حوالةٍ تُعرف — يُحسب ممّا دُفع ولا يمسّ قائمةَ الدخل |
| `087_daily_figures.sql` | `daily_figures` — لقطةُ أرقام كلّ يوم (المستحقّ، عدد «يحتاج قرارك»، النقد أو فراغُه) تكتبها المهمّةُ اليوميّة مرّةً لكلّ يوم |
| `088_month_lock_coverage.sql` | مؤثِّراتٌ: قفلُ الفاتورة يشمل الخصم والرسوم والحال الضريبيّ والأصل الثابت؛ `expenses_month_lock`؛ `bank_transactions_month_lock` (المبلغ والاتّجاه والتاريخ)؛ و`payment_month` صريحةً بتوقيت الرياض |
| `089_month_seals.sql` | `month_seals` — أرقامُ الشهر مختومةً عند إقفاله (المستحقّ لكلّ مورّد، ختامُ البنك ووارده وصادره، ضريبةُ المخرجات والمدخلات)، تُضاف ولا تُعدَّل؛ و`daily_checks` — نتيجةُ فحص الصباح (افتراقُ الختم · رصيدُ القراءة) |
| `090_other_sales_category.sql` | `tx_category`: قيمةٌ جديدة `OTHER_SALES` — «مبيعات خارج فودكس» للوارد وحده |
| `091_supplier_merge.sql` | `suppliers.merged_into_id` · `merged_at` · `merged_by_id`، و`supplier_merges` — ما نُقل وما حُذف وما نُسخ في كلّ دمج، للتراجع |
| `092_push_subscriptions.sql` | `push_subscriptions` — جهازُ كلّ مستخدمٍ اشترك في إشعار الصباح؛ خاملٌ حتى تُضبط مفاتيح VAPID |
| `093_foodics_kitchen_times.sql` | `foodics_orders.kitchen_received_at` · `kitchen_done_at` (وقتا شاشة التحضير) · `wasted_lines` (أسطرٌ قال الكاشير إنّ مكوّناتها هُدرت) — مرآةٌ لا مال، والفارغ «لم يُقرأ» |
| `094_advisor.sql` | `advisor_threads` · `advisor_messages` · `advisor_plan_items` — محادثاتُ المستشار وخطّتُه؛ نصٌّ لا مال، والأرقامُ تُحسَب من الدفاتر لحظةَ السؤال |
| `095_advisor_jobs.sql` | `advisor_messages.status` (`PENDING`·`DONE`·`FAILED`) · `steps` · `error` — الجوابُ يُكمَل في الخلفية ولو أُغلقت الصفحة |
| `101_swap_permanent.sql` | `team_requests.permanent` — تبديلُ الراحة دائماً (يتبادلان يومَي الراحة الأسبوعيّين) أو لمرّة — إضافةٌ خالصة |
| `102_team_inventory_count.sql` | `employees.can_count_inventory` · `inventory_count_lines.counted_by_employee_id` · `inventory_counts.started_by_employee_id` — جردُ السبت من «TPH Team» — إضافةٌ خالصة |
| `103_team_count_sent.sql` | `inventory_counts.team_sent_at` · `team_sent_by_employee_id` — متى أُرسل تقريرُ جرد السبت واتساب ومَن أرسله — إضافةٌ خالصة |
| `105_invoice_receivers.sql` | فواتيرُ الفريق لموظّف المشتريات: `employees.invoices_since` (يستلمها منذ منحه، لا قبل)، و`captures.foodics_entered_at`/`_by` (أدخلها في فودكس)، و`team_push_subscriptions` (تنبيهُ جواله، نداءٌ فارغ) — إضافةٌ خالصة |
| `106_employee_shift_plans.sql` | `employee_shift_plans` — الدوامُ من تاريخ: بدايةٌ وطولٌ وراحةٌ ووقتُ أيّام الأسبوع لكلّ تغيير، ودوامُ اليوم آخرُ سطرٍ بدأ فيه أو قبله؛ أوّلُ تغييرٍ يحفظ السابقَ من يوم المباشرة — إضافةٌ خالصة |
| `107_server_errors.sql` | `server_errors` — عطبُ الخادم صفٌّ بمفتاحه (المسارُ والنوعُ والرسالةُ مطويّةَ الأرقام) يزيد عدُّه بتكراره؛ يكتبه `onRequestError` و`failWith` — إضافةٌ خالصة |
| `108_daily_check_unit_cost.sql` | `daily_checks.kind` يقبل `UNIT_COST` — فحصُ الصباح لسعر الوحدة من الفواتير مقابل الكتالوج — إضافةٌ خالصة |
| `109_leave_type.sql` | `payroll_attendance.leave_type` (`ANNUAL` · `SICK` · `UNPAID`، والفارغُ سنويّة) — بلا أجرٍ يُخصم يومُه، والمرضيّةُ لا تُطرح من الرصيد السنويّ — إضافةٌ خالصة |
| `110_expense_paid_from.sql` | `expenses.paid_from` (`TILL` · `OWNER` · `OTHER`، والفارغُ لم يُقَل) — ما صُرف من نقد الصندوق يُطرح ممّا سجّله فودكس نقداً — إضافةٌ خالصة |
| `111_budgets.sql` | `budget_lines` — ميزانيةُ الشهر لكلّ باب (`COGS` أو باب مصروف)، التعديلُ صفٌّ جديد يسري من شهر، والفارغُ يُلغي — إضافةٌ خالصة |
| `112_counterparty_names.sql` | يُرقّي اسمَ الجهة المؤقّت «جهة بلا اسم» إلى اسم المستفيد في حركاتها إن كان واحداً لا غير — لا يمسّ مالاً |
| `113_delivery_note.sql` | يضيف نوعَ المستند `DELIVERY_NOTE` (سند تسليم أو أمر توريد): يُؤرشَف ولا يُقيَّد فاتورةً — لا يمسّ مالاً |
| `114_declaration_memo.sql` | يقبل نوعَ الإدخال `MEMO` («للعلم»: يُعرض تحت الربح ولا يُطرح) في `finance_declarations` — إضافةٌ لا تمسّ مالاً |
| `115_opening_never_stocked.sql` | يقبل مصدرَ الافتتاحيّ `NEVER_STOCKED` (صفرٌ بدليل: لم يدخل الصنفَ شيءٌ قبل الفترة) في `inventory_count_lines` — إضافةٌ لا تمسّ مالاً |
| `118_forecast_periods.sql` | التوقّع بالأشهر: مجموعُ المتوقَّع لكلّ شهرٍ من يومه الأوّل المتوقَّع إلى آخره (p10 · p50 · p90 صحيحة)، ووسومُه وما فيه بلا مثالٍ سابق — جدولٌ منعزل كبقيّة `forecast_*` |
| `119_payroll_overtime_days.sql` | العملُ الإضافيّ المُقرّ من تسجيل الحضور: `work_day` · `minutes` على `payroll_adjustments` (لـ`OVERTIME` وحده)، وفهرسٌ فريد على الموظّف واليوم لما لم يُسحب — اليومُ لا يُحسب مرّتين |
| `120_payroll_attendance_waiver.sql` | الإعفاءُ الكامل من خصم يوم: `waived_at` · `waived_by_id` · `waived_wage_minor` · `waived_penalty_minor` (ما كان سيُحسم) · `waived_prev_penalty` على `payroll_attendance` — البندُ قائمٌ ولا يُحسم |
| `121_customer_refund_category.sql` | قيمةُ `CUSTOMER_REFUND` في `tx_category`: «ردّ مبلغ لعميل» — حوالةٌ صادرة تُعيد ما أُخذ من عميلٍ خطأً، ليست سداداً ولا مصروفاً |
| `122_vat_corrections.sql` | `vat_corrections` — تصحيحاتُ الفترات السابقة في الإقرار: مصدرٌ مقدَّم وهدفٌ بعده لم يُقدَّم، جانبٌ وضريبةٌ صحيحة بإشارة؛ مؤثِّرٌ يرفض الكتابة في هدفٍ قُدّم، ومصدراً لم يُقدَّم، وصافياً يبلغ ٥٬٠٠٠ ريال، والحذفَ والتعديل (الإلغاءُ بسببه) — إضافةٌ خالصة |
| `123_employee_tracks_attendance.sql` | `employees.tracks_attendance` — موظّفٌ لا يسجّل حضوراً (وقتُه غيرُ ثابت): لا يظهر في لوح الحضور ولا يُحسب له تأخيرٌ من تسجيله؛ وجُعل `false` لمكرم وأحمد وأنس ومنصور بطلب أحمد — إضافةٌ خالصة |
| `117_forecast.sql` | جداولُ التوقّع المنعزلة: التشغيلُ ونقاطُه (p10 · p50 · p90 هللاتٍ ومِلّي صحيحة، باليوم والساعة)، وسياقُ كلّ يوم، والاختبارُ الرجوعيّ، وأحداثٌ يسجّلها أحمد — لا يقرؤها حسابُ مال |
| `116_declaration_days.sql` | يضيف `from_day` و`to_day` إلى `finance_declarations`: توزيعٌ بالأيّام لدفعةٍ تغطّي من يومٍ إلى يوم، وقيدٌ يقصره على `SPREAD` ويطابق شهرَيه — إضافةٌ فارغة لما قبلها |
| `104_count_parts.sql` | `inventory_count_lines.count_parts` — العدُّ بخاناته (كرتون · حبّة · كيلو · جرام) كما كُتب، بجانب مجموعه — إضافةٌ خالصة |
| `100_team_board.sql` | «TPH Team»: `team_board` (مرجعُ النظافة والطحنات والوصفات والبن والإعلانات — لا مهامّ) و`team_requests` (اقتراحُ تعديل · إجازة · تبديل · تالف، لا يُنفَّذ إلّا بإقرار) — إضافةٌ خالصة |
| `099_employee_shifts.sql` | `employee_shifts` — الدوامُ المخصَّص: وقتٌ لكلّ يومٍ من الأسبوع، أو ليومٍ بعينه أو راحتُه؛ اليومُ بعينه يغلب يومَ الأسبوع ويغلب الأصل — إضافةٌ خالصة |
| `098_team_app.sql` | «TPH Team»: `capture_links.employee_id` (صورُ فواتير الموظّف تُنسب إليه برابطٍ واحدٍ قائم، بلا رمزٍ خاصّ — يُفتح برمز حضوره، فصار `token_hash` يُترك فارغاً لهذه وحدها)، و`team_messages` (اقتراحٌ أو شكوى؛ المرسَلةُ بلا اسم بلا `employee_id` أصلاً، وتُغلَق ولا تُحذف) — إضافةٌ خالصة |
| `097_tasks.sql` | `tasks` — قائمةُ المهامّ والتذكيرات يكتبها الفريق: موعدٌ وتذكيرٌ (يومٌ لا ساعة) وتكرارٌ؛ تُغلَق بسببها (`outcome`) ولا تُحذف، والمكرَّرةُ تلد تاليتَها (`successor_id`) — لا مال، إضافةٌ خالصة |
| `096_declaration_month_lock.sql` | مؤثِّرُ `finance_declarations`: «ما لا يظهر في الكشف» لا يُضاف ولا يُسحب على شهرٍ مقفل في مدّته — كما ٠٢٨ للفاتورة والمصروف |
| `124_declaration_paid_month_lock.sql` | وشهرُ دفع الحركة الموزَّعة كذلك: مرفقٌ يُنسب إلى ما قبل دفعه يغيّر ربحَ شهر الدفع — استبدالُ دالّةِ ٠٩٦ |
| `125_receipt_lock_allows_supplier_merge.sql` | قفلُ الجرد يسمح بتغيير مورّد الاستلام وحده (دمجُ المورّد وتراجعُه)، ويبقى ما سواه مرفوضاً — استبدالُ دالّةِ ٠٤١ |
| `126_experiments.sql` | `experiments` — ما جرّبه صاحبُ المقهى (يومُ البدء والساعاتُ وأيّامُ الأسبوع) ليُقاس أثرُه على المبيعات في «النموّ»؛ يُسحب ولا يُحذف — لا يمسّ مالاً، إضافةٌ خالصة |
| `127_invoice_operating_kind.sql` | `invoices.operating_kind` — فاتورةُ مصروف تشغيلٍ (تسويق · ديكور وصيانة · خدمة · آخر) لا بضاعةٌ ولا أصل؛ قيدان (قيمةٌ معروفة · ولا يجتمع مع `is_fixed_asset`)، وقفلُ الشهر `reject_closed_month_invoice` يشمله — إضافةٌ خالصة |
| `128_daily_check_count_jump.sql` | `daily_checks.kind` يقبل `COUNT_JUMP` — عدٌّ قفز عن دفتر صنفه بلا شراء (كيسٌ «٩٬٠٠٠» وكان ٨٨) — إضافةٌ خالصة |
| `129_item_purchase_kind.sql` | `supplier_products.purchase_kind` — ما هو صنفُ المورّد إن لم يكن مخزوناً (منظّفات · أدوات · تجهيز · بضاعةٌ لا تُجرد …)، ولا يجتمع مع الربط (قيدٌ ومؤثِّر) · و`operating_kind` يقبل `SUPPLIES` و`TOOL` · و«ليس مخزوناً» القديمة تصير `GOODS` — إضافةٌ خالصة |
| `130_connector_keys.sql` | `connector_keys` — مفاتيحُ ربط Claude بالدفاتر للقراءة فقط: بصمةٌ لا مفتاح، ويُلغى ولا يُحذف، والرواتبُ باختيارٍ صريح — إضافةٌ خالصة |
| `131_purchase_alert_states.sql` | `purchase_alert_states` — تنبيهاتُ المشتريات عند مسؤولها: متى وصله التنبيهُ أوّلَ مرّة، وجوابُه (`DONE` عالجه · `RETURNED` أعاده للإدارة، ولا يُقبل بلا سبب). التنبيهُ نفسُه يُحسب ولا يُخزَّن — إضافةٌ خالصة |
| `132_profit_distributions.sql` | باب `DIVIDEND` لحركة البنك و`profit_distributions` — توزيعُ أرباحٍ أعلنه المالك: مبلغُه ويومُه وموعدُ الباقي إن عُرف، ويُلغى ولا يُحذف. الحوالةُ منه تخرج من البنك بعد الربح فلا تُطرح منه — إضافةٌ خالصة |
| `133_distribution_sent.sql` | `profit_distributions.sent_on` — يومُ حوّل المالكُ باقي التوزيع قبل أن يصل كشفُه، لا قبل يوم إعلانه. إضافةُ عمودٍ وقيدٍ وحدهما. |
| `134_alert_about.sql` | `alert_resolutions.about` — عمَّ كان البندُ حين أُجِّل أو أُسكت، بأسمائه لا بعدده. إضافةُ عمودٍ وحدها، والفارغُ قرارٌ قبلها. |
| `135_supplier_pack_history.sql` | `supplier_pack_history` — كم كان في الوحدة قبل يومٍ بعينه: بندٌ قبله يُقرأ بالعبوة القديمة وما بعده بعبوة `supplier_products`. جدولٌ جديد فارغ لا يغيّر رقماً. |
| `136_market_weeks.sql` | `market_weeks` — إنفاقُ المطاعم والمقاهي في المملكة وكلُّ ما دُفع بالبطاقات في جدّة، أسبوعاً بأسبوع من تقرير البنك المركزيّ. أرقامٌ عامّة لا تدخل دفتراً. جدولٌ جديد فارغ لا يغيّر رقماً. |
| `137_invoice_number_year.sql` | `invoice_supplier_number_year_uniq` — رقمُ الفاتورة فريدٌ عند المورّد **في سنة تاريخها**، مكان `invoice_supplier_number_uniq`: مورّدٌ يعيد ترقيمَه من «1» في السنة الجديدة كانت فاتورتُه تُرفض. يُبنى الجديدُ قبل أن يُسقط القديم |
| `138_checkin_said.sql` | `attendance_checkins.said_at` والقيمةُ `SAID` — وقتٌ نسي الموظّفُ تسجيلَه فقاله حين سأله تطبيقُه: يُحفظ بوقته وبوقت قوله، ولا يُخلط بما شهد به جوالُه. إضافةُ عمودٍ وقيدٌ أوسعُ من قبله. |
| `139_daily_check_absent.sql` | `daily_checks.kind` يقبل `ABSENT` — ما غاب عن البيع من أصناف القائمة، يُحسب مع كلّ مزامنةٍ لفودكس ويُقرأ جاهزاً. توسيعُ قيدٍ وحده |

والمشغّل لا يعيد هجرةً مطبَّقة تغيّر ملفّها إلّا بـ`--reapply <الاسم>`، وبقفلٍ استشاريّ ضدّ تشغيلين.

**والهجرةُ المطبَّقة لا تُعدَّل — الإضافةُ هجرةٌ جديدة.** عُدّلت 042 بعد أن طبّقها نشرُ معاينة، فرفضها المشغّلُ في كلّ نشرٍ بعدها وسقط `vercel-build` قبل البناء. ويحرسه الآن `drizzle/migration-hashes.json` في `deploy-guards.test.ts`: هجرةٌ جديدة تُضاف إليه، وتعديلُ قائمةٍ يُسقط CI قبل أن يُسقط النشر.
