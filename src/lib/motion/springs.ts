/**
 * نوابضُ النظام الجديد — ثلاثةٌ لا غير: الخفيفُ أسرع والثقيلُ أبطأ، ولا ارتدادَ يُرى.
 *
 * نابضٌ مخمَّدٌ تماماً يصل ولا يتجاوز، مكتوبٌ منحنىً يجري على خيط الرسم لا في JavaScript.
 * وهي نفسُها في CSS: `--spring-light/-panel/-heavy` (`versions.css`).
 */
export const SPRING = {
  /** زرٌّ، مؤشّرٌ ينزلق، رقم. */
  light: { ms: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  /** صفٌّ يغيّر موضعَه، لوحٌ ينفتح. */
  panel: { ms: 380, easing: "cubic-bezier(0.25, 1, 0.3, 1)" },
  /** لوحٌ يصير صفحة، رسمٌ يُكشف. */
  heavy: { ms: 540, easing: "cubic-bezier(0.3, 0.9, 0.2, 1)" },
} as const;

/** أتُستبدل الحركةُ بتلاشٍ؟ — «تقليل الحركة» في الجهاز، أو «الهادئة» في المظهر. */
export function calmMotion(): boolean {
  return (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.motion === "calm"
  );
}

/**
 * ينتقل العنصرُ من موضعه القديم إلى مكانه: كُتب المكانُ الجديد أصلاً، وهذا يُرجعه لحظةً ثمّ يتركه
 * يصل. `transform` وحدها. ومن طلب الهدوءَ لا يتحرّك عنده شيء.
 */
export function slideFrom(el: Element, dy: number, dx = 0, spring: { ms: number; easing: string } = SPRING.panel) {
  if ((Math.abs(dy) < 1 && Math.abs(dx) < 1) || calmMotion()) return;
  el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: spring.ms, easing: spring.easing });
}
