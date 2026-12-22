import Link from "next/link";
import { ArrowLeft, Check, ShoppingBasket, Undo2 } from "lucide-react";
import { PostAction } from "./post-action";
import { SignalControls } from "./signal-controls";
import { buttonClass } from "./ui";
import { ALERT, countNoun } from "@/lib/arabic";
import { overdueAlerts, PURCHASE_ALERT_KINDS, PURCHASE_ALERT_TEXT, type PurchaseDesk, type RoutedAlert } from "@/lib/purchase-alerts";
import { formatDay, todayInRiyadh } from "@/lib/riyadh-time";
import { purchaseDesk } from "@/lib/work";
import { T } from "@/components/i18n/t";

/**
 * تنبيهاتُ المشتريات من جهة صاحب المقهى — هي عند مسؤولها، ولا يخفى منها شيءٌ عنه.
 *
 * لوحُ البند: ما أعاده بسببه وما أهمله أسبوعاً، ولكلٍّ سجلُّه و«أعده إليه» و«أسكتها». والقائمةُ في آخر
 * الصفحة: كلُّ ما عنده الآن وما قال إنّه عالجه — تُفتح ولا تُعدّ.
 */
export async function PurchaseReturnedWorkspace({ canEdit }: { canEdit: boolean }) {
  const desk = await purchaseDesk();
  if (!desk) return null;
  const overdue = overdueAlerts(desk, todayInRiyadh());
  return (
    <div className="space-y-6">
      {desk.returned.length > 0 && <OwnerGroup title="أعادها إليك" rows={desk.returned} canEdit={canEdit} sendBack="أعده إليه" />}
      {overdue.length > 0 && <OwnerGroup title="عنده منذ أسبوع أو أكثر" rows={overdue} canEdit={canEdit} sendBack="انتظره أسبوعاً آخر" />}
    </div>
  );
}

function OwnerGroup({ title, rows, canEdit, sendBack }: { title: string; rows: readonly RoutedAlert[]; canEdit: boolean; sendBack: string }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-xs font-bold text-ink-soft">{title} <span className="nums text-muted">({rows.length})</span></h3>
      <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised">
        {rows.map((a) => (
          <li key={a.id} className="px-4 py-3.5">
            <p className="text-[11px] font-bold text-muted">{PURCHASE_ALERT_TEXT[a.kind].heading}</p>
            <p className="mt-0.5 text-[13px] font-bold leading-snug">{a.title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{a.detail}</p>
            {a.note && (
              <p className="mt-2 rounded-lg bg-sunken/70 px-3 py-2 text-[13px] leading-relaxed">
                «{a.note}»<span className="mt-0.5 block text-[11px] text-muted">{a.answeredBy ?? "مسؤول المشتريات"}{a.answeredOn ? ` · ${formatDay(a.answeredOn)}` : ""}</span>
              </p>
            )}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <Link href={a.href} className={buttonClass("subtle", "sm")}>افتح السجل<ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /></Link>
              {canEdit && (
                <PostAction url="/api/purchase-alerts" body={{ id: a.id }} variant="quiet">
                  <T s="{0}{1}" a={[<Undo2 key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />, sendBack]} /></PostAction>
              )}
              {canEdit && <SignalControls signalKey={a.signalKey} compact />}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** «عند مسؤول المشتريات» — في آخر «يحتاج قرارك»، خارج العدد. وما حلّه صاحبُ المقهى بنفسه يخفيه عنه من هنا. */
export function PurchaseDeskList({ desk, canEdit }: { desk: PurchaseDesk; canEdit: boolean }) {
  if (desk.waiting.length + desk.done.length === 0) return null;
  return (
    <details className="mt-8">
      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-bold text-ink-soft hover:text-ink">
        <ShoppingBasket className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
        <span>
          {desk.waiting.length > 0
            ? <T s="عند مسؤول المشتريات: {0}، وخارج العدد" a={[countNoun(desk.waiting.length, ALERT)]} />
            : <T s="عالج مسؤول المشتريات كل تنبيهاته" />}
        </span>
      </summary>
      <div className="mt-2 divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised">
        {PURCHASE_ALERT_KINDS.map((kind) => {
          const waiting = desk.waiting.filter((a) => a.kind === kind);
          const done = desk.done.filter((a) => a.kind === kind);
          if (waiting.length + done.length === 0) return null;
          return (
            <section key={kind} className="px-4 py-3" aria-label={PURCHASE_ALERT_TEXT[kind].heading}>
              <h3 className="text-[11px] font-bold text-muted">{PURCHASE_ALERT_TEXT[kind].heading}</h3>
              <ul className="mt-1 divide-y divide-line-soft">
                {[...waiting, ...done].map((a) => {
                  const settled = done.includes(a);
                  return (
                    <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                      <span className="min-w-0 flex-1 basis-56">
                        <Link href={a.href} className="text-[13px] font-bold leading-snug hover:text-accent">{a.title}</Link>
                        <span className="block text-[11px] leading-relaxed text-muted">{a.detail}</span>
                      </span>
                      <span className={`text-[11px] font-bold ${settled ? "text-ok" : a.cameBack ? "text-warn" : "text-muted"}`}>
                        {settled ? `قال إنه عالجه${a.answeredOn ? ` ${formatDay(a.answeredOn)}` : ""}`
                          : a.cameBack ? "قال إنه عالجه وما زال قائماً"
                          : a.waitingSince ? `عنده منذ ${formatDay(a.waitingSince)}` : "في رابطه، ويُنبَّه به صباحاً"}
                      </span>
                      {canEdit && !settled && (
                        <PostAction url="/api/signal" body={{ key: a.signalKey, action: "dismiss" }} undo={{ body: { key: a.signalKey, action: "reopen" } }} variant="quiet" label={`محلول، أخفه عنه: ${a.title}`}>
                          <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />محلول، أخفه عنه
                        </PostAction>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </details>
  );
}
