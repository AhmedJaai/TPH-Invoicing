import { cache } from "react";
import { cookies } from "next/headers";
import { DESIGN_COOKIE, parseDesign, type DesignVersion } from "./design-version";

/** النسخةُ المختارة على هذا الجهاز — `null` الشكلُ الحاليّ. */
export const currentDesign = cache(async (): Promise<DesignVersion | null> => {
  return parseDesign((await cookies()).get(DESIGN_COOKIE)?.value);
});
