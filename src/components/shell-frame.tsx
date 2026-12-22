import { BrandMark } from "./icons";
import { mainClass } from "./page-shell";

const NAV_WIDTHS = [48, 72, 60, 44, 56, 64, 58, 48, 78, 46, 62];

/**
 * الإطارُ قبل أن يُعرف مَن أنت — أوّلُ ما يصل من الخادم.
 *
 * القشرةُ تنتظر الجلسةَ من القاعدة، والقاعدةُ تنام بعد خمس دقائق بلا طلب: كانت الشاشةُ بيضاء ثانيتين إلى
 * خمسٍ في أوّل فتحة. فيُرسَل هذا فوراً بمقاسات القشرة نفسِها، وتحلّ هي محلَّه حين تصل. ولا رقمَ فيه ولا اسم.
 */
export function ShellFrame() {
  return (
    <div className="shell-frame min-h-screen lg:grid lg:grid-cols-[256px_minmax(0,1fr)]" aria-busy="true">
      <p className="sr-only" role="status">يحمّل…</p>
      <div className="app-frame no-print sticky top-0 hidden h-screen bg-frame text-frame-ink lg:block" aria-hidden>
        <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
          <BrandMark className="h-8 w-auto text-frame-accent" />
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-bold leading-tight tracking-tight">ذا بوبليك هاوس</span>
            <span className="block truncate text-[11px] text-frame-muted">المال والتشغيل</span>
          </span>
        </div>
        <div className="space-y-2 px-3 pb-4">
          <span className="block h-10 rounded-lg bg-frame-raised" />
          <span className="block h-10 rounded-lg bg-frame-raised" />
        </div>
        <div className="space-y-0.5 px-3">
          {NAV_WIDTHS.map((w, i) => (
            <span key={i} className="flex h-9 items-center gap-3 px-2.5">
              <span className="h-4 w-4 rounded bg-frame-raised" />
              <span className="h-3 rounded bg-frame-raised" style={{ width: w }} />
            </span>
          ))}
        </div>
      </div>
      <div className="safe-sides min-w-0" aria-hidden>
        <div className="border-b border-line pt-(--safe-top)">
          <div className="flex h-14 items-center gap-2 px-4 sm:px-6 lg:h-[60px] lg:px-8">
            <BrandMark className="h-7 w-auto text-accent lg:hidden" />
            <span className="text-[15px] font-bold lg:hidden">ذا بوبليك هاوس</span>
          </div>
        </div>
        <div className={mainClass("wide")}>
          <span className="skeleton block h-9 w-48 rounded-lg" />
          <span className="skeleton mt-3 block h-4 w-72 max-w-full rounded" />
          <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <span key={i} className="skeleton block h-28 rounded-xl" />)}
          </div>
          <span className="skeleton mt-6 block h-64 rounded-xl" />
        </div>
      </div>
    </div>
  );
}
