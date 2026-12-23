/**
 * التشغيلُ المجدول — بابُ `/api/cron/*` وأعمالُه، بالخدمات والعقود القائمة نفسها.
 *
 * **الحارس** (`cronGuard`): سرُّ `CRON_SECRET` في `Authorization: Bearer` وحده — لا جلسةَ ولا
 * كعكة، ولا يمرّ بـ`guard()` (لا جلسةَ له). وبعده فاعلٌ آليّ مسمّى: **المالكُ الواحد**
 * (دورُه OWNER ونشط) — تفويضُ درايفه هو الوحيد المحفوظ، وصلاحيّاتُه تُسأل بـ`can()` كما
 * يسألها الحارس. ومعرّفُه يُكتب فاعلاً (المفتاحُ الأجنبيّ إلى `users`)، وكلُّ قيدٍ في سجلّ
 * التدقيق يُوسَم `"المنفّذ": "system:cron"` (`lib/actor-context.ts`). لا مالكَ أو أكثرُ من
 * واحد: يُرفض بسببٍ مسجَّل، ولا يُخمَّن.
 *
 * **الأعمال**: تنادي ما تناديه الشاشة — `runLeasedFoodicsSync`، و`runDriveSync`،
 * و`runBacklogSweep` — فإن تداخل تشغيلان ردّ العقدُ القائمُ الثاني `busy` فلا يعمل.
 * والأثرُ صفٌّ في `job_state` (`cron:<job>`) تقرؤه حالُ الدرايف وفودكس، وتتنحّى به القشرة.
 */
import { DEVICE, FILE, WEEK, countNoun, countNounGen } from "@/lib/arabic";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { can, type Capability, type Role } from "@/lib/permissions";
import { logEvent } from "@/lib/log";
import { CRON_ACTOR_LABEL, runAsSystem } from "@/lib/actor-context";
import { withDeadline } from "@/lib/ai/deadline";
import { BACKUP_HEADER, BACKUP_QUIET_MS, checkCronAuth, ranRecently, type CronJob } from "@/lib/cron";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { formatRiyalsDisplay } from "@/lib/money";
import { foodicsConfigured } from "@/lib/foodics/client";
import { isDue, loadCronRun, markRan, recordCronRun } from "./job-state.service";
import type { SyncResult } from "./foodics-sync.service";
import type { DriveSyncBody } from "./drive-sync.service";
import type { SweepOutcome } from "./backlog-sweep.service";
import type { DayFigures } from "./daily-figures.service";
import type { SealCheckSummary } from "./month-seal.service";
import type { MorningPushResult } from "./push.service";
import { balanceIsLow, formatAiBalance, type AiBalance } from "@/lib/ai/balance";

/**
 * إيقاعُ القشرة — مزامنةُ فودكس والدرايف من الصفحة المفتوحة كلَّ ثلاث ساعات
 * (`SYNC_EVERY_MS` في `auto-process.tsx`). تشغيلٌ مجدولٌ نجح داخلها يُغني عنها.
 */
export const BROWSER_SYNC_EVERY_MS = 3 * 60 * 60_000;
/**
 * وفودكسُ أقصر: «مبيعات اليوم حتى الآن» على الرئيسيّة تعيش عليه، والجدولُ كلَّ ساعة.
 * والمزامنةُ تقرأ ما تغيّر وحده، فكلفتُها ثوانٍ.
 */
export const BROWSER_FOODICS_EVERY_MS = 40 * 60_000;

/* ─────────────────────────── الحارس ─────────────────────────── */

export interface SystemActor {
  /** معرّفُ المالك — يُكتب فاعلاً، وبتفويض درايفه يُقرأ. */
  id: string;
  role: Role;
  label: typeof CRON_ACTOR_LABEL;
}

/** رفضٌ يُقال بسببه ويُسجَّل — لا ٥٠٠ صامتة. */
export class CronRefusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "CronRefusal";
  }
}

type OwnerRow = { id: string; role: Role };

async function activeOwners(): Promise<OwnerRow[]> {
  return db.select({ id: users.id, role: users.role }).from(users)
    .where(and(eq(users.role, "OWNER"), eq(users.isActive, true))).limit(2);
}

/** المالكُ الواحد النشط — غيرُه لا يُختار: من لا يُعرف تفويضُه لا يُستعار. */
export async function resolveSystemActor(load: () => Promise<OwnerRow[]> = activeOwners): Promise<SystemActor> {
  const owners = await load();
  if (owners.length !== 1) {
    throw new CronRefusal(503, owners.length === 0
      ? "لا يوجد مالك نشط يعمل التشغيل المجدول باسمه وتفويضه"
      : "يوجد أكثر من مالك نشط، فلا يُعرف تفويضُ من يُستعمل");
  }
  return { id: owners[0].id, role: owners[0].role, label: CRON_ACTOR_LABEL };
}

export interface CronGuardDeps {
  secret?: string | undefined;
  loadOwners?: () => Promise<OwnerRow[]>;
}

/** يتحقّق من السرّ ثمّ من الفاعل الآليّ وصلاحيّته. يرمي `CronRefusal`؛ والمسار يترجم بـ`cronRefused`. */
export async function cronGuard(request: Request, capability: Capability, deps: CronGuardDeps = {}): Promise<SystemActor> {
  const secret = "secret" in deps ? deps.secret : process.env.CRON_SECRET;
  const auth = checkCronAuth(request.headers.get("authorization"), secret);
  if (auth === "unset") throw new CronRefusal(503, "CRON_SECRET غير مضبوط في الخادم، فلا يُقبل تشغيل مجدول");
  if (auth !== "ok") throw new CronRefusal(401, "سرّ التشغيل المجدول غائب أو غير صحيح");
  const actor = await resolveSystemActor(deps.loadOwners);
  if (!can(actor.role, capability)) throw new CronRefusal(403, `الفاعل الآلي لا يملك صلاحية ${capability}`);
  return actor;
}

export function cronRefused(e: unknown, route: string): NextResponse | null {
  if (!(e instanceof CronRefusal)) return null;
  logEvent("cron-refused", { route, status: e.status, reason: e.message }, e.status === 401 ? "warn" : "error");
  return NextResponse.json({ ok: false, error: e.message }, { status: e.status });
}

/* ─────────────────────────── الأثر ─────────────────────────── */

/** أنجح تشغيلٌ مجدولٌ لهذا العمل قريباً؟ — تسأله القشرةُ قبل أن تعيد عمله. وتعذّرُ السؤال «لا». */
export async function scheduledRanRecently(job: CronJob, withinMs: number): Promise<boolean> {
  return ranRecently(await loadCronRun(job).catch(() => null), withinMs);
}

export interface CronOutcome {
  ok: boolean;
  result: string;
  /** `false`: لم يجرِ شيء لأنّ غيرَه يجري — لا يُكتب فوق أثر من يعمل. */
  record: boolean;
}

/**
 * يجري العملَ باسم الفاعل الآليّ، ويكتب أثره، ويردّ: ٢٠٠ لما وقع أو تُرك عمداً، و٥٠٢ للفشل.
 * والنداءُ الاحتياطيّ (`BACKUP_HEADER`) يتنحّى إن نجح الأصلُ قريباً — فلا يتضاعف العمل.
 */
export async function runCron(job: CronJob, request: Request, work: () => Promise<CronOutcome>, recent = scheduledRanRecently): Promise<NextResponse> {
  const quiet = BACKUP_QUIET_MS[job];
  if (quiet !== undefined && request.headers.has(BACKUP_HEADER) && await recent(job, quiet)) {
    return NextResponse.json({ ok: true, job, skipped: true, result: "جرى في موعده، فلا حاجة إلى الاحتياط" });
  }
  let outcome: CronOutcome;
  try {
    outcome = await runAsSystem(CRON_ACTOR_LABEL, work);
  } catch (e) {
    outcome = { ok: false, result: `تعطّل: ${e instanceof Error ? e.message.split("\n")[0].slice(0, 200) : String(e)}`, record: true };
  }
  if (outcome.record) await recordCronRun(job, outcome).catch(() => undefined);
  logEvent("cron", { job, ok: outcome.ok, result: outcome.result }, outcome.ok ? "info" : "error");
  return NextResponse.json({ ok: outcome.ok, job, result: outcome.result }, { status: outcome.ok ? 200 : 502 });
}

/* ─────────────────────────── فودكس ─────────────────────────── */

export interface FoodicsCronDeps {
  configured: () => boolean;
  run: (o: { actorId: string; budgetMs: number }) => Promise<{ busy: true } | { busy: false; result: SyncResult }>;
  now: () => number;
  /** بعد مزامنةٍ اكتملت: فحصُ ما تغيّر (`checkCountJumps` · `checkAbsences`). */
  after?: () => Promise<unknown>;
}

/** ميزانيّةُ الجولة — عمرُ عقد المزامنة سبعون ثانية، فلا تطول جولةٌ عليه. */
const FOODICS_ROUND_MS = 40_000;
/** لا تبدأ جولةٌ بعد هذا من عمر المسار (٣٠٠ ثانية). */
const FOODICS_TOTAL_MS = 200_000;

export async function foodicsCronJob(actor: SystemActor, deps: FoodicsCronDeps): Promise<CronOutcome> {
  if (!deps.configured()) return { ok: true, record: true, result: "فودكس غير مربوط بهذا الخادم، فلم يُقرأ شيء" };
  const startedAt = deps.now();
  let written = 0, revised = 0, rounds = 0;
  for (;;) {
    const r = await deps.run({ actorId: actor.id, budgetMs: FOODICS_ROUND_MS });
    if (r.busy) {
      return rounds === 0
        ? { ok: true, record: false, result: "مزامنة أخرى مع فودكس تجري الآن، فلم يُعَد شيء" }
        : { ok: true, record: true, result: `قُرئت طلبات جديدة (${written})، والباقي تكمله المزامنة الجارية` };
    }
    rounds++;
    const { result } = r;
    if (result.status === "FAILED") return { ok: false, record: true, result: `تعذّرت مزامنة فودكس: ${result.error ?? "سبب غير معروف"}` };
    written += result.counts.salesWritten;
    revised += result.counts.linesRevised;
    if (result.status === "OK") break;
    if (deps.now() - startedAt > FOODICS_TOTAL_MS) {
      return { ok: true, record: true, result: `قُرئت طلبات جديدة (${written})، وبقي جزء يُكمَل في التشغيل القادم` };
    }
  }
  /* عدٌّ صُحّح في فودكس يزول سؤالُه مع مزامنته، وصنفٌ عاد إلى البيع كذلك — وتعذّرُ الفحص لا يُسقط مزامنةً نجحت */
  await deps.after?.().catch(() => undefined);
  return {
    ok: true, record: true,
    /* «قُرئ 8 طلباً جديداً و0 سطراً تغيّر» — العددُ بمعدوده، والصفرُ لا يُذكر خبراً */
    result: written + revised > 0
      ? [written > 0 ? `قُرئت طلبات جديدة (${written})` : null, revised > 0 ? `وتغيّرت أسطر (${revised})` : null].filter(Boolean).join(" ")
      : "لا جديد في فودكس",
  };
}

export function defaultFoodicsDeps(run: FoodicsCronDeps["run"], after?: FoodicsCronDeps["after"]): FoodicsCronDeps {
  return { configured: foodicsConfigured, run, now: Date.now, after };
}

/* ─────────────────────────── الدرايف والمراجعة ─────────────────────────── */

interface DriveReply {
  status: number;
  paused?: boolean;
  busy?: boolean;
  needsAuth?: boolean;
  error?: string;
  created: number;
  truncated: boolean;
  pendingMonths: string[];
}

export interface DriveCronDeps {
  paused: () => Promise<boolean>;
  sync: (body: DriveSyncBody) => Promise<DriveReply>;
  sweep: () => Promise<SweepOutcome>;
  deepDue: () => Promise<boolean>;
  markDeep: () => Promise<void>;
  now: () => number;
}

/** الفحصُ الأوسع (سنةٌ كاملة) مرّةً في الأسبوع — كالقشرة: فاتورةُ يوليو التي تصل في أكتوبر. */
const DEEP_EVERY_MS = 7 * 24 * 60 * 60_000;
const DEEP_MONTHS = 12;
/** لا تُستأنف أشهرٌ بعد هذا من عمر المسار — ويبقى للمراجعة ما يكفيها. */
const DRIVE_CONTINUE_MS = 150_000;
const SWEEP_START_MS = 200_000;

export async function driveCronJob(deps: DriveCronDeps): Promise<CronOutcome> {
  if (await deps.paused()) return { ok: true, record: true, result: "العمل الآلي موقوف بيد صاحبه، فلم يجرِ شيء" };
  const startedAt = deps.now();
  const deep = await deps.deepDue();
  let r = await deps.sync({ apply: true, readContent: true, months: deep ? DEEP_MONTHS : 2, background: true });
  if (r.busy) return { ok: true, record: false, result: "مزامنة أخرى تقرأ الدرايف الآن، فلم يُعَد شيء" };
  let created = 0;
  for (;;) {
    if (r.paused) return { ok: true, record: true, result: "العمل الآلي موقوف بيد صاحبه، فلم يجرِ شيء" };
    if (r.needsAuth) return { ok: false, record: true, result: `تفويض الدرايف لحساب المالك غائب أو منتهٍ: ${r.error ?? ""}`.trim() };
    if (r.status >= 400) return { ok: false, record: true, result: `تعذّرت مزامنة الدرايف: ${r.error ?? `ردّ ${r.status}`}` };
    if (r.busy) break;
    created += r.created;
    if (!(r.truncated && r.pendingMonths.length > 0) || deps.now() - startedAt > DRIVE_CONTINUE_MS) break;
    r = await deps.sync({ apply: true, readContent: true, onlyMonths: r.pendingMonths, background: true });
  }
  const finished = !r.truncated && !r.busy;
  if (deep && finished) await deps.markDeep();

  const parts = [created > 0 ? `سُجّل من الدرايف جديداً: ${countNoun(created, FILE)}` : "لا ملف جديد في الدرايف"];
  if (!finished) parts.push("وبقيت أشهر تُفحص في التشغيل القادم");
  if (deps.now() - startedAt < SWEEP_START_MS) {
    const s = await deps.sweep();
    if (s.kind === "ran") parts.push(s.message);
    else if (s.kind === "forbidden") return { ok: false, record: true, result: `${parts.join("، ")} · ${s.error}` };
  }
  return { ok: true, record: true, result: parts.join(" · ") };
}

/** ردُّ المزامنة كما تردّه للشاشة — يُقرأ نصّاً ثمّ يُفسَّر، بلا افتراضٍ عن شكله. */
export async function readDriveReply(res: Response): Promise<DriveReply> {
  let data: unknown = null;
  try { data = JSON.parse(await res.text()); } catch { /* ردٌّ غير JSON — يُقال برقمه */ }
  const get = (o: unknown, k: string): unknown => (typeof o === "object" && o !== null ? Reflect.get(o, k) : undefined);
  const summary = get(data, "summary");
  const pending = get(summary, "pendingMonths");
  const error = get(data, "error");
  return {
    status: res.status,
    paused: get(data, "paused") === true,
    busy: get(data, "busy") === true,
    needsAuth: get(data, "needsAuth") === true,
    error: typeof error === "string" ? error : undefined,
    created: typeof get(summary, "created") === "number" ? Number(get(summary, "created")) : 0,
    truncated: get(summary, "truncated") === true,
    pendingMonths: Array.isArray(pending) ? pending.filter((m): m is string => typeof m === "string") : [],
  };
}

export function defaultDriveDeps(
  actor: SystemActor,
  services: {
    paused: () => Promise<boolean>;
    runDriveSync: (a: { id: string }, body: DriveSyncBody) => Promise<Response>;
    sweep: (a: SystemActor) => Promise<SweepOutcome>;
  },
): DriveCronDeps {
  return {
    paused: services.paused,
    /* كلُّ جولةٍ تحت موعدٍ معلَن كما في مسار الشاشة — نداءاتُ القراءة تأخذ ما بقي منه */
    sync: async (body) => readDriveReply(await withDeadline(55_000, () => services.runDriveSync(actor, body))),
    sweep: () => withDeadline(60_000, () => services.sweep(actor)),
    deepDue: () => isDue("cron:drive-deep", "deep", DEEP_EVERY_MS),
    markDeep: () => markRan("cron:drive-deep", "deep"),
    now: Date.now,
  };
}

/* ─────────────────────────── لقطةُ اليوم ─────────────────────────── */

export interface DailyCronDeps {
  day: () => string;
  gather: () => Promise<DayFigures>;
  write: (day: string, f: DayFigures) => Promise<boolean>;
  /** يختم ما لم يُختم من الأشهر المقفلة ويقارن كلّها بختمها (`runSealCheck`). */
  checkSeals: () => Promise<SealCheckSummary>;
  /** رصيدُ القراءة الذكيّة عند المزوّد — لا يرمي، والمجهولُ مجهول. */
  checkAiBalance: () => Promise<AiBalance>;
  /** سعرُ وحدةٍ من الفواتير يخالف الكتالوج أضعافاً (`checkUnitCosts`، 108). */
  checkUnitCosts?: () => Promise<{ name: string }[]>;
  /** عدٌّ قفز عن دفتر صنفه بلا شراء (`checkCountJumps`، 128). */
  checkCountJumps?: () => Promise<{ name: string }[]>;
  /** بابٌ تجاوز ميزانيةَ الشهر الجاري (`refreshBudgetFindings`، 111). */
  checkBudgets?: () => Promise<{ label: string }[]>;
  /** وصفاتُ فودكس وأصنافُه تُقرأ كلَّ صباح — ما تغيّر فيه يسري من اليوم (`importParsedCatalog`). */
  refreshCatalog?: () => Promise<{ written: number; skippedHuman: number; unchanged: number; blocked: number }>;
  /** قراءةُ شهرٍ منتهٍ تغيّرت أرقامُه تُعاد (`refreshStaleReadings`) — تعذُّرها يُقال ولا يُسقط اليوم. */
  refreshReadings?: () => Promise<{ refreshed: string[]; failed: { month: string; reason: string }[] }>;
  /** فروقُ كشوف المورّدين المحفوظة تُعاد على سجلّات اليوم (`refreshLedgerGaps`) — وإلّا منعت إقفالاً بفرقٍ زال. */
  refreshGaps?: () => Promise<number>;
  /** إنفاقُ السوق من تقرير البنك المركزيّ (`syncMarketWeeks`، 136) — موقعٌ عامّ: تعذُّره يُقال ولا يُسقط اليوم. */
  refreshMarket?: () => Promise<{ added: number; stillMissing: number; lastWeekEnd: string | null; problems: string[] }>;
}

function snapshotLine(day: string, written: boolean, figures: DayFigures): string {
  if (!written) return `لقطة يوم ${day} مكتوبة من قبل، ولم تتغيّر`;
  const cash = figures.cashMinor === null ? "النقد غير معروف" : `النقد ${formatRiyalsDisplay(figures.cashMinor)}`;
  return `كُتبت لقطة يوم ${day}: عليك ${formatRiyalsDisplay(figures.owedMinor)} · يحتاج قرارك: ${figures.attentionCount} · ${cash}`;
}

function sealLine(s: SealCheckSummary): string {
  const parts: string[] = [];
  if (s.sealedNow.length > 0) parts.push(`خُتمت أرقام ${s.sealedNow.join("، ")} لأول مرة`);
  if (s.months === 0) parts.push("لا شهر مقفل مختوم يُقارن");
  else if (s.findings.length === 0) parts.push(`أرقام ${s.months === 1 ? "الشهر المقفل" : `${s.months} أشهر مقفلة`} كما خُتمت`);
  else {
    const months = [...new Set(s.findings.map((f) => f.month))];
    parts.push(`تغيّر ${s.findings.length} من أرقام ${months.join("، ")} بعد إقفاله`);
  }
  return parts.join("، ");
}

/**
 * لقطةُ اليوم، ثمّ فحصا الصباح: أرقامُ الأشهر المقفلة، ورصيدُ القراءة الذكيّة. كلٌّ يُقال
 * في سطر النتيجة، وتعثّرُ فحصٍ لا يُسقط ما قبله — لكنّه يُعلَن فشلاً (٥٠٢) ليُرى.
 */
export async function dailyCronJob(deps: DailyCronDeps): Promise<CronOutcome> {
  const day = deps.day();
  const figures = await deps.gather();
  const written = await deps.write(day, figures);
  const parts = [snapshotLine(day, written, figures)];
  let ok = true;

  try {
    parts.push(sealLine(await deps.checkSeals()));
  } catch (e) {
    ok = false;
    parts.push(`تعذّر فحص الأشهر المقفلة: ${e instanceof Error ? e.message.split("\n")[0].slice(0, 160) : String(e)}`);
  }

  const balance = await deps.checkAiBalance().catch((e: unknown): AiBalance => ({
    known: false, reason: e instanceof Error ? e.message.slice(0, 120) : "تعذّر السؤال",
  }));
  parts.push(balance.known
    ? `رصيد القراءة الذكية ${formatAiBalance(balance)}${balanceIsLow(balance) ? " (ينفد)" : ""}`
    : `رصيد القراءة الذكية غير معروف: ${balance.reason}`);

  /* الكتالوجُ قبل فحص الأسعار: ما صُحّح في فودكس أمس لا يُسأل عنه اليوم */
  if (deps.refreshCatalog) {
    const r = await deps.refreshCatalog().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    if (r instanceof Error) {
      ok = false;
      parts.push(`تعذّرت قراءة وصفات فودكس: ${r.message.split("\n")[0].slice(0, 160)}`);
    } else {
      parts.push(r.written > 0 ? `وصفات فودكس: تغيّرت ${r.written} فسرت من اليوم` : "وصفات فودكس كما هي");
      if (r.blocked > 0) parts.push(`ووصفات لم تُقرأ (${r.blocked})`);
    }
  }

  if (deps.checkUnitCosts) {
    const found = await deps.checkUnitCosts().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    if (found instanceof Error) {
      ok = false;
      parts.push(`تعذّر فحص أسعار الوحدات: ${found.message.split("\n")[0].slice(0, 160)}`);
    } else {
      parts.push(found.length === 0 ? "أسعار الوحدات من الفواتير توافق الكتالوج" : `سعر وحدة لا يُصدَّق: ${found.map((f) => f.name).join("، ")}`);
    }
  }

  if (deps.checkCountJumps) {
    const jumps = await deps.checkCountJumps().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    if (jumps instanceof Error) {
      ok = false;
      parts.push(`تعذّر فحص الجرد: ${jumps.message.split("\n")[0].slice(0, 160)}`);
    } else if (jumps.length > 0) {
      parts.push(`عدّ لا يُصدَّق: ${jumps.map((f) => f.name).join("، ")}`);
    }
  }

  if (deps.checkBudgets) {
    const over = await deps.checkBudgets().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    if (over instanceof Error) {
      ok = false;
      parts.push(`تعذّر فحص الميزانية: ${over.message.split("\n")[0].slice(0, 160)}`);
    } else if (over.length > 0) {
      parts.push(`تجاوز الميزانية: ${over.map((f) => f.label).join("، ")}`);
    }
  }

  if (deps.refreshGaps) {
    const g = await deps.refreshGaps().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    if (g instanceof Error) parts.push(`تعذّرت مراجعة فروق كشوف المورّدين: ${g.message.split("\n")[0].slice(0, 160)}`);
  }

  if (deps.refreshMarket) {
    const m = await deps.refreshMarket().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    if (m instanceof Error) parts.push(`تعذّرت قراءة إنفاق السوق من البنك المركزي: ${m.message.split("\n")[0].slice(0, 160)}`);
    else {
      if (m.added > 0) parts.push(`إنفاق السوق: أُضيف ${countNoun(m.added, WEEK)} حتى ${m.lastWeekEnd}`);
      for (const p of m.problems.slice(0, 3)) parts.push(`تقرير سوق لم يُفهم: ${p.slice(0, 160)}`);
    }
  }

  if (deps.refreshReadings) {
    const r = await deps.refreshReadings().catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    if (r instanceof Error) parts.push(`تعذّرت إعادة القراءة الذكية: ${r.message.split("\n")[0].slice(0, 160)}`);
    else {
      if (r.refreshed.length > 0) parts.push(`أُعيدت القراءة الذكية لـ${r.refreshed.join("، ")} لأن أرقامها تغيّرت`);
      for (const f of r.failed) parts.push(`تعذّرت إعادة قراءة ${f.month}: ${f.reason.slice(0, 120)}`);
    }
  }

  return { ok, record: true, result: parts.join(" · ") };
}

/* ─────────────────────────── إشعارُ الصباح ─────────────────────────── */

export interface BriefCronDeps {
  /** آخرُ تشغيلٍ لهذا العمل — من أُرسل له اليومَ لا يُوقَظ مرّتين. */
  last: () => Promise<{ at: Date; ok: boolean } | null>;
  push: () => Promise<MorningPushResult>;
  /** تنبيهاتُ المشتريات الجديدة لمسؤولها — ما وقع، أو `null` لا جديد. تعثّرُها لا يُسقط إشعارَ الصباح. */
  purchases?: () => Promise<string | null>;
  now: () => Date;
}

/**
 * إشعارُ الصباح في موعده (العاشرة) لا مع لقطة الفجر: المقهى يغلق الثالثة، وجوّالٌ يرنّ في
 * الخامسة والنصف يُطفأ إشعارُه إلى الأبد. وما لم يصل فشلٌ يُقال بسببه.
 */
export async function briefCronJob(deps: BriefCronDeps): Promise<CronOutcome> {
  const last = await deps.last();
  if (last?.ok && todayInRiyadh(last.at) === todayInRiyadh(deps.now())) {
    return { ok: true, record: false, result: "أُرسل إشعار اليوم من قبل" };
  }
  const [push, purchases] = await Promise.all([
    deps.push(),
    deps.purchases?.().catch((e: unknown) => `تعذّر تنبيه مسؤول المشتريات: ${(e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 160)}`) ?? null,
  ]);
  if (!push.enabled) return { ok: true, record: true, result: ["إشعار الصباح غير مفعّل على الخادم", ...(purchases ? [purchases] : [])].join(" · ") };
  const parts: string[] = [];
  if (push.sent > 0) parts.push(`أُرسل إلى ${countNounGen(push.sent, DEVICE)}`);
  if (push.failed > 0) parts.push(`تعذّر ${push.failed} (${push.reasons.join("، ")})`);
  if (push.gone > 0) parts.push(`انتهى اشتراك ${push.gone}`);
  if (parts.length === 0) parts.push("لا جهاز فعّل الإشعار");
  if (purchases) parts.push(purchases);
  return { ok: push.failed === 0, record: true, result: parts.join(" · ") };
}
