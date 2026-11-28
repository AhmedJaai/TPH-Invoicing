import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { BookOpen, CircleCheck, Link2 } from "lucide-react";
import { EmptyState, LinkButton, NoAccess, Section } from "@/components/ui";
import { Money } from "@/components/money";
import { share } from "@/components/loss-trend";
import { loadSalesImpact } from "@/services/recipe-impact.service";
import { suggestProduct } from "@/lib/inventory/pos-suggest";
import { loadInventorySetup } from "@/services/inventory-overview.service";
import { PRODUCT, countNoun } from "@/lib/arabic";
import { PosProductMapping } from "@/components/pos-product-mapping";
import { unmappedPosProducts } from "@/services/inventory.service";

export const dynamic = "force-dynamic";

/**
 * «منتجات تحتاج ربطاً».
 *
 * ويُربَط الصنفُ **مرّةً واحدة** فيُتذكَّر: الربطُ على معرّفه عند فودكس
 * لا على اسمه، فتغيُّرُ الاسم في القائمة لا يُبطله. والدرسُ من طابور
 * البنك: ثلاثٌ وأربعون حركةً أكّدها أحمد بيده كانت تعود إليه كلَّ مرّة
 * لأنّ الشرط كان يقرأ عموداً آخر.
 */
export default async function PosMappingPage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/inventory/mapping");
  if (!can(user.role, "inventory:view")) {
    return (
      <PageShell user={user} width="page" title="منتجات تحتاج إلى ربط">
        <NoAccess what="الجرد" />
      </PageShell>
    );
  }

  const [rows, menuProducts, setup, impact] = await Promise.all([
    unmappedPosProducts(),
    db.select({ id: products.id, nameAr: products.nameAr })
      .from(products)
      .where(and(eq(products.isActive, true), eq(products.isMenuItem, true)))
      .orderBy(asc(products.nameAr)),
    loadInventorySetup(),
    /* كلُّ ما بِيع منذ البداية — القائمةُ تجمع مبيعَ كلّ منتجٍ منذ البداية أيضاً */
    loadSalesImpact("1900-01-01"),
  ]);
  const unmappedMinor = rows.reduce((n, r) => n + r.soldMinor, 0);
  const total = impact.totalMinor;
  const unmappedBp = total && total > 0 ? Math.round((unmappedMinor * 10_000) / total) : null;
  const options = menuProducts.map((p) => ({ id: p.id, name: p.nameAr }));
  const suggested = rows.filter((r) => suggestProduct(r.name, options) !== null).length;

  return (
    <PageShell
      user={user}
      width="page"
      title="منتجات تحتاج إلى ربط"
      intro="اربط كل منتج مرة واحدة ليتعرّف عليه النظام في كل استيراد قادم. يعتمد الربط على رقم المنتج في فودكس لا على اسمه."
      actions={can(user.role, "recipe:edit") ? <LinkButton href="/inventory/recipes" size="sm" icon={BookOpen}>الوصفات</LinkButton> : undefined}
    >
      {rows.length === 0 ? (
        setup.sales === 0 ? (
          <EmptyState
            icon={Link2}
            title="لا توجد مبيعات مستوردة بعد."
            hint="هنا يظهر كل منتج بيع في فودكس وليس له صنف مقابل عندنا، مرتباً من الأكثر مبيعاً. وإذا رفعت الكتالوج قبل المبيعات فلن تحتاج إلى ربط شيء تقريباً."
            action={<LinkButton href="/inventory/import#sales" variant="primary" size="sm">ارفع ملف المبيعات</LinkButton>}
          />
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-ok/25 bg-ok-bg px-5 py-6">
            <CircleCheck className="h-6 w-6 shrink-0 text-ok" strokeWidth={2} aria-hidden />
            <div>
              <p className="text-sm font-bold text-ok">كل ما بيع مربوط بصنف عندنا.</p>
              <p className="mt-0.5 text-xs text-ink-soft">الربط وحده لا يكفي، فكل صنف يحتاج أيضاً إلى وصفة سارية ليُحسب استهلاكه.</p>
            </div>
          </div>
        )
      ) : (
        <>
          {/* الجوابُ أوّلاً: كم بقي، وكم يمثّل من المبيعات، وكم منه يُربط بضغطة */}
          <section aria-labelledby="unmapped-title" className="mb-8 rounded-2xl border border-warn/25 bg-warn-bg/60 p-5 sm:p-6">
            <p className="text-xs font-bold text-warn">خارج حساب الاستهلاك</p>
            <h2 id="unmapped-title" className="mt-1 text-xl font-bold leading-snug sm:text-2xl">
              {countNoun(rows.length, PRODUCT)} بلا صنف مقابل
              {unmappedMinor > 0 && <>، بيع منها <Money minor={unmappedMinor} />{unmappedBp !== null && <> (<span className="nums">{unmappedBp < 10 ? "أقل من 0.1٪" : share(unmappedBp)}</span> من كل المبيعات)</>}</>}.
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              {suggested > 0
                ? `${countNoun(suggested, PRODUCT)} لها مقابل بالاسم نفسه، فتُربط بضغطة واحدة. والباقي اختر مقابله أو أنشئ له صنفاً. بعد الربط يحتاج الصنف إلى وصفة سارية ليُحسب استهلاكه.`
                : "اختر لكل منتج الصنف المقابل عندنا، أو أنشئ له صنفاً. بعد الربط يحتاج الصنف إلى وصفة سارية ليُحسب استهلاكه."}
            </p>
          </section>
          <Section title="غير المربوطة" count={rows.length} className="mt-0!" hint="مرتبة بالمبيعات، فأولها أكبرها أثراً في الحساب.">
            <PosProductMapping
              rows={rows}
              menuProducts={options}
              canEdit={can(user.role, "recipe:edit")}
              totalSalesMinor={total}
            />
          </Section>
        </>
      )}
    </PageShell>
  );
}
