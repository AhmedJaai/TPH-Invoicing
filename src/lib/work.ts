/**
 * العمل الباقي — تعريفٌ واحد، ومصدرٌ واحد، وعددٌ واحد.
 *
 * كان لسؤال «كم بقي عليّ؟» ثلاثةُ أجوبة في ثلاث شاشات: عدّادُ القشرة
 * يقول **صفراً**، والرئيسية تقول **تسعة**،
 * و«المستندات» تقول **خمسة عشر**. والثلاثة صحيحةٌ كلٌّ في بابه — لكنّ
 * صاحب المقهى لا يقرؤها أبواباً، يقرؤها جواباً واحداً يتناقض.
 *
 * وأخطرُها الصفر: العدّاد الوحيد الدائم في الشاشة كان يقول «لا شيء
 * ينتظرك» بينما تسعةُ بنودٍ حقيقيّة تنتظر، منها مالٌ خرج مرّتين.
 * **والصفرُ يُقرأ جواباً.**
 *
 * فصار العدد الظاهر في الشريط الجانبيّ هو عددَ بنود `/attention` نفسِها
 * — ما تفتحه الصفحة هو ما يقوله العدّاد، حرفاً بحرف. وشرطُ
 * `pendingDecision()` يبقى على حاله **مدخلاً** لبندٍ واحد من سبعةَ
 * عشر (حركاتٌ لم تُصنَّف)، لا عنواناً فوق التطبيق كلّه. وعدّادُه
 * المنفصل حُذف: صادرٌ لا يستدعيه شيء يُظنّ عاملاً فيُبنى عليه.
 *
 * و`cache()` من React تجعل الحقائق تُجلَب مرّةً في الطلب الواحد: تقرؤها
 * القشرةُ لعدّادها، وتقرؤها الرئيسيةُ وصفحةُ «يحتاج قرارك» لمحتواهما،
 * فلا تُستعلَم القاعدةُ ثلاثاً عن الشيء نفسه.
 */
import { loadBackupVerdict } from "@/services/backup-status.service";
import { loadSilentPush } from "@/services/push.service";
import { loadCronRuns } from "@/services/job-state.service";
import { downJobs } from "./cron";
import { pushFailureText } from "@/lib/push/web-push";
import { loadBeyondUsual, loadCountJumps, loadPastEmpty, loadStaleCostFindings, loadUnitCostFindings } from "@/services/daily-checks.service";
import { lateWeeklyCount } from "@/lib/inventory/count-due";
import { lowSalesDay } from "@/lib/pulse";
import { loadPulseOnce } from "@/services/pulse.service";
import { loadGrowthAttention } from "@/services/growth.service";
import { loadMarketOnce } from "@/services/market.service";
import { loadEquipmentQuestions } from "@/services/non-stock.service";
import { cache } from "react";
import { databaseSnapshot } from "./until-commit";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { buildAttention, type AboutEntry, type AttentionItem } from "./attention";
import { gatherAttentionFacts } from "./attention-facts";
import { partitionSnoozed, type SnoozedItem } from "./attention-snooze";
import { buildPurchaseAlerts, overdueAlerts, routePurchaseAlerts, type PurchaseDesk } from "./purchase-alerts";
import { hasPurchaseReceiver, loadInvoicesWithoutFile, loadPurchaseAlertStates, loadSettledPaperKeys } from "@/services/purchase-desk.service";
import { snapshotMemo } from "./snapshot-memo";
import { foodicsCostKey, itemAbsentKey, pastEmptyKey, proformaKey, silencedKeys } from "./signal-decisions";
import { addDays, formatDay, formatMoment, todayInRiyadh } from "./riyadh-time";
import { areaCounts, tabCounts } from "./nav";
import { can, type Capability, type Role } from "./permissions";
import { loadOpenIbanWatch } from "@/services/iban-guard.service";
import { groupIban } from "./bank/iban-guard";
import { loadMissingSettlementFacts } from "@/services/pos-watch.service";
import { loadRecurringAnomalies } from "@/services/recurring-watch.service";
import { loadDueObligations } from "@/services/obligation.service";
import { loadDueTasks } from "@/services/task.service";
import { loadFoodicsAttentionFacts } from "@/services/foodics-attention.service";
import { loadBudgetFindings } from "@/services/budget.service";
import { loadFinanceAttentionFacts } from "@/services/finance-attention.service";
import { loadOrphanProformas } from "@/services/proforma-watch.service";
import { loadRepeatDeliveries } from "@/services/repeat-delivery.service";
import { loadDuplicateHandPayments } from "@/services/hand-duplicate.service";
import { loadMonthWarning } from "@/services/month-course.service";
import { loadDividends } from "@/services/dividend.service";
import { sentButMissing } from "./dividends";
import { loadPayrollAttentionFacts } from "@/services/payroll.service";
import { OBLIGATION_KIND_LABEL } from "./obligations";
import { loadSealDrift } from "@/services/month-seal.service";
import { loadLowAiBalance } from "@/services/daily-checks.service";
import { loadAbsences } from "@/services/absence.service";
import { loadSilenced } from "@/services/signals.service";
import { formatAiBalance } from "./ai/balance";
import { readableQuantity } from "./finance/quantity";
import { isStoredUnit } from "./unit-conversion";

/** كلُّ البنود كما يبنيها `buildAttention` — قبل أن يُفرز المؤجَّل — وما خرج منها إلى مسؤول المشتريات. */
const builtAttention = cache(async (): Promise<{ items: AttentionItem[]; desk: PurchaseDesk | null }> => {
  /* حارسُ الآيبان وقائعُه مستقلّة — تُطلَب مع البقيّة لا بعدها */
  /* تُبدأ الآن وتُنتظر مع البقيّة — لا رحلةٌ بعد رحلة */
  const watchPromise = loadOpenIbanWatch();
  const [facts, iban, missingSettlements, recurringAnomalies, dueDocs, foodics, proformas, finance, repeats, handDups, payroll, drift, aiLow, dueTasks, backup, unitCosts, budgets, countRows, pulse, growth, market, equipmentQuestions, countJumps, beyond, silent, cronRuns, staleCosts, hasReceiver, alertStates, noFile, settledPaper, monthWarning, dividends, itemsAbsent, pastEmpty] = await Promise.all([
    gatherAttentionFacts(), watchPromise.then((w) => w.alerts), loadMissingSettlementFacts(), loadRecurringAnomalies(), loadDueObligations(),
    loadFoodicsAttentionFacts(), loadOrphanProformas(), loadFinanceAttentionFacts(), loadRepeatDeliveries(), loadDuplicateHandPayments(),
    loadPayrollAttentionFacts(todayInRiyadh()),
    /* فحوصُ الصباح تُقرأ ولا تُعاد: آخرُ ما وجده `/api/cron/daily` */
    loadSealDrift(), loadLowAiBalance(),
    loadDueTasks(),
    /* حالُ النسخة الاحتياطيّة — صفٌّ واحد؛ وتعذّرُ قراءته «غير معروف» لا عطلُ الصفحة */
    loadBackupVerdict().catch(() => ({ state: "UNKNOWN" as const })),
    /* فحصُ الصباح لأسعار الوحدات — صفٌّ واحد يُقرأ (108) */
    loadUnitCostFindings().catch(() => null),
    /* تجاوزُ الميزانية — محفوظٌ من فحص الصباح وآخر حفظ (111) */
    loadBudgetFindings().catch(() => []),
    /* جردُ الأسبوع الماضي: آخرُ الجرود تكفي لحكم «متأخّر» */
    db.execute<{ status: string; period_start: string; period_end: string }>(sql`
      select status::text as status, period_start, period_end from inventory_counts order by period_end desc limit 12
    `).then((r) => r.rows).catch(() => []),
    /* أمسُ مقابلَ معتاده — النبضُ نفسُه الذي على الرئيسيّة */
    loadPulseOnce().catch(() => null),
    /* أربعةُ أسابيع بأربعة، والتجاربُ التي ظهرت نتائجُها — تعذّرُها لا يُسقط الطابور */
    loadGrowthAttention().catch(() => null),
    /* والسوقُ معها: صفوفٌ قليلة، وتعذّرُها لا يُسقط شيئاً */
    loadMarketOnce().catch(() => null),
    /* ثلاجةٌ ولوحةٌ في تكلفة المبيعات — يُسأل عنها مرّةً */
    loadEquipmentQuestions(),
    /* عدٌّ قفز عن دفتر صنفه — آخرُ ما وجدته المزامنةُ أو الصباح (128) */
    loadCountJumps().catch(() => []),
    /* وما خرج زيادةً على المعتاد — من الصفّ نفسه */
    loadBeyondUsual().catch(() => []),
    /* إشعارُ الصباح: أيصل فعلاً؟ */
    loadSilentPush().catch(() => null),
    /* العملُ المجدول: أيجري في مواعيده؟ */
    loadCronRuns(["drive", "daily"]).catch(() => ({})),
    /* تكلفةٌ في فودكس قدُمت — من صفّ فحص الصباح نفسِه، وما أُسكت يخرج */
    loadStaleCosts().catch(() => []),
    /* تنبيهاتُ المشتريات: أيوجد من يستلمها، وماذا أجاب (131) */
    hasPurchaseReceiver(), loadPurchaseAlertStates(), loadInvoicesWithoutFile(), loadSettledPaperKeys(),
    /* أين يستقرّ الشهر، وحوالةٌ تشبه ما بقي من توزيع الأرباح — صفٌّ محفوظ واستعلامان */
    loadMonthWarning().catch(() => null), loadDividends().catch(() => null),
    /* ما غاب عن البيع — آخرُ ما وجدته المزامنة (139) */
    loadItemsAbsent().catch(() => []),
    /* تُباع ورفُّها فارغٌ في الحساب — من صفّ فحص العدّ نفسِه */
    loadPastEmptyOpen().catch(() => []),
  ]);
  const { first } = await watchPromise;
  const misreadIds = new Set((facts.itemMisreads ?? []).map((m) => m.supplierProductId));
  /*
    مستلمٌ للفواتير في الفريق؟ فتنبيهاتُ المشتريات عنده لا هنا: تخرج وقائعُها من البنود كلِّها، ولا يعود إلى
    صاحب المقهى إلّا ما أعاده بسببه أو أهمله أسبوعاً. وبلا مستلمٍ لا يتغيّر شيء.
  */
  const today = todayInRiyadh();
  const orphanProformas = proformas.filter((p) => !settledPaper.has(proformaKey(p.documentId)));
  const desk = hasReceiver ? routePurchaseAlerts(buildPurchaseAlerts({
    priceMoves: facts.priceMoves ?? [],
    foodicsDiffers: foodics.purchaseDiffers,
    foodicsOnly: foodics.purchaseMissing,
    /* فودكس لم يُقرأ منذ يوم؟ «ليست فيه» لا تُعرف — فلا تُقال */
    notInFoodics: finance.foodicsStaleHours === null ? foodics.notInFoodics : [],
    staleCosts,
    pastEmpty,
    statementMissing: (facts.statementMissing ?? []).flatMap((m) => (m.key ? [{ ...m, key: m.key }] : [])),
    noFile,
    proformas: orphanProformas,
    settledPaper,
  }, today), alertStates, today) : null;
  const items = buildAttention({
    ...facts,
    ...(desk ? {
      priceRises: [], priceRiseAnnualMinor: 0, statementMissing: [],
      purchaseWithOwner: { returned: desk.returned.length, overdue: overdueAlerts(desk, today).length, ids: [...desk.returned, ...overdueAlerts(desk, today)].map((a) => a.id) },
    } : {}),
    missingSettlements,
    orphanProformas: desk ? [] : orphanProformas,
    repeatDeliveries: repeats.map((r) => ({
      supplierName: r.supplierName, firstNumber: r.first.number, secondNumber: r.second.number, gapDays: r.gapDays,
      atStakeMinor: r.atStakeMinor, bothPaid: r.bothPaid, foodicsReceipts: r.foodicsReceipts,
    })),
    duplicateHandPayments: groupBySupplier(handDups),
    foodicsCardGaps: foodics.cardGaps,
    foodicsPurchaseDiffers: desk ? [] : foodics.purchaseDiffers,
    foodicsPurchaseMissing: desk ? [] : foodics.purchaseMissing,
    financeRentLumps: finance.rentLumps,
    financeLastMonthMissing: finance.lastMonthMissing,
    payroll,
    stockLinksReady: finance.readyLinks,
    recipeBatch: finance.recipeBatch,
    /*
      صيغةٌ اقتُرح أصلُها في «قُرئت أسماؤها بصيغة أخرى» تُحسم هناك بضغطة «هو نفسه» فترث قرارَه — لا تُعدّ
      مرّةً ثانية هنا «لم يدخل الجرد» فيُطلب ربطُها من جديد (زاكوباك ٣٩٣٩: «اتو كات» قيل إنّه ليس مخزوناً).
    */
    stockLinksNew: finance.newUnlinked.filter((n) => !misreadIds.has(n.supplierProductId)).map((n) => ({ supplierName: n.supplierName, displayName: n.displayName, firstDay: n.firstDay, invoiceNumber: n.invoiceNumber, valueMinor: n.valueMinor })),
    foodicsTillGaps: finance.tillGaps,
    foodicsStaleHours: finance.foodicsStaleHours,
    foodicsStaleSince: finance.foodicsLastSync,
    stockRecurringGaps: finance.recurring.map((g) => ({ productId: g.productId, name: g.name, kind: g.kind, months: g.months.length, totalMinor: g.totalMinor, byWitness: g.byWitness })),
    recurringAnomalies,
    expiringObligations: dueDocs.map((o) => ({ title: o.title, kindLabel: OBLIGATION_KIND_LABEL[o.kind], expiresOn: o.expiresOn, daysLeft: o.daysLeft })),
    dueTasks: dueTasks.flatMap((t) => (t.level === "OVERDUE" || t.level === "TODAY" || t.level === "REMINDER" ? [{ title: t.title, level: t.level, dueOn: t.dueOn, high: t.priority === "HIGH" }] : [])),
    ibanAlerts: iban.map((a) => ({
      label: a.supplierName.slice(0, 45),
      sub: `إلى ${groupIban(a.seenIban)}، والمعروف ${a.knownIbans.map(groupIban).join(" أو ")}`,
      amountMinor: a.totalMinor,
      href: `/suppliers/${a.supplierSlug}`,
    })),
    ibanAlertMinor: iban.reduce((s, a) => s + a.totalMinor, 0),
    firstTransfers: first.map((f) => ({
      label: (f.payee ?? "مستفيد غير معروف").slice(0, 45),
      sub: `إلى ${groupIban(f.iban)}`,
      amountMinor: f.totalMinor,
    })),
    firstTransferMinor: first.reduce((s, f) => s + f.totalMinor, 0),
    sealDrift: drift ? { checkedAt: formatMoment(drift.checkedAt), findings: drift.findings } : null,
    aiBalanceLow: aiLow ? {
      display: formatAiBalance({ known: true, cents: aiLow.cents, currency: aiLow.currency, available: aiLow.available }),
      available: aiLow.available,
      checkedAt: formatMoment(aiLow.checkedAt),
      cents: aiLow.cents,
    } : null,
    unitCostSuspects: unitCosts ? unitCosts.findings.map((f) => ({ name: f.name, ratio: f.invoiceRate / f.catalogRate })) : [],
    foodicsCostStale: desk ? [] : staleCosts,
    pastEmpty: desk ? [] : pastEmpty,
    countJumps: countJumps.flatMap((j) => (isStoredUnit(j.baseUnit) ? [{
      productId: j.productId, name: j.name, day: j.day, lastDay: j.lastDay,
      counted: readableQuantity(j.countedMilli, j.baseUnit), last: readableQuantity(j.lastMilli, j.baseUnit),
    }] : [])),
    beyondUsual: beyond.flatMap((b) => (isStoredUnit(b.baseUnit) ? [{
      productId: b.productId, name: b.name, from: b.from, to: b.to, counts: b.counts, minor: b.beyondMinor,
      left: readableQuantity(b.leftMilli, b.baseUnit), usual: readableQuantity(b.usualMilli, b.baseUnit), beyond: readableQuantity(b.beyondMilli, b.baseUnit),
    }] : [])),
    lowSalesDay: lowSalesDay(pulse),
    salesSlide: growth?.slide ?? null,
    itemsAbsent,
    market: market?.compare ?? null,
    monthWarning,
    dividendMissing: dividends ? sentButMissing(dividends, facts.bankLastDay ?? null).flatMap((d) => (d.sentOn ? [{ sentOn: d.sentOn, leftMinor: d.leftMinor }] : [])) : [],
    dividendSuspects: (dividends?.suspects ?? []).map((t) => ({ day: t.day, amountMinor: t.amountMinor })),
    experimentsReady: growth?.ready ?? [],
    equipmentQuestions,
    lateCount: lateWeeklyCount(todayInRiyadh(), countRows.map((c) => ({ status: c.status, periodStart: String(c.period_start), periodEnd: String(c.period_end) })), addDays),
    budgetOver: budgets.map((b) => ({ label: b.label, budgetMinor: b.budgetMinor, actualMinor: b.actualMinor })),
    backupStale: backup.state === "CORE_STALE" || backup.state === "MIRROR_STALE" ? {
      core: backup.state === "CORE_STALE",
      lastCore: backup.hb.lastCoreSuccess ? formatMoment(new Date(backup.hb.lastCoreSuccess)) : null,
      lastFull: backup.hb.lastFullSuccess ? formatMoment(new Date(backup.hb.lastFullSuccess)) : null,
      reportedAt: formatMoment(new Date(backup.hb.at)),
      failed: backup.hb.failed,
    } : null,
    jobsDown: downJobs(cronRuns).flatMap((d) => d.job === "drive" || d.job === "daily" ? [{ job: d.job, why: d.why, at: formatMoment(d.at), result: d.result, month: todayInRiyadh(d.at).slice(0, 7) }] : []),
    silentPush: silent && {
      failures: silent.failures,
      lastSentAt: silent.lastSentAt ? formatDay(silent.lastSentAt) : null,
      why: pushFailureText(silent.lastError),
    },
  });
  return { items, desk };
});

async function loadPastEmptyOpen() {
  const now = (await loadPastEmpty()).map((x) => ({ ...x, key: pastEmptyKey(x.productId, x.countDay) }));
  if (now.length === 0) return [];
  const silenced = await loadSilenced("past-empty");
  return now.filter((x) => !silenced.has(x.key));
}

async function loadItemsAbsent() {
  const now = (await loadAbsences())?.now ?? [];
  if (now.length === 0) return [];
  const silenced = await loadSilenced("item-absent");
  return now.map((a) => ({ key: itemAbsentKey(a.name, a.lastDay), name: a.name, lastDay: a.lastDay, missedMilli: a.missedMilli })).filter((a) => !silenced.has(a.key));
}

async function loadStaleCosts() {
  const found = (await loadStaleCostFindings()).map((c) => ({ ...c, key: foodicsCostKey(c.productId, c.foodicsMinor, c.invoiceMinor) }));
  if (found.length === 0) return [];
  const rows = await db.execute<{ key: string; decision: string }>(sql`select key, decision from alert_resolutions where key like 'foodics-cost:%'`);
  const silenced = silencedKeys(rows.rows, todayInRiyadh());
  return found.filter((c) => !silenced.has(c.key));
}

/** سطرٌ لكلّ مورّد — المبلغُ ما يظهر «رصيداً لك» من دفعاته المكرّرة. */
function groupBySupplier(list: readonly { supplierId: string; supplierName: string; supplierSlug: string; creditMinor: number }[]) {
  const by = new Map<string, { supplierName: string; supplierSlug: string; creditMinor: number; count: number }>();
  for (const d of list) {
    const g = by.get(d.supplierId) ?? { supplierName: d.supplierName, supplierSlug: d.supplierSlug, creditMinor: 0, count: 0 };
    g.creditMinor += d.creditMinor;
    g.count += 1;
    by.set(d.supplierId, g);
  }
  return [...by.values()].sort((a, b) => b.creditMinor - a.creditMinor);
}

/**
 * المفتوحُ والمؤجَّل («أجِّله إلى…»، `attention-snooze.ts`). المؤجَّلُ يخرج من العدّ
 * ولا يُخفى: تعرضه `/attention` في سطرٍ يُفتح، ويعود في يومه أو إن استجدّ فيه شيء.
 */
async function computeSplit(): Promise<{ active: AttentionItem[]; snoozed: SnoozedItem[]; desk: PurchaseDesk | null }> {
  const [{ items, desk }, rows] = await Promise.all([
    builtAttention(),
    db.execute<{ key: string; decision: string; note: string | null; about: AboutEntry[] | null; at: string }>(sql`
      select key, decision, note, about, at from alert_resolutions where key like 'attn:%'
    `),
  ]);
  return { ...partitionSnoozed(items, rows.rows, todayInRiyadh()), desk };
}

/*
  بين الطلبات: البنودُ نفسُها ما دامت القاعدةُ لم تُختم فيها كتابة (`snapshot-memo.ts`) — فالتنقّلُ
  بين الصفحات لا يعيد مئةً وأربعين استعلاماً لجوابٍ لم يتغيّر. وأيُّ كتابةٍ تُختم تُبطله، والدقائقُ الخمس
  حدُّ ما يتغيّر بالوقت وحده (نوافذُ `now()` و«منذ كم ساعة» — كلُّها بالساعات والأيّام).
*/
const splitUntilCommit = snapshotMemo(computeSplit, {
  readSnapshot: databaseSnapshot,
  dayKey: () => todayInRiyadh(),
  maxAgeMs: 300_000,
});

export const attentionSplit = cache(splitUntilCommit);

/**
 * بندٌ يحتاج صلاحيةً (الرواتب للمالك وحده) لا يُعرض لمن لا يملكها — رابطٌ يفتح «لا صلاحية»
 * طريقٌ مسدود. والدورُ نفسُه يمرّ بالعدّاد والصفحة، فيبقى العددُ عددَ ما يُفتح.
 */
const visibleTo = (role: Role | undefined) => (i: { needs?: Capability }) => !i.needs || !role || can(role, i.needs);

export const attentionItems = cache(async (role?: Role): Promise<AttentionItem[]> => (await attentionSplit()).active.filter(visibleTo(role)));

/** ما أُجِّل من البنود — بيوم عودته وسببه. */
export const snoozedAttention = cache(async (role?: Role): Promise<SnoozedItem[]> => (await attentionSplit()).snoozed.filter((s) => visibleTo(role)(s.item)));

/** ما عند مسؤول المشتريات من التنبيهات — `null` لا مستلمَ لها فهي بنودٌ هنا كما كانت. */
export const purchaseDesk = cache(async (): Promise<PurchaseDesk | null> => (await attentionSplit()).desk);

/** عددُ ما ينتظر قراراً — وهو عددُ بنود `/attention` نفسه. */
export const workCount = cache(async (role?: Role): Promise<number> => (await attentionItems(role)).length);

/** أين تقع البنودُ المفتوحة — نقطةٌ بجانب المساحة في الشريط (`areaCounts`). */
export const workByArea = cache(async (role?: Role): Promise<Record<string, number>> =>
  areaCounts((await attentionItems(role)).map((i) => i.href)));

/** وكم منها في كلّ لسانٍ داخل المساحة — عددٌ بجانب اسم اللسان (`tabCounts`). */
export const workByTab = cache(async (role?: Role): Promise<Record<string, number>> =>
  tabCounts((await attentionItems(role)).map((i) => i.href)));

/** مستنداتٌ لم يُبَتّ فيها — العدد الذي تفتحه «المستندات». */
export const inboxCount = cache(async (): Promise<number> => {
  const [row] = (
    await db.execute<{ n: number }>(sql`
      select count(*)::int as n from documents where status in ('PENDING','NEEDS_REVIEW')
    `)
  ).rows;
  return Number(row?.n ?? 0);
});
