"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * رابطُ التنقّل: الصفحةُ تُطلب حين يقترب المؤشّرُ أو يلمس الإصبع — لا بعد أن يُضغط.
 *
 * بين اقتراب اليد والضغطة ربعُ ثانيةٍ كانت تذهب انتظاراً. وعمرُ ما طُلب ثلاثون ثانية
 * (`staleTimes` في `next.config.ts`) فلا تُعرض أرقامٌ أقدمُ منها، وكلُّ حفظٍ يمحوه (`router.refresh`).
 * ومن ابتعد عنه المؤشّرُ عاد رابطاً عاديّاً — فلا تُعاد صفحةٌ لا يريدها أحد.
 */
export function NavLink(props: ComponentProps<typeof Link>) {
  const [near, setNear] = useState(false);
  return <Link {...props} prefetch={near ? true : undefined} onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)} />;
}
