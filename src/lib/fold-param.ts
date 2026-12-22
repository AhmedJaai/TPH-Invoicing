/*
 * ── ما فُتح من المطويّات، في عنوان الصفحة ──
 *
 * `?open=sales,fees`: أسماءٌ مفصولةٌ بفاصلة. فالتحديثُ والرجوعُ والرابطُ المُرسَل تُبقي ما فُتح مفتوحاً،
 * والخادمُ يعرف قبل الرسم ما الذي يُحسب وما الذي يُترك (`LazyFold` في `components/ui.tsx`).
 */

const names = (open: string | undefined): string[] => (open ?? "").split(",").filter((n) => /^[a-z-]+$/.test(n));

export function isFoldOpen(open: string | undefined, name: string): boolean {
  return names(open).includes(name);
}

/** عنوانُ الصفحة بعد ضغطة: المفتوحُ يُغلق والمغلقُ يُفتح، وغيرُهما كما هو. */
export function foldHref(path: string, query: Record<string, string | undefined>, open: string | undefined, name: string): string {
  const now = names(open);
  const next = now.includes(name) ? now.filter((n) => n !== name) : [...now, name];
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "" && k !== "open") p.set(k, v);
  if (next.length > 0) p.set("open", [...new Set(next)].join(","));
  const s = p.toString();
  return `${path}${s ? `?${s}` : ""}#fold-${name}`;
}
