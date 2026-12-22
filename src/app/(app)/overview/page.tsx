import { redirect } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { OverviewMap } from "@/components/design/overview";
import { currentDesign } from "@/lib/design-server";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** «نظرة شاملة» — في نسخة «المجرى» وحدها: المساحاتُ كلُّها بحالها الآن، والضغطةُ تقترب من إحداها. */
export default async function OverviewPage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/");
  if ((await currentDesign()) !== "c") redirect("/");
  return (
    <PageShell user={user} width="wide" title="نظرة شاملة" intro="كل مساحة بحالها الآن. اضغط إحداها لتقترب منها.">
      <OverviewMap role={user.role} />
    </PageShell>
  );
}
