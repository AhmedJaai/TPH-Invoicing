import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandMark } from "@/components/icons";

/**
 * سياسةُ الخصوصيّة — صفحةٌ عامّة بلا جلسة (`/privacy` في `src/proxy.ts`).
 *
 * تحتاجها جوجل لنشر شاشة الموافقة (وضعُ «Testing» ينهي تفويضَ الدرايف كلَّ سبعة أيّام)، ويحتاجها كلُّ من
 * يُطلب منه الدخولُ أو رابطُ الحضور. وكلُّ سطرٍ فيها يقابل ما تفعله الشيفرةُ فعلاً — لا وعدَ فيها بما لا يُنفَّذ:
 * الدرايفُ (`src/lib/drive.ts`: قراءةٌ ورفعٌ وإعادةُ تسمية، لا حذفَ ولا نقلَ ولا مشاركة) ·
 * الرمزُ مشفَّر (`src/lib/token-crypto.ts`) · الحضورُ يحفظ الموقعَ (`attendance_checkins`).
 * وإن تغيّر شيءٌ من ذلك فهذه الصفحةُ تُعدَّل معه.
 */
export const metadata: Metadata = {
  title: "سياسة الخصوصية · ذا بوبليك هاوس",
  description: "ما يجمعه نظامُ ذا بوبليك هاوس للمالية والتشغيل، ولماذا، ومع من يُشارَك، وكيف تطلب حذفه.",
  robots: { index: true, follow: true },
};

const CONTACT = "ahmedaljaaidi98@gmail.com";
const UPDATED = "13 ديسمبر 2026";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-10 first:mt-0">
      <h2 id={id} className="text-xl font-bold leading-snug tracking-tight">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-8 text-ink-soft">{children}</div>
    </section>
  );
}

function Points({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2.5">
      {items.map((t, i) => (
        <li key={i} className="flex items-start gap-3">
          <span aria-hidden className="mt-3 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

const mail = (
  <a href={`mailto:${CONTACT}`} dir="ltr" className="font-semibold text-accent underline underline-offset-4">{CONTACT}</a>
);

export default function PrivacyPage() {
  return (
    <main className="min-h-dvh bg-surface px-6 pb-[calc(4rem+var(--safe-bottom))] pt-[calc(2rem+var(--safe-top))] text-ink sm:px-10">
      <div className="mx-auto w-full max-w-3xl">
        <header className="flex items-center justify-between gap-4 border-b border-line pb-6">
          <div className="flex items-center gap-3">
            <BrandMark className="h-9 w-auto text-accent" />
            <div>
              <p className="text-base font-bold leading-tight">ذا بوبليك هاوس</p>
              <p className="text-xs text-muted">المال والتشغيل</p>
            </div>
          </div>
          <Link href="/login" className="text-sm font-semibold text-accent underline underline-offset-4">الدخول</Link>
        </header>

        <h1 className="mt-10 text-[2rem] font-bold leading-tight tracking-tight">سياسة الخصوصية</h1>
        <p className="mt-2 text-sm text-muted">آخر تحديث: {UPDATED} · <a href="#english" className="underline underline-offset-4">English version below</a></p>

        <div className="mt-8">
          <Section id="what" title="ما هذا النظام">
            <p>
              «ذا بوبليك هاوس — المال والتشغيل» (ويُسمّى أيضاً TPH Invoicing) نظامٌ داخليٌّ لمؤسسة ذا بوبليك هاوس، مقهى في حيّ النسيم بجدّة.
              يقرأ فواتيرَ الموردين وكشوفَ الحساب وحركاتِ البنك ويطابقها، ويحفظ المدفوعاتِ والجردَ والرواتب.
              ليس خدمةً عامّة: لا يدخله إلا من أضافه المالكُ إلى قائمة المسموح لهم، ولا يملك الزائر العابر حساباً فيه.
            </p>
          </Section>

          <Section id="collect" title="ما نجمعه">
            <Points
              items={[
                <><strong className="text-ink">حسابُ جوجل عند الدخول:</strong> بريدُك واسمُك وصورتُك العامّة (النطاقات <span dir="ltr">openid · email · profile</span>). نستعملها لنتحقّق أنّ بريدك في قائمة المسموح لهم، ولنسجّل من فعل ماذا.</>,
                <><strong className="text-ink">الوصول إلى Google Drive</strong> (النطاق <span dir="ltr">auth/drive</span>): نقرأ ملفّات أرشيف المؤسسة — فواتير وكشوف وإيصالات — ونرفع الملفّات التي ترفعها أنت من التطبيق، ونُعيد تسمية ما سجّلناه باسمٍ مقروء. <strong className="text-ink">لا نحذف ملفّاً ولا ننقله ولا نشاركه مع أحد.</strong> وطلبنا للنطاق الكامل لأنّ الرفع وإعادة التسمية يتمّان بحسابك أنت فيظهران في سجلّ نشاط الدرايف.</>,
                <><strong className="text-ink">رمزُ تجديد الدخول:</strong> نحفظه مشفَّراً في قاعدة البيانات لنقرأ الأرشيف دون أن تدخل كلَّ مرة، ولنأخذ نسخةً احتياطيةً من الأرشيف على جهاز المالك. يزول بإلغاء وصول التطبيق من حسابك (انظر «حقوقك»).</>,
                <><strong className="text-ink">محتوى المستندات والسجلّات المالية:</strong> ما في الفواتير والكشوف من موردين ومبالغ وتواريخ، وما نشتقّه منها: المدفوعات والمطابقات والمخزون.</>,
                <><strong className="text-ink">بيانات الموظّفين:</strong> أسماؤهم وبيانات رواتبهم، وعند تسجيل الحضور برابط الموظّف: <strong className="text-ink">موقعُ الجهاز لحظة التسجيل</strong> (الإحداثيات ودقّتها والمسافةُ عن المقهى)، وعنوانُ الشبكة ونوعُ المتصفّح. لا يُقرأ الموقع إلا حين يضغط الموظّف «حضور» أو «انصراف» ويسمح له المتصفّح.</>,
                <><strong className="text-ink">ملفّاتُ الارتباط:</strong> كعكةُ جلسة الدخول، وتفضيلاتٌ للمظهر واللغة. لا نستعمل ملفّاتِ ارتباطٍ إعلانيةً ولا أدواتِ تتبّعٍ لطرفٍ ثالث.</>,
              ]}
            />
          </Section>

          <Section id="use" title="كيف نستعملها">
            <p>
              لتشغيل النظام للمؤسسة وحدها: عرض الفواتير والمستحقّات، مطابقةُ البنك، إقفالُ الشهر، الرواتبُ والحضور، والنسخُ الاحتياطي.
              <strong className="text-ink"> لا نبيع البيانات، ولا نعرض إعلانات، ولا نبني ملفّاتٍ تعريفيةً للتسويق.</strong>
              ولا يقرأ بياناتِ الدرايف إلا النظامُ نفسُه ومن خوّلهم المالكُ بصلاحيةٍ في النظام.
            </p>
            <p>
              لقراءة المستندات نرسل صورةَ المستند أو نصَّه إلى مزوّد خدمة الذكاء الاصطناعي <span dir="ltr">DeepSeek</span> عبر واجهته البرمجية،
              ليستخرج حقولَ المستند فقط (المورّد، الرقم، التاريخ، المبالغ). حكمُه اقتراحٌ يراجعه إنسانٌ قبل أن يُسجَّل، ولا نرسل إليه شيئاً غير المستند.
            </p>
          </Section>

          <Section id="share" title="مع من تُشارَك">
            <p>لا نشاركها مع أحد إلا مزوّدي الخدمة الذين يشغّلون النظام، ولا يأخذون منها إلا ما يلزم عملَهم:</p>
            <Points
              items={[
                <><span dir="ltr">Google</span> — الدخول والدرايف.</>,
                <><span dir="ltr">Vercel</span> — استضافةُ التطبيق.</>,
                <><span dir="ltr">Neon</span> — قاعدةُ البيانات (الولايات المتحدة، شرق).</>,
                <><span dir="ltr">DeepSeek</span> — قراءةُ المستندات كما سبق.</>,
              ]}
            />
            <p>وقد نفصح عن بيانات إن أُلزمنا بذلك بنظامٍ أو أمرٍ قضائي.</p>
          </Section>

          <Section id="keep" title="الحفظ والحماية">
            <p>
              الاتصالُ بين متصفّحك والتطبيق وقاعدةِ البيانات مشفَّر. رموزُ جوجل تُخزَّن مشفَّرة، والدخولُ لقائمةٍ مسمّاة،
              والصلاحياتُ بالأدوار: لا يرى المحاسبُ ما لا يخصّه، ولا يرى الموظّفُ إلا رابطَه.
              والسجلّاتُ المالية تُحفظ ما دامت المؤسسةُ تحتاجها لحساباتها والتزاماتها النظامية.
            </p>
          </Section>

          <Section id="rights" title="حقوقك">
            <Points
              items={[
                <>تُلغي وصولَ التطبيق إلى حسابك في أيّ وقت من <a href="https://myaccount.google.com/permissions" dir="ltr" className="font-semibold text-accent underline underline-offset-4">myaccount.google.com/permissions</a>؛ فيتوقّف قراءةُ الدرايف فوراً.</>,
                <>تطلب الاطّلاعَ على ما نحفظه عنك أو تصحيحَه أو حذفَه بمراسلتنا. وما يلزم المؤسسةَ حفظُه محاسبياً قد نحتفظ به مجرَّداً من هويّتك ما أمكن.</>,
              ]}
            />
          </Section>

          <Section id="changes" title="التغييرات والتواصل">
            <p>إن تغيّرت هذه السياسة نحدّث تاريخها أعلاه، وإن كان التغيير جوهرياً نُخبر مستخدمي النظام. للاستفسار والطلبات: {mail}.</p>
          </Section>
        </div>

        {/* ── English: the same commitments, for reviewers and anyone who does not read Arabic ── */}
        <div id="english" lang="en" dir="ltr" className="mt-16 border-t border-line pt-10">
          <h2 className="text-[1.6rem] font-bold leading-tight tracking-tight">Privacy Policy (English)</h2>
          <p className="mt-2 text-sm text-muted">Last updated: December 13, 2026</p>
          <div className="mt-6 space-y-5 text-[15px] leading-7 text-ink-soft">
            <p>
              <strong className="text-ink">The Public House — Finance &amp; Operations</strong> (TPH Invoicing) is an internal tool of The Public House, a café in Jeddah, Saudi Arabia.
              It reads supplier invoices, statements and bank movements, matches them, and keeps payments, inventory and payroll.
              It is not a public service: only people the owner has added to an allow-list can sign in.
            </p>
            <p className="font-semibold text-ink">What we collect and why</p>
            <Points
              items={[
                <>Your Google account name, email and profile picture (scopes <span dir="ltr">openid, email, profile</span>) — to check you are on the allow-list and to record who did what.</>,
                <>Access to Google Drive (scope <span dir="ltr">auth/drive</span>) — to read the organisation&apos;s archive of invoices, statements and receipts, upload files you add from the app, and rename files we have recorded. We never delete, move or share a file. The full scope is needed because uploads and renames happen under your own account.</>,
                <>A refresh token, stored encrypted, so the archive can be read without signing in each time and backed up to the owner&apos;s computer. Revoking access at <a href="https://myaccount.google.com/permissions" className="font-semibold text-accent underline underline-offset-4">myaccount.google.com/permissions</a> ends it.</>,
                <>The content of financial documents and the records derived from them (suppliers, amounts, dates, payments, stock).</>,
                <>For staff: names and payroll data; and, when a staff member taps check-in or check-out in their personal link, the device location at that moment (coordinates, accuracy, distance from the café), network address and browser type.</>,
                <>A sign-in session cookie and appearance/language preferences. No advertising cookies or third-party trackers.</>,
              ]}
            />
            <p className="font-semibold text-ink">How we use and share it</p>
            <p>
              Only to run the system for the organisation. We do not sell data, show ads, or build marketing profiles.
              To read documents we send the document image or text to the AI provider <span dir="ltr">DeepSeek</span> through its API, solely to extract the invoice fields (supplier, number, date, amounts);
              a person reviews the result before it is recorded. Service providers that run the system: Google (sign-in, Drive), Vercel (hosting), Neon (database, US East), DeepSeek (document reading).
              We disclose data otherwise only where law requires.
            </p>
            <p className="font-semibold text-ink">Google API Services User Data Policy</p>
            <p>
              The use and transfer to any other app of information received from Google APIs will adhere to the{" "}
              <a href="https://developers.google.com/terms/api-services-user-data-policy" className="font-semibold text-accent underline underline-offset-4">Google API Services User Data Policy</a>,
              including the Limited Use requirements.
            </p>
            <p className="font-semibold text-ink">Your choices</p>
            <p>
              Revoke access at any time (link above). To see, correct or delete what we hold about you, write to {mail}.
              Financial records the organisation must keep for its accounts may be retained, de-identified where possible.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
