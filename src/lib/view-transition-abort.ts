/**
 * انتقالُ الصفحة (`<ViewTransition>` في React) يُلغيه المتصفّحُ حين يُخفى اللسان أو يبطئ
 * الرسم — ويرمي وعداً مرفوضاً لا يلتقطه React («Transition was aborted»). الصفحةُ تُرسَم
 * سليمةً بلا الحركة، فليس خطأً يُرى: كان يملأ الطرفيّة ويُعدّ عطباً في زاحف الواجهة.
 * يُسكَت هذا وحده، وكلُّ رفضٍ آخر يبقى كما هو.
 */
export function isAbortedViewTransition(reason: unknown): boolean {
  if (typeof reason !== "object" || reason === null) return false;
  const { name, message } = reason as { name?: unknown; message?: unknown };
  return (
    typeof name === "string"
    && ["InvalidStateError", "TimeoutError", "AbortError"].includes(name)
    && typeof message === "string"
    && message.startsWith("Transition was ")
  );
}
