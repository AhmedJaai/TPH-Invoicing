import { notFound } from "next/navigation";
import { OpenDesign } from "@/components/design/switcher";
import { parseDesign } from "@/lib/design-version";

/** `/design/a` … `/design/e` — تحفظ النسخةَ على الجهاز وتفتح الموقعَ بها. خلف الدخول (`src/proxy.ts`). */
export default async function DesignPage({ params }: { params: Promise<{ version: string }> }) {
  const version = parseDesign((await params).version);
  if (!version) notFound();
  return <OpenDesign version={version} />;
}
