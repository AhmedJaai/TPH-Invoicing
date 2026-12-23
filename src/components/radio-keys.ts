/**
 * الأسهمُ تتنقّل داخل المجموعة وتختار، وزرُّ الجدولة يدخلها ويخرج منها مرّةً واحدة —
 * سلوكُ `radiogroup` الذي يتوقّعه قارئُ الشاشة ولوحةُ المفاتيح. وفي RTL السهمُ الأيسر «التالي».
 */
export function onRadioKeys(e: React.KeyboardEvent<HTMLElement>) {
  const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
  const step =
    e.key === "ArrowDown" || e.key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1
    : e.key === "ArrowUp" || e.key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1
    : 0;
  if (!step) return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')];
  const i = radios.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault();
  const next = radios[(i + step + radios.length) % radios.length];
  next.focus();
  next.click();
}
