/** مسارُ منحنىً يمرّ بنقاطه ولا يتجاوزها بينها (`monotone cubic`) — فلا قمّةَ مرسومةً لم تحدث. */
export interface Point { x: number; y: number }

const n = (v: number) => Number(v.toFixed(2));

export function smoothPath(points: readonly Point[]): string {
  if (points.length === 0) return "";
  if (points.length < 3) return points.map((p, i) => `${i === 0 ? "M" : "L"}${n(p.x)} ${n(p.y)}`).join("");
  const slope: number[] = [];
  for (let i = 0; i < points.length - 1; i++) slope.push((points[i + 1].y - points[i].y) / (points[i + 1].x - points[i].x || 1));
  const tangent = points.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === points.length - 1) return slope[slope.length - 1];
    const [a, b] = [slope[i - 1], slope[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  let d = `M${n(points[0].x)} ${n(points[0].y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [p, q] = [points[i], points[i + 1]];
    const third = (q.x - p.x) / 3;
    d += `C${n(p.x + third)} ${n(p.y + tangent[i] * third)} ${n(q.x - third)} ${n(q.y - tangent[i + 1] * third)} ${n(q.x)} ${n(q.y)}`;
  }
  return d;
}

/** الخطُّ نفسُه مغلقاً على قاعدةٍ — لمساحةٍ تحته. */
export function areaPath(points: readonly Point[], baseY: number): string {
  if (points.length === 0) return "";
  return `${smoothPath(points)}L${n(points[points.length - 1].x)} ${n(baseY)}L${n(points[0].x)} ${n(baseY)}Z`;
}
