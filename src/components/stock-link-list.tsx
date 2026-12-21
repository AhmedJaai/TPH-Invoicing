"use client";

import { LINE, countNounGen } from "@/lib/arabic";
import { useState } from "react";
import { Scale } from "lucide-react";
import { LinkRow } from "./inventory-purchase-links";
import { PostAction } from "./post-action";
import { SignalControls } from "./signal-controls";
import { Badge } from "./ui";
import type { StockItemOption } from "@/services/inventory-purchase-link.service";
import type { StockLinkRow } from "@/services/stock-link.service";
import { T } from "@/components/i18n/t";

/**
 * بنودُ الفواتير صفّاً صفّاً مرتَّبةً بقيمتها — بجانب كلٍّ دليلُه وفعلُه.
 * نموذجُ الربط هو نموذجُ الجرد نفسُه (`LinkRow`): يُقترَح فيه الصنفُ والعبوة، ولا يُكتب إلّا بضغطة.
 */
export function StockLinkList({ rows, options, canEdit, notStockKeys }: {
  rows: readonly StockLinkRow[];
  options: StockItemOption[];
  canEdit: boolean;
  notStockKeys: Readonly<Record<string, string>>;
}) {
  const [saved, setSaved] = useState<string | null>(null);
  const controls = (r: StockLinkRow) => (
    <SignalControls signalKey={notStockKeys[r.supplierProductId]} silenced={r.notStock} dismissLabel="ليس مخزوناً" snoozeDays={30} compact />
  );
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
              {r.notStock && <Badge tone="muted">ليس مخزوناً</Badge>}
            </div>
            <LinkRow
              row={r}
              options={options}
              canEdit={canEdit && !r.notStock}
              onSaved={setSaved}
              fold
              valueMinor={r.valueMinor}
              actions={canEdit && r.status !== "LINKED" ? controls(r) : undefined}
            />
            {canEdit && r.notStock && r.status !== "LINKED" && <div className="mt-1">{controls(r)}</div>}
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
