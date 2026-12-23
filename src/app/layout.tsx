import type { Metadata, Viewport } from "next";
import { kufiArabic, plexArabic, tajawal, thmanyahDisplay, thmanyahSans } from "./fonts";
import "./globals.css";
/* بعد الأصل: اختياراتُ المظهر تكتب فوق رموزه (`src/lib/appearance.ts`) */
import "./appearance.css";
/* طبقةُ الحركة الثانية: انتقالٌ باتّجاه، وتمريرٌ يحرّك، وما تحت الفأرة — تقف مع «الهادئة» وتقليل الحركة */
import "./motion.css";
/* نسخُ التصميم الخمس — لا أثرَ لها بلا `data-design` */
import "./design/versions.css";
import "./design/pages.css";
import { cookies } from "next/headers";
import { ThemePrimer } from "@/components/theme-primer";
import { EnglishRuntime } from "@/components/i18n/english-runtime";
import { MotionLayer } from "@/components/motion-layer";
import { currentDesign } from "@/lib/design-server";
import { asLocale, DICTIONARY_URL, LOCALE_COOKIE } from "@/lib/i18n/locale";

export const metadata: Metadata = {
  title: "ذا بوبليك هاوس — المال والتشغيل",
  description: "ماذا تحتاج أن تعرف أو تفعل اليوم، من وصول الفاتورة إلى تسجيلها وسدادها وإقفال الشهر",
  /*
    `default` لا `black-translucent`: الشفّافُ يكتب الساعةَ أبيضَ فوق ورق الشريط
    العلويّ فلا تُقرأ، ويمدّ الصفحةَ تحتها. والشريطُ العلويّ يحسب الحافّةَ الآمنة
    (`--safe-top`) على أيّ حال — لسفاري حين يطوي شريطه.
  */
  appleWebApp: { capable: true, title: "ذا بوبليك هاوس", statusBarStyle: "default" },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f4ef" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0d0b" },
  ],
  width: "device-width",
  initialScale: 1,
  /* الصفحةُ تمتدّ تحت الساعة وشريط المنزل، وكلُّ لاصقٍ بحافّةٍ يحسبها من `--safe-*` في `globals.css` */
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = asLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  const en = locale === "en";
  const design = await currentDesign();
  return (
    <html lang={locale} dir={en ? "ltr" : "rtl"} data-design={design ?? undefined} className={en ? "i18n-pending" : undefined} suppressHydrationWarning>
      <head>
        {/* الإنجليزيّة: تُخفى الصفحةُ حتّى تُترجَم فلا يومض العربيّ، والقاموسُ يُطلَب مع الصفحة لا بعدها */}
        {en && <style>{`html.i18n-pending body{visibility:hidden}`}</style>}
        {en && <link rel="preload" href={DICTIONARY_URL} as="fetch" crossOrigin="anonymous" />}
        {/* يكتب الوضعَ وإخفاءَ الأرقام قبل أوّل رسم — فلا ومضةَ أبيضَ ولا مبلغٌ يظهر لحظةً */}
        <ThemePrimer />
      </head>
      <body className={`${thmanyahSans.variable} ${thmanyahDisplay.variable} ${plexArabic.variable} ${tajawal.variable} ${kufiArabic.variable} font-sans antialiased`}>
        {children}
        <MotionLayer />
        {en && <EnglishRuntime />}
      </body>
    </html>
  );
}
