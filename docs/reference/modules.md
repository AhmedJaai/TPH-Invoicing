# الوحدات التي يجب معرفتها

أين يقع كلُّ عمل. ابحث هنا قبل أن تكتب دالّةً قد تكون موجودة.

| الملف | مسؤوليّته |
|---|---|
| `src/lib/design-version.ts` · `src/components/design/` · `src/app/design/` | **أشكالُ التطبيق الخمسة** (تجربةٌ حتى ٢٣ فبراير ٢٠٢٧): الاختيارُ كعكة، والقشرةُ والصفحاتُ السبع لكلّ شكل، و`pages.css` نحوُ بقيّة الصفحات |
| `scripts/review-reference.mjs` · `review-flows.mjs` | مرجعُ المراجعات المصوَّر والمساراتُ الكاملة في كلّ شكل — دليلُه `five-looks-review.md` |
| `src/services/capture.service.ts` | صورُ الفريق: روابطُ التصوير (بصمةُ الرمز، أو رمزُ حضور الموظّف في «TPH Team» برابطٍ واحدٍ له) · فحصُ الوضوح بالقراءة · الانتظار والرفض · `settleCapture` داخل معاملة الأرشفة |
| `src/lib/team-app.ts` · `src/components/team/` · `src/services/team.service.ts` · `/a/[token]` · `/payroll/messages` | **TPH Team**: تطبيقُ الموظّف (الحضور · الفواتير · رسالة للإدارة) وبيانُ تثبيته برمزه، ورسائلُ الفريق وردُّ المالك عليها (`team_messages`) |
| `src/lib/scan/` | الماسحُ على الجهاز، دوالُّ خالصة: `region` (الرقعةُ البيضاء — الأوّل) · `refine` (تدقيقُ الأضلاع) · `stability` (متى يُلتقط وحده) · `edges` (حوافُّ الورقة من خطوطها — هَف، وأبعدُ الخطوط، ولا حبرَ وراء الطرف) · `detect` (الخطوطُ ثمّ اللون) · `geometry` (التقويم المنظوريّ) · `enhance` (ورقٌ أبيض بلا ظلّ) · `quality` (مهزوزة · مظلمة · لمعة · بعيدة) |
| `src/lib/scan/corner-model.ts` · `src/components/scan/detector.ts` | نموذجُ زوايا الورقة (مُدخلُه ومُخرجُه، خالص) · المكتشِفُ المشترك (عاملٌ واحد، ومهلة) — و`pickBest` في `detect.ts` يختار بشهادة الحافّة |
| `src/components/scan/live-scanner.tsx` · `detect.worker.ts` | الماسحُ الحيّ: الكاميرا في الصفحة، والاكتشافُ في عامل، والالتقاطُ حين تثبت |
| `src/components/scan/page-image.ts` | صورٌ محلّيّة إلى صفحات JPEG تقع معاً تحت حدٍّ (`pagesWithin`) — لضمّ الصفحات في الرفع وللماسح |
| `src/lib/extraction/discount.ts` | `settlePreVatDiscount()` — الخصمُ قبل الضريبة يُنقص الوعاء، بشهادة الضريبة |
| `src/lib/capture-clarity.ts` | `judgeClarity()` — أقُرئت الورقة؟ وما نقص بأسمائه، للباريستا قبل الإرسال |
| `src/lib/confirm.ts` | `reviewConfirmed()` — **الخادم** يعيد اشتقاق حال الضريبة. لا يُصدَّق المتصفّح في رقم مالي. |
| `src/lib/line-pricing.ts` | `resolveLinePricing()` / `reconcileInvoiceLines()` — قلب صحّة الأسعار |
| `src/lib/allocation.ts` | `planAllocations()` يمنع تخصيص أكثر من الدفعة · `settleSupplierAccount()` سياسة الأقدم أوّلاً |
| `src/lib/bank/identity.ts` | بصمةُ الملفّ (اختصارٌ لا هويّة) ومراجعُ العمليّة — لا خوارزميّةَ هويّةٍ هنا |
| `src/lib/bank/pattern.ts` | هويّات الحركة مرتَّبةً، والنمط آخرها — وبها يُجمَع المتشابه |
| `src/lib/bank/sync.ts` | **أهي عندنا؟** مرجعُ العمليّة ثمّ الوقائع — قبل أن يُسأل ما معناها |
| `src/lib/bank/rules.ts` | تصنيف الحركات. **GOVERNMENT قبل ZAKAT** وإلّا قُرئت «زاتكا» صدقةً |
| `src/lib/bank/canonical.ts` | نموذج الحركة المعياريّ — المرجع يُنسب إلى نوعه بدليل |
| `src/lib/bank/classification.ts` | تصنيف بطبقات: البنية ← المتعلَّم ← الكلمات ← المجهول يُعلَن |
| `src/lib/bank/entities.ts` | تعريف المستفيد بأدلّة قاطعة وظنّية — والظنّيّ وحده لا يكفي |
| `src/lib/bank/candidates.ts` | توليد المرشّحين وتسجيلهم · مجموع الجزئيات بلا سقف ثلاث |
| `src/lib/bank/optimizer.ts` | تفريعٌ وتحديد: أعلى **مجموع** لا أعلى درجة. وميزانيّة عقد، فإن نفدت رجع للجشع وأعلن `exact: false` |
| `src/lib/bank/coverage.ts` | فجوات التغطية — الغائب لا يُرى فيجب أن يُحسَب |
| `src/lib/bank/balance-equation.ts` | **افتتاحي + وارد − صادر = ختامي.** وهذه التسوية؛ وعدُّ المطابقات ليس تسوية |
| `src/lib/bank/lifecycle.ts` | طبقات الحركة: خام ← مُستنتَجة ← مقترَحة ← مُقَرَّة ← مُقيَّدة · و`detectAnomalies` موصولةٌ ببندٍ في «يحتاج انتباهك» |
| `src/lib/bank/review-queue.ts` | ثلاثة أعمالٍ لا عملٌ واحد: يُقَرّ · يُراجَع · يُحسَم |
| `src/lib/bank/evidence-uniqueness.ts` | القاطع يُحتكَر ويُعلَن تضاربه، والظنّيّ يُشترَك — والاسم ليس هويّة |
| `src/lib/bank/supplier-profile.ts` | عادةُ سداد المورّد — ترجّح ولا تحسم، ولا تُبنى على أقلّ من خمس سابقات |
| `src/lib/bank/vision-statement.ts` | الكشف المصوَّر: كلّ مبلغٍ يُفحَص، والمعادلةُ تردّ الكشف كلّه إن اختلّت |
| `src/lib/bank/metrics.ts` | أنتحسّن أم نسوء — ويُحسَب على ما فعله الإنسان وحده |
| `src/lib/bank/parsers/adapters.ts` | محوِّل لكل بنك، و`verified` يُعرَض للمستخدم لا يُدفَن في تعليق |
| `src/lib/payment-state.ts` | سبعُ حالاتٍ للدفعة — والمردودة لا تُحسَب مدفوعة |
| `src/services/payment.service.ts` | `createPayment` يسأل التوأم ويرمي ما لم يُقَرّ · `recordBankPayment` يتبنّى المقيَّد بلا حركة · `claimBankTransaction` يربط بشرط ألّا تكون مربوطة ويرمي |
| `src/lib/unit-conversion.ts` | لا جسر بين وزنٍ وحجم، والمجهول لا يُحوَّل · و`StoredUnit` جسرُ عمود القاعدة (`G`/`L`) إلى `BaseUnit` (`GRAM`/`LITER`) — في موضعٍ واحد |
| `src/lib/bank/fees.ts` | الرسم البنكيّ داخل الدفعة — والنقص سدادٌ جزئيّ لا رسم |
| `src/lib/bank/reversal.ts` | ما خرج ثمّ عاد — لا إيراد ولا تحويل داخليّ · موصولةٌ ببند «حوالةٌ لمورّد خرجت ثمّ عادت» في `attention-facts.ts` (سداد مورّد فوق الريال وحده) |
| `src/lib/credit-notes.ts` | الإشعار الدائن يخفض المستحقّ ولا يُعدّ سداداً · **موصولةٌ نصفَ وصل** — لا يُمرَّر لها إشعار |
| `src/services/adjudicator.service.ts` | استدعاء الحَكَم — وحكمه اقتراحٌ لا مطابقة |
| `src/lib/bank/adjudicate.ts` | متى يُستدعى الذكاء: عند العجز وحده، وعلى مرشّحين مولَّدين لا بيانات خام |
| `src/lib/bank/parsers/detect.ts` | كشف البنك من الملفّ — و`\b` لا تفصل عند `_` وأسماء الملفّات مليئة بها |
| `src/lib/bank/parsers/pdf-text.ts` | نصّ PDF ومواضعه — ولا يُرمى ملفٌّ كامل إلى نموذج |
| `src/lib/ai/models.ts` | النموذج يتبع المهمّة — وموضعٌ واحد لأسمائها، فلا سلسلةٌ حرفيّة تُكتب مرّةً ولا يُسأل عنها |
| `src/lib/ai/deadline.ts` | `withDeadline` — المسار يعلن عمره، وكلّ محاولة نداءٍ تأخذ ما بقي منه. **مسارٌ جديد يستدعي الذكاء يُلفّ بها** |
| `src/lib/ai/deepseek.ts` | النداء: مهلةٌ معلَنة، وإعادةٌ على العابر وحده، و**عطبٌ مصنَّف** — الرصيد الناضب غير انقطاع الشبكة |
| `src/lib/ai/document-input.ts` | كيف يبلغ المستندُ النموذج: نصّاً يُقرأ حسابياً، أو صورةً تُنتزَع، أو **لا يُقرأ فيُعلَن** |
| `src/lib/ai/pdf-images.ts` | ينتزع JPEG المضمَّن — الماسح وضعه في الملفّ كما هو، فلا يُرسَم ولا تُضاف حزمة |
| `src/lib/extraction/provider-deepseek.ts` | قراءة المستند على مرحلتين، والمخطّط في الموجِّه لأنّ المزوّد لا يفرضه |
| `src/services/read-document.service.ts` | `readDocument()` — **بابُ القراءة الواحد** لكلّ مسار، ومعه ذاكرةُ المورّد من الدفتر |
| `src/lib/extraction/line-solver.ts` · `solve-reading.ts` | حسمُ البنود من خاناتها كما طُبعت: ما يستقيم به السطرُ والمجموع — والمتعذّرُ يُعلَن |
| `src/lib/extraction/supplier-memory.ts` · `item-identity.ts` | قائمةُ أصناف المورّد وهيئةُ أرقام فواتيره · أيُّ أصنافه هذا السطر، بأدلّةٍ لا بالاسم وحده |
| `src/lib/extraction/review-lines.ts` · `components/review-lines.tsx` | أصنافُ الفاتورة في بطاقة المراجعة: ما يُسأل عنه منها، وتصحيحُها بيد |
| `src/lib/extraction/document-parts.ts` | ما يوضع أمام النموذج: الصفحة · المقاطع · نصُّ قارئ الحروف · الذاكرة |
| `src/lib/ai/pdf-layout.ts` · `closeups.ts` · `ocr.ts` | نصُّ الـPDF بأعمدته · مقاطعُ الصورة مكبَّرة · قارئُ الحروف عند DeepSeek |
| `src/lib/extraction/validate-extraction.ts` | أقرأ النموذجُ صحيحاً؟ — سؤالٌ غير «أهذه الفاتورة سليمة؟»، وجوابُه يُعيد السؤال موجَّهاً |
| `src/lib/extraction/schemas-by-kind.ts` | مخطّط لكل نوع مستند — لا ثلاثون حقلاً لفاتورةٍ فيها ستّة |
| `src/lib/extraction/statement-extras.ts` | أسطر الكشف ورصيداه من مخرَج النموذج الخام — والرصيد المجهول `null` لا صفر |
| `src/lib/extraction/benchmark.ts` | مقياس النماذج — **الخطأ الواثق** يسبق الدقّة · يستدعيه `scripts/benchmark-providers.ts` (`bench:extraction`) على ما أقرّه إنسان · **لا تصل إليها شاشة** |
| `src/lib/extraction/versions.ts` | نسخ الموجِّه والمخطّط، والنماذج مثبَّتة لا عائمة |
| `src/services/counterparty.service.ts` | تأكيدٌ واحد يعمّ على أمثاله |
| `src/lib/bank/decision.ts` | تلقائيّ/اقتراح/مراجعة بقاعدة الهامش |
| `src/services/reconcile.service.ts` | الجسر: صفوف الكشف ← قرارٌ لكل حركة مع أدلّته |
| `src/lib/bank/match.ts` | ربط الحركة بمورّد — حدود الكلمات، لا احتواء نصّي |
| `src/lib/statement-match.ts` | مطابقة كشوف المورّدين |
| `src/lib/month-close.ts` | الإقفال: `BLOCK` يمنع، `WARN` لا يمنع |
| `src/lib/finance/year-close.ts` · `year-close.service.ts` · `/close/year` | **إقفالُ السنة**: خطواتُه بمواعيدها وحالُها من الدفاتر، والسنةُ شهراً بشهر، وأرصدةُ آخرها |
| `src/lib/month-seal.ts` | أرقامُ الشهر المختومة وما تغيّر منها بعد إقفاله (`diffSealedFigures`) |
| `src/services/month-seal.service.ts` | ختمُ الشهر عند إقفاله، وفحصُ الصباح يقارن كلَّ شهرٍ مقفل بختمه |
| `src/services/daily-checks.service.ts` | ما وجده فحصُ الصباح (`daily_checks`)، ورصيدُ القراءة الذكيّة |
| `src/lib/since-yesterday.ts` | «منذ صباح أمس» من لقطة `daily_figures` — بلا لقطة: «غير معروف» |
| `src/lib/attention.ts` | كل تنبيه يحمل `href` (مكان الإصلاح) و`evidence` (لِمَ ظهر) |
| `src/lib/data-health.ts` | التغطية لا تُختلق؛ فيها حال `NOT_CONNECTED` |
| `src/lib/expenses.ts` | المصروف الفعلي. **سداد المورّد ليس مصروفاً** — محسوبٌ في المشتريات. وازدواجُ الحدث يُكشَف ولا يُحذَف |
| `src/lib/provenance.ts` | «من أين جاء هذا الرقم» — التغطية بالعدد لا بالمبلغ |
| `src/lib/arabic.ts` | تمييز العدد — القاعدة تدور عند المئة فلا تُكتب بالحدس. **ثلاثة عشر جدولاً، وكلُّ عددٍ في الواجهة يمرّ بها** |
| `src/components/ui.tsx` | **نظامُ التصميم الثاني**: بطاقة · قسم · زرّ · شارة · رقم · `Delta` · `Meter` · `Sparkline` · `BarList` · `Monogram` · `Callout` · `KeyValue` · `Timeline` · `Stepper` · `LinkTabs` · `DataTable` (بطاقاتٌ على الجوّال، رأسٌ ثابت فوق ١٥ صفّاً، بحثٌ داخله بـ`searchOf`، وJ/K). وأصنافُ الأزرار في `ui-tokens.ts` |
| `src/components/shell-frame.tsx` · `src/lib/fold-param.ts` | الإطارُ الذي يسبق الجلسة · المطويُّ الذي تُرسَل صفوفُه حين يُفتح (`LazyFold`) |
| `src/lib/invoice-lines-view.ts` | الأسطرُ المتطابقة في الورقة سطرٌ واحد بعددها («١٧ سطراً متطابقاً») |
| `src/components/scroll-x.tsx` | يقيس الفيض ويرسم الحافّة على الجهة التي وراءها شيء — فالعلامة إن ظهرت صدقت |
| `src/lib/bank/pending.ts` | سؤالان لا سؤال: **من الجهة؟** و**أيّ فاتورة؟** — والثاني لا يُطوى بجواب الأوّل |
| `src/lib/bank/double-paid.ts` | مالٌ خرج مرّتين في اليوم لجهةٍ واحدة — يُطالَب به ولا يُصلَح في قيدنا |
| `src/components/review-workspace.tsx` | ثلاثة أبواب، ولكلّ بندٍ فعلُه: يُؤكَّد · ليس سداداً · تُعرَّف جهته |
| `src/components/ui-client.tsx` | `ConfirmAction` (الإقرارُ لما لا رجعة فيه أو يمسّ المال وحده) · `ActionButton` (ينتظر بعرضه ويقول «تمّ»، ولا ضغطةَ ثانية) · `Reveal` (الكشفُ في المكان، CSS وحده) · `Popover` (قرارٌ صغير بجانب ما يخصّه) · `LinkPending` · `toast({ undo })` والعارضُ الواحد في القشرة، يقف عدُّه تحت الفأرة · `Sheet` (حوارٌ أصليّ، ورقةٌ على الجوّال تُسحب لتُغلق) · `TableFilter` |
| `src/components/inspector.tsx` · `detail-frame.tsx` · `src/lib/inspector.ts` | **لوحُ الفحص**: ملفُّ المورّد والفاتورة والصنف وحركة البنك لوحاً فوق القائمة (`(app)/@drawer` مساراتٌ معترِضة)، وصفحةً كاملةً عند التحميل المباشر. الملفُّ واحد (`*-view.tsx`) بإطارين. `InspectorLauncher` يرسم الهيكلَ في إطار النقرة، و`useShellPath` مسارُ القائمة تحت اللوح للقشرة |
| `src/services/document-profile.service.ts` · `document-record.service.ts` · `/documents/file/[id]` | **ملفُّ المستند**: ما ينقصه وكيف قرّر النظام، و«أكمِل الناقص وقيّدها» بمعاينةٍ ثمّ قيد (`/api/document-record`) بالمسار نفسه — ويُعرف النسخةُ من فاتورةٍ مقيَّدة |
| `src/components/live-money.tsx` | المبلغُ الذي تغيّر بعد فعلٍ ينتقل إليه ويومض — لا في أوّل رسم |
| `src/lib/supplier-suggest.ts` · `src/components/supplier-picker.tsx` | «لعلّه هذا المورّد» من نصّ البنك: اقتراحٌ لا قرار، ومنتقٍ واحد لطابور البنك ومراجعة الحركات |
| `scripts/lib/local-postgres.mjs` · `test-db-local.mjs` · `local-copy.mjs` · `page-weight.mjs` | Postgres على الجهاز: اختباراتُ القاعدة، ونسخةٌ من بيانات الإنتاج يُجرَّب عليها، ووزنُ كلّ صفحة |
| `src/lib/google-drive.ts` | عميلُ الدرايف: سبعةُ طلباتٍ بـ`fetch`، بلا حذفٍ ولا نقل |
| `src/components/nav-link.tsx` | رابطُ التنقّل: يحمّل صفحتَه حين يقترب منه المؤشّر |
| `src/lib/mcp/protocol.ts` · `src/services/connector.service.ts` · `/api/mcp` · `connector-keys.tsx` | ربطُ Claude بالدفاتر للقراءة: البروتوكول · المفاتيحُ وما يراه Claude · الباب · بطاقتُه في الإعدادات |
| `src/lib/preview-mode.ts` | وضع المعاينة — لا يعمل في الإنتاج مهما فُعِّل المتغيّر |
| `src/lib/canonical-name.ts` | الاسم القياسيّ من المقيَّد — ولا يُمَسّ اسمٌ يُقرأ |
| `src/lib/nav.ts` | **إحدى عشرة مساحةً في ثلاث مجموعات** (اليوم · المال · التشغيل)، ولكلٍّ أيقونتُها وحرفُ `G` وسؤالُها. `entryHref` يفتح أوّلَ لسانٍ يملكه الدور، و`chordsFor` اختصاراتُ لوحة المفاتيح. الإعدادات في `ACCOUNT_LINKS` |
| `src/components/page-shell.tsx` · `nav.tsx` · `topbar.tsx` | القشرة: إطارٌ داكن، وشريطٌ علويّ (موضعك · بحث · إشعارات · رفع)، وشريطُ جوّالٍ بزرّ التقاطٍ في الوسط، و`DropAnywhere` للإفلات في أيّ صفحة |
| `src/lib/capture-queue.ts` | يحمل الملفّ من زرّ الكاميرا أو الإفلات في أيّ صفحة إلى القارئ في `/upload` |
| `src/components/keyboard.tsx` · `src/lib/ui-events.ts` | ⌘K · `G` ثمّ حرف · J/K/Enter · U · ? — وأحداثُ فتح اللوحة والقائمة بلا استيرادٍ دائريّ |
| `src/services/notifications.service.ts` · `/api/notifications` | **مركز الإشعارات والملخّص اليوميّ يُشتقّان ولا يُخزَّنان**؛ المخزَّن حدُّ القراءة (`users.notifications_seen_at`، 045) |
| `src/services/briefing.service.ts` | إحاطةُ الصباح: آخرُ رصيدٍ معروف (`null` مجهول)، وتقدّمُ الإقفال، والتحيّةُ بساعة الرياض |
| `src/services/payment-run.service.ts` | **دفعةُ الشهر من القاعدة في موضعٍ واحد** — للصفحة والملفّ والرئيسية والنقد القادم؛ ويقبل رصيداً ممرَّراً كي لا يُخصم مرّتين |
| `src/lib/cash-outlook.ts` · `cash-outlook.service.ts` | **النقد القادم** (`/cash`): الدفعتان والمتكرّرُ بيومه إن عُرف، والواردُ غير محسوب فالرصيدُ بعده حدٌّ أدنى |
| `src/lib/finance/safe-draw.ts` · `safe-draw.service.ts` · `components/safe-draw.tsx` | **«كم تستطيع أن تسحب بأمان؟»** في `/cash` و`/money/owner`: الرصيدُ ناقصاً خطّةَ الأشهر الثلاثة والحدَّ الأدنى، بلا مبيعاتٍ قادمة |
| `src/lib/bank/pos-watch.ts` · `pos-watch.service.ts` | **تسوياتُ الشبكة** (`/money/pos`): الرسمُ الفعليّ شهراً بشهر، وأيّامُ بيعٍ لم تصل تسويتُها — تستدعي `groupBatches` |
| `src/lib/recurring-detect.ts` · `recurring-watch.service.ts` | **الاشتراكات والمتكرّر** (`/money/recurring`): سلاسلُ الخصم الشهريّ من الكشف، وما تكرّر أو ارتفع أو غاب — اقتراحٌ لا قيد |
| `src/lib/owner-account.ts` · `owner-account.service.ts` | **بينك وبين المقهى** (`/money/owner`): دفعاتُ `OWNER_ACCOUNT` وحركاتُ `PERSONAL` برصيدٍ جارٍ |
| `src/lib/tasks.ts` · `task.service.ts` · `/tasks` · `/api/task` | **المهامّ والتذكيرات**: موعدٌ وتذكيرٌ (يومٌ لا ساعة) وتكرار؛ تُغلَق ولا تُحذف؛ ما حلّ منها بندُ `tasks-due` في «يحتاج قرارك» وسطرٌ في إشعار الصباح |
| `src/lib/obligations.ts` · `obligation.service.ts` | **الوثائق والتراخيص** (`/settings/obligations`): تواريخُ الانتهاء ومهلةُ التذكير |
| `src/lib/commitments.ts` | **تقويمُ الالتزامات** (`/cash/calendar`): من وقائع «النقد القادم» والوثائق يوماً بيوم |
| `src/lib/signal-decisions.ts` · `/api/signal` | إسكاتُ ملاحظةٍ محسوبة أو تأجيلُها — بمفتاحٍ من الحدث |
| `src/services/signals.service.ts` | ما أُسكت من نوعٍ بعينه (`loadSilenced`)، واسمُ ما تتحدّث عنه كلُّ ملاحظةٍ من معرّفها — لـ«ما قرّرته» |
| `src/lib/purchase-alerts.ts` · `purchase-desk.service.ts` · `purchase-announce.service.ts` · `/api/team/purchase-alerts` · `/api/purchase-alerts` | **تنبيهاتُ المشتريات عند مسؤولها**: ما ينتظره وما عالجه وما أعاده بسببه؛ تُوجَّه في `lib/work.ts` (`purchaseDesk`) وتُعرض في رابطه وفي آخر `/attention` |
| `src/services/mark-paid-undo.service.ts` · `/api/mark-paid/undo` | التراجعُ عن إقرار السداد من الإشعار: إلغاءٌ (`VOID`) لا حذف، خلال ثلاثين دقيقة، بلا حركة بنك، في شهرٍ مفتوح |
| `src/components/pay-run-planner.tsx` | مخطِّطُ الدفعة: اختيارٌ مورّداً مورّداً يغيّر المجموع والملفّ (`/api/payment-run?suppliers=`)، وما يبقى لكلٍّ بعده |
| `src/lib/accountant-pack.ts` · `/api/export/accountant` · `/close/pack` | **حزمةُ المحاسب**: Excel بستّ أوراق لشهرٍ واحد، وورقةٌ تُطبَع PDF بالأرقام نفسها (`summarize` · `vatByStatus` · `outflowByCategory` · `expensesByCategory`)، والمجهولُ «غير معروف» لا صفر. و«صادرٌ بلا تفسير» (`unexplained`) لا «لم يُطابَق»: رسومُ الشبكة مفسَّرةٌ ببابها |
| `src/lib/vat-return.ts` · `vat-return.service.ts` · `/api/vat-choice` · `/close/vat` | **إقرارُ الضريبة**: المخرجاتُ من وارد البنك، والمدخلاتُ من الفواتير `ELIGIBLE` وضريبة الرسوم وما يختاره صاحبُه من الصادر (`vat_tx_choices`) وما يُقرّ أنّه ضريبيٌّ من الفواتير (`vat_invoice_choices`)؛ والفترةُ ربعٌ أو شهر وآخرُ موعدها (`filingDeadline`) |
| `src/services/vat-cash.service.ts` | نقدُ فودكس لشهرٍ انتهى ولم يدخل الإقرار: تنبيهُه وإدخالُه بضغطة |
| `src/lib/audit-kinds.ts` | أبوابُ سجلّ التدقيق بنمطٍ يقرؤه JavaScript وPostgres معاً، والتعلّمُ الآليّ مخفيٌّ افتراضاً |
| `src/lib/attention-triage.ts` | فرزُ «يحتاج قرارك»: الإشاراتُ في المال، وما يُحسم في موضعه، والمعلَّقُ بنوعه لا مجموعاً |
| `src/lib/layout-guards.test.ts` | الشبكةُ المتجاوبة لها عمودٌ أساسيّ صريح — العمودُ الضمنيّ `auto` يفيض على الجوّال |
| `scripts/ui-crawl.ts` | `npm run ui:crawl` — زاحفٌ يقرأ كلَّ صفحةٍ بأربعة أوجه ويُسقط على طريقٍ مسدود أو خطأ أو فيض |
| `src/lib/commands.ts` | **لوحةُ الأوامر تُشتقّ من `nav.ts` ولا تُنسَخ** — الأفعالُ (ارفع · استورد الكشف · أقفل الشهر · ابدأ الجرد…) والصفحات، مرشَّحةً بالصلاحية، ولا أمرَ إلى مسارٍ غير موجود (يحرسه اختباره) |
| `src/components/command-palette.tsx` | ⌘K · Ctrl+K · «/» — الأفعالُ والصفحاتُ فوراً والسجلّاتُ من `/api/search`، في `<dialog>` أصليّ يحبس التركيز ويُغلَق بـEscape. **لوحةٌ واحدة في القشرة ومداخلُ كثيرة** (`openCommandPalette`) |
| `src/services/payee-account.service.ts` | **حسابُ المستفيد في ملفّ التحويلات** من أدلّة الكشف القاطعة لجهةٍ أكّدها إنسان (`resolvePayeeAccount`): آيبانٌ واحد يُكتَب، واثنان سؤالٌ لا يُحسَم، والمجهولُ فارغٌ بتنبيه — والصفحةُ والملفّ من موضعٍ واحد |
| `src/lib/start.ts` · `src/services/start.service.ts` | **أيعرف النظامُ شيئاً بعد؟** — بلا مستندٍ ولا كشف لا تُعرض أصفارٌ ولا «سليم»: الرئيسيةُ «ابدأ من هنا» بخطواتها، والطابورُ والمالُ والبنكُ والإقفالُ يقولون ما ينقص |
| `src/lib/extraction/auto-archive.ts` | **متى يدخل ما قرأه النموذج وحده**: مورّدٌ معروف · فاتورةٌ مقيَّدة · حسابٌ مستقيم · قراءةٌ موثوقة (نصٌّ، أو صورةٌ يصدّقها شاهد). **يقرّر في المزامنة ويشرح في لوح المراجعة** |
| `src/lib/document-date.ts` | **التاريخُ كما كُتب** إلى `YYYY-MM-DD` — «13/09/2026» مقروءٌ لا غائب |
| `src/services/document-backlog.service.ts` | يقيّد فاتورةَ ما رُمي تاريخُه أو كشفَه **من قراءته المحفوظة** واسمِ ملفّه، ويقول ما نقص بعينه |
| `src/lib/extraction/filename-facts.ts` | **ما يقوله اسمُ الملفّ** حين يسكت النموذج: رقمُ الفاتورة والتاريخُ والمبلغ |
| `src/services/document-reread.service.ts` | **إعادةُ القراءة للزرّ وللاستدراك**: ما يستقيم يُكتَب، وما لا يستقيم يُقال بأرقامه ولا يُكتَب |
| `src/components/auto-process.tsx` | **الاستدراكُ والمزامنةُ يقعان وحدهما** — لا زرٌّ يُنتظَر |
| `src/services/drive-rename.service.ts` | **التسمية في موضعٍ واحد** — يدويّةً وآليّة، والآليّةُ لما أُرشِف وحده، وبالاسمين في السجلّ |
| `src/services/drive-status.service.ts` | حالُ الدرايف لصفحة `/documents/drive` وشارة «المستندات» والإشعارات: `loadDriveHeartbeat` · `loadDriveStatus` · `markDriveChecked/Failed` (046) · و`loadNamedDocuments` مصدرُ معاينة التسمية |
| `src/lib/drive-state.ts` | `driveState` — الحالُ بكلمة (تجربة · غير موصول · متوقّف · لم يُفحص · يعمل)، ولا «يعمل» بلا فحصٍ نجح |
| `src/services/document-review.service.ts` | ما ينتظر المراجعة وحكمُ الشروط عليه — مصدرُ اللوح وصفحة المستندات · و`processDocumentBacklog` الاستدراكُ في كلّ مزامنة |
| `src/lib/work.ts` | **عددٌ واحد للعمل الباقي** — هو عددُ بنود `/attention` نفسِها، بـ`cache()` فلا تُستعلَم القاعدة مرّتين في الطلب |
| `src/lib/invoice-findings.ts` | **لماذا ناقصةُ ركن** — يُشتقّ ولا يُخزَّن، ولكلّ سببٍ فعلُه ومن يُطالَب به |
| `src/lib/drive-readonly.ts` | الكتابة على الدرايف في الإنتاج وحده — فالقاعدة تتفرّع والأرشيف لا يتفرّع |
| `src/components/view-controls.tsx` | الوضع الداكن وإخفاء المبالغ — على `<html>` بنصٍّ يسبق الرسم، ولا حالةَ في الترميز |
| `src/components/task-list.tsx` | **صفُّ مهمّة** في الرئيسية — سطران وفعلٌ واحد (~٨٠ بكسلاً)، لا بطاقةُ تنبيه (٢٤٩) |
| `src/components/attention-workspaces.tsx` | **العملُ يقع في الطابور** — طلبُ الفواتير، واعتمادُ المستندات، وسياسةُ المورّد، وطلبُ الكشوف: كلٌّ لوحٌ داخل بنده |
| `src/lib/supplier-policy-rules.ts` | **«من يحتاج عقد توريد» قاعدةٌ واحدة بصيغتين** — تُقرأ في TypeScript وتُحقَن في SQL، ولا تُنسَخ في شاشة |
| `src/components/double-paid-section.tsx` | «سُدّد مرّتين» في موضعٍ واحد — كان معروضاً كاملاً في شاشتين |
| `src/components/review-section.tsx` | ورشةُ قرار حركات البنك — لوحٌ داخل بندها لا صفحةٌ تُفتَح فارغة |
| `src/lib/supplier-balances.ts` | **«كم أدين؟» بالمورّد لا بالفاتورة**: المفتوح ناقص رصيدنا عنده، ولا يُخصم رصيدُ مورّدٍ من دين آخر · المصدر `supplier-balance.service.ts` لكلّ شاشة تقول «عليك» |
| `src/lib/price-watch.ts` · `src/services/price-watch.service.ts` | **تغيّرُ السعر من بابٍ واحد**: صيغُ الاسم الواحد تُجمع بالدليل القاطع (`itemIdentity`)، وسعرٌ لكلّ فاتورة، والتغيّرُ يُصدَّق بفاتورتين (`trackPrices` · `MOVED`/`UNCONFIRMED`/`MIXED`)، وفرقُ الضريبة أو الوحدة «راجع البند» (`gapReason`). تقرؤه «يحتاج قرارك» و`/analysis` وصفحةُ المورّد وملفُّ الفاتورة وبطاقةُ المراجعة (`price-at-review.ts`) |
| `src/services/invoice-profile.service.ts` · `src/lib/invoice-profile.ts` | **ملفّ الفاتورة** (`/purchases/invoices/[id]`): البنود مقابل سعرها المعتاد عند المورّد نفسه (`priceMove` · `usualPrices`) · التخصيصات وحركتها · أسطر كشف المورّد · فاتورةٌ بالمبلغ نفسه في يوم · سجلّ التدقيق · والجارتان. و`invoiceHref` موضعُ الرابط الوحيد |
| `src/services/orphan-payment.service.ts` · `src/lib/orphan-payment.ts` | **دفعةٌ بلا مورّد ولا حركة** تُنسَب أو يُلغى قيدُها بسببه، في معاملةٍ بقفل، والطلبُ بـzod بلا مبلغ |
| `src/services/account-review.service.ts` · `src/lib/payment-echo.ts` · `src/lib/invoice-twin.ts` | **«راجِع الحسابات»** (`/api/account-review`، معاينةٌ ثمّ تنفيذ): يقيّد ما أُرشف بلا قيد، ويدمج الدفعةَ التي قُيِّدت مرّتين بإقرار، وينسب الأرصدة |
| `src/services/hand-duplicate.service.ts` · `src/lib/hand-duplicate.ts` | **«دفعةٌ قُيّدت مرّتين بيدك»**: سدادٌ بيدٍ (بلا حوالةٍ ولا إيصال) يظهر رصيداً وله توأمٌ مخصَّص في ٧ أيّام أو فكّه دمجٌ أو «حذف القيد» — بندٌ في «يحتاج قرارك» وبجانب الرصيد في صفحة المورّد، و«ألغِ القيد المكرّر» (`/api/hand-duplicate`، معاينةٌ ثمّ `VOID`، للمالك) أو «هي دفعةٌ حقيقيّة»؛ والخصمُ الآليّ يتنحّى عنه. و`handPaymentsOnlyFor` يعرض الإلغاء في الدمج و«حذف القيد» |
| `src/services/supplier-credit.service.ts` | `applySupplierCredit` يخصم ما دُفع من فواتير وصلت بعده (٧ أيّام آلياً) · `markPaidByOwner` يقيّد السداد من حساب المالك **وينقل حوالات المقهى عن تلك الفاتورة** · ومعاينته قبله |
| `src/lib/owner-paid-habit.ts` · `owner-paid-habit.service.ts` | عادةُ السداد عند المورّد: من يدفع له صاحبُ المقهى بنفسه كلَّ مرّة — لاختيارٍ مبدئيّ في الرفع |
| `src/lib/statement-why.ts` · `src/services/hand-payment-void.service.ts` | **لماذا يختلف كشفُ المورّد؟** `explainGap` القيدُ الواحد الذي يساوي الفرق · `reissueOf` فاتورةٌ صدرت بدل أخرى · `voidPaymentByHand` يلغي دفعةَ يدٍ ويعيد ما نقلته |
| `src/lib/no-invoice-seller.ts` | **من باع ما لا فاتورةَ له؟** `likelySeller` يقابل صنفاً بلا شراءٍ بمورّدٍ دُفع له بلا فاتورة من تشابه الاسمين، و`impliedUnitMinor` كلفةُ الحبّة لو كان الدفعُ ثمنَها — قرينةٌ في «فواتير غائبة» |
| `src/lib/ai/supplier-analysis.ts` | تحليل حساب المورّد: الإشارات تُحسب قبل النموذج، والمراجع قصيرة من قوائم حُسبت، **والمبلغ يحسبه الخادم** · الأنواع قائمة مغلقة |
| `src/services/supplier-analysis.service.ts` | الوقائع ← النداء (بمهلةٍ تحت عمر المسار) ← `ai_findings` · والإقرار يمرّ بالخدمات نفسها، والرفض يقرؤه التحليل القادم |
| `src/lib/http-client.ts` | **قراءة الردّ في المتصفّح**: نصّاً قبل JSON، و«تعذّر الاتصال» حين لا يصل الطلب وحده. ويمنع `code-guards.test.ts` ‏`await res.json()` في الشاشات |
| `src/lib/code-guards.test.ts` | حرّاسٌ نصّيّة: لا `db.` داخل معاملة · لا `renameFile` خارج `/api/drive-rename` · لا `res.json()` خامّ |
| `src/services/month-guard.ts` | `assertMonthsOpen(tx, months)` — في `createPayment` و`allocate` و`createInvoice`، ومؤثِّرات ٠٢٨ خلفه |
| `src/lib/bank/statement-balances.ts` | رصيدا كلّ شهرٍ من عمود الرصيد، إن استقامت السلسلة — وإلّا مجهول |
| `src/lib/riyadh-time.ts` | «اليوم» و«الشهر الجاري» بتوقيت الرياض، **وحسابُ الأيّام كلُّه**: `isoDay` (يومُ التاريخ المخزَّن) · `addDays` · `dayNumber` · `daysBetween` · `daysInMonth` · `monthEndDay` · `MS_PER_DAY`. والأشهرُ (`addMonths` · `monthsBetween` · `monthOf`) في `filing.ts` |
| `src/lib/vat.ts` | **نسبةُ الضريبة ١٥٪ في موضعٍ واحد**، بأعدادٍ صحيحة: `vatOnNet` · `vatInsideGross` · `netInsideGross` · `netOfVat` · `grossOfVat` · `vatMatchesStandardRate` — ويحرسه `vat.test.ts` |
| `src/lib/digits.ts` | `latinDigits`: الأرقامُ العربيّة والفارسيّة إلى اللاتينيّة — لكلّ قارئٍ عدا هويّة حركة البنك |
| `src/lib/env-check.ts` | فحصُ متغيّرات البيئة عند الإقلاع (`instrumentation.ts`) وفي `/api/health` — يقول ولا يمنع، وبلا قيم |
| `src/config/finance.ts` | حدُّ رسملة الأصل الثابت |
| `src/lib/token-crypto.ts` | رمز الدرايف مشفَّراً (`sealToken`/`openToken`) — يُفعَّل بـ`TOKEN_ENCRYPTION_KEY`، وبلا مفتاحٍ لا يتغيّر شيء. **كلّ `setCredentials` يمرّ بـ`openToken`** |
| `src/services/guard.ts` | `guard(route, capability)` + `respondTo(e)` → 401/403/429. **مدخل كل واجهة** |
| `src/lib/inventory/units.ts` | **الكمّيّة عددٌ صحيح بالمِلّي** — كما أنّ المال هللات. ولا جسر بين وزنٍ وحجم، ولا بين حبّةٍ وعبوة |
| `src/lib/inventory/week.ts` | **الأسبوع من الأحد إلى السبت** — والمقترَح آخرُ ما اكتمل، فالجاري فرقُه أيّامٌ لم تمضِ |
| `src/lib/inventory/foodics-catalog.ts` | الكتالوج بملفّاته الثلاثة — **نطاقا الرمز منفصلان**، والكلفةُ تُشتقّ ولا تُنسَخ |
| `src/lib/inventory/recipe-cost.ts` | كلفةُ الوصفة من عبوات مكوّناتها — والمجهولُ يُنشر ولا يُبتَلع، والمعلَنةُ تُقارَن فتكشف الناقص |
| `src/lib/inventory/ready-made.ts` | **الجاهزُ يُشترى ويُباع كما هو** — اقترانٌ تسنده الكلفةُ المعلَنة، ولا يدخله خيارُ إضافةٍ جرعتُه مجهولة |
| `src/services/catalog-import.service.ts` | الأصنافُ ثمّ المباعةُ ثمّ الوصفات — ومعاينةٌ في معاملةٍ تُلغى، وما كتبه إنسانٌ لا يُكتَب فوقه |
| `src/lib/inventory/recipe.ts` | النسخةُ السارية **في تاريخ البيعة** — لا الأحدث. وبها وحدها يبقى تقريرُ ما مضى صادقاً |
| `src/lib/inventory/consumption.ts` | الاستهلاك المتوقَّع — والملغى يُستبعَد، والمرتجَع يُنقص، والمجانيّ يُستهلَك ويُعرَض على حدة |
| `src/lib/inventory/purchases.ts` | كمّيّةُ الشراء من مواصفة العبوة — **ولا تُخمَّن كمّيّةٌ من ريال** |
| `src/lib/inventory/equation.ts` | افتتاحيّ + مشتريات − استهلاك − هدر = المتوقَّع · و`null` تنتشر ولا تُبتَلع |
| `src/lib/inventory/coverage.ts` | ما دخل الحساب وما خرج ولماذا — والحكم `READY`/`PARTIAL`/`BLOCKED` |
| `src/lib/inventory/engine.ts` | المحرّك النقيّ، ونسختُه تُحفَظ مع كلّ جردٍ مقفَل |
| `src/components/inventory-count-steps.tsx` | الجردُ خمسُ خطوات: **ما نعدّه؟** ← **ما دخل وما خرج؟** ← **كم وجدنا؟** ← **ماذا اختلف؟** ← **أقفِل** — والنطاقُ يُحفَظ بطلبٍ واحد |
| `src/components/inventory-flow-step.tsx` | المعادلةُ لكلّ صنفٍ قبل العدّ، **وبجانب كلّ مجهولٍ فعلُه**: أدخل الرصيد · أدخل الكمّيّة المستلَمة · اربطهما |
| `src/components/inventory-receipt-form.tsx` | الكمّيّةُ أوّلاً والباقي اختياريّ — **والتكرارُ يُسأل عنه قبل الحفظ** لا بعده |
| `src/components/inventory-opening-grid.tsx` | الأرصدةُ الافتتاحيّة دفعةً — والفراغُ يبقى «غير معروف» ولا يُرسَل |
| `src/lib/inventory/receipts.ts` | الاستلامُ الواحد لا يُحسَب مرّتين: متى يُعدّ بندُ الفاتورة «شبيهاً» (الصنف · سبعة أيّام · كمّيّةٌ مساوية أو مجهولة) |
| `src/lib/inventory/variance-summary.ts` | **النقصُ والزيادةُ لا يتقاصّان** — والنسبةُ مقامُها كلفةُ الاستهلاك، وتعريفٌ واحد للنقص في النظام كلِّه |
| `src/lib/inventory/count-request.ts` | طلبُ الجرد يُفحَص بـzod وقتَ التشغيل — والكمّيّةُ نصٌّ يُقرأ مِلّياً لا عددٌ يمرّ بالعائمة |
| `src/lib/inventory/receipt-request.ts` | طلبُ الاستلام كذلك — والكلفةُ ريالاتٌ نصّاً تصير هللات، ولا تُشتقّ منها كمّيّة |
| `src/services/inventory-receipt.service.ts` | الكمّيّةُ المستلَمة: تُقيَّد · تُعدَّل · تُلغى ولا تُحذَف · يُحسَم تكرارُها — **وليست فاتورةً ولا ديناً** |
| `src/services/inventory-purchase-link.service.ts` | بنودُ فواتير الأسبوع ← أصنافُ الجرد: حالُ كلّ صنفِ مورّد، والربطُ والعبوةُ معاً بعد فحص عائلة الوحدة (والاقتراحُ من `lib/inventory/purchase-link.ts`) |
| `src/services/inventory-workspace.service.ts` | ما تحتاجه ورشةُ الجرد فوق التقرير — لصفحتيها معاً فلا تفترقان |
| `src/lib/sales/columns.ts` | ترويسةُ ملفّ فودكس تُفهَم بالاسم لا بالموضع — وما لم يُفهَم يُعلَن |
| `src/lib/sales/foodics-excel.ts` | محوِّلُ فودكس بصيغتيه، والهويّةُ من البيانات لا من الملفّ |
| `src/services/sales-import.service.ts` | ثلاثُ طبقاتٍ تمنع التكرار، **ولا صفَّ يُرمى صامتاً** |
| `src/services/inventory.service.ts` | جمعُ الوقائع ودورةُ الجرد — والمقفَلُ يُقرأ ولا يُعاد حسابُه |
| `src/services/recipe.service.ts` | النسخةُ تُغلَق سابقتُها ثمّ تُفتَح — ومؤثِّرُ `036` يمنع التداخل في القاعدة |
| `src/lib/inventory/recipe-batch.ts` · `recipe-batch.service.ts` · `recipe-batch.tsx` | وصفاتٌ تغيّرت في فودكس معاً: ما اختلف فيها، ومن أيّ يومٍ تسري، وتقديمُها وردُّها |
| `src/components/recipe-rows.tsx` | الوصفةُ تتمدّد في صفّها — **والتصحيحُ غيرُ التغيير**: زرّان لا زرّ، ولكلٍّ أثرُه في الزمن |
| `src/components/retire-item.tsx` | الصنفُ **يُخرَج ولا يُحذَف** — بنودُ فواتيره وأسطرُ جرده المقفَل تبقى |
| `src/lib/bank/iban-guard.ts` · `iban-guard.service.ts` · `/api/iban-guard` | **حارسُ الآيبان**: حوالةٌ لمورّدٍ إلى حسابٍ غير المكتوب في ملفّه أو غير ما حُوِّل له مرّتين، وأوّلُ حوالةٍ فوق ٥٠٠ ريال إلى آيبانٍ جديد — تنبيهٌ يُغلق بـ«أعرفه» (`alert_resolutions`)، لا منع |
| `src/lib/choices.ts` · `choices.service.ts` · `/settings/choices` | **«ما قرّرتَه»**: كلُّ اختيارٍ بيد صاحبه بحاله (يعمل · لا يُطبَّق بسببه · مقفل) وأثره وزرّ سحبه عبر المسارات القائمة — وحكمُ الإقرار من `loadVatReturn` نفسها |
| `src/lib/attention-snooze.ts` · `/api/attention-snooze` | **«أجِّله» و«علمت به»**: بندُ الطابور يخرج من العدّ إلى يومه أو حتى يستجدّ فيه شيء؛ يُحفظ معه ما كان فيه بأسمائه (`aboutOf` · `coversNow`، 134). `attentionSplit` في `work.ts` مصدرُ المفتوح والمؤجَّل |
| `src/lib/finance/pnl.ts` · `profit.service.ts` · `/finance` | **قائمةُ الدخل الصادقة** — الموضعُ الواحد لـ«كم ربحتُ؟»: إيرادُ ما دفعه الزبائن، تكلفةُ المبيعات بالجرد (أو المشتريات حين لا عدّ)، المصروفاتُ وإقراراتُ المالك؛ والرقمُ يُسمّى بما يشمله. `/finance/rows` الصفوفُ التي كوّنته، `/finance/report` ورقةُ المحاسب، `/finance/inputs` ما لا يراه الكشف |
| `src/lib/finance/month-course.ts` · `course-words.ts` · `month-course.service.ts` · `/finance/target` · `course-*.tsx` · `what-if.tsx` | **مسارُ الشهر**: نصيبُ كلّ يومٍ من المصاريف، ويومُ التغطية، وأين يستقرّ الشهر بمداه، و«ماذا لو؟» |
| `src/lib/finance/salary-accrual.ts` · `payroll-dues.service.ts` · `profit-after.tsx` | **رواتبُ ما مضى من الشهر في الربح** قبل صرفها، وما بقي منها لـ«النقد القادم»، وبطاقةُ «الربح بعد كل ما عليك» |
| `src/lib/finance/menu.ts` · `price-change.ts` · `menu.service.ts` · `/finance/menu` · `price-trial.tsx` | **القائمة**: ما يبقى من كلّ صنفٍ وحكمُه، وتجربةُ سعرٍ قبل تغييره، وأثرُ ما تغيّر |
| `src/lib/growth/absence.ts` · `absence.service.ts` · `/finance/menu#absent` | **ما غاب عن البيع**: صنفٌ يُباع عادةً ولم يُبع، وكم كان سيُباع، وما ينتهي كلَّ ليلةٍ قبل الإقفال — يُحسب مع مزامنة فودكس ويُحفظ في `daily_checks` |
| `src/lib/finance/hour-worth.ts` · `shift-move.ts` · `hour-worth.service.ts` · `/finance/hours` · `hour-worth-map.tsx` | **الساعات**: ما بقي من كلّ ساعةٍ مقابل أجر من يعمل فيها (`payroll:view`) |
| `src/lib/dividends.ts` · `dividend.service.ts` · `/api/dividend` · `dividend-section.tsx` · `dividend-actions.tsx` | **توزيعُ الأرباح**: يُعلَن ويُربط بحوالته ويُلغى، ولا يُطرح من الربح |
| `src/lib/finance/service-month.ts` · `components/utility-months.tsx` | **فواتيرُ المرافق بشهر استهلاكها**: `suggestServiceMonths` يقترح شهرَ كلّ دفعةٍ من تواريخ الدفع (والمكرَّرةُ للشهر التالي)، و`pendingUtilityAccounts` يسمّي الحسابَ الذي لم تُنسب فاتورتُه إلى الشهر (`UTILITY_PENDING` فـ«الربح قبل مرافق الشهر»)؛ والنسبُ إقرارٌ `SPREAD` من شهرٍ إلى شهر في `/finance/inputs#utilities` |
| `src/lib/finance/stock-balance.ts` · `stock-balance.service.ts` · `/finance/stock` | **المشترى والمباع** بلا اشتراط جرد: اشتُري · بِيع منه · المتوقَّع متبقّياً منذ البداية، والضائعُ حيث عُدّ الرفّ؛ المشترى من فواتيرنا المربوطة أو ممّا أُدخل في فودكس |
| `src/lib/inventory/past-empty.ts` | **يُباع ورفُّه فارغٌ في الحساب** (`findPastEmpty`) وما يُقال عنه؛ القاعدةُ `soldPastEmpty` في `stock-balance.ts`، ويُحفظ مع فحص العدّ (`loadPastEmpty`)، ويُسأل عنه مسؤولُ المشتريات |
| `src/lib/inventory/real-use.ts` · `real-use.service.ts` · `real-use.tsx` | **ما يخرج فعلاً مقابل الوصفة** من الجرود: عادةُ الصرف (`learnUse`)، والجردُ الأخير على ما قبله (`lastCountAgainstUsual`)، وحكمُها (`judgeUse`). يقرؤها «كم يكفي» وقائمةُ الطلب و`/inventory/recipes` وصفحةُ الصنف |
| `src/lib/inventory/pack-change.ts` · `pack-history.service.ts` · `pack-change.tsx` | **عبوةُ المورّد قبل يومٍ بعينه**: `PACK_THEN` تُلحق بكلّ استعلامٍ يقرأ عبوة بند، و`savePackChange` و`undoPackChange` من `/analysis#price-moves` |
| `src/lib/finance/purchase-why.ts` | لماذا ارتفعت مشترياتُ الشهر: المخزَّنُ لأكثر من شهرين، وما ليس بضاعة |
| `src/lib/finance/stock-window.ts` · `stock-flow.ts` · `stock-flow.service.ts` | المعادلةُ من عدٍّ إلى عدّ — لتكلفة المبيعات بالجرد وللفرق المتكرّر في الأصناف |
| `src/lib/finance/shelf.ts` | **كم كان على الرفّ من هذا الصنف في ذلك اليوم**: معدودٌ أو مقدَّرٌ من آخر عدّ أو «لم يصل بعد» أو مجهول — لتكلفة المبيعات و«على الرف الآن» |
| `src/lib/finance/item-kind.ts` · `item-kind.service.ts` · `/api/item-kind` · `item-kind-picker.tsx` | **ما هو صنفُ المورّد إن لم يكن مخزوناً** — فيذهب ثمنُه إلى بابه؛ `suggestItemKind` تلميحٌ لا يُكتب |
| `src/lib/finance/link-evidence.ts` · `stock-link.service.ts` · `/finance/stock/links` | **ربطُ بنود الفواتير بأصناف المخزون** بدليل فودكس (المورّدُ والأيّامُ والمبلغُ نفسُها) — يُقترَح ويُقرّ بضغطة |
| `sales-analysis.service.ts` · `/finance/sales` | **المبيعات**: يوماً وساعةً وصنفاً بهامشه، ما صعد وما هبط، وما خرج من الإيراد — بإيراد قائمة الدخل نفسِه |
| `forecast.service.ts` · `/finance/forecast` · `forecast/` (Python) | **التوقّع**: منعزل، لا يقرؤه مال. المحرّكُ الليليّ يقرأ ويكتب عبر `/api/cron/forecast`، والتنبّؤُ الحيّ في `lib/forecast/nowcast.ts`، والأحداثُ بـ`/api/forecast-event` |
| `finance-position.service.ts` · `/finance/position` | **الوضع الآن**: رصيدُ البنك، المستحقُّ للمورّدين، ضريبةُ الإقرار، النقدُ والصندوق — كلٌّ من مصدره القائم |
| `src/lib/finance/reading.ts` · `finance-reading.service.ts` | **القراءةُ الذكيّة**: حقائقُ مرقَّمة يحسبها الخادم، ويُتحقَّق أنّ كلَّ رقمٍ ذكره النموذج منها؛ تُحفَظ بمدخلاتها (`npm run finance:reading-eval`) |
| `src/lib/payroll/calc.ts` · `attendance.ts` · `saudi-rules.ts` · `deductions.ts` · `payroll.service.ts` · `/payroll` · `/a/[token]` | **الموظّفون**: الراتبُ بشهره، المسيّرُ محسوباً (`payslip`)، حاسبةُ التأخير وجزاءاتُ لائحة تنظيم العمل بحدود نظام العمل (`saudi-rules.ts`)، توزيعُ الحوالة بغرضها وأثرُه في قائمة الدخل (`payrollReclass`)، الحضورُ برابطٍ وموقعٍ وشبكة، قسيمةُ الراتب، ملفُّ CSV (`/api/payroll/export`) |
| `src/lib/payroll/day-reading.ts` · `settlement.ts` · `attendance-day.service.ts` · `/api/team/said-time` | **يومُ الحضور وتصفيةُ من ترك**: `readDay` القاعدةُ الواحدة من التسجيلات إلى التأخير والانصراف المبكّر وما نقص، `settleDay` يكتبها ويحترم كلمةَ المالك، `writeSaid` ما نسيه الموظّف فقاله، و`settlementAmount` رصيدُ الإجازة ومكافأةُ النهاية |
| `src/lib/payroll/payday-match.ts` | حوالةٌ لحساب المالك تساوي ما بقي لموظّفين بعينهم وحدهم — اقتراحٌ يُوزَّع بضغطة (`/payroll#payday`) |
| `src/lib/finance/stock-gaps.ts` · `finance-attention.service.ts` | بنودُ المالية في «يحتاج قرارك»: إيجارٌ لم يُوزَّع، ربطٌ جاهز، صندوقٌ فرقُه ظاهر، مزامنةٌ وقفت، صنفٌ تكرّر فرقُه |
| `src/lib/foodics/stock.ts` | شاهدُ المخزون من فودكس: عدُّ الرفّ، وصرفُ الأصناف مجموعاً يوماً بصنف (`foodics:sync -- --moves`) |
| `src/lib/sales/witness.ts` · `sales-witness.service.ts` | ملفُّ فودكس **شاهداً** على ضريبة مبيعات الإقرار والنقد المكتوب بيد — يُعرض الفرقُ والتغطية ولا يدخل الحساب |
| `src/lib/foodics/client.ts` · `types.ts` · `money.ts` | عميلُ واجهة فودكس (`GET` وحده، صفحاتٌ وإعادةٌ عند ٤٢٩) ومخطّطاتٌ تُسقِط ما لم يُسمَّ، والريالُ بكسوره إلى هللات بلا عائمة |
| `src/lib/foodics/orders.ts` | الطلبُ من الواجهة ← `ParsedSalesFile` بمفاتيح ملفّ الإكسل نفسِها، ومرآةُ رأسه ودفعاته |
| `src/lib/foodics/takings.ts` · `foodics-takings.service.ts` | بطاقاتُ فودكس أمام دفعات البنك (موضعُ الإقفال يُبحَث عنه)، والنقدُ والآجلُ شهراً بشهر — `/money/foodics` |
| `src/lib/foodics/purchase-compare.ts` · `foodics-compare.service.ts` | مشترياتُ فودكس أمام فواتيرنا واقتراحُ ربط المورّد من الفواتير المطابِقة — `/purchases/foodics` · `/api/foodics-link` |
| `src/lib/missing-invoices.ts` · `missing-invoices.service.ts` | فواتيرُ يُحتمل غيابُها: شهودُ كلّ مورّد (سطرُ كشفه · حركةُ فودكس · دفعةٌ بلا فاتورة) مدموجاً ما اتّفق منها، ومن لا شاهدَ عليه، والفجوةُ بين كشفين، وقرينةُ المخزون — `/purchases/missing` (قراءةٌ وحدها) |
| `src/lib/statement-payments.ts` · `statement-payments.service.ts` | دائنُ آخر كشفٍ لكلّ مورّد مقابلَ دفعاتنا وإشعاراتنا — المقسومُ والمجموع، وما لم يقيّده المورّد — صفحةُ المورّد وبندُ `statement-payment-missing` |
| `server-errors.service.ts` | أعطابُ الخادم في القاعدة (107) من `onRequestError` و`failWith` — «الإعدادات ← أعطال الخادم» |
| `foodics-sync.service.ts` · `scripts/foodics-sync.ts` | المزامنة: المرآةُ + مجالُ المبيعات عبر `importParsedSales` — `/api/foodics-sync` · `npm run foodics:sync` |
| `src/lib/foodics/catalog.ts` | كتالوجُ فودكس من الواجهة ← `ParsedCatalog` — «اقرأ من فودكس» في `/inventory/import` |
| `foodics-attention.service.ts` | فروقُ فودكس (دفعةٌ · فاتورةٌ بمبلغين · شراءٌ بلا فاتورة) بنوداً في «يحتاج قرارك» |
| `src/lib/sales/weekday-habit.ts` · `/inventory/habit` | **عادةُ البيع**: وسيطُ ما بيع لكلّ صنفٍ في كلّ يوم أسبوع عبر ٨ أسابيع — يُحجب دون ٦ صالحة، ولا يُمدّ خطٌّ إلى المستقبل |
| `src/lib/cash-runway.ts` · `src/lib/supplier-leverage.ts` · `src/lib/vat-compare.ts` · `src/lib/inventory/waste-board.ts` · `src/lib/extraction/qr-coverage.ts` | أسطرٌ على شاشاتٍ قائمة: أيّامُ النقد الباقية (`/cash`) · أيّامُ السداد وتركّزُ المورّدين (`/suppliers`) · الأرباعُ المقدَّمة جنباً إلى جنب (`/close/vat`) · كلفةُ الهدر بأسبابه (سجلّ الجرد) · رمزُ QR في فواتير المورّد (ملفُّه) — كلٌّ يُحجب أو يقول «غير معروف» حين ينقص أساسُه |
| `src/services/customer-order.ts` · `figures-agree.service.ts` | ما الذي يُعدّ طلباً، ومقابلةُ الرقم الواحد في كلّ شاشةٍ تعرضه (`ops:gate`) |
| `src/lib/growth/` · `growth.service.ts` · `experiment.service.ts` · `/finance/growth` | **النموّ**: آخرُ أربعة أسابيع مقابل ما قبلها (`cube.ts` خاناتُ وقتٍ × يوم، `trend.ts` السبب، `wait.ts` أبطؤوا حيث نقصت؟)، وأثرُ التجربة بفرقها عن باقي المقهى (`experiment.ts`) |
| `src/lib/market/` · `market.service.ts` · جدول `market_weeks` | **أنت والسوق**: تقريرُ نقاط البيع الأسبوعيّ من البنك المركزيّ (`pos-report.ts` يقرؤه، `compare.ts` يقابله، `words.ts` يقوله)، تقرؤه المهمّةُ الصباحيّة |
| `src/lib/sales/item-question.ts` · `sales-question.service.ts` | سؤالُ المستشار عن صنفٍ أو ساعةٍ أو يوم: يفهم الاسمَ بخطأ حرف، ويقول «يحتمل أكثر من صنف» ولا يخمّن |
| `src/services/non-stock.service.ts` · `equipment-question.tsx` | مشترياتٌ لا صنفَ مخزونٍ فيها: سطرُها في الربح، وسؤالُها «ما نوعها؟»؛ وشرطُ «فاتورة بضاعة» الواحد (`IS_GOODS`) |
| `src/lib/finance/invoice-kind.ts` · `invoice-kind-choice.tsx` | نوعُ الفاتورة: بضاعة · تجهيز · تسويق · ديكور وصيانة · خدمة · مصروف آخر — والكتابةُ `setInvoiceKind` عبر `/api/invoice-kind` |
| `src/lib/until-commit.ts` | قراءةٌ ثقيلة تبقى ما بقيت لقطةُ القاعدة — للاتّصال الافتراضيّ وحده |
| `src/lib/bank/ledger-note.ts` | غرضُ الحوالة المقروء من نصّ الكشف، و`null` لما لا يُعرف شكلُه |
| `src/components/shelf-now.tsx` · `registered-recurring.tsx` | «على الرف الآن» في المخزون · «ما سجّلته بيدك» في الخصومات المتكررة |
| `src/components/post-action.tsx` | زرُّ قرارٍ صغير بلا مال: يرسل جسماً ثابتاً، يُعلن ما وقع، ويحمل «تراجع» — لإغلاق تنبيهٍ أو سحب اختيار |


## مبنيٌّ ولا يصل إليه أحد

هذه ليست «لم تُبنَ»؛ هي بُنيت واختُبرت ووُثّقت، ثمّ لم تُوصَل بشاشة.
والفرق مهمّ: ما لم يُبنَ يُعرَف أنّه ناقص، وما بُني ولم يُوصَل **يُظنّ
عاملاً** — في الوثيقة وفي الذهن — فيُبنى عليه.

| الوحدة | ماذا يضيع بغيابها |
|---|---|
| `src/lib/credit-notes.ts` | موصولةٌ نصفَ وصل: `supplier-account.ts` تستدعيها ولا يُمرَّر لها إشعارٌ واحد — لا إشعارات في البيانات اليوم |
| `src/lib/extraction/benchmark.ts` | لا يُقاس أيّ نموذجٍ أدقّ |
| `branches` | مخطَّطٌ بلا شيفرة: `branchId` لا يرد في استعلامٍ واحد. (أمّا `bank_accounts` فممتلئٌ في كلّ حركة، و`reconciliation_periods` يكتبه الاستيراد ونموذج الإقفال.) |

وما كان ميّتاً بلا شاشةٍ ولا مستدعٍ **حُذف بدل أن يُسرَد** (مراجعة سبتمبر): `insights.ts` و`bank/parsers/types.ts` و`matchBankTransactions` ونصُّ تجربته، و`/api/supplier-alias`.

**قبل أن تُضيف وحدةً جديدة: أوصِل واحدةً من هذه.**
