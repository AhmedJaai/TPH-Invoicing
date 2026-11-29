"use client";

import { useId, useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { buttonClass } from "./ui-tokens";

/**
 * أدواتُ التصفية تُطوى على الجوّال خلف زرٍّ يقول كم منها فعّال.
 *
 * على شاشةٍ عرضُها ٣٧٥ كانت ألسنةُ السداد وأربعُ قوائم وأربعةُ مفاتيح تملأ الشاشة
 * قبل أوّل فاتورة — فيمرّر صاحبُ العمل ليصل إلى ما جاء من أجله. فالنتائجُ أوّلاً،
 * والتصفيةُ ضغطةٌ واحدة؛ والفعّالُ منها ظاهرٌ رقاقاتٍ فوقها يُزال كلٌّ بضغطة.
 * وعلى الحاسوب تبقى مبسوطةً كما هي: المساحةُ تتّسع لها.
 */
export function FilterDrawer({
  active,
  children,
}: {
  /** كم مرشِّحاً فعّالاً داخلها — يُقرأ على الزرّ قبل أن يُفتح */
  active: number;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={`${buttonClass("secondary", "md")} w-full justify-between sm:hidden`}
      >
        <span className="inline-flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4" strokeWidth={2} aria-hidden />
          التصفية والترتيب
          {active > 0 && (
            <span className="nums rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-accent-ink">
              {active}
              <span className="sr-only"> فعّالة</span>
            </span>
          )}
        </span>
        <ChevronDown className={`h-4 w-4 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} strokeWidth={2} aria-hidden />
      </button>
      <div id={id} className={open ? "mt-3 sm:mt-0" : "hidden sm:block"}>
        {children}
      </div>
    </>
  );
}
