/**
 * حارس المسارات — `proxy` في Next 16 (كان `middleware` وأُهمل اسمه).
 *
 * يمنع الوصول قبل تسجيل الدخول. وهذا الحارس طبقة أولى لا وحيدة —
 * كل واجهة برمجية تفحص صلاحيتها بنفسها أيضاً.
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { previewAllowed } from "@/lib/preview-mode";

/* `/i18n/`: قاموسُ الواجهة الإنجليزيّة — نصوصُ أزرارٍ لا بيانات، وصفحةُ الدخول تحتاجه قبل الجلسة */
/*
  `/c/` و`/api/capture/scan/`: رابطُ تصوير الباريستا — بلا جلسة، ورمزُه هو إذنُه. والمسارُ
  نفسُه يفحص الرمز (`capture.service.ts`) ولا يملك إلّا وضعَ صورةٍ في الانتظار.
*/
/*
  `/models/` و`/ort/`: نموذجُ زوايا الورقة وملفّاتُ تشغيله — ملفّاتٌ ثابتة لا بيانات، يطلبها
  عاملُ ماسح الباريستا بلا جلسة. كانت تُحوَّل إلى صفحة الدخول (٣٠٧) فلا يُحمَّل النموذجُ أبداً.
*/
/*
  `/a/` و`/api/attend`: رابطُ حضور الموظّف — بلا جلسة، ورمزُه إذنُه، ولا يملك إلّا تسجيلَ حضورِ صاحبه
  (`payroll.service.ts` · `resolveCheckinToken`). وهو تطبيقُ «TPH Team» كلُّه: الحضور، وتصويرُ الفواتير
  (`/api/capture/scan/` برمزه)، ورسائلُه للإدارة (`/api/team/`، ولا يملك إلّا إضافةَ رسالة).
*/
/*
  `/privacy`: سياسةُ الخصوصيّة — صفحةٌ عامّة تطلبها جوجل لنشر شاشة الموافقة، وتُقرأ قبل الدخول. **مطابقةٌ تامّة** لا
  بالبادئة: كي لا تفتح صفحةً أخرى اسمُها يبدأ بها يوماً.
*/
/*
  `/api/mcp`: ربطُ Claude — بلا جلسة، ومفتاحُه في ترويسة الطلب هو إذنُه (`connector.service.ts`)، ولا يملك إلّا
  القراءة. ومطابقةٌ تامّة كذلك.
*/
const PUBLIC_EXACT = new Set(["/privacy", "/api/mcp"]);
const PUBLIC_PATHS = ["/login", "/api/auth", "/api/health", "/i18n/", "/c/", "/api/capture/scan/", "/models/", "/ort/", "/a/", "/api/attend", "/api/team/", "/api/cron/"];

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const ACCEPTED_BODIES = /^(application\/json|multipart\/form-data|application\/x-www-form-urlencoded)/i;

function hasSessionCookie(request: NextRequest): boolean {
  return request.cookies.has("authjs.session-token") || request.cookies.has("__Secure-authjs.session-token");
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  /*
    ── طلبٌ كاتب من موقعٍ آخر لا يُقبل ──

    كانت الواجهات تقبل POST بـ«text/plain» من أصلٍ آخر مع الكعكة، ولا
    يحمي إلّا SameSite=Lax — طلبٌ «بسيط» بلا فحصٍ مسبق يكفيه نموذج HTML
    واحد لو ضعف Lax يوماً. فالأصلُ المختلف يُردّ، والجسم بغير نوعٍ نعرفه
    يُردّ. (والنداء بلا Origin — نصٌّ محلّيّ — يمرّ: غيابُ الترويسة غيرُ اختلافها.)
    وAuth.js يحرس مساراته بنفسه برمز CSRF.
  */
  if (pathname.startsWith("/api/") && !pathname.startsWith("/api/auth") && WRITE_METHODS.has(request.method)) {
    const origin = request.headers.get("origin");
    /*
      `Sec-Fetch-Site` يكتبه المتصفّح ولا تملكه الصفحة: «من موقعٍ آخر» يُردّ ولو
      غاب `Origin`. والطلبُ الكاتب الذي يحمل كعكةَ الجلسة ولا يقول من أين جاء
      (لا `Origin` ولا `Sec-Fetch-Site`) ليس متصفّحاً نعرفه — كلُّ متصفّحٍ حديث
      يرسل `Origin` مع كلّ طلبٍ كاتب. والنصُّ المحلّيّ بلا كعكةٍ يمرّ كما كان.
    */
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite === "cross-site") {
      return NextResponse.json({ error: "رُفض الطلب لأنه جاء من موقع آخر" }, { status: 403 });
    }
    if (!origin && !fetchSite && hasSessionCookie(request)) {
      return NextResponse.json({ error: "رُفض الطلب لأن مصدره غير معروف. حدّث الصفحة ثم أعد المحاولة" }, { status: 403 });
    }
    if (origin) {
      let sameHost = false;
      try { sameHost = new URL(origin).host === request.nextUrl.host; } catch { sameHost = false; }
      if (!sameHost) {
        return NextResponse.json({ error: "رُفض الطلب لأنه جاء من موقع آخر" }, { status: 403 });
      }
    }
    const type = request.headers.get("content-type");
    if (type && !ACCEPTED_BODIES.test(type)) {
      return NextResponse.json({ error: "نوع الطلب غير مقبول" }, { status: 415 });
    }
  }

  /*
    صفحةُ الدخول تمسح ما خزّنه المتصفّح من صفحات: الخروجُ (فعلُ خادمٍ في
    `user-menu.tsx`) ينتهي إليها، وجهازُ الكاشير مشترك — زرُّ «رجوع» بعد الخروج قد
    يعرض صفحةً ماليّة من خزينه. («cache» وحدها: التفضيلاتُ المحفوظة تبقى.)
  */
  if (pathname === "/login" || (pathname === "/api/auth/signout" && request.method === "POST")) {
    const response = NextResponse.next();
    response.headers.set("Clear-Site-Data", '"cache"');
    return response;
  }

  // وضع التجربة يفتح الأبواب عمداً، ولا يعمل في الإنتاج — راجع lib/preview-mode.ts
  if (previewAllowed(process.env)) return NextResponse.next();

  if (PUBLIC_EXACT.has(pathname) || PUBLIC_PATHS.some((p) => pathname.startsWith(p))) return NextResponse.next();

  // وجود كعكة الجلسة فحص مبدئي فقط؛ التحقق الفعلي في الخادم.
  const hasSession = hasSessionCookie(request);

  if (!hasSession) {
    // واجهات البرمجة تردّ 401 بصيغة JSON — تحويلها إلى صفحة HTML
    // يجعل fetch يتلقّى صفحة دخول بدل رسالة خطأ مفهومة.
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "يجب تسجيل الدخول" }, { status: 401 });
    }
    const url = new URL("/login", request.url);
    url.searchParams.set("from", pathname);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:png|jpg|svg|woff2)$).*)"],
};
