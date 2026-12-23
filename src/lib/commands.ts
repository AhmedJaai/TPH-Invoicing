/**
 * لوحةُ الأوامر: «أين أذهب؟» و«ماذا أفعل؟» من موضعٍ واحد.
 *
 * كان البحث يجد السجلّات (فاتورة · مورّد · حركة) ولا يجد **الصفحات ولا
 * الأفعال**. فمن أراد «إقفال الشهر» أو «استيراد كشف» كان عليه أن يتذكّر
 * في أيّ مساحةٍ يقع، ثمّ في أيّ لسان — وهو بالضبط ما لا يريد أن يحمله
 * في رأسه. فصارت الأوامر قائمةً تُكتب فيها كلمةٌ من الفعل فيظهر.
 *
 * والقائمةُ **تُشتقّ من نموذج التنقّل** (`nav.ts`) ولا تُنسَخ منه: صفحةٌ
 * تُضاف إلى المساحات تظهر هنا بلا سطرٍ آخر، ولا يبقى أمرٌ يشير إلى صفحةٍ
 * حُذفت. وما يُضاف هنا يدوياً اثنان فقط: الأفعال، والصفحات التي تُفتَح
 * من موضعها لا من الألسنة.
 *
 * والصلاحيّةُ تُطبَّق هنا كما تُطبَّق في الشريط — أمرٌ لا يملكه الدور لا
 * يُعرَض، لأنّ عرضه ثمّ ردَّه بـ«لا صلاحية» زرٌّ لا يعمل. (والخادمُ يحرس
 * الصفحة نفسها في كلّ حال؛ هذا عرضٌ لا حراسة.)
 *
 * دالّةٌ خالصة — لا قاعدة ولا متصفّح — فتُختبَر.
 */
import { AREAS, ACCOUNT_LINKS } from "./nav";
import { can, type Capability, type Role } from "./permissions";
import { normalizeArabic, normalizeDigits } from "./search";

export type CommandGroup = "ACTION" | "PAGE";

export const COMMAND_GROUP_LABEL: Record<CommandGroup, string> = {
  ACTION: "افعل",
  PAGE: "انتقل إلى",
};

export interface Command {
  id: string;
  label: string;
  /** سطرٌ ثانٍ يقول أين يقع أو ماذا يفعل. */
  hint?: string;
  group: CommandGroup;
  href: string;
  needs?: Capability;
  /** كلماتٌ يكتبها الناس ولا تقع في الاسم — «سداد» لـ«دفعة الشهر». */
  keywords?: readonly string[];
  /**
   * فعلٌ في الواجهة لا صفحة — يفتح قائمةَ الاختصارات أو يبدّل الوضع.
   * و`href` معه `/` كي يبقى كلُّ أمرٍ ذا وجهةٍ موجودة.
   */
  event?: "shortcuts" | "theme" | "theme-system" | "amounts";
}

/**
 * الأفعال — ما يُفعَل كلّ يومٍ أو كلّ أسبوع.
 *
 * كلٌّ منها يفتح الموضع الذي يقع فيه الفعل **عند الفعل نفسه**: استيرادُ
 * الكشف يفتح قسمَ الاستيراد لا رأسَ صفحة البنك.
 */
const ACTIONS: readonly Command[] = [
  {
    id: "upload",
    label: "ارفع فاتورة أو مستنداً",
    hint: "يقرؤه النظام ويعرضه عليك قبل الحفظ",
    group: "ACTION",
    href: "/upload",
    needs: "document:upload",
    keywords: ["رفع", "فاتوره", "ايصال", "صوره", "مستند", "upload", "invoice"],
  },
  {
    id: "drive-sync",
    label: "زامن الدرايف الآن",
    hint: "يفحص الملفات الجديدة ويؤرشفها ويسمّيها بضغطة واحدة",
    group: "ACTION",
    href: "/documents/drive",
    needs: "document:upload",
    keywords: ["درايف", "مزامنه", "drive", "sync", "جوجل", "تسميه", "اسماء", "rename", "ارشيف"],
  },
  {
    id: "bank-import",
    label: "استورد كشف البنك",
    hint: "حركة البنك",
    group: "ACTION",
    href: "/bank#import",
    needs: "bank:edit",
    keywords: ["كشف", "بنك", "اهلي", "استيراد", "statement", "bank"],
  },
  {
    id: "decide",
    label: "راجع ما ينتظر قرارك",
    hint: "كل بند مع سببه والإجراء المقترح",
    group: "ACTION",
    href: "/attention",
    needs: "reports:view",
    keywords: ["تنبيه", "مراجعه", "قرار", "attention", "review"],
  },
  {
    id: "pay-run",
    label: "جهّز دفعة الشهر للمورّدين",
    hint: "ملف تحويلات بالمبلغ المستحق لكل مورّد",
    group: "ACTION",
    href: "/payments",
    needs: "payment:approve",
    keywords: ["سداد", "تحويل", "دفع", "دفعه", "pay", "payment"],
  },
  {
    id: "close-month",
    label: "أقفل الشهر",
    hint: "فحص المعادلة والكشوف قبل الإقفال",
    group: "ACTION",
    href: "/close",
    needs: "month:close",
    keywords: ["اقفال", "شهر", "close"],
  },
  {
    id: "count",
    label: "ابدأ جرد الأسبوع",
    hint: "الجرد",
    group: "ACTION",
    href: "/inventory",
    needs: "inventory:count",
    keywords: ["جرد", "عد", "مخزون", "count", "inventory"],
  },
  {
    id: "order-list",
    label: "جهّز قائمة الطلب",
    hint: "ما ينفد قريباً، مجموعاً حسب المورّد، برسالة طلب تُنسخ",
    group: "ACTION",
    href: "/inventory/order",
    needs: "inventory:view",
    keywords: ["طلب", "طلبية", "مورد", "ينفد", "شراء", "واتساب", "order", "reorder"],
  },
  {
    id: "sales-import",
    label: "استورد مبيعات فودكس أو الكتالوج",
    hint: "الجرد",
    group: "ACTION",
    href: "/inventory/import",
    needs: "inventory:count",
    keywords: ["فودكس", "مبيعات", "كتالوج", "foodics", "sales", "اكسل"],
  },
  {
    id: "cash",
    label: "انظر النقد القادم",
    hint: "ما سيخرج ومتى، مقارنةً برصيد البنك",
    group: "ACTION",
    href: "/cash",
    needs: "bank:view",
    keywords: ["نقد", "سيوله", "توقع", "تدفق", "cash", "outlook", "رصيد"],
  },
  {
    id: "target",
    label: "كم يلزم أن أبيع كل يوم؟",
    hint: "إلى أين يتّجه الشهر، وماذا لو تغيّر السعر أو الطلب",
    group: "ACTION",
    href: "/finance/target",
    needs: "amounts:view",
    keywords: ["هدف", "تعادل", "ربح", "خساره", "ماذا", "لو", "يوميا", "target", "breakeven"],
  },
  {
    id: "price-trial",
    label: "جرّب سعر صنف قبل تغييره",
    hint: "كم يزيدك، وكم زبوناً يجوز أن يتركه",
    group: "ACTION",
    href: "/finance/menu#trial",
    needs: "amounts:view",
    keywords: ["سعر", "رفع", "خفض", "قائمه", "منيو", "صنف", "هامش", "price", "menu"],
  },
  {
    id: "dividend",
    label: "سجّل توزيع أرباح",
    hint: "ما أخذته ربحاً من المقهى، لا مصروفاً",
    group: "ACTION",
    href: "/money/owner#dividends",
    needs: "payment:approve",
    keywords: ["ارباح", "توزيع", "مالك", "سحب", "dividend", "profit"],
  },
  {
    id: "accountant-pack",
    label: "صدّر حزمة المحاسب",
    hint: "ملف Excel بفواتير الشهر ودفعاته ومصروفاته وضريبته",
    group: "ACTION",
    href: "/close#export",
    needs: "month:close",
    keywords: ["محاسب", "تصدير", "اكسل", "حزمه", "export", "accountant", "ضريبه"],
  },
  {
    id: "add-expense",
    label: "سجّل مصروفاً دُفع نقداً",
    hint: "كالإيجار أو الراتب أو فاتورة خدمة، مما لا يظهر في كشف البنك",
    group: "ACTION",
    href: "/money/expenses?add=1",
    needs: "expense:edit",
    keywords: ["مصروف", "نقد", "كاش", "ايجار", "راتب", "expense", "cash"],
  },
  {
    id: "statements",
    label: "طابق كشف مورّد",
    hint: "الكشوف",
    group: "ACTION",
    href: "/statements",
    needs: "supplier:view",
    keywords: ["كشف", "مورد", "مطابقه", "statement"],
  },
  {
    /* «إقرار الضريبة» كان صفحةً بلا مرادف — من كتب «vat» أو «هيئة» أو «زكاة» لم يجد شيئاً */
    id: "vat-file",
    label: "قدّم إقرار الضريبة",
    hint: "احسب ضريبة الربع وما يُخصم منها، ثم سجّل «قدّمته للهيئة»",
    group: "ACTION",
    href: "/close/vat",
    needs: "month:close",
    keywords: ["ضريبه", "اقرار", "هيئه", "زكاه", "قيمه", "مضافه", "ربع", "vat", "zatca", "tax", "return"],
  },
  {
    id: "year-close",
    label: "أقفل السنة",
    hint: "ما تعمله ليلة آخر السنة وبعدها، وكم كان ربحها",
    group: "ACTION",
    href: "/close/year",
    needs: "month:close",
    keywords: ["سنه", "سنوي", "نهايه", "ديسمبر", "يناير", "زكاه", "year", "annual"],
  },
];

/** أفعالُ الواجهة — لا صفحة لها. */
const VIEW: readonly Command[] = [
  { id: "shortcuts", label: "اختصارات لوحة المفاتيح", hint: "?", group: "ACTION", href: "/", event: "shortcuts", keywords: ["اختصار", "مفاتيح", "shortcuts", "keyboard"] },
  { id: "theme", label: "بدّل الوضع الفاتح والداكن", group: "ACTION", href: "/", event: "theme", keywords: ["داكن", "ليلي", "فاتح", "dark", "theme"] },
  { id: "theme-system", label: "اتبع وضع الجهاز", hint: "فاتح نهاراً وداكن ليلاً بحسب إعداد جهازك", group: "ACTION", href: "/", event: "theme-system", keywords: ["جهاز", "نظام", "تلقائي", "داكن", "فاتح", "system", "auto", "theme"] },
  { id: "appearance", label: "المظهر: الألوان والخطوط والشكل", hint: "الإعدادات · على هذا الجهاز", group: "ACTION", href: "/settings#appearance", needs: "supplier:view", keywords: ["مظهر", "لون", "الوان", "خط", "خطوط", "تصميم", "ثيم", "زوايا", "كثافه", "appearance", "color", "font", "theme"] },
  { id: "amounts", label: "أخفِ المبالغ أو أظهرها", hint: "حين تعرض الشاشة على غيرك", group: "ACTION", href: "/", event: "amounts", keywords: ["اخف", "اخفاء", "مبالغ", "hide", "privacy"] },
];

/**
 * صفحاتٌ تُفتَح من موضعها لا من الألسنة — فلا يجدها من لا يعرف موضعها
 * إلّا هنا. وكلٌّ منها يُحرَس بما تحرسه به صفحتُه.
 */
const SECONDARY: readonly Command[] = [
  { id: "p:analysis", label: "الأصناف والأسعار", hint: "المورّدون", group: "PAGE", href: "/analysis", needs: "amounts:view", keywords: ["سعر", "اسعار", "صنف", "prices"] },
  { id: "p:expenses", label: "المصروفات", hint: "البنك", group: "PAGE", href: "/money/expenses", needs: "bank:view", keywords: ["مصروف", "ايجار", "رواتب", "expenses"] },
  { id: "p:obligations", label: "الوثائق والتراخيص", hint: "ما له تاريخ انتهاء: رخصة، أو شهادة، أو إقامة، أو عقد", group: "PAGE", href: "/settings/obligations", needs: "reports:view", keywords: ["رخصه", "سجل", "تجاري", "بلديه", "اقامه", "شهاده", "صحيه", "عقد", "ايجار", "انتهاء", "تجديد", "licence", "expiry"] },
  { id: "p:owner", label: "بينك وبين المقهى", hint: "ما دفعته من مالك الخاص، وما سحبته", group: "PAGE", href: "/money/owner", needs: "bank:view", keywords: ["مالك", "سحب", "مسحوبات", "شخصي", "جاري", "owner", "drawings"] },
  { id: "p:trend", label: "اتجاه الجرد", hint: "الجرد", group: "PAGE", href: "/inventory/trend", needs: "amounts:view", keywords: ["فرق", "اتجاه", "trend"] },
  { id: "p:calendar", label: "تقويم الالتزامات", hint: "النقد والدفعات", group: "PAGE", href: "/cash/calendar", needs: "bank:view", keywords: ["تقويم", "موعد", "التزام", "calendar"] },
  { id: "p:import", label: "استيراد فودكس من ملف", hint: "الجرد", group: "PAGE", href: "/inventory/import", needs: "inventory:count", keywords: ["استيراد", "ملف", "كتالوج", "import"] },
  { id: "p:mapping", label: "منتجات تحتاج إلى ربط", hint: "الجرد", group: "PAGE", href: "/inventory/mapping", needs: "inventory:view", keywords: ["ربط", "منتج", "mapping"] },
];

/** الصفحاتُ من نموذج التنقّل — المساحةُ وألسنتُها وروابطُ الحساب. */
function pageCommands(): Command[] {
  const out: Command[] = [];
  const seen = new Set<string>();
  const push = (c: Command) => {
    if (seen.has(c.href)) return;
    seen.add(c.href);
    out.push(c);
  };

  for (const area of AREAS) {
    if (area.children.length === 0) {
      push({ id: `p:${area.href}`, label: area.label, group: "PAGE", href: area.href, needs: area.needs });
      continue;
    }
    /* اللسانُ المدموج تُعرض أجزاؤه بأسماء صفحاتها — «تقويم الالتزامات» يُبحث عنه باسمه */
    for (const child of area.children.flatMap((c) => c.parts ?? [c])) {
      push({
        id: `p:${child.href}`,
        // لسانٌ اسمُه اسمُ مساحته يُقال مرّةً: «الجرد الحالي» لا «الجرد · الجرد الحالي»
        label: child.label,
        hint: child.label === area.label ? undefined : area.label,
        group: "PAGE",
        href: child.href,
        // اللسانُ يرث حارسَ مساحته — لا يُعرض لسانٌ في مساحةٍ مغلقة
        needs: child.needs ?? area.needs,
      });
    }
  }
  for (const s of SECONDARY) push(s);
  for (const l of ACCOUNT_LINKS) {
    push({ id: `p:${l.href}`, label: l.label, group: "PAGE", href: l.href, needs: l.needs });
  }
  return out;
}

/** كلُّ أمرٍ يملكه الدور — الأفعالُ أوّلاً ثمّ الصفحات. */
export function commandsFor(role: Role): Command[] {
  const pages = pageCommands();
  const areaNeeds = new Map(AREAS.flatMap((a) => a.children.flatMap((c) => c.parts ?? [c]).map((c) => [c.href, a.needs] as const)));
  return [...ACTIONS, ...pages, ...VIEW].filter((c) => {
    if (c.needs && !can(role, c.needs)) return false;
    // فعلٌ يقع في لسانٍ من مساحةٍ مغلقة لا يُعرض وإن ملك الفعلَ نفسه
    const area = areaNeeds.get(c.href.split(/[?#]/)[0]);
    return !area || can(role, area);
  });
}

function fold(s: string): string {
  return normalizeArabic(normalizeDigits(s.toLowerCase())).replace(/[ّ]/g, "");
}

/**
 * أبين الكلمتين فرقُ تحريرٍ واحد على الأكثر؟ (حرفٌ زائد أو ناقص أو مبدَّل،
 * أو حرفان متجاوران انقلبا — Damerau-Levenshtein ≤ 1.)
 *
 * بلا جدول: الفرقُ الواحد يُفحَص بمسحةٍ واحدة من أوّل اختلاف.
 */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    /* تبديلُ حرف، أو انقلابُ متجاورَين */
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  /* حرفٌ زائد في الأطول */
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** أقصرُ كلمةٍ يُغتفَر فيها خطأ — دونها يصير كلُّ شيءٍ قريباً من كلّ شيء. */
const FUZZY_MIN = 4;

/** «ال» التعريف تسقط قبل المقارنة — «الشهور» تُقاس على «شهر». */
function bare(w: string): string {
  return w.length > FUZZY_MIN && w.startsWith("ال") ? w.slice(2) : w;
}

/**
 * ترتيبُ الأوامر بما كُتب.
 *
 * كلُّ كلمةٍ من المكتوب يجب أن تقع في الاسم أو التلميح أو الكلمات — «كشف
 * بنك» يجد «استورد كشف البنك» ولا يجد «طابِق كشف مورّد». والبادئةُ أثقل
 * من الاحتواء، والاسمُ أثقل من الكلمات. وعند التساوي يبقى الترتيبُ
 * الأصليّ: الأفعال قبل الصفحات.
 *
 * والفارغُ يُرجع القائمةَ كما هي — اللوحةُ المفتوحة بلا كتابةٍ دليلٌ
 * بما يمكن فعله.
 *
 * والخطأُ الإملائيّ الواحد يُغتفَر **حين لا يطابق شيءٌ حرفيّاً** وحده: «استيرد
 * كشف» يجد «استورد كشف البنك» بدرجةٍ أدنى. فالمطابقةُ الحرفيّة لا يزاحمها قريب.
 */
export function matchCommands(query: string, commands: readonly Command[]): Command[] {
  const words = fold(query).split(" ").filter(Boolean);
  if (words.length === 0) return [...commands];

  const score = (fuzzy: boolean) => {
    const out: { c: Command; score: number; i: number }[] = [];
    commands.forEach((c, i) => {
      const label = fold(c.label);
      const labelWords = label.split(" ");
      const extra = [c.hint ?? "", ...(c.keywords ?? [])].map(fold);
      const extraWords = extra.flatMap((e) => e.split(" "));
      let score = 0;
      for (const w of words) {
        if (labelWords.some((lw) => lw.startsWith(w) || lw.startsWith(`ال${w}`))) score += 4;
        else if (label.includes(w)) score += 3;
        else if (extraWords.some((ew) => ew.startsWith(w))) score += 2;
        else if (extra.some((e) => e.includes(w))) score += 1;
        else if (fuzzy && w.length >= FUZZY_MIN && [...labelWords, ...extraWords].some((x) => x.length >= FUZZY_MIN - 1 && withinOneEdit(bare(x), bare(w)))) score += 0.5;
        else return; // كلمةٌ لم تقع في شيء — ليس هذا ما قُصد
      }
      out.push({ c, score, i });
    });
    return out;
  };

  const exact = score(false);
  const scored = exact.length > 0 ? exact : score(true);

  /*
    الأفعالُ ثمّ الصفحات، والأقوى داخل كلٍّ أوّلاً. وكان الترتيبُ بالقوّة
    وحدها فتتناوب المجموعتان — «افعل · انتقل إلى · افعل · انتقل إلى» —
    وعنوانُ المجموعة يتكرّر فلا يعود يعني شيئاً.
  */
  const rank = (g: CommandGroup) => (g === "ACTION" ? 0 : 1);
  return scored
    .sort((a, b) => rank(a.c.group) - rank(b.c.group) || b.score - a.score || a.i - b.i)
    .map((s) => s.c);
}
