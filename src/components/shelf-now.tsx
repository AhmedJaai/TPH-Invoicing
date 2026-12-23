import Link from "next/link";
import { ArrowLeft, Package } from "lucide-react";
import { DataTable, LinkButton, Section, type Column } from "./ui";
import { T } from "@/components/i18n/t";
import { countNoun, DAY } from "@/lib/arabic";
import { readableQuantity } from "@/lib/finance/quantity";
import { COVER_WARN_DAYS, shelfNow, soldPastEmpty, type BalanceItem } from "@/lib/finance/stock-balance";
import { formatDay } from "@/lib/riyadh-time";
import { loadStockBalance } from "@/services/stock-balance.service";

/** ما يُعرض في صفحة الجرد — والباقي في «المشترى والمباع». */
const SHOWN = 12;

/**
 * «ماذا على الرف الآن؟» — بين جردين لا ينتظر المقهى عملاً بل جواباً. كانت الصفحةُ تعرض بعد الإقفال زرَّ
 * «ابدأ جرد هذا الأسبوع» لأسبوعٍ جُرد. والتقديرُ من `loadStockBalance` نفسِه (لا معادلةَ ثانية):
 * آخرُ عدٍّ يُصدَّق للصنف + ما اشتُري بعده − ما صرفته الوصفات، والأقربُ نفاداً أوّلاً.
 */
export async function ShelfNow({ showAmounts }: { showAmounts: boolean }) {
  const b = await loadStockBalance(null);
  const rows = shelfNow(b.items);
  if (rows.length === 0 || !b.countDay) return null;
  const columns: readonly Column<BalanceItem>[] = [
    { key: "name", header: "الصنف", primary: true, cell: (x) => <Link href={`/inventory/items/${x.productId}`} className="font-bold hover:text-accent"><bdi>{x.name}</bdi></Link> },
    { key: "left", header: "على الرف", numeric: true, cell: (x) => (soldPastEmpty(x.cover) ? <span className="text-muted">غير معروف</span> : readableQuantity(x.cover!.onShelfMilli, x.baseUnit)) },
    { key: "use", header: "يُصرف يومياً", numeric: true, secondary: true, cell: (x) => <span className="text-muted">{readableQuantity(x.cover!.dailyUseMilli, x.baseUnit)}</span> },
    {
      key: "days", header: "يكفي", numeric: true,
      cell: (x) => {
        const d = x.cover!.daysLeft!;
        /* يُباع كلَّ يوم: ليس «نفد»، بل عدٌّ أو شراءٌ ناقص */
        if (soldPastEmpty(x.cover)) return <span className="font-bold text-warn">عُدّه من جديد</span>;
        return <span className={d < COVER_WARN_DAYS ? "font-bold text-warn" : ""}>{d === 0 ? "نفد أو يكاد" : countNoun(d, DAY)}</span>;
      },
    },
  ];
  return (
    <Section
      title="على الرف الآن (تقدير)" icon={Package}
      hint={`من آخر عدّ لكل صنف (آخر جرد ${formatDay(b.countDay)}): المعدود، وما اشتُري بعده، ناقصاً ما صُرف بعده. والأيام بمتوسط صرف آخر أربعة أسابيع، من الوصفات مضبوطاً بما خرج فعلاً في الجرود السابقة. فاتورة لم تُربط بصنفها تجعل الصنف يبدو أقل مما على الرف.`}
      action={<LinkButton href="/inventory/order" size="sm" variant="secondary">قائمة الطلب</LinkButton>}
    >
      <DataTable columns={columns} rows={rows.slice(0, SHOWN)} keyOf={(x) => x.productId} hrefOf={(x) => `/inventory/items/${x.productId}`} />
      {rows.length > SHOWN && showAmounts && (
        <Link href="/finance/stock" className="mt-2 inline-flex min-h-11 items-center gap-1 text-xs font-bold text-accent hover:underline sm:min-h-0">
          <span><T s="كل الأصناف ({0})" a={[<span key="0" className="nums nums-count">{rows.length}</span>]} /></span>
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        </Link>
      )}
    </Section>
  );
}
