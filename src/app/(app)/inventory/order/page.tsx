import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardList, PackageCheck, PackageSearch } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { DataTable, EmptyState, LinkButton, LinkTabs, NoAccess, Section, type Column } from "@/components/ui";
import { Money } from "@/components/money";
import { OrderList } from "@/components/order-list";
import { DAY, PRODUCT, SUPPLIER, countNoun, countNounGen } from "@/lib/arabic";
import { readableQuantity } from "@/lib/finance/quantity";
import type { LongCover } from "@/lib/finance/stock-balance";
import { lastBoughtWords, type PastEmpty } from "@/lib/inventory/past-empty";
import { ORDER_HORIZONS, ORDER_LEAD_DAYS } from "@/lib/inventory/order-list";
import { formatDay } from "@/lib/riyadh-time";
import { loadOrderList } from "@/services/order-list.service";

export const dynamic = "force-dynamic";

const HORIZON_LABEL: Record<(typeof ORDER_HORIZONS)[number], string> = { 7: "ينفد خلال أسبوع", 14: "ينفد خلال أسبوعين" };

/**
 * قائمة الطلب — ما ينفد قريباً، مجموعاً بمورّده، بكمّيّةٍ مقترحة تُعدَّل ورسالةٍ تُنسخ.
 * قراءةٌ فقط: الكمّيّاتُ المعدَّلة في المتصفّح وحده، ولا يُرسَل شيء (`lib/inventory/order-list.ts`).
 */
export default async function OrderListPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/inventory/order");
  if (!can(user.role, "inventory:view")) {
    return <PageShell user={user} title="قائمة الطلب"><NoAccess what="قائمة الطلب" /></PageShell>;
  }
  const q = await searchParams;
  const horizon = ORDER_HORIZONS.find((d) => String(d) === q.days) ?? ORDER_HORIZONS[0];
  const view = await loadOrderList({ horizonDays: horizon });
  const lines = view.groups.reduce((s, g) => s + g.lines.length, 0);
  const known = view.groups.filter((g) => g.supplierId !== null).length;

  return (
    <PageShell
      user={user}
      title="قائمة الطلب"
      eyebrow={view.countDay ? <>من جرد <bdi>{formatDay(view.countDay)}</bdi></> : undefined}
      intro={`ما قد ينفد قريباً، مجموعاً حسب المورد الذي اشتريته منه آخر مرة. الكمية المقترحة تكفي ${countNounGen(ORDER_LEAD_DAYS, DAY)} للتوصيل ثم حتى موعد شرائك التالي للصنف نفسه، مقرّبة إلى العبوة الكاملة. عدّلها ثم انسخ الرسالة؛ لا يُرسل شيء من هنا.`}
    >
      <LinkTabs
        label="المدة"
        items={ORDER_HORIZONS.map((d) => ({ href: d === ORDER_HORIZONS[0] ? "/inventory/order" : `/inventory/order?days=${d}`, label: HORIZON_LABEL[d], active: d === horizon }))}
      />

      {view.countDay === null ? (
        <div className="mt-5">
          <EmptyState
            icon={ClipboardList}
            title="لم يُعدّ الرف بعد، فلا يُعرف ما ينفد."
            hint="تُبنى القائمة على آخر جرد: المعدود، وما اشتُري بعده، وما صُرف منه. ابدأ جرد الأسبوع، أو أدخل جرد فودكس."
            action={can(user.role, "inventory:count") ? <LinkButton href="/inventory" size="sm" variant="primary">ابدأ الجرد</LinkButton> : undefined}
          />
        </div>
      ) : lines === 0 ? (
        <div className="mt-5">
          <EmptyState
            icon={PackageCheck}
            title={`لا شيء ${HORIZON_LABEL[horizon]}.`}
            hint={`قيس ${countNoun(view.measured, PRODUCT)} من جرد ${formatDay(view.countDay)} ومتوسط صرف آخر أربعة أسابيع. ما لم يُعدّ أو لا وصفة له لا يدخل القائمة.`}
            action={horizon === ORDER_HORIZONS[0] ? <LinkButton href="/inventory/order?days=14" size="sm">انظر ما ينفد خلال أسبوعين</LinkButton> : undefined}
          />
        </div>
      ) : (
        <>
          <p className="mt-4 text-sm text-ink-soft">
            {`${countNoun(lines, PRODUCT)} ${known > 0 ? `عند ${countNounGen(known, SUPPLIER)}` : ""}${view.groups.some((g) => g.supplierId === null) ? "، وبعضها بلا مورد معروف" : ""}. تقدير من آخر جرد وبسعر آخر فاتورة؛ وفاتورة لم تُربط بصنفها تجعله يبدو أقل مما على الرف.`}
          </p>
          <OrderList groups={view.groups} showMoney={can(user.role, "amounts:view")} />
        </>
      )}

      {view.recount.length > 0 && <Recount items={view.recount} />}

      {view.enough.length > 0 && <Enough items={view.enough} showMoney={can(user.role, "amounts:view")} />}
    </PageShell>
  );
}

/** بِيعت ورفُّها فارغٌ في الحساب — لا كمّيّةَ تُقترح لها: تقديرُها كذّبه البيع. وتُرى هنا لئلّا يُظنّ أنّها لا تلزم. */
function Recount({ items }: { items: readonly PastEmpty[] }) {
  const columns: Column<PastEmpty>[] = [
    { key: "name", header: "الصنف", primary: true, cell: (x) => <Link href={`/inventory/items/${x.productId}`} className="font-bold hover:text-accent"><bdi>{x.name}</bdi></Link> },
    { key: "count", header: "آخر عدّ", numeric: true, cell: (x) => <><span className="nums">{readableQuantity(x.countedMilli, x.baseUnit)}</span> <bdi className="block text-xs text-muted">{formatDay(x.countDay)}</bdi></> },
    { key: "beyond", header: "بيع فوق ما على الرف", numeric: true, headline: true, cell: (x) => readableQuantity(x.beyondMilli, x.baseUnit) },
    { key: "last", header: "آخر شراء", wrap: true, cell: (x) => <span className="text-xs text-ink-soft">{lastBoughtWords(x.last)}</span> },
  ];
  return (
    <Section
      id="recount" title="عُدّها قبل أن تطلبها" icon={PackageSearch} count={items.length}
      hint="بيع منها أكثر مما عُدّ على الرف وما سُجّل شراؤه بعده. فإما أن شراءً وصل ولم تُسجّل فاتورته، وإما أن آخر عدّ كان ناقصاً. لذلك لا نقترح كمية حتى تُعدّ أو تصل فاتورتها."
    >
      <DataTable columns={columns} rows={items} keyOf={(x) => x.productId} />
    </Section>
  );
}

/** ما يكفي طويلاً — يُرى قبل الطلب لا بعده: كلُّ عبوةٍ تُزاد عليه مالٌ يقف على الرفّ. */
function Enough({ items, showMoney }: { items: readonly LongCover[]; showMoney: boolean }) {
  const columns: Column<LongCover>[] = [
    { key: "name", header: "الصنف", primary: true, cell: (x) => <Link href={`/inventory/items/${x.productId}`} className="font-bold hover:text-accent"><bdi>{x.name}</bdi></Link> },
    { key: "days", header: "يكفي", numeric: true, cell: (x) => countNoun(x.daysLeft, DAY) },
    { key: "left", header: "على الرف", numeric: true, cell: (x) => readableQuantity(x.onShelfMilli, x.baseUnit) },
    ...(showMoney ? [{ key: "value", header: "قيمته", numeric: true, cell: (x: LongCover) => <Money minor={x.onShelfMinor} /> }] : []),
  ];
  return (
    <Section
      id="enough" title="يكفي أكثر من شهرين، فلا تطلبه الآن" icon={PackageCheck} count={items.length}
      hint="بمتوسط صرف آخر أربعة أسابيع. والبن خاصة تقل جودته مع الوقت، فالأفضل أن يُشترى منه ما يكفي أسابيع لا شهوراً."
    >
      <DataTable columns={columns} rows={items} keyOf={(x) => x.productId} />
    </Section>
  );
}
