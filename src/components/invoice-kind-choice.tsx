import { PostAction } from "@/components/post-action";
import { INVOICE_KINDS, INVOICE_KIND_LABEL, type InvoiceKind } from "@/lib/finance/invoice-kind";

/**
 * «ما هي هذه الفاتورة؟» — الأجوبةُ كلُّها بضغطةٍ واحدة، ويُتراجع عنها من الإشعار.
 * واحدةٌ لسؤال «يحتاج قرارك» ولصفحة الفاتورة. `known` = حُكم عليها، فلا يُعرض نوعُها جواباً.
 */
export function InvoiceKindChoice({ invoiceId, current, known }: { invoiceId: string; current: InvoiceKind; known: boolean }) {
  return (
    <div className="flex flex-wrap gap-2">
      {INVOICE_KINDS.filter((kind) => !(known && kind === current)).map((kind) => (
        <PostAction
          key={kind}
          url="/api/invoice-kind"
          body={{ invoiceId, kind }}
          undo={kind === current ? undefined : { body: { invoiceId, kind: current } }}
          variant="secondary"
          done="حُفظ نوعها"
        >
          {INVOICE_KIND_LABEL[kind]}
        </PostAction>
      ))}
    </div>
  );
}
