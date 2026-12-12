import { SubmitButton } from "@/components/submit-button";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { BrandMark } from "@/components/icons";
import { buttonClass } from "@/components/ui-tokens";
import { T } from "@/components/i18n/t";

/**
 * رسائل تعذُّر الدخول — مكتوبةً لمن يقرؤها.
 *
 * كانت خمسٌ من سبعٍ تخاطب من بنى النظام: «راجع متغيّرات جوجل في
 * الخادم» و«راجع Client ID و Client Secret» و«يلزم حذف سجلّه». وهذه
 * أسوأ شاشةٍ يقع فيها ذلك، لأنّ من يراها هو بالتحديد **من لا يستطيع
 * الدخول ليصلح شيئاً** — فيُعطى أمراً لا يملك تنفيذه، ولا يُعطى ما
 * يملكه: أن يعرف أنّ العطب ليس منه، ومن يبلّغه، وبأيّ رمز.
 *
 * فتفصيل الإصلاح مكانه سجلّ الخادم، ويبقى للقارئ خبرٌ وطريق.
 */
const ERROR_TEXT: Record<string, string> = {
  AccessDenied:
    "هذا البريد ليس في قائمة المسموح لهم. اطلب من مالك الحساب إضافتك، ثم حاول مرة أخرى.",
  Verification: "انتهت صلاحية رابط الدخول. اطلب رابطاً جديداً وحاول مرة أخرى.",
  Configuration:
    "إعداد الدخول غير مكتمل، والمشكلة ليست منك. أبلغ مالك الحساب بهذه الشاشة.",
  OAuthSignin: "تعذّر الاتصال بجوجل، والمشكلة ليست منك. أبلغ مالك الحساب.",
  OAuthCallback: "تعذّر إكمال الدخول عبر جوجل، والمشكلة ليست منك. أبلغ مالك الحساب.",
  // يقع حين يوجد مستخدم بهذا البريد في قاعدة البيانات بلا حساب جوجل مرتبط
  OAuthAccountNotLinked:
    "هذا البريد مسجّل عندنا لكنه غير مربوط بحساب جوجل. اطلب من مالك الحساب ربطه، فهذا لا يُصلَح من هذه الشاشة.",
  Callback: "توقف الدخول بعد عودتك من جوجل. حاول مرة أخرى، وإن تكرر فأبلغ مالك الحساب.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; from?: string }>;
}) {
  const session = await auth();
  if (session?.user) redirect("/");

  const { error, from } = await searchParams;

  return (
    /*
      `dvh` لا `screen` (‎100vh‎): على الآيفون ‎100vh‎ هو ارتفاعُ الشاشة وشريطُ سفاري
      مطويّ، فيقع «الوسط» تحت منتصف ما يُرى، وتختبئ الملاحظةُ تحت الشريط عند أوّل فتح.
    */
    <main className="grid min-h-dvh grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <title>الدخول · ذا بوبليك هاوس</title>
      {/* ── العلامة: إطارٌ داكن يقول ما هذا النظام قبل أن يُطلب الدخول ── */}
      {/* `data-depth`: الطبقاتُ تميل قليلاً مع الفأرة بأعماقٍ مختلفة (`motion.css` §٣) */}
      <section data-depth className="relative hidden overflow-hidden bg-frame p-12 text-frame-ink lg:flex lg:flex-col">
        <div className="depth-layer flex items-center gap-3 [--depth:6px]">
          <BrandMark className="h-10 w-auto text-frame-accent" />
          <div>
            <p className="text-lg font-bold leading-tight">ذا بوبليك هاوس</p>
            <p className="text-xs text-frame-muted">المال والتشغيل</p>
          </div>
        </div>
        <div className="depth-layer mt-auto max-w-md [--depth:12px]">
          <p className="font-display text-[2.6rem] font-bold leading-[1.15]">
            كل صباح: ماذا تحتاج أن تعرف، وماذا تفعل.
          </p>
          <ul className="mt-8 space-y-3 text-sm text-frame-muted">
            {[
              "صوّر الفاتورة، فيقرؤها النظام ويعرضها عليك قبل الحفظ.",
              "اعرف لمن تدين وبكم ومنذ متى، من حساب كل مورّد لا من كل فاتورة وحدها.",
              "يطابق النظام كشف البنك بالفواتير، ويُقفل الشهر بعد مطابقة الأرصدة.",
            ].map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-frame-accent" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <span aria-hidden className="depth-layer pointer-events-none absolute -bottom-40 -end-40 h-[28rem] w-[28rem] rounded-full bg-frame-accent/10 blur-3xl [--depth:-28px]" />
      </section>

      <section className="flex flex-col justify-center px-6 pb-[calc(2.5rem+var(--safe-bottom))] pt-[calc(2.5rem+var(--safe-top))] sm:px-12 lg:py-16">
        <div className="depth-intro mx-auto w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark className="h-9 w-auto text-accent" />
            <p className="text-base font-bold">ذا بوبليك هاوس</p>
          </div>
          <h1 className="text-[1.9rem] font-bold leading-tight tracking-tight">أهلاً بعودتك</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            الدخول لفريق المؤسسة فقط. ادخل بحساب جوجل الذي يملك صلاحية أرشيف الدرايف.
          </p>

          {error && (
            <div role="alert" className="mt-6 rounded-xl border border-danger/30 bg-danger-bg px-4 py-3">
              <p className="text-sm leading-relaxed text-danger">
                {ERROR_TEXT[error] ?? "تعذّر الدخول. حاول مرة أخرى، وإن تكرر فأبلغ مالك الحساب."}
              </p>
              {/* الرمز يُعرَض كي يُنقَل: من يبلّغ يحفظ كلمةً واحدة تدلّ المصلح على موضع العطب */}
              <p className="mt-1.5 text-xs text-ink-soft">
                <T s="رمز الخطأ: {0}" a={[<span key="0" className="nums font-bold" dir="ltr">{error}</span>]} /></p>
            </div>
          )}

          <form
            action={async () => {
              "use server";
              await signIn("google", { redirectTo: from || "/" });
            }}
            className="mt-8"
          >
            <SubmitButton className={`${buttonClass("primary", "lg")} w-full`}>
              <T s="{0}الدخول بحساب جوجل" a={[<svg key="0" viewBox="0 0 24 24" className="h-5 w-5" aria-hidden>
                <path fill="currentColor" d="M21.35 11.1H12v2.9h5.35c-.23 1.5-1.73 4.4-5.35 4.4a5.9 5.9 0 0 1 0-11.8c1.8 0 3 .77 3.7 1.43l2.5-2.4A9.3 9.3 0 0 0 12 3a9 9 0 1 0 0 18c5.2 0 8.65-3.65 8.65-8.8 0-.6-.07-1.05-.15-1.5Z" />
              </svg>]} /></SubmitButton>
          </form>

          <p className="mt-6 text-xs leading-relaxed text-muted">
            سيطلب جوجل صلاحية الوصول إلى الدرايف، لأن الرفع يتم بحسابك أنت لا بحساب مشترك، فيظهر في سجل نشاط الدرايف من رفع كل ملف.
          </p>
          <p className="mt-3 text-xs text-muted">
            <Link href="/privacy" className="underline underline-offset-4 hover:text-ink">سياسة الخصوصية</Link>
          </p>
        </div>
      </section>
    </main>
  );
}
