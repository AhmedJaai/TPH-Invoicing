import { redirect } from "next/navigation";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { Archive, BookOpen, Package } from "lucide-react";
import { db } from "@/db";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Badge, Callout, DataTable, EmptyState, LinkButton, LinkTabs, NoAccess, type Column } from "@/components/ui";
import { Money } from "@/components/money";
import { isStoredUnit, storedUnitLabel } from "@/lib/unit-conversion";
import { CATEGORY_LABEL, type ProductCategory } from "@/lib/products";
import { formatBp } from "@/lib/inventory/equation";
import { RetireItem, RetireItems } from "@/components/retire-item";
import { DirectionTag, RECIPE } from "@/components/inventory-ui";
import { PRODUCT, TIME, countNoun } from "@/lib/arabic";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

interface ItemRow {
  id: string;
  name: string;
  category: string;
  categoryLabel: string;
  unitLabel: string;
  inRecipes: number;
  lastVarianceMilli: number | null;
  lastVarianceBp: number | null;
  lastVarianceCostMinor: number | null;
  countedTimes: number;
}

type Show = "all" | "norecipe" | "uncounted" | "short";

/**
 * الأصناف — ما يُعَدّ على الرفّ.
 *
 * والعمودُ الذي يستحقّ النظر «في كم وصفة»: صنفٌ في صفر وصفات لا
 * يُحسَب له استهلاكٌ متوقَّع أبداً، فيظهر فرقُه كلَّ أسبوعٍ بحجم ما
 * اشتُري منه — وهو ليس فرقاً بل غيابَ وصفة. فله لسانُه في الترشيح.
 */
export default async function InventoryItemsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; sort?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/inventory/items");
  if (!can(user.role, "inventory:view")) {
    return (
      <PageShell user={user} width="wide" title="الأصناف">
        <NoAccess what="الجرد" />
      </PageShell>
    );
  }
  const { show: showParam, sort } = await searchParams;
  const show: Show = showParam === "norecipe" || showParam === "uncounted" || showParam === "short" ? showParam : "all";

  const rows = await db.execute<Record<string, unknown>>(sql`
    select p.id, p.name_ar, p.category, p.base_unit,
           -- القاعدةُ نفسها التي تمنع إخراجَه (retireStockItem): وصفاتٌ ساريةٌ لم تنتهِ
           (select count(distinct rv.recipe_id)::int
              from recipe_ingredients ri
              join recipe_versions rv on rv.id = ri.recipe_version_id
             where ri.product_id = p.id and rv.status = 'ACTIVE' and rv.effective_to is null) as in_recipes,
           (select count(*)::int from inventory_count_lines l
             where l.product_id = p.id and l.actual_milli is not null) as counted_times,
           last.variance_milli as last_milli,
           last.variance_bp as last_bp,
           last.variance_cost_minor as last_cost
      from products p
      left join lateral (
        select l.variance_milli, l.variance_bp, l.variance_cost_minor
          from inventory_count_lines l
          join inventory_counts c on c.id = l.count_id
         where l.product_id = p.id and c.status = 'FINALISED'
         order by c.period_end desc
         limit 1
      ) last on true
     where p.is_active and p.is_stock_item
     order by p.category, p.name_ar
  `);

  const all: ItemRow[] = rows.rows.map((r) => {
    const unit = isStoredUnit(r.base_unit) ? r.base_unit : "PIECE";
    const category = String(r.category);
    return {
      id: String(r.id),
      name: String(r.name_ar),
      category,
      categoryLabel: CATEGORY_LABEL[category as ProductCategory] ?? category,
      unitLabel: storedUnitLabel(unit),
      inRecipes: Number(r.in_recipes ?? 0),
      countedTimes: Number(r.counted_times ?? 0),
      lastVarianceMilli: r.last_milli === null || r.last_milli === undefined ? null : Number(r.last_milli),
      lastVarianceBp: r.last_bp === null || r.last_bp === undefined ? null : Number(r.last_bp),
      lastVarianceCostMinor: r.last_cost === null || r.last_cost === undefined ? null : Number(r.last_cost),
    };
  });

  const noRecipe = all.filter((r) => r.inRecipes === 0);
  /* آلةٌ في قائمة ما يُعدّ: لا وصفةَ لها ولا استهلاك */
  const equipment = noRecipe.filter((r) => r.category === "EQUIPMENT");
  const uncounted = all.filter((r) => r.countedTimes === 0);
  /* نقصٌ في آخر جردٍ مقفل — الأكبرُ أوّلاً حين لا يُختار ترتيب */
  const short = all
    .filter((r) => r.lastVarianceMilli !== null && r.lastVarianceMilli < 0)
    .sort((a, b) => (a.lastVarianceBp ?? 0) - (b.lastVarianceBp ?? 0));
  const items = show === "norecipe" ? noRecipe : show === "uncounted" ? uncounted : show === "short" ? short : all;

  /* من لا يرى المبالغ لا يُعرَض له عمودُ الكلفة — و`inventory:view` ليست `amounts:view` */
  const showAmounts = can(user.role, "amounts:view");
  /* «أضف وصفة» لمن يحرّر الوصفات — كانت تفتح لمدير المشتريات «خارج صلاحيتك» */
  const canRecipes = can(user.role, "recipe:edit");
  const canEdit = can(user.role, "recipe:edit");

  let columns: readonly Column<ItemRow>[] = [
    {
      key: "name", header: "الصنف", primary: true, sortBy: (r) => r.name,
      cell: (r) => (
        <span className="block min-w-0">
          <Link href={`/inventory/items/${r.id}`} className="break-words font-bold hover:text-accent">{r.name}</Link>
          <span className="mt-0.5 block text-[11px] font-normal text-muted"><T s="{0} · يُعدّ بوحدة {1}" a={[r.categoryLabel, r.unitLabel]} /></span>
        </span>
      ),
    },
    {
      key: "recipes", header: "في الوصفات", sortBy: (r) => r.inRecipes, sortFirst: "asc",
      cell: (r) => (
        r.inRecipes === 0 && r.category === "EQUIPMENT"
          ? <span className="text-muted">معدّات لا تُستهلك</span>
          : r.inRecipes === 0
          /* الشارةُ بابٌ إلى علاجها — الوصفات، لا خبرٌ يقف */
          ? canRecipes
            ? <Link href="/inventory/recipes" className="relative z-10 inline-flex min-h-11 items-center sm:min-h-0"><Badge tone="warn" dot>بلا وصفة، أضفها</Badge></Link>
            : <Badge tone="warn" dot>بلا وصفة</Badge>
          : <span className="text-ink-soft">{countNoun(r.inRecipes, RECIPE)}</span>
      ),
    },
    {
      key: "last", header: "آخر فرق",
      /* النقصُ الأكبر أوّلاً: نسبتُه سالبة، فتُعكس */
      sortBy: (r) => (r.lastVarianceBp === null ? null : -r.lastVarianceBp), sortFirst: "desc",
      cell: (r) => (
        r.lastVarianceBp === null && r.lastVarianceMilli === null
          ? <span className="text-muted">{r.countedTimes === 0 ? "لم يُعدّ بعد" : "لم يُحسب"}</span>
          : (
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <DirectionTag milli={r.lastVarianceMilli} />
              <span className="nums text-muted">{formatBp(r.lastVarianceBp)}</span>
              {showAmounts && r.lastVarianceCostMinor !== null && <Money minor={Math.abs(r.lastVarianceCostMinor)} currency />}
            </span>
          )
      ),
    },
    {
      key: "times", header: "العدّ", secondary: true, sortBy: (r) => r.countedTimes, sortFirst: "asc",
      cell: (r) => r.countedTimes === 0 ? <span className="text-muted">لم يُعدّ بعد</span> : <span className="text-ink-soft">{countNoun(r.countedTimes, TIME)}</span>,
    },
  ];

  /*
    ── ولِمَ الفعلُ هنا لا في صفحة الصنف ──

    من يراجع كتالوجاً مستورَداً يخرج منه عشرةَ أصنافٍ لا يشتريها —
    وذلك عشرُ صفحاتٍ تُفتَح وتُغلَق لو كان الفعلُ في صفحة الصنف.
  */
  /* وما بلا وصفةٍ وحده يُخرج (المكوّنُ في وصفةٍ سارية لا يُخرج)، فالزرُّ في تبويبه لا على كلّ سطرٍ من «الكل» */
  if (canEdit && show === "norecipe") {
    columns = [...columns, {
      key: "retire", header: "", wrap: true, align: "end",
      cell: (r) => <RetireItem productId={r.id} name={r.name} />,
    }];
  }

  return (
    <PageShell
      user={user}
      width="wide"
      title="الأصناف"
      intro="ما يُعدّ على الرف، ووحدة قياس كل صنف، وآخر فرق ظهر فيه."
    >
      {all.length > 0 && noRecipe.length === all.length && (
        <Callout
          tone="warn"
          icon={BookOpen}
          className="mb-6"
          title="لا توجد بعد وصفة لأي صنف هنا"
          action={canEdit ? <LinkButton href="/inventory/import#catalog" variant="primary" size="sm">ارفع كتالوج فودكس</LinkButton> : undefined}
        >
          هذه أصناف أُنشئت من فواتير المورّدين. وبدون وصفات لا يعرف النظام ما صُرف منها، وكتالوج فودكس ينشئ كل الوصفات دفعة واحدة.
        </Callout>
      )}

      {all.length > 0 && noRecipe.length < all.length && (
        /*
          ── الجوابُ قبل الجدول ──

          «ما الذي يفسد جردي من هذه الأصناف؟» صنفٌ بلا وصفة يظهر فرقاً كلَّ
          أسبوع بحجم ما اشتُري منه، وصنفٌ لم يُعدّ لا فرقَ له أصلاً.
        */
        <p className="mb-4 text-sm leading-relaxed text-ink-soft">
          <strong className="text-ink">{countNoun(all.length, PRODUCT)}</strong> على الرف.
          {noRecipe.length > 0
            ? <> <Link href="/inventory/items?show=norecipe" className="font-bold text-warn underline-offset-4 hover:underline">{countNoun(noRecipe.length, PRODUCT)} بلا وصفة</Link> تستخدمها، فكل ما اشتريته منها يظهر فرقاً؛ أضف وصفتها أو أخرجها من الجرد إن كانت لا تُستهلك (كالمعدّات).</>
            : " ولكل صنف وصفة تستخدمه."}
          {short.length > 0 && <> و<Link href="/inventory/items?show=short" className="font-bold text-danger underline-offset-4 hover:underline">{countNoun(short.length, PRODUCT)} نقصت في آخر جرد</Link>.</>}
        </p>
      )}

      {canEdit && equipment.length > 0 && (
        <Callout tone="info" icon={Archive} className="mb-4" title={`في القائمة ${countNoun(equipment.length, PRODUCT)} من المعدّات`} action={<RetireItems items={equipment.map((r) => ({ id: r.id, name: r.name }))} />}>
          {equipment.map((r) => r.name).join(" · ")}. لا تُستهلك فلا تُعدّ على الرف، وتبقى فواتيرها كما هي.
        </Callout>
      )}

      {all.length > 0 && (
        <div className="mb-4">
          <LinkTabs
            label="تصفية الأصناف"
            items={[
              { href: "/inventory/items", label: "الكل", count: all.length, active: show === "all" },
              { href: "/inventory/items?show=norecipe", label: "بلا وصفة", count: noRecipe.length, active: show === "norecipe" },
              { href: "/inventory/items?show=uncounted", label: "لم تُعدّ بعد", count: uncounted.length, active: show === "uncounted" },
              { href: "/inventory/items?show=short", label: "نقص في آخر جرد", count: short.length, active: show === "short" },
            ]}
          />
        </div>
      )}

      <DataTable
        columns={columns}
        rows={items}
        keyOf={(r) => r.id}
        hrefOf={(r) => `/inventory/items/${r.id}`}
        searchOf={(r) => `${r.name} ${r.categoryLabel} ${r.unitLabel}`}
        searchLabel="ابحث باسم الصنف أو تصنيفه"
        sort={sort ?? null}
        naturalOrder={show === "short" ? "الأكبر نقصاً أولاً" : "بالتصنيف ثم الاسم"}
        empty={
          all.length === 0 ? (
            <EmptyState
              icon={Package}
              title="لا توجد أصناف مخزون مسجّلة بعد."
              hint="كتالوج فودكس ينشئ أصناف المخزون ووصفاتها دفعة واحدة، كما تُنشأ أصناف من بنود فواتير المورّدين عند ربطها."
              action={canEdit ? <LinkButton href="/inventory/import#catalog" variant="primary" size="sm">ارفع كتالوج فودكس</LinkButton> : undefined}
            />
          ) : (
            <EmptyState
              compact
              icon={Package}
              title={show === "norecipe" ? "كل صنف له وصفة." : show === "short" ? "لم ينقص أي صنف في آخر جرد مقفل." : "عُدّ كل صنف مرة واحدة على الأقل."}
              hint={`عدد الأصناف ${countNoun(all.length, PRODUCT)}، وتجدها كلها في تبويب «الكل».`}
            />
          )
        }
      />
    </PageShell>
  );
}
