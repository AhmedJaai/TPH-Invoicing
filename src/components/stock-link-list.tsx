"use client";

import { LINE, countNounGen } from "@/lib/arabic";
import { useState } from "react";
import { Scale } from "lucide-react";
import { LinkRow } from "./inventory-purchase-links";
import { PostAction } from "./post-action";
import { ItemKindPicker } from "./item-kind-picker";
import { SupplierItemRename } from "./supplier-item-rename";
import { ITEM_KIND_LABEL } from "@/lib/finance/item-kind";
import { Badge } from "./ui";
import type { StockItemOption } from "@/services/inventory-purchase-link.service";
import type { StockLinkRow } from "@/services/stock-link.service";
import { T } from "@/components/i18n/t";

/**
 * بنودُ الفواتير صفّاً صفّاً مرتَّبةً بقيمتها — بجانب كلٍّ دليلُه وفعلُه.
 * نموذجُ الربط هو نموذجُ الجرد نفسُه (`LinkRow`): يُقترَح فيه الصنفُ والعبوة، ولا يُكتب إلّا بضغطة.
 * وما ليس مخزوناً يُقال ما هو، فيذهب ثمنُه إلى بابه في الربح (`ItemKindPicker`).
 */
export function StockLinkList({ rows, options, canEdit, canSetKind, canRename = false }: {
  rows: readonly StockLinkRow[];
  options: StockItemOption[];
  canEdit: boolean;
  /** النوعُ يغيّر رقمَ الربح — بصلاحيةِ تصحيح الفاتورة لا بصلاحية الجرد. */
  canSetKind: boolean;
  /** للجديد: اسمُه أوّلُ اسمٍ كُتب له، وقد يكون قُرئ خطأً — يُصحَّح قبل أن يُبنى عليه ربط. */
  canRename?: boolean;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const picker = (r: StockLinkRow) => <ItemKindPicker supplierProductId={r.supplierProductId} name={r.displayName} current={r.kind} suggested={r.suggestedKind} />;
  return (
    <>
      {saved && <p role="status" className="mb-2 text-xs font-medium text-ok">{saved}</p>}
      <ul className="divide-y divide-line rounded-2xl border border-line bg-raised px-4 shadow-raised">
        {rows.map((r) => (
          <li key={r.supplierProductId} className="py-3.5">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] empty:hidden">
              {r.evidence && (
                <Badge tone="accent">
                  <T s="{0}فودكس: «{1}» في {2} بالمبلغ نفسه" a={[<Scale key="0" className="h-3 w-3" strokeWidth={2} aria-hidden />, r.evidence.productName, countNounGen(r.evidence.matches, LINE)]} /></Badge>
              )}
              {r.notStock && <Badge tone="muted">{r.kind ? ITEM_KIND_LABEL[r.kind] : "ليس مخزوناً"}</Badge>}
            </div>
            <LinkRow
              row={r}
              options={options}
              canEdit={canEdit && !r.notStock}
              onSaved={setSaved}
              fold
              valueMinor={r.valueMinor}
              actions={canSetKind && r.status !== "LINKED" ? picker(r) : undefined}
            />
            {canSetKind && r.notStock && r.status !== "LINKED" && <div className="mt-2">{picker(r)}</div>}
            {canRename && <SupplierItemRename supplierProductId={r.supplierProductId} name={r.displayName} />}
          </li>
        ))}
      </ul>
    </>
  );
}

/** «أقِرّ الجاهز»: ما اتّفق عليه دليلُ فودكس صنفاً وعبوةً بشاهدَين فأكثر. الخادمُ يعيد الاشتقاق. */
export function ApproveReady({ ids, count }: { ids: readonly string[]; count: number }) {
  return (
    <PostAction url="/api/finance/stock-links" body={{ ids }} variant="primary" size="md" done="رُبطت البنود">
      <T s="اعتمد الـ{0} الجاهزة" a={[count]} /></PostAction>
  );
}
