/**
 * وصفاتٌ صُحّحت في فودكس — تُطبَّق من تاريخٍ أسبق دفعةً واحدة، وتُردّ دفعةً واحدة.
 *
 * القاعدةُ في `lib/inventory/recipe-batch.ts`. وهنا: قراءةُ آخر دفعةٍ لم يُبتّ فيها، وأثرُها بالصنف قبل
 * الكتابة، والكتابةُ في معاملةٍ واحدة تُعيد الاشتقاقَ كلَّه — لا يُؤخَذ من الشاشة إلّا يومُ الدفعة واليومُ
 * المختار. ولا يُمسّ شهرٌ مقفل، ولا وصفةٌ كتبها إنسان، ولا جردٌ مقفَل عُدّ فيه ما اختلف.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { recordAudit } from "@/lib/audit";
import { computeConsumption } from "@/lib/inventory/consumption";
import { indexRecipeVersions, type RecipeVersionInput } from "@/lib/inventory/recipe";
import { ingredientChanges, isSubstitution, moved, planStart, type IngredientChange, type StartPlan } from "@/lib/inventory/recipe-batch";
import { varianceCostMinor } from "@/lib/inventory/purchases";
import { nextMonth } from "@/lib/filing";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { DISMISSED, recipeBatchKey } from "@/lib/signal-decisions";
import type { StoredUnit } from "@/lib/unit-conversion";
import { loadSoldForReport } from "./inventory.service";
import { assertMonthsOpen } from "./month-guard";
import { loadRates } from "./profit.service";
import { loadRecipeVersions } from "./recipe.service";
import type { Conn, Tx } from "./types";

/** دفعةٌ أقدمُ من هذا لا يُسأل عنها: مضى عليها شهران وأُقفلت. */
const LOOKBACK_DAYS = 60;
/** ما دونه لا يستحقّ بنداً في «يحتاج قرارك» — ويبقى في صفحة الوصفات. */
export const RECIPE_BATCH_NOTICE_MINOR = 100_00;

export interface BatchIngredient {
  productId: string;
  name: string;
  baseUnit: StoredUnit;
  /** كم وصفةً اختلف فيها. */
  recipes: number;
  /** الأكثرُ وقوعاً: من كم إلى كم (مِلّي معياريّ) — `null` لم يكن فيها، أو خرج. */
  before: number | null;
  after: number | null;
  /** ما حُسب مصروفاً زيادةً (موجب) أو نقصاً (سالب) في المدّة. */
  overMilli: number;
  overMinor: number | null;
}

export interface RecipeBatch {
  /** يومُ قراءتها من فودكس. */
  day: string;
  /** من أيّ يومٍ تُقدَّم. */
  from: string;
  /** البداياتُ الممكنة، الأقربُ أوّلاً: أوّلُ شهرها، وأوّلُ ما قبله ما لم يُقفل. */
  starts: string[];
  /** ما يُقدَّم. */
  recipes: { menuProductId: string; name: string; from: string }[];
  /** ما يبقى من يومه وسببُه. */
  kept: { menuProductId: string; name: string; reason: "SUBSTITUTION" | "COUNTED" }[];
  ingredients: BatchIngredient[];
  /** مجموعُ ما اختلف حسابُه بلا مقاصّة — به يُوزن هل يُسأل. */
  grossMinor: number;
}

interface CurrentRow extends Record<string, unknown> { id: string; product_id: string; name_ar: string; day: string }

interface Draft {
  batch: RecipeBatch;
  plans: Map<string, StartPlan & { previousId: string }>;
  versions: RecipeVersionInput[];
}

/** أوّلُ يومٍ من أوّل شهرٍ لم يُقفل — `null` لا شهرَ أُقفل بعد. */
async function firstOpenDay(conn: Conn): Promise<string | null> {
  const [row] = (await conn.execute<{ month: string | null }>(sql`select max(month) as month from month_closes where status = 'CLOSED'`)).rows;
  return row?.month ? `${nextMonth(row.month)}-01` : null;
}

/** الدفعةُ التي قُرئت من فودكس آخرَ مرّةٍ وما زالت تسري من يوم قراءتها. */
async function lastBatch(conn: Conn, day: string | null): Promise<CurrentRow[]> {
  const { rows } = await conn.execute<CurrentRow>(sql`
    with cur as (
      select v.id, r.product_id, p.name_ar, v.effective_from as day
        from recipe_versions v join recipes r on r.id = v.recipe_id join products p on p.id = r.product_id
       where v.status = 'ACTIVE' and v.effective_to is null and v.source = 'FOODICS_CATALOG' and v.version > 1
         and v.effective_from = to_char(v.created_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD')
         and v.effective_from >= ${addDays(todayInRiyadh(), -LOOKBACK_DAYS)}
    )
    select id, product_id, name_ar, day from cur
     where day = coalesce(${day}::text, (select max(day) from cur))
     order by name_ar
  `);
  return rows;
}

/** حتى متى عُدّ كلُّ صنفٍ في جردٍ مقفَل قبل يوم — ما لم يُعدّ ليس فيها. */
async function countedThrough(before: string, conn: Conn): Promise<Map<string, string>> {
  const { rows } = await conn.execute<{ product_id: string; through: string }>(sql`
    select l.product_id, max(c.period_end) as through
      from inventory_count_lines l join inventory_counts c on c.id = l.count_id
     where c.status = 'FINALISED' and l.actual_milli is not null and c.period_start < ${before}
     group by l.product_id
  `);
  return new Map(rows.map((r) => [r.product_id, r.through] as const));
}

async function draft(conn: Conn, want: { day: string | null; from: string | null }): Promise<Draft | null> {
  const rows = await lastBatch(conn, want.day);
  if (rows.length === 0) return null;
  const day = rows[0].day;
  const open = await firstOpenDay(conn);
  const monthStart = `${day.slice(0, 7)}-01`;
  const starts: string[] = [];
  for (let m = monthStart; starts.length < 2 && (open === null ? m === monthStart : m >= open); m = `${addDays(m, -1).slice(0, 7)}-01`) if (m < day) starts.push(m);
  if (starts.length === 0) return null;
  const target = want.from ?? starts[0];
  if (!starts.includes(target)) throw new Error("اختر يوماً من البدايات المعروضة. الأشهر المقفلة لا تتغيّر");

  const [versions, counted] = [await loadRecipeVersions(conn), await countedThrough(day, conn)];
  const plans: Draft["plans"] = new Map();
  const recipes: RecipeBatch["recipes"] = [];
  const kept: RecipeBatch["kept"] = [];
  const changesOf = new Map<string, IngredientChange[]>();
  for (const r of rows) {
    const cur = versions.find((v) => v.id === r.id);
    const prev = versions
      .filter((v) => v.menuProductId === r.product_id && v.status === "ACTIVE" && v.effectiveTo !== null && v.effectiveTo < day)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
    if (!cur || !prev) continue;
    const changes = ingredientChanges(prev.ingredients, cur.ingredients);
    if (changes.length === 0) continue;
    const item = { menuProductId: r.product_id, name: r.name_ar };
    if (isSubstitution(changes)) { kept.push({ ...item, reason: "SUBSTITUTION" }); continue; }
    const through = changes.flatMap((c) => counted.get(c.productId) ?? []).sort().pop() ?? null;
    const plan = planStart({ target, currentFrom: day, previousFrom: prev.effectiveFrom, countedThrough: through });
    if (!plan) { kept.push({ ...item, reason: "COUNTED" }); continue; }
    plans.set(cur.id, { ...plan, previousId: prev.id });
    recipes.push({ ...item, from: plan.from });
    changesOf.set(r.product_id, changes);
  }
  if (plans.size === 0) return null;
  const ingredients = await effectOf(conn, { versions, plans, changesOf, from: target, to: addDays(day, -1) });
  return {
    versions, plans,
    batch: { day, from: target, starts, recipes, kept, ingredients, grossMinor: ingredients.reduce((s, i) => s + Math.abs(i.overMinor ?? 0), 0) },
  };
}

/** بالمكوّن: كم حُسب زيادةً أو نقصاً في المدّة — بالنسخ كما هي وكما تصير، لا بمعادلةٍ ثانية. */
async function effectOf(conn: Conn, i: {
  versions: RecipeVersionInput[]; plans: Draft["plans"]; changesOf: Map<string, IngredientChange[]>; from: string; to: string;
}): Promise<BatchIngredient[]> {
  const byIngredient = new Map<string, IngredientChange[]>();
  for (const list of i.changesOf.values()) for (const c of list) byIngredient.set(c.productId, [...(byIngredient.get(c.productId) ?? []), c]);
  const sold = await loadSoldForReport(i.from, i.to, i.versions, conn);
  const { rows } = await conn.execute<{ id: string; name_ar: string; base_unit: StoredUnit }>(sql`
    select id, name_ar, base_unit::text as base_unit from products where id in (select unnest(${sql.param([...byIngredient.keys()])}::text[]))
  `);
  const rates = await loadRates(i.to, new Map(rows.map((p) => [p.id, p.base_unit] as const)), conn);
  const then = computeConsumption(sold, indexRecipeVersions(i.versions)).byIngredient;
  const after = computeConsumption(sold, indexRecipeVersions(moved(i.versions, i.plans))).byIngredient;
  return rows.map((p) => {
    const list = byIngredient.get(p.id) ?? [];
    const count = new Map<string, number>();
    for (const c of list) count.set(`${c.before}|${c.after}`, (count.get(`${c.before}|${c.after}`) ?? 0) + 1);
    const common = [...list].sort((a, b) => count.get(`${b.before}|${b.after}`)! - count.get(`${a.before}|${a.after}`)!)[0];
    const overMilli = (then.get(p.id)?.canonicalMilli ?? 0) - (after.get(p.id)?.canonicalMilli ?? 0);
    return {
      productId: p.id, name: p.name_ar, baseUnit: p.base_unit, recipes: list.length, before: common.before, after: common.after,
      overMilli, overMinor: varianceCostMinor(overMilli, rates.get(p.id) ?? null, p.base_unit),
    };
  }).sort((a, b) => Math.abs(b.overMinor ?? 0) - Math.abs(a.overMinor ?? 0) || b.recipes - a.recipes);
}

/** ما لم يبلغ اليومَ المختار: سابقتُه بدأت بعده، أو عُدّ مكوّنُه في جردٍ مقفَل (`planStart`). */
export interface LaterStart { name: string; from: string }
export interface AppliedBatch { day: string; from: string; recipes: number; later: LaterStart[]; at: Date }

/** آخرُ دفعةٍ لم يُبتّ فيها — `null` لا دفعة، أو قيل «تغيّرت فعلاً ذلك اليوم». */
export async function loadRecipeBatch(from: string | null = null, conn: Conn = db): Promise<RecipeBatch | null> {
  const rows = await lastBatch(conn, null);
  if (rows.length === 0) return null;
  const [said] = (await conn.execute<{ decision: string }>(sql`select decision from alert_resolutions where key = ${recipeBatchKey(rows[0].day)}`)).rows;
  if (said?.decision === DISMISSED) return null;
  return (await draft(conn, { day: rows[0].day, from }))?.batch ?? null;
}

interface Saved { id: string; from: string; previousId: string; previousTo: string }
interface SavedBatch { versions: Saved[]; from: string }

/** ما طُبّق من الدفعات في المدّة ولم يُردّ — وله زرُّ ردّه. */
export async function loadAppliedBatch(conn: Conn = db): Promise<AppliedBatch | null> {
  const [row] = (await conn.execute<{ day: string; at: Date; after: SavedBatch }>(sql`
    select a.entity_id as day, a.at, a.after from audit_logs a
     where a.action = 'RECIPE_BATCH_BACKDATED' and a.at > now() - make_interval(days => ${LOOKBACK_DAYS})
       and not exists (select 1 from audit_logs r where r.action = 'RECIPE_BATCH_RESTORED' and r.entity_id = a.entity_id and r.at >= a.at)
     order by a.at desc limit 1
  `)).rows;
  if (!row) return null;
  const late = row.after.versions.filter((v) => v.from !== row.after.from);
  const { rows: names } = late.length === 0 ? { rows: [] } : await conn.execute<{ id: string; name_ar: string }>(sql`
    select v.id, p.name_ar from recipe_versions v join recipes r on r.id = v.recipe_id join products p on p.id = r.product_id
     where v.id in (select unnest(${sql.param(late.map((v) => v.id))}::text[]))
  `);
  const nameOf = new Map(names.map((n) => [n.id, n.name_ar] as const));
  return {
    day: row.day, from: row.after.from, recipes: row.after.versions.length, at: new Date(row.at),
    later: byStart(late.flatMap((v) => { const name = nameOf.get(v.id); return name ? [{ name, from: v.from }] : []; })),
  };
}

const byStart = (list: LaterStart[]): LaterStart[] => [...list].sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name));

/** ما يبدأ بعد اليوم المختار من دفعةٍ لم تُطبَّق — يُقال قبل الضغط كما يُقال بعده. */
export function laterStarts(batch: Pick<RecipeBatch, "from" | "recipes">): LaterStart[] {
  return byStart(batch.recipes.filter((r) => r.from !== batch.from).map(({ name, from }) => ({ name, from })));
}

const monthsOf = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = nextMonth(m)) out.push(m);
  return out;
};

/** «كانت خطأً من قبل» — تسري المصحَّحةُ من اليوم المختار. */
export async function backdateRecipeBatch(input: { day: string; from: string; actorId: string }, conn: Conn = db): Promise<{ recipes: number; later: number; kept: number }> {
  return conn.transaction(async (t) => {
    /* قفلٌ على ما سيتغيّر قبل اشتقاقه: ضغطتان معاً لا تُقدّمان الدفعةَ مرّتين */
    await t.execute(sql`select id from recipe_versions where effective_from = ${input.day} and status = 'ACTIVE' for update`);
    const d = await draft(t, { day: input.day, from: input.from });
    if (!d) throw new Error("لا وصفات تُقدَّم من هذا اليوم. ربما طُبّقت من قبل");
    await assertMonthsOpen(t, monthsOf(input.from, input.day));
    const previousTo = new Map(d.versions.map((v) => [v.id, v.effectiveTo] as const));
    const saved: Saved[] = [...d.plans].map(([id, p]) => ({ id, from: p.from, previousId: p.previousId, previousTo: previousTo.get(p.previousId) ?? addDays(input.day, -1) }));
    const plans = [...d.plans.values()];
    /* السابقةُ أوّلاً: القاعدةُ ترفض نسختين تسريان في يومٍ واحد */
    await t.execute(sql`
      update recipe_versions v
         set status = case when p.replaces then 'ARCHIVED'::recipe_status else v.status end,
             effective_to = case when p.replaces then v.effective_to else p.ends end
        from (select * from unnest(${sql.param(plans.map((p) => p.previousId))}::text[], ${sql.param(plans.map((p) => p.replacesPrevious))}::boolean[], ${sql.param(plans.map((p) => addDays(p.from, -1)))}::text[]) as x(id, replaces, ends)) p
       where v.id = p.id
    `);
    await t.execute(sql`
      update recipe_versions v set effective_from = p.starts
        from (select * from unnest(${sql.param(saved.map((s) => s.id))}::text[], ${sql.param(saved.map((s) => s.from))}::text[]) as x(id, starts)) p
       where v.id = p.id
    `);
    await recordAudit({
      actorId: input.actorId, action: "RECIPE_BATCH_BACKDATED", entityType: "recipe_batch", entityId: input.day,
      before: { from: input.day },
      after: { from: input.from, versions: saved, السبب: "كانت خطأً قبل تصحيحها في فودكس" },
    }, t);
    return { recipes: saved.length, later: laterStarts(d.batch).length, kept: d.batch.kept.length };
  });
}

/** يردّ آخرَ تطبيقٍ لدفعةٍ إلى يومها — وما تغيّر بعده بيد إنسانٍ أو استيرادٍ يُترك ويُقال. */
export async function restoreRecipeBatch(input: { day: string; actorId: string }, conn: Conn = db): Promise<{ recipes: number; left: number }> {
  return conn.transaction(async (t) => {
    const [row] = (await t.execute<{ at: Date; after: SavedBatch }>(sql`
      select a.at, a.after from audit_logs a
       where a.action = 'RECIPE_BATCH_BACKDATED' and a.entity_id = ${input.day}
         and not exists (select 1 from audit_logs r where r.action = 'RECIPE_BATCH_RESTORED' and r.entity_id = a.entity_id and r.at >= a.at)
       order by a.at desc limit 1
    `)).rows;
    if (!row) throw new Error("لا تطبيق قائم لهذه الدفعة يُرجَع عنه");
    await assertMonthsOpen(t, monthsOf(row.after.from, input.day));
    const still = await stillApplied(t, row.after.versions);
    const [locked] = (await t.execute<{ period_end: string }>(sql`
      select period_end from inventory_counts
       where status = 'FINALISED' and finalised_at > ${row.at} and period_end >= ${row.after.from} and period_start < ${input.day} limit 1
    `)).rows;
    if (locked) throw new Error(`أُقفل جرد الأسبوع المنتهي ${locked.period_end} بعد التطبيق وحُسب به، فلا يُرجَع عنه. افتح الجرد أولاً`);
    if (still.length > 0) {
      await t.execute(sql`update recipe_versions set effective_from = ${input.day} where id in (select unnest(${sql.param(still.map((s) => s.id))}::text[]))`);
      await t.execute(sql`
        update recipe_versions v set status = 'ACTIVE', effective_to = p.ends
          from (select * from unnest(${sql.param(still.map((s) => s.previousId))}::text[], ${sql.param(still.map((s) => s.previousTo))}::text[]) as x(id, ends)) p
         where v.id = p.id
      `);
    }
    await recordAudit({
      actorId: input.actorId, action: "RECIPE_BATCH_RESTORED", entityType: "recipe_batch", entityId: input.day,
      before: { from: row.after.from }, after: { from: input.day, الوصفات: still.length },
    }, t);
    return { recipes: still.length, left: row.after.versions.length - still.length };
  });
}

/** ما بقي كما طُبّق: بدايتُه لم تتغيّر، ولم تُستبدل نسختُه قبل يوم الدفعة. */
async function stillApplied(t: Tx, saved: readonly Saved[]): Promise<Saved[]> {
  const { rows } = await t.execute<{ id: string; effective_from: string }>(sql`
    select id, effective_from from recipe_versions where status = 'ACTIVE' and id in (select unnest(${sql.param(saved.map((s) => s.id))}::text[])) for update
  `);
  const now = new Map(rows.map((r) => [r.id, r.effective_from] as const));
  return saved.filter((s) => now.get(s.id) === s.from);
}
