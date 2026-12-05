/**
 * نموذج التنقّل — الإصدار الثاني: أعمالٌ لا جداول، في ثلاث مجموعات.
 *
 *   اليوم      — ما حال المقهى؟ · ما ينتظر قراري؟ · ما الذي وصلني؟
 *   المال      — هل ربحتُ ولماذا؟ · لمن أدين؟ · ماذا أدفع هذا الأسبوع وهل يكفي
 *                النقد؟ · أين ذهب المال؟ · هل يُقفَل الشهر؟
 *   التشغيل    — أين ذهب ما اشتريتُه؟ · كم أحوّل لكلّ موظّف، ومن حضر؟
 *
 * كان ستَّ مساحاتٍ تحت كلٍّ منها ألسنة، و«المال» تجمع البنكَ والإقفالَ
 * ودفعةَ الشهر في بابٍ واحد — فيقرأ صاحبُ المقهى «عليك ١٢ ألفاً» ثمّ
 * يبحث عن موضع الدفع. صارت كلُّ وظيفةٍ يوميّةٍ مدخلاً باسمها: المورّدون
 * (لمن أدين)، والدفعات (ماذا أدفع ومتى)، والبنك (ما دخل وما خرج)،
 * والإقفال. والمجموعةُ عنوانٌ يرتّبها لا بابٌ يُفتَح.
 *
 * والألسنةُ داخل الصفحة تحت عنوانها، لا في الشريط.
 * ولوحةُ الأوامر واختصاراتُ `g` تُشتقّ من هنا ولا تُنسَخ.
 */
import { can, type Capability, type Role } from "./permissions";

export interface NavLink {
  href: string;
  label: string;
  needs?: Capability;
}

export type NavGroup = "today" | "money" | "ops";

/** مفتاحُ الأيقونة — يُرسَم في `components/icons.tsx`. */
export type NavIcon =
  | "today" | "decisions" | "documents" | "suppliers" | "payments"
  | "bank" | "close" | "inventory" | "settings" | "audit" | "finance" | "team" | "tasks";

export interface NavArea extends NavLink {
  /** الاسم القصير لشريط الجوّال. */
  short: string;
  icon: NavIcon;
  group: NavGroup;
  /** سطرٌ يقول ما تجيب عنه — يظهر في لوحة الأوامر. */
  question: string;
  /** الحرف بعد `g` — «g ثمّ s» تفتح المورّدين. */
  chord: string;
  /** المسارات التي تنتمي إليها وإن لم تظهر ألسنة. */
  owns: readonly string[];
  /** ألسنةُ الصفحة. واسمُ اللسان هو عنوانُ الصفحة التي يفتحها حرفاً بحرف. */
  children: readonly NavLink[];
}

export const GROUP_LABEL: Record<NavGroup, string | null> = {
  today: null,
  money: "المال",
  ops: "التشغيل",
};

export const AREAS: readonly NavArea[] = [
  {
    href: "/",
    label: "اليوم",
    short: "اليوم",
    icon: "today",
    group: "today",
    question: "ما تحتاج معرفته أو فعله اليوم",
    chord: "h",
    needs: "amounts:view",
    owns: ["/dashboard", "/performance"],
    children: [],
  },
  {
    href: "/attention",
    label: "يحتاج قرارك",
    short: "قرارك",
    icon: "decisions",
    group: "today",
    question: "كل بند مع سببه ودليله وما تفعله",
    chord: "a",
    needs: "reports:view",
    owns: ["/review", "/audit"],
    children: [],
  },
  {
    href: "/documents",
    label: "المستندات",
    short: "المستندات",
    icon: "documents",
    group: "today",
    question: "ما وصلك من فواتير وكشوف وإيصالات",
    chord: "d",
    owns: [],
    /*
      الدرايف لسانٌ باسمه لا قسمٌ أسفل «ارفع»: سأل صاحبُ المقهى «ما أشوفها،
      هل صارت تلقائيّة؟» والمزامنةُ تعمل وحدها بلا أثرٍ يُرى (٢٥ سبتمبر ٢٠٢٦).
    */
    children: [
      { href: "/documents", label: "المستندات" },
      { href: "/upload", label: "ارفع مستنداً", needs: "document:upload" },
      { href: "/documents/drive", label: "الدرايف", needs: "document:upload" },
    ],
  },
  /*
    المهام والتذكيرات (أحمد، ٢ نوفمبر ٢٠٢٦): ما على الفريق فعلُه ومتى، يكتبه بيده ويحلّ في
    «يحتاج قرارك» وإشعار الصباح. لكلّ دورٍ يعمل — مدير المشتريات لا يرى المبالغ فيبقى له هذا.
  */
  {
    href: "/tasks",
    label: "المهام",
    short: "المهام",
    icon: "tasks",
    group: "today",
    question: "ما عليّ فعله اليوم وما فات موعده",
    chord: "t",
    needs: "task:view",
    owns: [],
    children: [],
  },
  /*
    «المالية» أوّلُ المال: باقي المجموعة يجيب «ماذا دفعتُ ولمن؟»، وهذه تجيب «هل المقهى
    رابح؟» (أحمد، ١١ أكتوبر ٢٠٢٦). ودخلتها قائمةُ الدخل من «الإقفال» والمبيعاتُ من
    «الجرد» — جوابٌ واحد لكلّ سؤال، لا شاشتان برقمين.
  */
  {
    href: "/finance",
    label: "المالية",
    short: "المالية",
    icon: "finance",
    group: "money",
    question: "هل ربحت، وكم، ولماذا، وما وضعك الآن",
    chord: "f",
    needs: "amounts:view",
    owns: ["/finance/rows", "/finance/report", "/finance/inputs"],
    children: [
      { href: "/finance", label: "الربح" },
      /* كلُّ جانبٍ بنسبته بجانب المعتاد — والمستشارُ يجيب ويخطّط فوقه (٣١ أكتوبر ٢٠٢٦) */
      { href: "/finance/performance", label: "الأداء" },
      { href: "/finance/advisor", label: "المستشار", needs: "month:close" },
      { href: "/finance/position", label: "الوضع الآن" },
      { href: "/finance/sales", label: "المبيعات" },
      /* صفحةٌ منعزلة تعرض المتوقَّع ولا تقرّر شيئاً (أحمد، ٢٥ نوفمبر ٢٠٢٦) */
      { href: "/finance/forecast", label: "التوقّع" },
      /* لكلّ صنف مخزون: كم اشتُري، كم بِيع منه، وأين ذهب الباقي */
      { href: "/finance/stock", label: "المشترى والمباع" },
    ],
  },
  {
    href: "/suppliers",
    label: "المورّدون",
    short: "المورّدون",
    icon: "suppliers",
    group: "money",
    question: "لمن تدين، وكم، ومنذ متى",
    chord: "s",
    needs: "amounts:view",
    owns: ["/purchases", "/analysis"],
    children: [
      /* حاجةُ اللسان حاجةُ صفحته — لسانٌ يفتح «خارج صلاحيتك» طريقٌ مسدود */
      { href: "/suppliers", label: "الحسابات", needs: "supplier:view" },
      { href: "/purchases/invoices", label: "الفواتير", needs: "amounts:view" },
      { href: "/statements", label: "الكشوف", needs: "amounts:view" },
      { href: "/analysis", label: "الأصناف والأسعار", needs: "amounts:view" },
      /* شاهدٌ ثانٍ على المشتريات: ما أُدخل في فودكس أمام ما في الدرايف */
      { href: "/purchases/foodics", label: "فودكس والفواتير", needs: "amounts:view" },
      /* الشهودُ كلُّهم على الفاتورة الغائبة: كشفُ المورّد وفودكس والبنك — ومن لا شاهدَ عليه */
      { href: "/purchases/missing", label: "فواتير غائبة", needs: "amounts:view" },
    ],
  },
  {
    href: "/payments",
    label: "الدفعات",
    short: "الدفعات",
    icon: "payments",
    group: "money",
    question: "ماذا تدفع، ومتى، وهل يكفي النقد",
    chord: "p",
    needs: "amounts:view",
    /*
      «تقويم الالتزامات» الوقائعُ نفسُها التي في «النقد القادم» يوماً بيوم، فخرج من الألسنة
      (٥ ديسمبر ٢٠٢٦) وبقي صفحةً يفتحها «التقويم الكامل» في النقد القادم ولوحةُ الأوامر.
    */
    owns: ["/cash/calendar"],
    children: [
      { href: "/payments", label: "دفعة الشهر", needs: "payment:approve" },
      { href: "/cash", label: "النقد القادم", needs: "bank:view" },
    ],
  },
  {
    href: "/bank",
    label: "البنك",
    short: "البنك",
    icon: "bank",
    group: "money",
    question: "ما دخل وما خرج، وأين ذهب المال",
    chord: "b",
    needs: "bank:view",
    owns: ["/money/expenses", "/money/statement", "/money/owner"],
    children: [
      { href: "/bank", label: "حركة البنك" },
      { href: "/money", label: "أين ذهب" },
      /* من الكشف نفسه: ما تأخذه الشبكة وما لم يصل، وما يتكرّر خصمُه كلَّ شهر */
      { href: "/money/pos", label: "تسويات الشبكة" },
      { href: "/money/recurring", label: "الخصومات المتكررة" },
      /* ما قبضه فودكس بطاقةً ونقداً أمام ما دخل الحساب */
      { href: "/money/foodics", label: "فودكس والبنك" },
    ],
  },
  {
    href: "/close",
    label: "إقفال الشهر",
    short: "الإقفال",
    icon: "close",
    group: "money",
    question: "هل يستقيم الشهر، وما يمنع إقفاله",
    chord: "c",
    needs: "month:close",
    owns: [],
    children: [
      { href: "/close", label: "إقفال الشهر" },
      { href: "/close/vat", label: "إقرار الضريبة" },
    ],
  },
  {
    href: "/inventory",
    label: "الجرد",
    short: "الجرد",
    icon: "inventory",
    group: "ops",
    question: "أين ذهب ما اشتريته",
    chord: "i",
    needs: "inventory:view",
    /*
      «الاستيراد» طريقٌ بديل حين تتعطّل واجهةُ فودكس (تُقرأ كلَّ ساعة)، فخرج من الألسنة
      (٥ ديسمبر ٢٠٢٦) وبقي يفتحه كلُّ زرٍّ «ارفع الكتالوج/المبيعات» ولوحةُ الأوامر.
    */
    owns: ["/inventory/counts", "/inventory/trend", "/inventory/mapping", "/inventory/import"],
    children: [
      { href: "/inventory", label: "الجرد الحالي" },
      /* السجلُّ جوابُه بالريال — فمن لا يرى المبالغ لا يُفتَح له */
      { href: "/inventory/history", label: "سجل الجرد", needs: "amounts:view" },
      { href: "/inventory/recipes", label: "الوصفات", needs: "recipe:edit" },
      { href: "/inventory/items", label: "الأصناف" },
      /* ما ينفد قريباً مجموعاً بمورّده، ورسالةُ طلبٍ تُنسخ — لا يُرسَل شيء (`lib/inventory/order-list.ts`) */
      { href: "/inventory/order", label: "قائمة الطلب" },
      /* وسيطُ ما يُباع في كلّ يومٍ من الأسبوع — عادةٌ لا توقّع (`lib/sales/weekday-habit.ts`) */
      { href: "/inventory/habit", label: "عادة البيع" },
    ],
  },
  /*
    الموظّفون (أحمد، ٢٣ أكتوبر ٢٠٢٦): مَن يعمل، وكم راتبُه، وكم بقي له، وأيُّ حوالةٍ دفعته
    وبأيّ غرض، ومَن حضر ومتى — بلا بصمةٍ ولا كاميرات.
  */
  {
    href: "/payroll",
    label: "الموظفون",
    short: "الموظفون",
    icon: "team",
    group: "ops",
    question: "كم أحوّل لكل موظف، ومن حضر ومن تأخر",
    chord: "e",
    needs: "payroll:view",
    owns: ["/payroll/slip", "/payroll/employee"],
    children: [
      { href: "/payroll", label: "مسيّر الرواتب" },
      { href: "/payroll/attendance", label: "الحضور" },
      { href: "/payroll/employees", label: "الموظفون" },
      /* ما يرسله الفريقُ من «TPH Team»: اقتراحٌ أو شكوى (098) */
      { href: "/payroll/messages", label: "رسائل الفريق" },
      /* المرجعُ الذي يقرؤه الفريق، وطلباتُهم (100) */
      { href: "/payroll/team", label: "المرجع والطلبات" },
    ],
  },
];

/**
 * ما يُضبط مرّةً في العمر لا يأخذ موضعاً بين الأعمال اليوميّة — أسفلَ الشريط.
 */
export const ACCOUNT_LINKS: readonly (NavLink & { icon: NavIcon })[] = [
  { href: "/settings", label: "الإعدادات", needs: "supplier:view", icon: "settings" },
  /* دفترُ الاختيارات: ما قرّره صاحبُه بيده، بحاله وزرّ سحبه (`lib/choices.ts`) */
  { href: "/settings/choices", label: "ما قرّرته", needs: "amounts:view", icon: "decisions" },
  { href: "/settings/audit", label: "سجل التدقيق", needs: "audit:view", icon: "audit" },
];

/** شريطُ الجوّال: ثلاثُ مساحاتٍ وزرُّ الالتقاط في الوسط و«المزيد». */
export const MOBILE_TABS = 3;

function allowed(role: Role, link: NavLink): boolean {
  return !link.needs || can(role, link.needs);
}

export function visibleAreas(role: Role): NavArea[] {
  /* مساحةٌ ألسنتُها كلُّها خارج الصلاحية لا تُعرض — مدخلٌ يُفتح على «لا صلاحية» زرٌّ لا يعمل */
  return AREAS.filter(
    (a) => allowed(role, a) && (a.children.length === 0 || visibleChildrenAll(role, a).length > 0),
  );
}

function visibleChildrenAll(role: Role, area: NavArea): NavLink[] {
  return area.children.filter((c) => allowed(role, c));
}

/** ألسنةُ المساحة الظاهرة للدور — ولسانٌ واحد ليس تفريعاً. */
export function visibleChildren(role: Role, area: NavArea): NavLink[] {
  const kids = visibleChildrenAll(role, area);
  return kids.length > 1 ? kids : [];
}

/**
 * مدخلُ المساحة لهذا الدور: أوّلُ لسانٍ يملكه.
 * المحاسبُ لا يعتمد الدفعات، فمدخلُه إلى «الدفعات» النقدُ القادم لا صفحةٌ تردّه.
 */
export function entryHref(role: Role, area: NavArea): string {
  if (area.children.length === 0) return area.href;
  return visibleChildrenAll(role, area)[0]?.href ?? area.href;
}

/**
 * بيتُ الدور: مدخلُ أوّل مساحةٍ يراها. العلامةُ تفتحه — و«اليوم» لمن لا يرى
 * المبالغ يُحوِّل إلى الرفع، فالعلامةُ التي تشير إليه تُحوِّل ولا تصل.
 */
export function homeHref(role: Role): string {
  const first = visibleAreas(role)[0];
  return first ? entryHref(role, first) : "/";
}

/** أيرى الدورُ هذه المساحة؟ — فتاتُ الموضع لا يُرسل إلى مساحةٍ خارج الصلاحية. */
export function canSeeArea(role: Role, area: NavArea): boolean {
  return visibleAreas(role).some((a) => a.href === area.href);
}

export function visibleAccountLinks(role: Role): (NavLink & { icon: NavIcon })[] {
  return ACCOUNT_LINKS.filter((l) => allowed(role, l));
}

/** المساحاتُ مجموعةً بترتيبها — للشريط الجانبيّ. */
export function groupedAreas(role: Role): { group: NavGroup; label: string | null; areas: NavArea[] }[] {
  const visible = visibleAreas(role);
  return (["today", "money", "ops"] as const)
    .map((group) => ({ group, label: GROUP_LABEL[group], areas: visible.filter((a) => a.group === group) }))
    .filter((g) => g.areas.length > 0);
}

/**
 * المساحة التي ينتمي إليها المسار — أطول بادئة، و`/` لا تُطابَق بالبادئة
 * وإلّا ابتلعت كلّ مسار.
 */
export function activeArea(pathname: string): NavArea | undefined {
  const path = normalize(pathname);
  if (path === "/") return AREAS[0];

  let best: NavArea | undefined;
  let bestLength = 0;

  for (const area of AREAS) {
    for (const base of [area.href, ...area.owns, ...area.children.map((c) => c.href)]) {
      if (base === "/") continue;
      if (path === base || path.startsWith(`${base}/`)) {
        if (base.length > bestLength) {
          best = area;
          bestLength = base.length;
        }
      }
    }
  }
  return best;
}

/**
 * كم بنداً من «يحتاج قرارك» يُعالَج في كلّ مساحة — من وجهات البنود نفسها، بلا
 * استعلامٍ جديد. يُرسَم **نقطةً** في الشريط لا عدداً: العددُ واحدٌ للعمل الباقي
 * (شارةُ «يحتاج قرارك»)، والنقطةُ تقول أين يقع. وما وجهتُه الطابورُ نفسُه أو
 * «اليوم» لا يُعَدّ لمساحةٍ أخرى.
 */
export function areaCounts(hrefs: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const href of hrefs) {
    const area = countedArea(href);
    if (area) out[area] = (out[area] ?? 0) + 1;
  }
  return out;
}

/**
 * المساحةُ التي يُعَدّ لها بندٌ بوجهته — القاعدةُ نفسُها التي تكتب العددَ على
 * أيقونة المساحة. وتقرؤها صفحةُ المساحة لتسمّي ما وراء العدد: كانت شارةُ «البنك»
 * تقول ١ وصفحتُه تقول «لا شيء ينتظر».
 */
export function countedArea(href: string): string | null {
  const area = activeArea(href.split(/[?#]/)[0]);
  if (!area || area.href === "/" || area.href === "/attention") return null;
  return area.href;
}

/**
 * كم بنداً من الطابور يقع في كلّ لسان (بمساره) — «في حركة البنك ٢، وفي تسويات الشبكة ١».
 * البندُ يُنسب إلى اللسان الذي يفتحه رابطُه؛ وما لا يقع في لسانٍ لا يُعدّ في واحد.
 */
export function tabCounts(hrefs: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const href of hrefs) {
    const path = href.split(/[?#]/)[0];
    const area = activeArea(path);
    if (!area || area.href === "/" || area.href === "/attention") continue;
    const child = activeChild(path, area);
    if (!child) continue;
    out[child.href] = (out[child.href] ?? 0) + 1;
  }
  return out;
}

/** اللسان الظاهر داخل المساحة — أطول بادئة أيضاً. */
export function activeChild(pathname: string, area: NavArea): NavLink | undefined {
  const path = normalize(pathname);
  let best: NavLink | undefined;
  let bestLength = -1;

  for (const child of area.children) {
    if (path === child.href || path.startsWith(`${child.href}/`)) {
      if (child.href.length > bestLength) {
        best = child;
        bestLength = child.href.length;
      }
    }
  }
  return best;
}

/**
 * شريطُ الجوّال: ثلاثُ مساحاتٍ ثمّ «المزيد».
 * والمساحة المفتوحة تُرفع إلى الشريط وإن كانت في «المزيد»، كي لا يفقد
 * المستخدم موضعه.
 */
export function mobileTabs(
  role: Role,
  pathname: string,
): { tabs: NavArea[]; more: NavArea[] } {
  const visible = visibleAreas(role);
  const tabs = visible.slice(0, MOBILE_TABS);
  const more = visible.slice(MOBILE_TABS);

  const active = activeArea(pathname);
  if (active && more.some((a) => a.href === active.href)) {
    const swapped = [...tabs.slice(0, MOBILE_TABS - 1), active];
    return {
      tabs: swapped,
      more: visible.filter((a) => !swapped.some((t) => t.href === a.href)),
    };
  }
  return { tabs, more };
}

/** اختصاراتُ `g` للدور — الحرفُ والوجهة. */
export function chordsFor(role: Role): { chord: string; href: string; label: string }[] {
  return visibleAreas(role).map((a) => ({ chord: a.chord, href: entryHref(role, a), label: a.label }));
}

function normalize(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname || "/";
}
