import { Suspense } from "react";
import { AppShell } from "@/components/page-shell";
import { ShellFrame } from "@/components/shell-frame";
import { currentUser } from "@/lib/session";
import { currentDesign } from "@/lib/design-server";
import { comparesDesigns } from "@/lib/design-version";
import { DesignProvider } from "@/components/design/context";
import { DesignSwitcher } from "@/components/design/switcher";

/**
 * تخطيطُ التطبيق: القشرةُ هنا مرّةً، والصفحاتُ داخلها.
 *
 * والجلسةُ تُنتظَر داخل `Suspense` لا قبله: الإطارُ يصل فوراً، والخادمُ والقاعدةُ يستيقظان خلفه.
 */
export default function AppLayout({
  children,
  drawer,
}: {
  children: React.ReactNode;
  /** لوحُ الفحص — `@drawer`: ملفُّ مورّدٍ أو فاتورةٍ أو صنفٍ أو حركةٍ فوق القائمة. */
  drawer: React.ReactNode;
}) {
  return (
    <Suspense fallback={<ShellFrame />}>
      <SignedInShell drawer={drawer}>{children}</SignedInShell>
    </Suspense>
  );
}

/** من لا جلسةَ له تُرسَم الصفحةُ وحدها — وهي تحوّله إلى الدخول. ولا يُرسَم شريطُ تنقّلٍ لزائرٍ لا دورَ له. */
async function SignedInShell({ children, drawer }: { children: React.ReactNode; drawer: React.ReactNode }) {
  const user = await currentUser();
  if (!user) return <>{children}</>;
  const design = await currentDesign();
  return (
    <DesignProvider version={design}>
      <AppShell user={user} drawer={drawer} design={design}>{children}</AppShell>
      {comparesDesigns({ VERCEL_ENV: process.env.VERCEL_ENV }) && <DesignSwitcher version={design} />}
    </DesignProvider>
  );
}
