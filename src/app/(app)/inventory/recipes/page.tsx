import { redirect } from "next/navigation";
import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { ArrowLeft, BookOpen, ChevronLeft, CircleCheck, History, Link2, Upload } from "lucide-react";
import { Badge, Callout, LinkButton, LinkTabs, Meter, NoAccess, Section } from "@/components/ui";
import { PRODUCT, RECIPE, countNoun, countNounGen } from "@/lib/arabic";
import { RecipeBatchChoice, RecipeBatchRestore } from "@/components/recipe-batch";
import { readableQuantity } from "@/lib/finance/quantity";
import { laterStarts, loadAppliedBatch, loadRecipeBatch, type AppliedBatch, type BatchIngredient, type LaterStart, type RecipeBatch } from "@/services/recipe-batch.service";
import { RecipeEditor } from "@/components/recipe-editor";
import { RecipeRows } from "@/components/recipe-rows";
import { listRecipes } from "@/services/recipe.service";
import { storedUnitLabel } from "@/lib/unit-conversion";
import { Money } from "@/components/money";
import { declaredCostDisagrees } from "@/lib/inventory/recipe-cost";
import { addDays, formatDay, todayInRiyadh } from "@/lib/riyadh-time";
import { GAP_LABEL, recipeCoverage, type RecipeGap, type RecipeGapKind } from "@/lib/inventory/recipe-gaps";
import { loadSalesImpact } from "@/services/recipe-impact.service";
import { loadRealUse } from "@/services/real-use.service";
import { RealUseSection } from "@/components/real-use";
import { share } from "@/components/loss-trend";
import { T } from "@/components/i18n/t";

/** النقصُ بفئته — الفئةُ في العنوان فتُحفظ وتُشارك */
const GAP_FILTERS: { key: string; label: string; kinds: readonly RecipeGapKind[] }[] = [
  { key: "all", label: "كل ما ينقص", kinds: ["NO_RECIPE", "DRAFT", "UNKNOWN_COST", "COST_DISAGREES", "CATALOG_ONLY"] },
  { key: "missing", label: "بلا وصفة", kinds: ["NO_RECIPE", "DRAFT"] },
  { key: "cost", label: "تكلفة لا يُوثق بها", kinds: ["UNKNOWN_COST", "COST_DISAGREES"] },
  { key: "catalog", label: "تكلفة من الكتالوج", kinds: ["CATALOG_ONLY"] },
];
const GAP_TONE: Record<RecipeGapKind, "danger" | "warn" | "muted"> = {
  NO_RECIPE: "danger", DRAFT: "danger", UNKNOWN_COST: "warn", COST_DISAGREES: "warn", CATALOG_ONLY: "muted",
};
const IMPACT_DAYS = 30;
/** ما دون نصفٍ بالمئة من المبيعات ذيلٌ يُطوى. */
const TAIL_SHARE_BP = 50;

export const dynamic = "force-dynamic";

/**
 * الوصفات — وما بِيع بلا وصفةٍ يُعرَض هنا أيضاً.
 *
 * فالسؤالُ الذي يُفتَح له هذا اللسان ليس «ما وصفاتي؟» بل «**ما الذي
 * ينقص كي يُحسَب جردي؟**». وقائمةُ الموجود وحدها لا تجيبه.
 */
export default async function RecipesPage({
  searchParams,
}: {
  searchParams: Promise<{ gap?: string; open?: string }>;
}) {
  const params = await searchParams;
  const user = await currentUser();
  if (!user) redirect("/login?from=/inventory/recipes");
  if (!can(user.role, "recipe:edit")) {
    return (
      <PageShell user={user} width="wide" title="الوصفات">
        <NoAccess what="الوصفات" />
      </PageShell>
    );
  }

  /* استعلاماتٌ مستقلّة — تُطلَب معاً لا واحداً بعد واحد */
  const [rows, menuProducts, ingredients, impact, batch, applied, realUse] = await Promise.all([
    listRecipes(),
    db
      .select({ id: products.id, nameAr: products.nameAr })
      .from(products)
      .where(and(eq(products.isActive, true), eq(products.isMenuItem, true)))
      .orderBy(asc(products.nameAr)),
    db
      .select({ id: products.id, nameAr: products.nameAr, baseUnit: products.baseUnit })
      .from(products)
      .where(and(eq(products.isActive, true), eq(products.isStockItem, true)))
      .orderBy(asc(products.nameAr)),
    /* مبيعاتُ ثلاثين يوماً بالصنف — بها يُوزن كلُّ نقص */
    loadSalesImpact(addDays(todayInRiyadh(), -IMPACT_DAYS)),
    loadRecipeBatch(),
    loadAppliedBatch(),
    can(user.role, "amounts:view") ? loadRealUse() : null,
  ]);

  /*
    ── وصفةٌ فيها التغليفُ وحدَه ──

    الكلفةُ المعلَنة عند المصدر تخالف مجموعَ الوصفة مخالفةً كبيرة.
    وذلك يقع حين يسقط **جوهرُ الصنف** من وصفته: «تشيز مدريد» وصفتُه
    شوكةٌ وعلبةٌ بـ٠٫٧٦ ريالاً والمعلَنة ٩٫١٧ — والكعكةُ ليست فيها.
    فكلُّ قطعةٍ تُباع لا تُخصَم من المخزون، ويظهر ما اشتُري منها
    كلُّه «فرقاً» في آخر الأسبوع.
  */
  /* المعلَنةُ تُقابَل بكلفة الكتالوج — كلاهما معياريّ؛ وكلفةُ الفاتورة تتحرّك مع السوق */
  const coverage = recipeCoverage(
    rows.map((r) => ({
      recipeId: r.recipeId, menuProductId: r.menuProductId, menuProductName: r.menuProductName,
      activeVersion: r.activeVersion, costMinor: r.costMinor, costBasis: r.costBasis,
      costDisagrees: declaredCostDisagrees(r.catalogCostMinor, r.declaredCostMinor),
    })),
    impact.byProduct,
    impact.totalMinor,
    impact.unmappedMinor,
  );
  const filter = GAP_FILTERS.find((g) => g.key === params.gap) ?? GAP_FILTERS[0];
  const shownGaps = coverage.gaps.filter((g) => filter.kinds.includes(g.kind));
  const countIn = (kinds: readonly RecipeGapKind[]) => coverage.gaps.filter((g) => kinds.includes(g.kind)).length;
  const soldMap = impact.totalMinor === null ? null : Object.fromEntries(impact.byProduct.map((b) => [b.productId, b.soldMinor]));
  const missingCount = countIn(["NO_RECIPE", "DRAFT"]);
  const editorProducts = menuProducts.map((p) => ({ id: p.id, name: p.nameAr }));
  const editorIngredients = ingredients.map((p) => ({
    id: p.id, name: p.nameAr, baseUnit: p.baseUnit, unitLabel: storedUnitLabel(p.baseUnit),
  }));

  const canWriteManually = menuProducts.length > 0 && ingredients.length > 0;
  /* ما يؤثّر فوق، وما لا يكاد يؤثّر مجموعاً تحته — «Beans بأربعة ريالات» لا تأخذ مكانَ ما بألفين */
  const isTail = (g: RecipeGap) => g.soldMinor !== null && (g.shareBp ?? 0) < TAIL_SHARE_BP;
  const small = shownGaps.filter(isTail);
  const tailGaps = small.length > 2 ? small : [];
  const headGaps = tailGaps.length > 0 ? shownGaps.filter((g) => !isTail(g)) : shownGaps;
  const gapRow = (g: RecipeGap) => (
    <GapRow
      key={`${g.kind}:${g.productId}`}
      gap={g}
      action={g.recipeId
        ? <LinkButton href={`/inventory/recipes?open=${g.recipeId}${filter.key === "all" ? "" : `&gap=${filter.key}`}#recipe-${g.recipeId}`} size="sm" icon={ArrowLeft}>افتح الوصفة</LinkButton>
        : canWriteManually
          ? <RecipeEditor variant="secondary" label="اكتب وصفته" productId={g.productId} menuProducts={editorProducts} ingredients={editorIngredients} defaultFrom={todayInRiyadh()} />
          : null}
    />
  );

  return (
    <PageShell
      user={user}
      width="wide"
      title="الوصفات"
      intro="الكمية التي تخرج من الرف لكل منتج يُباع. كل تعديل يُحفظ نسخةً جديدة بتاريخها، فتبقى تقارير الفترات السابقة كما حُسبت."
      actions={canWriteManually && rows.length > 0 ? (
        <RecipeEditor
          menuProducts={menuProducts.map((p) => ({ id: p.id, name: p.nameAr }))}
          ingredients={ingredients.map((p) => ({
            id: p.id, name: p.nameAr, baseUnit: p.baseUnit, unitLabel: storedUnitLabel(p.baseUnit),
          }))}
          defaultFrom={todayInRiyadh()}
        />
      ) : undefined}
    >
      {rows.length === 0 ? (
        /*
          ── الفراغُ يقول ما يملؤه ──

          بلا وصفاتٍ لا يُحسَب استهلاكٌ متوقَّع، فلا يُحسَب فرقُ جرد. والكتالوجُ
          يُنشئها كلَّها دفعةً واحدة — فلا تُكتب واحدةً واحدة، وكتابتُها يدوياً
          طريقٌ ثانٍ لا أوّل.
        */
        <section className="rounded-2xl border border-accent-line bg-accent-soft/50 px-5 py-10 text-center sm:px-10">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-accent text-accent-ink">
            <BookOpen className="h-6 w-6" strokeWidth={1.75} aria-hidden />
          </span>
          <h2 className="mt-4 text-lg font-bold">لا توجد وصفات مسجّلة بعد</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-ink-soft">
            بدون وصفات لا يعرف النظام ما استهلكته المبيعات، فلا يستطيع حساب فرق الجرد. وكتالوج فودكس ينشئها كلها دفعة واحدة، مع أصناف المخزون والأصناف المباعة وربطها بنقاط البيع.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <LinkButton href="/inventory/import#catalog" variant="primary" icon={Upload}>ارفع كتالوج فودكس</LinkButton>
            {canWriteManually && (
              <RecipeEditor
                variant="secondary"
                menuProducts={menuProducts.map((p) => ({ id: p.id, name: p.nameAr }))}
                ingredients={ingredients.map((p) => ({
                  id: p.id, name: p.nameAr, baseUnit: p.baseUnit, unitLabel: storedUnitLabel(p.baseUnit),
                }))}
                defaultFrom={todayInRiyadh()}
              />
            )}
          </div>
          {!canWriteManually && (
            <p className="mx-auto mt-4 max-w-md text-[11px] leading-relaxed text-muted">
              {menuProducts.length === 0
                ? "ولا يوجد منتج مباع مسجّل لتكتب له وصفة يدوياً، فالكتالوج هو الذي ينشئ المنتجات المباعة."
                : "ولا يوجد بعد صنف مخزون يصلح مكوّناً."}
            </p>
          )}
        </section>
      ) : (
        <>
          <CoverageAnswer
            coverage={coverage}
            since={impact.since}
            missingCount={missingCount}
          />

          {batch && <ChangedInFoodics batch={batch} />}
          {!batch && applied && <BatchApplied applied={applied} />}

          {realUse && <RealUseSection view={realUse} />}

          {coverage.gaps.length > 0 && (
            <Section
              title="ما ينقص، بأثره في المبيعات"
              count={coverage.gaps.length}
              className="mt-8!"
              hint={`مرتب بمبيعات آخر ${IMPACT_DAYS} يوماً، فأول ما تصلحه أكبرها أثراً في الجرد والهامش.`}
            >
              <LinkTabs
                label="تصفية ما ينقص"
                items={GAP_FILTERS.map((g) => ({
                  href: g.key === "all" ? "/inventory/recipes" : `/inventory/recipes?gap=${g.key}`,
                  label: g.label,
                  count: countIn(g.kinds),
                  active: g.key === filter.key,
                }))}
              />
              {shownGaps.length === 0 ? (
                <p className="mt-3 flex items-center gap-2 rounded-xl border border-ok/25 bg-ok-bg px-4 py-4 text-sm font-bold text-ok">
                  <CircleCheck className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden />
                  لا شيء في هذه الفئة.
                </p>
              ) : (
                <div className="mt-3 overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
                  <ul className="divide-y divide-line-soft">{headGaps.map(gapRow)}</ul>
                  {tailGaps.length > 0 && (
                    /* الذيلُ معاً أقلُّ من نصفٍ بالمئة: يُقال بمجموعه، ولا يُعطى سطورَ ما فوقه */
                    <details className="group border-t border-line first:border-t-0">
                      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 text-xs font-bold text-ink-soft transition-colors hover:bg-hover [&::-webkit-details-marker]:hidden">
                        <ChevronLeft className="h-4 w-4 text-muted transition-transform group-open:-rotate-90" strokeWidth={2} aria-hidden />
                        <span><T s="و{0} لا يكاد يؤثر: مبيعاتها معاً {1}" a={[countNoun(tailGaps.length, PRODUCT), <Money key="1" minor={tailGaps.reduce((s, g) => s + (g.soldMinor ?? 0), 0)} />]} /></span>
                      </summary>
                      <ul className="divide-y divide-line-soft border-t border-line-soft">{tailGaps.map(gapRow)}</ul>
                    </details>
                  )}
                </div>
              )}
            </Section>
          )}

          <Section
            title="الوصفات المسجّلة"
            icon={BookOpen}
            count={rows.length}
            hint="افتح الوصفة لتصحيحها في مكانها أو لتغييرها ابتداءً من تاريخ معيّن. يتوسع الصف في مكانه، فلا تفقد موضعك في القائمة."
          >
            <RecipeRows
              rows={rows}
              choices={ingredients.map((p) => ({ id: p.id, name: p.nameAr, baseUnit: p.baseUnit }))}
              defaultChangeFrom={todayInRiyadh()}
              soldMinor={soldMap}
              initialOpen={params.open && rows.some((r) => r.recipeId === params.open) ? params.open : null}
            />
          </Section>
        </>
      )}
    </PageShell>
  );
}

/**
 * وصفاتٌ تغيّرت في فودكس معاً — خطأٌ صُحّح فيُطبَّق على ما مضى، أم تغييرٌ وقع يومَه؟ لا يعرفه النظام فيسأل،
 * ويعرض ما حُسب به خطأً قبل أن يُضغط شيء.
 */
function ChangedInFoodics({ batch }: { batch: RecipeBatch }) {
  const swapped = batch.kept.filter((k) => k.reason === "SUBSTITUTION");
  const counted = batch.kept.length - swapped.length;
  const later = laterStarts(batch);
  return (
    <Section
      id="changed"
      title={`${countNoun(batch.recipes.length, RECIPE)} تغيّرت في فودكس يوم ${formatDay(batch.day)}. هل كانت خطأ قبله؟`}
      icon={History}
      className="mt-8!"
      hint="النظام يحسب الوصفة الجديدة من يوم قرأها، فما بيع قبله محسوب بالقديمة. إن كنت صحّحت خطأ في فودكس فطبّقها على ما مضى، وإن تغيّر التحضير ذلك اليوم فاتركها."
    >
      <div className="rounded-xl border border-line bg-raised p-4 shadow-raised sm:p-5">
        <ul className="space-y-3 text-sm leading-relaxed">
          {batch.ingredients.map((i) => <li key={i.productId}><ChangedIngredient item={i} from={batch.from} /></li>)}
        </ul>
        {(swapped.length > 0 || counted > 0) && (
          <p className="mt-3 text-xs leading-relaxed text-muted">
            {swapped.length > 0 && <T s="تبقى من يومها {0} استُبدل فيها مكوّن بآخر: {1}." a={[countNoun(swapped.length, RECIPE), swapped.map((k) => k.name).join("، ")]} />}
            {counted > 0 && <> <T s="وتبقى {0} لأن مكوّنها عُدّ في جرد مقفل." a={[countNoun(counted, RECIPE)]} /></>}
          </p>
        )}
        {later.length > 0 && <p className="mt-3 text-xs leading-relaxed text-muted"><StartsLater later={later} /></p>}
        <div className="mt-4"><RecipeBatchChoice day={batch.day} starts={batch.starts} /></div>
      </div>
    </Section>
  );
}

function ChangedIngredient({ item: i, from }: { item: BatchIngredient; from: string }) {
  const name = <strong key="0">{i.name}</strong>;
  const many = countNounGen(i.recipes, RECIPE);
  const q = (milli: number) => <span key={`q${milli}`} className="nums">{readableQuantity(milli, i.baseUnit)}</span>;
  return (
    <>
      <span className="block">
        {i.before === null ? <T s="{0} أُضيف إلى {1}: {2}." a={[name, many, q(i.after ?? 0)]} />
          : i.after === null ? <T s="{0} أُخرج من {1}." a={[name, many]} />
            : <T s="{0} في {1}: من {2} إلى {3}." a={[name, many, q(i.before), q(i.after)]} />}
      </span>
      {i.overMilli !== 0 && (
        <span className="block text-xs text-muted">
          <T
            s={i.overMilli > 0 ? "حُسب منه {0} زيادة على ما خرج منذ {1}" : "خرج منه {0} ولم يُحسب منذ {1}"}
            a={[<span key="0" className="nums font-bold text-ink-soft">{readableQuantity(Math.abs(i.overMilli), i.baseUnit)}</span>, formatDay(from)]}
          />
          {i.overMinor !== null && <> · <Money minor={Math.abs(i.overMinor)} /></>}
        </span>
      )}
    </>
  );
}

/** ما لا يبلغ اليومَ المختار — والعنوانُ يقول الدفعةَ كلَّها منه، فيُقال ما خالفه وسببُه. */
function StartsLater({ later }: { later: readonly LaterStart[] }) {
  return (
    <T
      s="ما عدا {0} تبدأ بعده، لأن وصفتها السابقة بدأت يومها أو لأن مكوّنها عُدّ في جرد مقفل قبلها: {1}."
      a={[countNounGen(later.length, RECIPE), later.map((l) => `${l.name} من ${formatDay(l.from)}`).join("، ")]}
    />
  );
}

function BatchApplied({ applied: a }: { applied: AppliedBatch }) {
  return (
    <Callout tone="ok" icon={CircleCheck} className="mt-6" action={<RecipeBatchRestore day={a.day} />} title={`${countNoun(a.recipes, RECIPE)} صُحّحت في فودكس يوم ${formatDay(a.day)}، وتُحسب من ${formatDay(a.from)}`}>
      الربح والمخزون في الأيام التي قبلها محسوبان بالوصفة المصحّحة.
      {a.later.length > 0 && <span className="mt-1 block"><StartsLater later={a.later} /></span>}
    </Callout>
  );
}

/**
 * الجوابُ أوّلاً: كم من مبيعات الشهر يُحسب استهلاكُه بوصفة، وما الباقي.
 * بلا مبيعاتٍ مستوردة يقال ذلك — لا «٠٪».
 */
function CoverageAnswer({
  coverage, since, missingCount,
}: {
  coverage: ReturnType<typeof recipeCoverage>;
  since: string;
  missingCount: number;
}) {
  if (coverage.totalMinor === null) {
    return (
      <section className="rounded-2xl border border-line bg-raised p-5 shadow-raised">
        <p className="text-xs font-bold text-muted">مبيعات آخر {IMPACT_DAYS} يوماً</p>
        <h2 className="mt-1 text-lg font-bold">لم تصل مبيعات في هذه المدة، فلا يُعرف أثر ما ينقص.</h2>
        <p className="mt-1 text-sm text-ink-soft">
          {missingCount > 0 || coverage.gaps.length > 0
            ? `في الوصفات ${countNoun(coverage.gaps.length, PRODUCT)} تحتاج نظرة، مرتبة بشدتها لا بأثرها.`
            : "الوصفات المسجلة لا ينقصها شيء ظاهر."}
        </p>
        <div className="mt-4"><LinkButton href="/inventory/import#sales" variant="primary" size="sm" icon={Upload}>ارفع ملف المبيعات</LinkButton></div>
      </section>
    );
  }
  const total = coverage.totalMinor;
  /* المكتوبان يجتمعان مئة: ما خرج من الحساب متمّمُ ما كُتب لا نسبةٌ تُقرَّب وحدها (٩٩٫٧٪ و٠٫٤٪) */
  const outBp = 10_000 - Math.round((coverage.coveredBp ?? 0) / 10) * 10;
  return (
    <section aria-labelledby="coverage-title" className="ui-lead rounded-2xl border border-line bg-raised p-5 shadow-raised sm:p-6">
      <p className="text-xs font-bold text-muted">مبيعات {formatDay(since)} حتى اليوم: <Money minor={total} /></p>
      <h2 id="coverage-title" className="mt-1 text-xl font-bold leading-snug sm:text-2xl">
        {outBp <= 0
          ? "كل ما بيع يُحسب استهلاكه بوصفة سارية."
          : <><span className="nums">{share(coverage.coveredBp ?? 0)}</span> من المبيعات يُحسب استهلاكه بوصفة، و<span className="nums text-warn">{share(outBp)}</span> خارج الحساب.</>}
      </h2>
      <div className="mt-4"><Meter value={coverage.coveredMinor} max={total} label="المبيعات المحسوبة بوصفة" /></div>
      <dl className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3">
        <Fact label="بوصفة سارية" value={<Money minor={coverage.coveredMinor} />} />
        <Fact
          label="بيعت بلا وصفة"
          value={coverage.uncoveredMinor > 0 ? <Money minor={coverage.uncoveredMinor} tone="danger" /> : "لا شيء"}
          sub={missingCount > 0 ? countNoun(missingCount, PRODUCT) : undefined}
          href={missingCount > 0 ? "/inventory/recipes?gap=missing" : undefined}
        />
        <Fact
          label="بيعت بلا صنف مربوط"
          value={coverage.unmappedMinor > 0 ? <Money minor={coverage.unmappedMinor} tone="warn" /> : "لا شيء"}
          sub={coverage.unmappedMinor > 0 ? "تُربط أولاً، ثم تُكتب وصفتها" : undefined}
          href={coverage.unmappedMinor > 0 ? "/inventory/mapping" : undefined}
          icon={coverage.unmappedMinor > 0 ? Link2 : undefined}
        />
      </dl>
    </section>
  );
}

function Fact({
  label, value, sub, href, icon: Icon,
}: {
  label: string;
  value: React.ReactNode;
  sub?: string;
  href?: string;
  icon?: typeof Link2;
}) {
  const body = (
    <>
      <dt className="text-[11px] font-bold text-muted">{label}</dt>
      <dd className="mt-1 text-base font-bold">{value}</dd>
      {sub && <dd className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-soft">{Icon && <Icon className="h-3 w-3" strokeWidth={2} aria-hidden />}{sub}</dd>}
    </>
  );
  return href ? (
    <Link href={href} className="block min-h-11 rounded-xl bg-sunken/70 px-3.5 py-3 transition-colors hover:bg-hover">{body}</Link>
  ) : (
    <div className="rounded-xl bg-sunken/70 px-3.5 py-3">{body}</div>
  );
}

/** سطرُ نقص: الاسمُ كاملاً، وعلّتُه، ونصيبُه، والفعلُ بجانبه. */
function GapRow({ gap, action }: { gap: RecipeGap; action: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3.5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="break-words text-sm font-bold">{gap.name}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
          <Badge tone={GAP_TONE[gap.kind]}>{GAP_LABEL[gap.kind]}</Badge>
          {gap.soldMinor === null
            ? <span>مبيعاته غير معروفة</span>
            : gap.soldMinor === 0
              ? <span>لم يُبع في {IMPACT_DAYS} يوماً</span>
              : <span><Money minor={gap.soldMinor} /> · <span className="nums">{(gap.shareBp ?? 0) < 10 ? "أقل من 0.1٪" : share(gap.shareBp ?? 0)}</span> من المبيعات</span>}
        </p>
      </div>
      {action && <div className="flex w-full justify-end sm:w-auto">{action}</div>}
    </li>
  );
}
