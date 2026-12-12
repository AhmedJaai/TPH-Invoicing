import type { NavArea } from "./nav";

/**
 * اتّجاهُ الانتقال بين صفحتين — تقرؤه حركةُ الصفحة (`motion.css`) فتنزلق
 * من جهة التقدّم أو الرجوع، كأنّ الشاشات سطحٌ واحد متّصل لا صفحاتٌ تُستبدل.
 *
 *   «forward» — إلى الأعمق (قائمة ← سجلّ)، أو إلى لسانٍ ومساحةٍ بعد الحاليّة في الترتيب.
 *   «back»    — عكسُ ذلك.
 *   «none»    — الصفحةُ نفسها، أو ما لا يُعرف موضعُه: يبقى الصعودُ الهادئ كما كان.
 *
 * والترتيبُ من نموذج التنقّل نفسه (`nav.ts`) — لا يُكتب ثانيةً هنا.
 */
type NavDirection = "forward" | "back" | "none";

interface Place {
  area: number;
  tab: number;
  depth: number;
}

function segments(path: string): string[] {
  return path.split(/[?#]/)[0].split("/").filter(Boolean);
}

/** أيُّ مسارٍ أطولُ بادئةً من المسار — «/finance/sales» يغلب «/finance». */
function covers(prefix: string, path: string): number {
  if (prefix === "/") return path === "/" ? 1 : 0;
  return path === prefix || path.startsWith(`${prefix}/`) ? prefix.length : 0;
}

export function placeOf(path: string, areas: readonly NavArea[]): Place | null {
  const clean = `/${segments(path).join("/")}`;
  let best: Place | null = null;
  let bestLen = 0;
  areas.forEach((a, area) => {
    const tabs = a.children.flatMap((c) => [c.href, ...(c.parts ?? []).map((p) => p.href)]);
    const candidates: { href: string; tab: number }[] = [
      { href: a.href, tab: 0 },
      ...a.owns.map((href) => ({ href, tab: 0 })),
      ...tabs.map((href, tab) => ({ href, tab })),
    ];
    for (const c of candidates) {
      const len = covers(c.href, clean);
      if (len > bestLen) {
        bestLen = len;
        best = { area, tab: c.tab, depth: segments(clean).length - segments(c.href).length };
      }
    }
  });
  return best;
}

export function navDirection(from: string, to: string, areas: readonly NavArea[]): NavDirection {
  const a = placeOf(from, areas);
  const b = placeOf(to, areas);
  if (!a || !b || segments(from).join("/") === segments(to).join("/")) return "none";
  if (a.area !== b.area) return b.area > a.area ? "forward" : "back";
  if (a.tab !== b.tab) return b.tab > a.tab ? "forward" : "back";
  if (a.depth !== b.depth) return b.depth > a.depth ? "forward" : "back";
  return "none";
}
