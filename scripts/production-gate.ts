/**
 * بوّابة الإنتاج — الحكم يُشتقّ من فحوصٍ تجري، لا يُكتَب.
 *
 *   npm run ops:gate
 *
 * قراءةٌ محضة. وكلّ بندٍ يُفحَص فعلاً أو يُعلَن أنّه **لم يُفحَص**.
 * و«لم يُفحَص» تمنع الجاهزية كما يمنعها الفشل: بوّابةٌ تعدّ غير المفحوص
 * ناجحاً تُنتج ثقةً بلا سند.
 */
import { execSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import {
  GATE_LABEL, GATE_MARK, buildGate, type GateCheck,
} from "@/lib/ops/production-gate";
import { checkBalance } from "@/lib/bank/balance-equation";
import { monthBalances, type BalancePeriod } from "@/lib/month-close";
import { countNoun, DAY } from "@/lib/arabic";
import { checkSealedMonths } from "@/services/month-seal.service";
import { checkFiguresAgree } from "@/services/figures-agree.service";
import { figureLine } from "@/lib/ops/figures-agree";

/**
 * الهجرات المتوقَّعة تُقرأ من المجلّد لا تُكتَب عدداً.
 *
 * كان العدد ثابتاً في الشيفرة (`17`)، فأوّل هجرةٍ تُضاف تجعل البوّابة
 * تقول «١٨ من ١٧ — فشل»: تُعاقِب على التقدّم، ثمّ يُسكِتها من يزيد الرقم
 * بيده فتصير رقماً يُجامَل لا فحصاً يجري. والمقارنة بالأسماء تكشف
 * الاتّجاهين: هجرةٌ في المجلّد لم تُطبَّق، وهجرةٌ طُبّقت وملفّها غائب —
 * وهذه الثانية أخطر، لأنّها قاعدةٌ لا يصفها المستودع.
 */
const MIGRATION_DIR = join(process.cwd(), "drizzle", "sql");

function migrationsOnDisk(): string[] {
  try {
    return readdirSync(MIGRATION_DIR).filter((f) => f.endsWith(".sql")).sort();
  } catch {
    return [];
  }
}

/** ما لا يُفحَص آلياً — ويُقَرّ في ملفٍّ يوقّعه إنسان. */
interface ManualAttestation {
  secretsRotated?: { at: string; by: string };
  backupTaken?: { at: string; by: string };
  /** نسخةٌ لم تُجرَّب استعادتُها أملٌ لا نسخة. */
  backupRestored?: { at: string; by: string; into: string };
  isolationVerified?: { at: string; by: string; productionId: string; previewId: string };
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** ما جاوز هذا العمر لا يُعدّ فحصاً لليوم — يُعلَن مجهولاً لا ناجحاً. */
const STALE_DAYS = 7;

function isStale(iso: string): boolean {
  return Date.now() - new Date(iso).getTime() > STALE_DAYS * 86_400_000;
}

/** عمرُ النتيجة — شهادةٌ عمرُها أسبوع لا تصف اليوم. */
function ageOf(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "اليوم";
  if (days === 1) return "أمس";
  return `قبل ${countNoun(days, DAY)}`;
}

function readAttestation(): ManualAttestation {
  try {
    return JSON.parse(readFileSync("ops-attestation.json", "utf8")) as ManualAttestation;
  } catch {
    return {};
  }
}

async function main() {
  const checks: GateCheck[] = [];
  const att = readAttestation();

  const add = (
    key: string,
    status: GateCheck["status"],
    detail: string,
    remedy?: string,
    manual?: boolean,
  ) => checks.push({ key, label: GATE_LABEL[key] ?? key, status, detail, remedy, manual });

  /* ── ١ · سلامة الهجرات ── */
  const applied = (
    await db.execute<{ name: string }>(sql`select name from schema_migrations order by name`)
  ).rows.map((r) => r.name);

  const onDisk = migrationsOnDisk();
  const appliedSet = new Set(applied);
  const pending = onDisk.filter((f) => !appliedSet.has(f));
  const orphaned = applied.filter((n) => !onDisk.includes(n));

  add(
    "migration_integrity",
    onDisk.length === 0 ? "UNKNOWN"
    : pending.length === 0 && orphaned.length === 0 ? "PASS"
    : "FAIL",
    onDisk.length === 0
      ? "لم يُقرأ مجلّد الهجرات — لا يُحكَم"
      : pending.length === 0 && orphaned.length === 0
        ? `الهجرات المطبَّقة: ${applied.length} — وهي عينُ ما في المستودع`
        : [
            pending.length > 0 ? `${pending.length} لم تُطبَّق: ${pending.join("، ")}` : "",
            orphaned.length > 0
              ? `${orphaned.length} مطبَّقة وملفّها غائب: ${orphaned.join("، ")}`
              : "",
          ].filter(Boolean).join(" · "),
    pending.length > 0 ? "npm run db:migrate" : undefined,
  );

  /* ── ٢ · سلامة القاعدة: الأعمدة التي تكتب فيها الشيفرة موجودة ── */
  const need: [string, string][] = [
    ["payments", "status"], ["payments", "fee_minor"], ["payments", "reversed_at"],
    ["bank_transactions", "lifecycle"], ["bank_transactions", "bank_account_id"],
    ["bank_imports", "bank_account_id"], ["expenses", "event_key"],
    ["sales", "branch_id"], ["supplier_products", "content_unit"],
  ];
  const missing: string[] = [];
  for (const [table, column] of need) {
    const [r] = (
      await db.execute<{ n: number }>(sql`
        select count(*)::int as n from information_schema.columns
         where table_name = ${table} and column_name = ${column}
      `)
    ).rows;
    if (Number(r?.n ?? 0) === 0) missing.push(`${table}.${column}`);
  }
  add(
    "database_integrity",
    missing.length === 0 ? "PASS" : "FAIL",
    missing.length === 0
      ? `الأعمدة التي تكتب فيها الشيفرة: ${need.length} — كلّها موجودة`
      : `أعمدة ناقصة: ${missing.join("، ")}`,
    missing.length > 0 ? "npm run db:migrate" : undefined,
  );

  /* ── ٣ · الثوابت المالية مفروضةٌ في القاعدة لا في الشيفرة وحدها ── */
  const [constraints] = (
    await db.execute<{ n: number }>(sql`
      select count(*)::int as n from pg_constraint
       where conname in (
         'invoices_parts_sum_to_total', 'invoices_parts_non_negative',
         'payments_fee_within_amount', 'payments_status_matches_marks',
         'payments_reversal_has_reason'
       )
    `)
  ).rows;
  /*
    ومالٌ يُحسب مرّتين لا يمنعه قيد: مصروفٌ بنكيٌّ على حركةٍ صارت سداداً لمورّد أو خرج
    بابُها من المصروف (كان يبقى حتّى يُعاد الاشتقاق — نوفمبر ٢٠٢٦)، وتخصيصٌ على دفعةٍ مردودة.
  */
  const [twice] = (
    await db.execute<{ expenses: number; reversed: number }>(sql`
      select
        (select count(*)::int from expenses e join bank_transactions t on t.id = e.bank_transaction_id
          where e.source = 'BANK'
            and (t.matched_payment_id is not null or t.direction = 'CREDIT'
                 or t.category::text in ('SUPPLIER','INTERNAL','PERSONAL','UNKNOWN','OTHER_SALES','CUSTOMER_REFUND'))) as expenses,
        (select count(*)::int from payment_allocations a join payments p on p.id = a.payment_id
          where p.status in ('REVERSED','VOID')) as reversed
    `)
  ).rows;
  const doubled = Number(twice?.expenses ?? 0) + Number(twice?.reversed ?? 0);
  add(
    "financial_invariants",
    Number(constraints?.n ?? 0) >= 5 && doubled === 0 ? "PASS" : "FAIL",
    `القيود الماليّة المفروضة في القاعدة: ${Number(constraints?.n ?? 0)} من 5`
      + (doubled === 0 ? " · ولا مالَ محسوبٌ مرّتين"
        : ` · مصروفٌ على حركةٍ ليست مصروفاً: ${Number(twice?.expenses ?? 0)} · تخصيصٌ على دفعةٍ مردودة: ${Number(twice?.reversed ?? 0)}`),
    doubled > 0 ? "صفحة المصروفات: «أعد الاشتقاق» للشهر المفتوح، وراجع الدفعة المردودة" : "npm run db:migrate ثمّ npm run db:verify",
  );

  /* ── ٤ · تسوية البنك: المعادلة والفجوة ── */
  const [bank] = (
    await db.execute<Record<string, number | null>>(sql`
      select coalesce(sum(amount_minor) filter (where direction='CREDIT'),0)::int as credits,
             coalesce(sum(amount_minor) filter (where direction='DEBIT'),0)::int  as debits,
             count(*)::int as total
        from bank_transactions
    `)
  ).rows;

  /* الكشوفُ تتداخل (ثلاثةٌ لديسمبر من أوّله) — فالافتتاحيُّ والختاميُّ من `monthBalances` كما يقرؤهما التطبيق؛
     وكان جمعُها كلِّها يُسقط البوّابة بـ٤٩٬٩٧٢٫٦١ على حسابٍ متّزنٍ بالهللة */
  const periods = (await db.execute<BalancePeriod & Record<string, unknown>>(sql`
    select bank_account_id as "bankAccountId", period_start as "periodStart", period_end as "periodEnd",
           opening_balance_minor as "openingMinor", closing_balance_minor as "closingMinor",
           (reviewed_at is not null) as "reviewed"
      from reconciliation_periods
  `)).rows;
  const balance = checkBalance({
    ...monthBalances(periods),
    creditsMinor: Number(bank?.credits ?? 0),
    debitsMinor: Number(bank?.debits ?? 0),
  });

  add(
    "bank_reconciliation",
    balance.status === "BALANCED" || balance.status === "WITHIN_TOLERANCE" ? "PASS"
      : balance.status === "UNKNOWN" ? "UNKNOWN" : "FAIL",
    `الحركات: ${Number(bank?.total ?? 0)} · ${balance.reason}`,
    balance.status === "UNKNOWN"
      ? "أدخل رصيدَي أوّل المدّة وآخرها في reconciliation_periods"
      : "راجع الكشف — الفرق يعني حركاتٍ لم تُقرأ",
  );

  /* ── ٥ · دورة الفاتورة: لا فاتورة بلا أصل، ولا تخصيصٌ فوق قيمتها ── */
  const [inv] = (
    await db.execute<Record<string, number>>(sql`
      select
        (select count(*)::int from invoices where document_id is null)          as orphan,
        (select count(*)::int from invoices i where coalesce((
           select sum(pa.amount_minor)::int from payment_allocations pa
            where pa.invoice_id = i.id), 0) > i.total_minor + 1)                as overallocated,
        (select count(*)::int from invoices)                                    as total
    `)
  ).rows;
  const invBad = Number(inv?.orphan ?? 0) + Number(inv?.overallocated ?? 0);
  add(
    "invoice_lifecycle",
    invBad === 0 ? "PASS" : "FAIL",
    invBad === 0
      ? `الفواتير: ${Number(inv?.total ?? 0)} — لكلٍّ أصلُها، ولا تخصيص فوق قيمتها`
      : `${Number(inv?.orphan ?? 0)} بلا أصل · ${Number(inv?.overallocated ?? 0)} مخصَّصٌ فوقها`,
    "npm run db:repair — بعد مراجعة db:audit",
  );

  /* ── ٦ · دورة الدفعة: الحال المحفوظ يوافق تخصيصاته ── */
  const hasStatus = !missing.includes("payments.status");
  if (!hasStatus) {
    add("payment_lifecycle", "UNKNOWN", "العمود `status` غير موجود — لم يُفحَص", "npm run db:migrate");
  } else {
    const [pay] = (
      await db.execute<Record<string, number>>(sql`
        select count(*)::int as mismatched from payments p
         where p.reversed_at is null and p.voided_at is null
           and p.status <> (case
             when coalesce((select sum(amount_minor)::int from payment_allocations
                             where payment_id = p.id), 0) = 0
               then (case when p.is_advance then 'ADVANCE' else 'UNAPPLIED' end)
             when p.amount_minor - p.fee_minor - coalesce((select sum(amount_minor)::int
                    from payment_allocations where payment_id = p.id), 0) >  1
               then 'PARTIALLY_APPLIED'
             when p.amount_minor - p.fee_minor - coalesce((select sum(amount_minor)::int
                    from payment_allocations where payment_id = p.id), 0) < -1
               then 'OVERPAYMENT'
             else 'APPLIED' end)::payment_status
      `)
    ).rows;
    add(
      "payment_lifecycle",
      Number(pay?.mismatched ?? 0) === 0 ? "PASS" : "FAIL",
      Number(pay?.mismatched ?? 0) === 0
        ? "الحال المحفوظ يوافق التخصيصات في كلّ دفعة"
        : `${Number(pay?.mismatched ?? 0)} دفعةً حالُها يخالف تخصيصاتها`,
      "أعد الاستيراد أو صحّح يدوياً — العمود الذي يخالف الحقيقة أسوأ من غيابه",
    );
  }

  /* ── ٧ · كشوف المورّدين ── */
  const [stmt] = (
    await db.execute<Record<string, number>>(sql`
      select (select count(*)::int from statements)      as total,
             (select count(*)::int from statement_lines) as lines,
             (select count(*)::int from statements s
               where not exists (select 1 from statement_lines l
                                  where l.statement_id = s.id)) as empty
    `)
  ).rows;
  const stmtTotal = Number(stmt?.total ?? 0);
  const stmtEmpty = Number(stmt?.empty ?? 0);
  /*
    الكشف المؤرشَف غير الكشف المطابَق.

    أرشفتُه تُنشئ صفَّه، ومطابقتُه — من `/statements` — هي التي تقرأ
    أسطره. فكشفٌ بلا أسطر ليس بياناتٍ فاسدة بل **عملاً لم يُنجَز**،
    وهذا فرقٌ يجب أن تعرفه البوّابة: لو سمّته فشلاً لطالبت بإصلاح ما
    ليس مكسوراً، ولو سمّته نجاحاً لادّعت أنّ المسار جُرّب وهو لم يُجرَّب.

    والعدّ وحده يُخفي الفرق: «١١ كشفاً» تبدو نجاحاً.
  */
  add(
    "supplier_statements",
    stmtTotal === 0 || stmtEmpty === stmtTotal ? "UNKNOWN"
      : stmtEmpty === 0 ? "PASS" : "FAIL",
    stmtTotal === 0
      ? "لا كشف مورّدٍ مؤرشَف — لم يُفحَص المسار"
      : stmtEmpty === stmtTotal
        ? `الكشوف المؤرشَفة: ${stmtTotal}، ولم يُطابَق منها واحد — المسار لم يُجرَّب`
        : stmtEmpty > 0
          ? `كشوفٌ مؤرشَفة بلا مطابقة: ${stmtEmpty} من ${stmtTotal}`
          : `الكشوف: ${stmtTotal} · الأسطر المطابَقة: ${Number(stmt?.lines ?? 0)}`,
    "طابِق كشفاً واحداً على الأقلّ من /statements",
  );

  /* ── ٧ مكرّر · الرقمُ الواحد في كلّ شاشةٍ تعرضه ── */
  const apart = await checkFiguresAgree().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
  add(
    "figures_agree",
    "error" in apart ? "UNKNOWN" : apart.length === 0 ? "PASS" : "FAIL",
    "error" in apart ? `تعذّر الفحص: ${apart.error}` : apart.length === 0 ? "الطلبات والمبيعات والربح والمستحقّ والرصيد واحدةٌ في كلّ شاشة" : apart.map(figureLine).join(" — "),
    "شاشةٌ تحسب الرقمَ بقاعدةٍ ثانية: اجعلها تقرأ مصدرَه",
  );

  /* ── ٨ · إقفال الشهر ── */
  const [close] = (
    await db.execute<Record<string, number>>(sql`
      select count(*)::int as closed from month_closes where status = 'CLOSED'
    `)
  ).rows;
  /*
    والشهرُ المقفل تبقى أرقامُه كما خُتمت يومَ إقفاله (`month-seal.service.ts`) — قراءةٌ تعيد
    الحساب وتقارن، لا تكتب. وشهرٌ مقفلٌ بلا ختمٍ «لم يُفحَص» حتى يختمه فحصُ الصباح.
  */
  const closedCount = Number(close?.closed ?? 0);
  const [sealTable] = (await db.execute<{ ok: boolean }>(sql`select to_regclass('month_seals') is not null as ok`)).rows;
  const seals = closedCount > 0 && sealTable?.ok
    ? await checkSealedMonths().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }))
    : null;
  const drifted = seals && "findings" in seals ? [...new Set(seals.findings.map((f) => f.month))] : [];
  add(
    "month_close",
    closedCount === 0 ? "UNKNOWN"
      : seals === null || "error" in seals ? "UNKNOWN"
      : drifted.length > 0 ? "FAIL"
      : seals.unsealed.length > 0 ? "UNKNOWN"
      : "PASS",
    closedCount === 0
      ? "لم يُقفَل شهرٌ بعد — لم يُثبَت أنّ المسار يعمل"
      : seals === null
        ? `${closedCount} شهراً مقفلاً — وجدولُ الأرقام المختومة غير موجود، فلم تُقارَن`
        : "error" in seals
          ? `${closedCount} شهراً مقفلاً — وتعذّرت مقارنةُ أرقامها بختمها: ${seals.error.slice(0, 120)}`
          : [
              `${closedCount} شهراً مقفلاً`,
              drifted.length > 0
                ? `تغيّر ${seals.findings.length} من أرقام ${drifted.join("، ")} بعد إقفاله: ${seals.findings.slice(0, 3).map((f) => f.figure).join("، ")}`
                : `أرقامُ ${seals.months} منها كما خُتمت`,
              seals.unsealed.length > 0 ? `بلا ختم: ${seals.unsealed.join("، ")}` : "",
            ].filter(Boolean).join(" · "),
    closedCount === 0 ? "أقفل أغسطس ٢٠٢٦ من /close"
      : drifted.length > 0 ? "افتح «يحتاج قرارك»: أعد إقفال الشهر إن كان التغيير صحيحاً، أو صحّح ما غيّره"
      : "يختم فحصُ الصباح (/api/cron/daily) ما لم يُختم",
  );

  /* ── ٩ · مسار المراجعة: كلّ إقرارٍ له أثرٌ في تاريخ القرار ── */
  const hasHistory = applied.includes("013_decision_provenance.sql");
  if (!hasHistory) {
    add("review_workflow", "UNKNOWN", "`decision_history` غير موجود", "npm run db:migrate");
  } else {
    /*
      ولا يُحاسَب القديم بما لم يكن موجوداً.

      `decision_history` وُلد في `013`. وحركةٌ قُيّدت قبله لا أثر لها
      فيه — وهذا ليس عطباً بل تاريخاً. والفحص يقتصر على ما وقع بعد
      أوّل سجلٍّ فيه: ما بعده يجب أن يحمل أثره، وما قبله لا يُسأل.
    */
    const [rev] = (
      await db.execute<Record<string, number | string | null>>(sql`
        -- created_at لا at: مساعد now() يسمّي كلّ عمودٍ كذلك مهما كان اسمُه
        -- في TypeScript. ومن يكتب SQL خاماً يقع فيها.
        with born as (select min(created_at) as at from decision_history)
        select
          (select count(*)::int from decision_history where event = 'MATCH_CONFIRMED') as confirmed,
          (select count(*)::int from decision_history where event = 'MATCH_REVERSED')  as reversed,
          (select to_char(at, 'YYYY-MM-DD') from born)                                 as since,
          (select count(*)::int from bank_transactions t
             join bank_imports i on i.id = t.bank_import_id
            where t.matched_payment_id is not null
              and i.created_at >= (select at from born)
              and not exists (select 1 from decision_history h
                               where h.bank_transaction_id = t.id
                                 and h.event in ('POSTED','MATCH_CONFIRMED')))         as posted_silently,
          (select count(*)::int from bank_transactions t
             join bank_imports i on i.id = t.bank_import_id
            where t.matched_payment_id is not null
              and i.created_at < (select at from born))                                as legacy
      `)
    ).rows;

    const silent = Number(rev?.posted_silently ?? 0);
    const legacy = Number(rev?.legacy ?? 0);
    const confirmed = Number(rev?.confirmed ?? 0);
    const since = rev?.since ? String(rev.since) : null;
    const legacyNote = legacy > 0 ? ` (وحركاتٌ أقدم من السجلّ نفسه: ${legacy} — لا تُسأل)` : "";

    add(
      "review_workflow",
      silent > 0 ? "FAIL"
        : confirmed > 0 || since !== null ? "PASS"
        : "UNKNOWN",
      silent > 0
        ? `حركاتٌ قُيّدت بعد ${since} بلا أثرٍ في تاريخ القرار: ${silent}${legacyNote}`
        : since === null
          ? "لا سجلَّ قرارٍ بعد — لم يُفحَص المسار"
          : `الإقرارات: ${confirmed} · الردود: ${Number(rev?.reversed ?? 0)} — ولا حركةَ قُيّدت صامتةً منذ ${since}${legacyNote}`,
      "أقِرّ اقتراحاً واحداً من /review",
    );
  }

  /* ── ١٠ · سجلّ التدقيق: يُكتَب ولا يُعدَّل ── */
  const [audit] = (
    await db.execute<Record<string, number>>(sql`
      select (select count(*)::int from audit_logs)                                as rows,
             (select count(*)::int from pg_trigger
               where tgrelid = 'audit_logs'::regclass and not tgisinternal)        as guards
    `)
  ).rows;
  add(
    "audit_trail",
    Number(audit?.guards ?? 0) > 0 && Number(audit?.rows ?? 0) > 0 ? "PASS" : "FAIL",
    `سجلّات التدقيق: ${Number(audit?.rows ?? 0)} · المؤثِّرات التي تمنع التعديل والحذف: ${Number(audit?.guards ?? 0)}`,
    "npm run db:migrate — المؤثِّرات في 001",
  );

  /* ── ١١ · سلامة الأرشيف ── */
  const [drive] = (
    await db.execute<Record<string, number>>(sql`
      select (select count(*)::int from documents)                              as docs,
             /* قيدٌ من سطر كشف المورّد بلا ملفّ (057) ليس كسراً في الأرشيف: ملفُّه ينتظر ويُربط حين يصل */
             (select count(*)::int from documents where drive_file_id is null and origin is distinct from 'STATEMENT_LINE') as unlinked,
             (select count(*)::int from documents where drive_file_id is null and origin = 'STATEMENT_LINE') as awaiting
    `)
  ).rows;
  add(
    "drive_integrity",
    Number(drive?.docs ?? 0) === 0 ? "UNKNOWN"
      : Number(drive?.unlinked ?? 0) === 0 ? "PASS" : "FAIL",
    Number(drive?.docs ?? 0) === 0
      ? "لا مستند — لم يُفحَص"
      : `المستندات: ${Number(drive?.docs ?? 0)} · بلا رابطٍ إلى أصله: ${Number(drive?.unlinked ?? 0)}`
        + (Number(drive?.awaiting ?? 0) > 0 ? ` · قيودٌ من كشف المورّد تنتظر ملفّها: ${Number(drive?.awaiting ?? 0)}` : ""),
    "npm run ops:truth — للمقابلة الكاملة",
  );

  /* ── ١٢–١٥ · ما يُقِرّه إنسان ── */
  add(
    "preview_isolation",
    att.isolationVerified ? "PASS" : "UNKNOWN",
    att.isolationVerified
      ? `أُثبت في ${att.isolationVerified.at} — ${att.isolationVerified.productionId} ≠ ${att.isolationVerified.previewId}`
      : "لم يُثبَت — ولا يُفترَض",
    "افتح /api/ops/db-identity في الإنتاج والمعاينة، ثمّ سجّل في ops-attestation.json",
    true,
  );

  add(
    "security_scan",
    att.secretsRotated ? "PASS" : "UNKNOWN",
    att.secretsRotated
      ? `المفتاحان دُوّرا في ${att.secretsRotated.at}`
      : "GEMINI_API_KEY و GOOGLE_CLIENT_SECRET ظهرا في محادثة — ولم يُقَرّ تدويرهما",
    "انظر SECURITY.md، ثمّ سجّل في ops-attestation.json",
    true,
  );

  add(
    "backup_restore",
    att.backupRestored ? "PASS" : "UNKNOWN",
    att.backupRestored
      ? `استُعيدت نسخةٌ في ${att.backupRestored.at} إلى ${att.backupRestored.into}`
      : att.backupTaken
        ? `أُخذت نسخةٌ في ${att.backupTaken.at} — ولم تُجرَّب استعادتها`
        : "لا نسخةَ مُقَرّة ولا استعادة",
    "افتح فرعاً من نقطةٍ زمنيّة في Neon، وشغّل عليه db:verify، ثمّ سجّل backupRestored في ops-attestation.json",
    true,
  );

  /*
    والنتيجتان تُقرآن من ملفّيهما لا تُنقَلان باليد — وما يُنقَل باليد
    يُنقَل خطأً. وقِدَمُ الملفّ يُعلَن: شهادةٌ عمرُها أسبوع لا تصف اليوم.
    */
  const certify = readJson<{ at: string; total: number; passed: number; commit?: string | null }>("certify-result.json");
  /* شهادةٌ على كوميتٍ آخر (أو بلا كوميت) لا تصف هذه الشيفرة — «لم يُفحَص» */
  const head = (() => { try { return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return null; } })();
  const certifyOtherCommit = certify !== null && (!certify.commit || certify.commit !== head);
  add(
    "end_to_end_tests",
    certify === null ? "UNKNOWN"
      : certify.passed !== certify.total ? "FAIL"
      : isStale(certify.at) || certifyOtherCommit ? "UNKNOWN" : "PASS",
    certify === null
      ? "لم تُشغَّل الشهادة بعد"
      : `${certify.passed} من ${certify.total} سيناريو · ${ageOf(certify.at)}` +
        (isStale(certify.at) ? ` — أقدم من ${STALE_DAYS} أيّام، ولا تصف الشيفرة الحاليّة` : "") +
        (certifyOtherCommit ? " — على كوميتٍ غير الحاليّ، فأعد تشغيلها" : ""),
    "npm run ops:certify",
  );

  const truth = readJson<{ at: string; counts: Record<string, number> }>("truth-audit.json");
  const c = truth?.counts;
  add(
    "real_data_verification",
    truth === null ? "UNKNOWN"
      : (c?.CORRECTED ?? 0) + (c?.DUPLICATE ?? 0) + (c?.MISSING ?? 0) !== 0 ? "FAIL"
      : isStale(truth.at) ? "UNKNOWN" : "PASS",
    truth === null
      ? "لم يُشغَّل تدقيق الحقيقة بعد"
      : `مطابق ${c?.VERIFIED ?? 0} · يحتاج تصحيحاً ${c?.CORRECTED ?? 0} · ` +
        `مكرَّر ${c?.DUPLICATE ?? 0} · مفقود ${c?.MISSING ?? 0} · ` +
        `لا يُقطَع فيه ${c?.AMBIGUOUS ?? 0} · ${ageOf(truth.at)}`,
    "npm run ops:truth",
  );

  /* ── التقرير ── */
  const report = buildGate(checks);

  console.log("\n═══════════ PRODUCTION READINESS ═══════════\n");
  for (const c of report.checks) {
    console.log(`  ${GATE_MARK[c.status]}  ${c.label}`);
    console.log(`        ${c.detail}`);
    if (c.status !== "PASS" && c.remedy) console.log(`        → ${c.remedy}`);
    console.log("");
  }

  console.log("───────────────────────────────────────────\n");
  console.log(`  ${report.verdict}\n`);

  process.exit(report.ready ? 0 : 1);
}

main().catch((e) => { console.error("\n✕", e.message, "\n"); process.exit(1); });
