import { cache } from "react";
import { cookies } from "next/headers";
import { DESIGN_COOKIE, designsAllowed, parseDesign, type DesignVersion } from "./design-version";

/** النسخةُ المختارة على هذا الجهاز — `null` الشكلُ الحاليّ، ودائماً `null` في الإنتاج. */
export const currentDesign = cache(async (): Promise<DesignVersion | null> => {
  if (!designsAllowed({ VERCEL_ENV: process.env.VERCEL_ENV })) return null;
  return parseDesign((await cookies()).get(DESIGN_COOKIE)?.value);
});
