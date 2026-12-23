"use client";

import { useState, useTransition } from "react";
import { rememberDesign } from "@/app/design/actions";
import { toast } from "@/components/ui-client";
import type { DesignVersion } from "@/lib/design-version";

/** اختيارُ النسخة — من الإعدادات ومن شريط التجربة، وتبقى في صفحتك. */
export function useDesignChoice(version: DesignVersion | null) {
  const [busy, start] = useTransition();
  const [aim, setAim] = useState<DesignVersion | null>(version);

  function choose(next: DesignVersion | null) {
    if (busy || next === version) return;
    setAim(next);
    start(async () => {
      try {
        await rememberDesign(next);
      } catch {
        toast({ tone: "danger", title: "لم يتغيّر الشكل", body: "تحقّق من الاتصال ثم اختره مرة أخرى." });
      }
    });
  }

  return { shown: busy ? aim : version, busy, choose };
}
