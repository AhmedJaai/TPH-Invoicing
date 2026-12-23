"use server";

import { cookies } from "next/headers";
import { DESIGN_COOKIE, parseDesign } from "@/lib/design-version";

/**
 * يحفظ النسخةَ على هذا الجهاز، ويعيد رسمَ الصفحة بها. كعكةٌ من الخادم لا من `document.cookie`:
 * سفاري يمحو ما يكتبه المتصفّحُ بعد سبعة أيّام، والتجربةُ شهران. شكلٌ لا بيان، فلا صلاحيةَ له.
 */
export async function rememberDesign(version: string | null): Promise<void> {
  const jar = await cookies();
  const known = parseDesign(version);
  if (known) jar.set(DESIGN_COOKIE, known, { path: "/", maxAge: 7_776_000, sameSite: "lax" });
  else jar.delete(DESIGN_COOKIE);
}
