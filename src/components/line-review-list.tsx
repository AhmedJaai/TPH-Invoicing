import { ArrowLeft, Lock } from "lucide-react";
import Link from "next/link";
import { LINE, countNoun } from "@/lib/arabic";
import { formatMonth } from "@/lib/riyadh-time";
import type { LineReview, NameMisreadRow, QtySuspectRow } from "@/services/line-review.service";
import { Money } from "./money";
import { PostAction } from "./post-action";
import { SignalControls } from "./signal-controls";
import { Badge, Section } from "./ui";

/**
 * «مراجعة القراءة» — ما قرأته الآلةُ ويخالفه ما يعرفه النظام، في الأشهر كلّها، وبجانب كلٍّ دليلُه
 * وفعلُه. لا يُكتب شيءٌ إلّا بضغطة، ولكلّ ضغطةٍ تراجع: الدمجُ يُفكّ، والكمّيّةُ والعبوةُ تعودان.
 */
export function LineReviewList({ review, can }: {
  review: LineReview;
  can: { merge: boolean; quantity: boolean; pack: boolean };
}) {
  const { nameMisreads, qtySuspects, priceContradictions } = review;
  if (nameMisreads.length + qtySuspects.length + priceContradictions.length === 0) {
    return (
      <p className="rounded-xl border border-line bg-raised px-4 py-3 text-xs text-muted shadow-raised">
        لا يوجد بند يخالف ما يعرفه النظام عن أصنافه. كل اسم قُرئ معروف أو جديد فعلاً، وكل كمية توافق سعر صنفها.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {nameMisreads.length > 0 && (
        <Section title="أسماء قُرئت بصيغة أخرى" count={nameMisreads.length}
          hint="صنف جديد بلا ربط، وعند المورّد نفسه صنف معروف يشبهه. «هو نفسه» ينقل بنوده إلى الأصل فيرث ربطه، وتُكتب بالأصل كل فاتورة تأتي بهذه الصيغة.">
          <ul className="divide-y divide-line rounded-2xl border border-line bg-raised px-4 shadow-raised">
            {nameMisreads.map((m) => <NameRow key={m.supplierProductId} m={m} canMerge={can.merge} />)}
          </ul>
        </Section>
      )}

      {qtySuspects.length > 0 && (
        <Section title="كميات أو عبوات لا يصدّقها سعر الصنف" count={qtySuspects.length}
          hint="سعر الكيلو أو اللتر أو الحبة في البند ضعفا ما يدفعه المقهى لهذا الصنف عادةً أو نصفه. المجموع صحيح غالباً، والخطأ في الكمية أو في عبوة الربط.">
          <ul className="divide-y divide-line rounded-2xl border border-line bg-raised px-4 shadow-raised">
            {qtySuspects.map((s) => <QtyRow key={s.lineId} s={s} can={can} />)}
          </ul>
        </Section>
      )}

      {priceContradictions.length > 0 && (
        <Section title="ربط يخالفه السعر" count={priceContradictions.length}
          hint="صنف الجرد عند هذا المورّد بنصف سعره عند غيره أو بضعفه في كل بنوده. إمّا أنّ الربط بصنف آخر، أو أنّ العبوة خاطئة، أو أنّه أرخص حقاً.">
          <ul className="divide-y divide-line rounded-2xl border border-line bg-raised px-4 shadow-raised">
            {priceContradictions.map((c) => (
              <li key={c.key} className="py-3.5 text-xs">
                <p className="font-bold text-ink">{c.supplierName} · «{c.productName}» <span className="font-normal text-muted">({c.packText} للوحدة)</span></p>
                <p className="mt-1 text-ink-soft">{c.itemNames.map((n) => `«${n}»`).join("، ")} · {countNoun(c.lines, LINE)} · <Ratio ratio={c.ratio} /> عند المورّدين الآخرين</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Link href={`/purchases/invoices/${encodeURIComponent(c.invoiceId)}#lines`} className="inline-flex items-center gap-1 font-bold text-accent hover:underline">
                    افتح فاتورة {c.invoiceNumber}<ArrowLeft className="h-3 w-3" strokeWidth={2} aria-hidden />
                  </Link>
                  <SignalControls signalKey={c.key} dismissLabel="الربط صحيح، والسعر حقيقي" snoozeDays={30} />
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

const REASON: Record<NameMisreadRow["reason"], string> = {
  CODE: "رمز الصنف نفسه",
  SPACING: "الحروف نفسها بفراغ في غير موضعه",
  LETTERS: "الحروف نفسها، وأرقام العبوة سقطت من الاسم",
  NAME_AND_PRICE: "اسم قريب وسعر الوحدة نفسه",
};

function NameRow({ m, canMerge }: { m: NameMisreadRow; canMerge: boolean }) {
  return (
    <li className="py-3.5 text-xs">
      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-bold text-ink"><Money minor={m.valueMinor} /></span>
        <span className="text-muted">{countNoun(m.lines, LINE)} · {m.supplierName}</span>
        <Badge tone="accent">{REASON[m.reason]}</Badge>
      </div>
      <p className="text-ink">
        «<strong>{m.fromName}</strong>» هو على الأرجح «<strong>{m.intoName}</strong>»
        <span className="text-muted"> — {m.intoProductName ? `المربوط بـ«${m.intoProductName}»` : "الذي قيل إنه ليس مخزوناً"}</span>
      </p>
      {m.reason === "NAME_AND_PRICE" && m.unitMinor !== null && m.knownUnitMinor !== null && (
        <p className="mt-0.5 text-[11px] text-muted">سعر الوحدة <Money minor={m.unitMinor} /> هنا، و<Money minor={m.knownUnitMinor} /> في الأصل.</p>
      )}
      {canMerge && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <PostAction url="/api/supplier-item-merge" body={{ supplierId: m.supplierId, from: m.fromKey, into: m.intoKey }}
            undo={{ url: "/api/supplier-item-unmerge", body: { supplierId: m.supplierId, alias: m.fromKey } }}
            variant="primary" done="دُمج">
            هو نفسه، ادمجه
          </PostAction>
          <SignalControls signalKey={m.key} dismissLabel="ليسا صنفاً واحداً" snoozeDays={30} />
        </div>
      )}
    </li>
  );
}

function Ratio({ ratio }: { ratio: number }) {
  return ratio >= 1
    ? <span className="nums">{ratio.toFixed(1)} ضعف ما يُدفع</span>
    : <span className="nums">جزء من {Math.round(1 / ratio)} ممّا يُدفع</span>;
}

function QtyRow({ s, can }: { s: QtySuspectRow; can: { quantity: boolean; pack: boolean } }) {
  const p = s.proposal;
  return (
    <li className="py-3.5 text-xs">
      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-bold text-ink">{s.supplierName} · {s.invoiceNumber}</span>
        <span className="text-muted">{formatMonth(s.month)}</span>
        {s.closed && <Badge tone="muted"><Lock className="h-3 w-3" strokeWidth={2} aria-hidden /> شهر مقفل</Badge>}
      </div>
      <p className="text-ink">
        «{s.description}» · <span className="nums">{s.qtyText}</span> × <Money minor={s.unitMinor} /> = <Money minor={s.totalMinor} />
        <span className="text-muted"> · {s.packText} للوحدة في «{s.productName}»</span>
      </p>
      <p className="mt-0.5 text-[11px] text-muted">
        سعر وحدة الصنف فيه <Ratio ratio={s.ratio} /> عادةً{s.usualUnitMinor !== null && <> · المعتاد عند المورّد <Money minor={s.usualUnitMinor} /> للوحدة</>}.
      </p>
      <p className={`mt-1 font-bold ${p ? "text-ink" : "text-ink-soft"}`}>{p ? p.text : "لا دليل على التصحيح. قارن البند بالورقة."}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {p?.kind === "QTY" && !s.closed && can.quantity && (
          <PostAction url="/api/invoice-line" body={{ lineId: s.lineId, quantity: String(p.qtyMilli / 1000) }}
            undo={{ body: { lineId: s.lineId, quantity: s.qtyText === "غير معروفة" ? null : s.qtyText } }}
            variant="primary" done="صُحّحت الكمية">
            اجعل الكمية {p.qtyMilli / 1000}
          </PostAction>
        )}
        {p?.kind === "PACK" && s.packApply && s.packUndo && can.pack && (
          <PostAction url="/api/inventory/purchase-link" body={s.packApply} undo={{ body: s.packUndo }} variant="primary" done="صُحّحت العبوة">
            صحّح العبوة
          </PostAction>
        )}
        <Link href={`/purchases/invoices/${encodeURIComponent(s.invoiceId)}#lines`} className="inline-flex items-center gap-1 font-bold text-accent hover:underline">
          افتح الفاتورة<ArrowLeft className="h-3 w-3" strokeWidth={2} aria-hidden />
        </Link>
        <SignalControls signalKey={s.key} dismissLabel="القراءة صحيحة" snoozeDays={30} />
      </div>
      {s.closed && p?.kind === "QTY" && (
        <p className="mt-1.5 text-[11px] text-muted">الشهر مقفل، فلا تُكتب فيه الكمية. يُفتح الشهر من «الإقفال» ليُصحَّح ثم يُعاد إقفاله.</p>
      )}
    </li>
  );
}
