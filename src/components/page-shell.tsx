import { ShellCountsProvider } from "./shell-counts";
import { MobileTabBar, Sidebar, AreaTabs, type ShellCounts } from "./nav";
import { CommandPalette } from "./command-palette";
import { Suspense } from "react";
import { AutoProcess } from "./auto-process";
import { ShellWatch } from "./shell-watch";
import { HydrationSignal } from "./i18n/hydration-signal";
import { HashScroll } from "./hash-scroll";
import { TrialBanner } from "./trial-banner";
import { UserMenu } from "./user-menu";
import { ViewControls } from "./view-controls";
import { KeyboardShortcuts } from "./keyboard";
import { Topbar, DropAnywhere } from "./topbar";
import { HintBody, HintButton, HintScope, Toaster } from "./ui-client";
import { InspectorLauncher } from "./inspector";
import { Tooltips } from "./tooltips";
import { ServiceWorkerRegistration } from "./service-worker";
import { ShellUserProvider } from "./shell-context";
import { can, type Role } from "@/lib/permissions";
import { inboxCount, workCount, workByArea, workByTab } from "@/lib/work";
import { isAuthBypassed } from "@/lib/session";
import { inBackgroundLane } from "@/lib/db-lane";
import { isDesk, type DesignVersion } from "@/lib/design-version";
import { PageStage } from "./design/context";
import { DeskBar, IslandShell, LedgerIndex, LedgerTopline, StreamBar, Touches, WarmParts } from "./design/lazy";

/**
 * القشرة — الإصدار الثاني.
 *
 * على الحاسوب: إطارٌ جانبيٌّ داكن بلون العلامة (٢٥٦ بكسلاً)، وفوق المحتوى
 * شريطٌ رفيع فيه موضعُك والبحثُ والإشعاراتُ والرفع. وعلى الجوّال: شريطٌ
 * علويّ باسم المساحة، وشريطٌ سفليّ يبلغه الإبهام وفي وسطه زرُّ الالتقاط.
 *
 * والقشرةُ في تخطيط `(app)` لا في كلّ صفحة: تبقى ثابتةً بين الصفحات،
 * وهيكلُ التحميل يقع في موضع المحتوى وحده. والعدّادان وعدٌ تقرؤه الشارة
 * في `Suspense`، فلا ينتظرهما رسمُ الصفحة.
 */
export type ShellWidth = "form" | "page" | "wide";

const WIDTH: Record<ShellWidth, string> = {
  form: "max-w-3xl",
  page: "max-w-6xl",
  wide: "max-w-[1440px]",
};

export function AppShell({
  user,
  children,
  drawer,
  design = null,
}: {
  user: { name?: string | null; role: Role };
  children: React.ReactNode;
  /** لوحُ الفحص — مسارٌ معترِض يُفتح فوق الصفحة (`(app)/@drawer`). */
  drawer?: React.ReactNode;
  /** نسخةُ التصميم المختارة — `null` الشكلُ الحاليّ. */
  design?: DesignVersion | null;
}) {
  /*
    في مسار الخلفيّة (`lib/db-lane.ts`): العدّاداتُ لا تحجز اتّصالاً تنتظره الصفحة.
    والصفحةُ التي تقرأ البنودَ نفسها (`attentionItems`) تأخذ الوعدَ المخبوء نفسَه.
  */
  const counts: Promise<ShellCounts> = inBackgroundLane(() => Promise.all([
    can(user.role, "reports:view") ? workCount(user.role).catch(() => null) : Promise.resolve(0),
    inboxCount().catch(() => null),
    /* من بنود الطابور نفسها (مخبّأةٌ في الطلب) — لا استعلامَ ثانٍ */
    can(user.role, "reports:view") ? workByArea(user.role).catch(() => ({})) : Promise.resolve({}),
    can(user.role, "reports:view") ? workByTab(user.role).catch(() => ({})) : Promise.resolve({}),
  ]).then(([pending, documents, areas, tabs]) => ({ pending, documents, areas, tabs })));

  return (
    <div className={design === null ? "min-h-screen lg:grid lg:grid-cols-[256px_minmax(0,1fr)]" : design === "a" ? "min-h-screen lg:grid lg:grid-cols-[216px_minmax(0,1fr)]" : "min-h-screen overflow-x-clip"}>
      <a href="#main" className="skip-link">
        انتقل إلى المحتوى
      </a>

      {design === "a" && (
        <aside className="ledger-index no-print sticky top-0 z-30 hidden h-screen lg:block" aria-label="التنقل">
          <LedgerIndex role={user.role} counts={counts} footer={<UserMenu name={user.name} role={user.role} />} />
        </aside>
      )}
      {design === null && <aside
        className="app-frame no-print sticky top-0 z-30 hidden h-screen bg-frame text-frame-ink lg:block"
        aria-label="التنقل"
      >
        <Sidebar
          role={user.role}
          counts={counts}
          footer={<UserMenu name={user.name} role={user.role} tone="frame" />}
        />
      </aside>}

      {/* `app-content`: لوحُ الفحص على الجوّال يُخمِله ريثما يُفتح فوقه */}
      <div id="app-content" className="safe-sides min-w-0">
        <TrialBanner />
        {design === null && <Topbar role={user.role} controls={<ViewControls />} />}
        {design === "a" && <LedgerTopline role={user.role} controls={<ViewControls />} />}
        {isDesk(design) && <DeskBar role={user.role} counts={counts} controls={<ViewControls />} account={<UserMenu name={user.name} role={user.role} />} />}
        {design === "e" && <IslandShell role={user.role} counts={counts} controls={<ViewControls />} account={<UserMenu name={user.name} role={user.role} />} />}
        {design === "c" && <StreamBar role={user.role} counts={counts} controls={<ViewControls />} />}
        {/* الهيكلُ (`loading.tsx`) يقرأ الدورَ والاسمَ من هنا — ألسنتُه وتحيّتُه كالتي ستصل */}
        <ShellUserProvider
          user={{
            role: user.role,
            firstName: user.name && user.name !== "وضع التجربة" ? user.name.split(" ")[0] : null,
          }}
        >
          <ShellCountsProvider counts={counts}>{children}</ShellCountsProvider>
        </ShellUserProvider>
      </div>

      {design !== null && <><Touches moments={design !== "e"} /><WarmParts design={design} /></>}
      <InspectorLauncher />
      <Tooltips />
      {drawer}

      <MobileTabBar
        role={user.role}
        counts={counts}
        footer={
          <div className="flex items-center gap-3">
            <UserMenu name={user.name} role={user.role} tone="surface" />
            <ViewControls />
          </div>
        }
      />

      <CommandPalette role={user.role} canSearch={can(user.role, "document:view")} />
      <KeyboardShortcuts role={user.role} />
      <DropAnywhere role={user.role} />
      <Toaster />
      <ServiceWorkerRegistration />
      {can(user.role, "document:upload") && can(user.role, "amounts:view") && <AutoProcess drive={!isAuthBypassed()} />}
      <ShellWatch />
      <Suspense fallback={null}>
        <HashScroll />
      </Suspense>
    </div>
  );
}

/** موضعُ المحتوى بعرضه — تقرؤه الصفحةُ وهيكلُ تحميلها معاً، فلا يقفز المحتوى حين يصل. */
export function mainClass(width: ShellWidth = "page"): string {
  return `page-main mx-auto w-full ${WIDTH[width]} px-4 pb-(--content-end) pt-6 sm:px-6 lg:px-8 lg:pt-8`;
}

/**
 * إطارُ الصفحة واحدٌ لكلّ مساحة، والمتنُ وحده يضيق: كان العنوانُ والألسنةُ تقفز ١٤٤ بكسلاً على الشاشة
 * الواسعة بين لسانٍ «عريض» وجاره. فالعنوانُ والألسنةُ في موضعٍ واحد، والضيّقُ يبدأ من تحت العنوان.
 */
export function frameOf(width: ShellWidth): { main: string; body: string } {
  return width === "page" ? { main: mainClass("wide"), body: WIDTH.page } : { main: mainClass(width), body: "" };
}

/**
 * رأسُ الصفحة ومحتواها: عنوانٌ واضح، وسطرٌ يقول ما الصفحة، وأفعالُها
 * بجانبه، وألسنةُ المساحة تحته على كلّ مقاس.
 */
/** سطرٌ بهذا الطول يُقرأ بنظرة فيبقى ظاهراً؛ وما زاد فقرةٌ تُفتح بـ«؟». */
const INTRO_SHOWN_CHARS = 70;
/** عنوانٌ أطول من هذا (اسمُ ملفّ مثلاً) لا يسعه جانبُ الجزيرة، فينزل تحتها (`design/versions.css`). */
const LONG_TITLE_CHARS = 26;

export function PageShell({
  user,
  title,
  intro,
  actions,
  width = "page",
  eyebrow,
  display = false,
  laid = false,
  children,
}: {
  user: { name?: string | null; role: Role };
  title: string;
  intro?: string;
  /** أفعال الصفحة، تظهر بمحاذاة العنوان على الشاشات الواسعة. */
  actions?: React.ReactNode;
  width?: ShellWidth;
  /** سطرٌ صغير فوق العنوان — تاريخٌ أو سياق. */
  eyebrow?: React.ReactNode;
  /** عنوانٌ بخطّ ثمانية سيرف — للتحيّة في «اليوم» وحدها. */
  display?: boolean;
  /** صفحةٌ رُسمت بيدها في النسخة (`components/design/pages`) — وغيرُها يأخذ نحوَ النسخة (`design/pages.css`). */
  laid?: boolean;
  children: React.ReactNode;
}) {
  const frame = frameOf(width);
  return (
    /*
      المحتوى وحده يتحرّك بين الصفحات (`page-in` · `page-out` في `globals.css`)،
      والقشرةُ ثابتة. في الصفحة لا في التخطيط: التخطيطُ يبقى فلا يدخل ولا يخرج.
      و`default="none"`: تحديثُ الصفحة نفسها (فعلٌ ثمّ `refresh`) لا يحرّكها.
    */
    <PageStage>
    <main id="main" className={frame.main}>
      <HydrationSignal />
      {/* React 19 يرفع `<title>` إلى الترويسة أينما رُسم */}
      <title>{`${title} · ذا بوبليك هاوس`}</title>
      <header className={display ? "page-head hero-depth" : title.length > LONG_TITLE_CHARS ? "page-head page-head-long" : "page-head"}>
        {/* رأسُ «اليوم»: وهجٌ خلف التحيّة يتأخّر عن التمرير (`motion.css`) — زينةٌ لا تُقرأ. والعلامةُ الكبيرة خلفه أُزيلت (أحمد، ١٢ ديسمبر ٢٠٢٦) */}
        {display && (
          <div className="hero-depth-layers" aria-hidden>
            <span className="hero-glow" />
          </div>
        )}
        <div className="page-head-row flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="page-title min-w-0">
            {eyebrow && <p className="mb-1.5 text-xs font-medium text-muted">{eyebrow}</p>}
            {/*
              سطرُ الصفحة القصير يبقى؛ والفقرةُ تحت العنوان خلف «؟» (أحمد، ٥ ديسمبر ٢٠٢٦: «كلام وشرح كثير»).
            */}
            <HintScope>
              <div className="flex items-center gap-1">
                <h1
                  dir="auto"
                  className={
                    display
                      ? "font-display text-[2.1rem] font-bold leading-[1.15] tracking-tight sm:text-[2.7rem]"
                      : "font-display text-[1.8rem] font-bold leading-[1.2] tracking-tight sm:text-[2.2rem]"
                  }
                >
                  {title}
                </h1>
                {intro && intro.length > INTRO_SHOWN_CHARS && <HintButton />}
              </div>
              {intro && intro.length <= INTRO_SHOWN_CHARS && (
                <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-soft">{intro}</p>
              )}
              {intro && intro.length > INTRO_SHOWN_CHARS && (
                <HintBody className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-soft">{intro}</HintBody>
              )}
            </HintScope>
          </div>
          {actions && <div className="page-actions flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
        <div className="page-tabs mt-5">
          <AreaTabs role={user.role} />
        </div>
      </header>

      {/* `@container`: المتنُ يُصمَّم بمقاس وعائه — يصحّ صفحةً ولوحاً */}
      <div className={`page-body ${laid ? "" : "page-flow "}@container mt-6 lg:mt-8 ${frame.body}`}>{children}</div>
    </main>
    </PageStage>
  );
}

// يُعاد تصديره للمستوردين القدامى؛ تعريفه في `money.tsx`
export { Money } from "./money";
