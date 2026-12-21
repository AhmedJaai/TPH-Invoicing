import Link from "next/link";
import { CircleCheck } from "lucide-react";
import { FlowItem } from "@/components/ui";
import { Money } from "@/components/money";
import { InvoiceKindChoice } from "@/components/invoice-kind-choice";
import { formatDay } from "@/lib/riyadh-time";
import { loadEquipmentQuestions } from "@/services/non-stock.service";

/**
 * «ما هذه الفاتورة؟» — بضاعةٌ أم تجهيزٌ أم مصروفُ تشغيل. والجوابُ يُحفظ أيّاً كان فلا يُسأل عنها
 * ثانية (`setInvoiceKind`)، ويُغيَّر من صفحة الفاتورة.
 */
export async function EquipmentWorkspace({ canEdit }: { canEdit: boolean }) {
  const rows = await loadEquipmentQuestions();
  if (rows.length === 0) {
    return (
      <p role="status" className="flex items-center gap-2 rounded-xl border border-ok/25 bg-ok-bg px-4 py-3 text-xs font-bold text-ok">
        <CircleCheck className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
        أجبت عنها كلها.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
      {rows.map((r) => (
        <FlowItem key={r.invoiceId} scope="equipment" id={r.invoiceId}>
          <li className="px-4 py-3.5 sm:px-5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <Link href={`/purchases/invoices/${r.invoiceId}`} className="block truncate text-[14px] font-bold hover:text-accent">{r.supplierName}</Link>
                <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-ink-soft" dir="auto">{r.what ?? "لم تُقرأ بنودها. افتحها لترى ما فيها."}</p>
                <p className="mt-0.5 text-[11px] text-muted">{formatDay(r.day)}</p>
              </div>
              <p className="shrink-0 text-sm font-bold"><Money minor={r.netMinor} /></p>
            </div>
            {canEdit && (
              <div className="mt-3"><InvoiceKindChoice invoiceId={r.invoiceId} current="GOODS" known={false} /></div>
            )}
          </li>
        </FlowItem>
      ))}
    </ul>
  );
}
