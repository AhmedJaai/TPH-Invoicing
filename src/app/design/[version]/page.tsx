import { notFound } from "next/navigation";
import { OpenDesign } from "@/components/design/switcher";
import { designsAllowed, parseDesign } from "@/lib/design-version";

/** `/design/a` … `/design/d` — تحفظ النسخةَ على الجهاز وتفتح الموقعَ بها. خلف الدخول (`src/proxy.ts`)، ولا تُفتح في الإنتاج. */
export default async function DesignPage({ params }: { params: Promise<{ version: string }> }) {
  const version = parseDesign((await params).version);
  if (!version || !designsAllowed({ VERCEL_ENV: process.env.VERCEL_ENV })) notFound();
  return <OpenDesign version={version} />;
}
