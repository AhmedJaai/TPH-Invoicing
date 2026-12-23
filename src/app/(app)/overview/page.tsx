import { redirect } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { OverviewMap } from "@/components/design/overview";
import { NavGlyph } from "@/components/icons";
import { LinkButton } from "@/components/ui";
import { UserMenu } from "@/components/user-menu";
import { currentDesign } from "@/lib/design-server";
import { visibleAccountLinks } from "@/lib/nav";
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
      {/* الجوّالُ يحملها في «المزيد» */}
      <div className="mt-8 hidden items-center gap-1 border-t border-line pt-5 lg:flex">
        {visibleAccountLinks(user.role).map((l) => (
          <LinkButton key={l.href} href={l.href} variant="quiet"><NavGlyph icon={l.icon} className="h-4 w-4" />{l.label}</LinkButton>
        ))}
        <div className="ms-auto w-64"><UserMenu name={user.name} role={user.role} /></div>
      </div>
    </PageShell>
  );
}
