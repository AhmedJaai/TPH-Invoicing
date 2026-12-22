"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import {
  Camera, Check, CircleAlert, Crop, CircleCheck, Clock, FileText, ImagePlus, Palette, Plus, RotateCcw, ScanLine, Send, Trash2, X,
} from "lucide-react";
import { BrandMark } from "@/components/icons";
import { LiveScanner } from "./live-scanner";
import { detect, warmDetector } from "./detector";
import { pagesWithin } from "./page-image";

const noSubscribe = () => () => {};
/** آيفون أو آيباد (والآيباد الحديث يعلن نفسَه «ماك» ذا لمس) */
function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}
import { buttonClass } from "@/components/ui-tokens";
import { readResponse } from "@/lib/http-client";
import { countNoun, PAGE, SECOND, timeAgo } from "@/lib/arabic";
import type { ClarityVerdict } from "@/lib/capture-clarity";
import { imagesToPdf, PDF_OVERHEAD_BYTES, type JpegPage } from "@/lib/images-to-pdf";
import { enhanceScan, type ScanMode } from "@/lib/scan/enhance";
import { frameSpan, insetQuad, orderQuad, warpQuad, type Point, type Quad, type Raster } from "@/lib/scan/geometry";
import { assessQuality, QUALITY_MESSAGE, type QualityIssue } from "@/lib/scan/quality";

/**
 * ماسحُ الباريستا — كمسح المستندات في «الملاحظات».
 *
 *   صوِّر ← تُكتشف حوافُّ الورقة (ويسحب زواياها إن أخطأت) ← تُقوَّم وتُنظَّف
 *   ← فحصٌ على الجهاز (مهزوزة · مظلمة · لمعة · بعيدة) ← «افحص الوضوح»: يقرؤها
 *   الذكاء ويعرض ما قرأه ← «أرسل».
 *
 * الكاميرا كاميرا الجوال نفسُها (`capture`) — أدقّ من كاميرا المتصفّح وتركيزُها
 * أسرع. والمعالجةُ كلُّها على الجهاز؛ ولا يخرج إلّا الملفُّ النظيف.
 */

/**
 * أطولُ ضلعٍ للصورة التي تُعالَج: صورةُ الجوال كاملة (٤٠٣٢) — والناتجُ دونه.
 *
 * الإيصالُ يملأ طولَ الصورة لا عرضَها، فتصغيرُها إلى ٣٠٠٠ كان يُبقي من عرضه ٦٧٥ نقطةً من
 * ٩٠٠. والمكسبُ رمزُ الفاتورة: يُفكّ أقلَّ كلّما صُغِّرت الصورةُ نفسُها. أمّا النصُّ فلم يضرّه
 * تصغيرُ ٤٣ صورةً إلى ٧٧٪ (ديسمبر ٢٠٢٦).
 */
const SOURCE_SIDE = 4000;
/** والصفحةُ الكاملة بمقاس صفحة الرفع: رمزُ الفاتورة فيها يضيع دونه */
const OUTPUT_SIDE = 2400;
const JPEG_QUALITY = 0.82;
const MAX_SEND_BYTES = 3.8 * 1024 * 1024;

export interface SentItem {
  id: string;
  createdAt: string;
  status: "PENDING" | "ARCHIVED" | "REJECTED";
  note: string | null;
  decisionNote: string | null;
  /** ما قُرئ منها — ليعرف المصوِّرُ أيَّ ورقةٍ هي. */
  read?: { supplier: string | null; total: string | null } | null;
}

interface ScanPage {
  id: string;
  /** الورقةُ مقوَّمةً قبل التنظيف — يُعاد منها التنظيفُ إن تغيّر النمط */
  warped: Raster;
  jpeg: Uint8Array;
  url: string;
  width: number;
  height: number;
  issues: QualityIssue[];
  /**
   * الإطارُ الأصل وزواياه — لـ«عدّل الحدود» بعد الالتقاط. مضغوطاً: الخامُ ٤٨ ميجابايت
   * للصفحة، وخمسُ صفحاتٍ منه تُسقط متصفّحَ جوالٍ قديم.
   */
  source: Promise<Uint8Array>;
  sourceWidth: number;
  quad: Quad;
}

type Check =
  | { kind: "verdict"; verdict: ClarityVerdict; recorded?: { supplierName: string | null; invoiceNumber: string } | null }
  | { kind: "outage"; message: string }
  | { kind: "failed"; message: string }
  | { kind: "duplicate"; where: "DOCUMENT" | "CAPTURE" };

type Stage =
  /** `sent`: أُرسلت للتوّ — يُقال ذلك فوق «ما أرسلته» */
  | { kind: "home"; sent?: { duplicate: boolean } }
  | { kind: "preparing" }
  /** الماسحُ الحيّ مفتوح */
  | { kind: "live" }
  /** مسحٌ جاهز من ماسح الجوال — يُرسل كما هو */
  | { kind: "ready"; name: string; pdf: boolean; url: string | null }
  | { kind: "adjust"; source: Raster; url: string; quad: Quad; detected: boolean; replaceId?: string }
  | { kind: "pages" }
  | { kind: "sending" };

/* ─────────────────────── المعالجة على الجهاز ─────────────────────── */

async function loadRaster(file: Blob): Promise<{ raster: Raster; url: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    /* المتصفّحُ يقوّم اتّجاه الصورة من بياناتها (EXIF) حين يرسمها — صورةُ الجوال الطوليّة تبقى طوليّة */
    await img.decode();
    const scale = Math.min(1, SOURCE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no-canvas");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const shown = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.8));
    return {
      raster: { width: data.width, height: data.height, data: data.data },
      url: shown ? URL.createObjectURL(shown) : url,
    };
  } finally {
    /* الرابطُ الأصليّ يُحرَّر — ما يُعرض نسخةٌ مصغّرة */
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

async function encodeJpeg(r: Raster, quality = JPEG_QUALITY): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = r.width;
  canvas.height = r.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no-canvas");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(r.data), r.width, r.height), 0, 0);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", quality));
  if (!blob) throw new Error("no-blob");
  return new Uint8Array(await blob.arrayBuffer());
}

/** يعطي المتصفّح فرصةً ليرسم «يجهّز…» قبل الحساب الثقيل. */
const paint = () => new Promise((r) => setTimeout(r, 40));

let seq = 0;
const newId = () => `p${Date.now().toString(36)}${(seq++).toString(36)}`;

/** الصفحاتُ ملفّاً واحداً: صورةٌ إن كانت واحدة، وPDF إن كانت أكثر. */
function buildFile(pages: readonly ScanPage[]): File {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  if (pages.length === 1) {
    return new File([new Uint8Array(pages[0].jpeg)], `فاتورة-ورقية-${stamp}.jpg`, { type: "image/jpeg" });
  }
  const pdf = imagesToPdf(pages.map<JpegPage>((p) => ({ jpeg: p.jpeg, width: p.width, height: p.height })));
  return new File([pdf], `فاتورة-ورقية-${stamp}.pdf`, { type: "application/pdf" });
}

/* ─────────────────────── الشاشة ─────────────────────── */

/**
 * `embedded`: داخل «TPH Team» — الصفحةُ وترويستُها للتطبيق، فلا يُرسم هنا إلّا ما يخصّ التصوير.
 */
export function Scanner({ token, label, recent, embedded = false }: { token: string; label: string; recent: SentItem[]; embedded?: boolean }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>({ kind: "home" });
  const [pages, setPages] = useState<ScanPage[]>([]);
  /* ألوانٌ طبيعيّة أوّلاً كـ«الملاحظات» — و«مستند» رماديٌّ لمن أراده */
  const [mode, setMode] = useState<ScanMode>("color");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  /** الملفُّ الذي فُحص — يُرسَل هو نفسُه، فتُعاد قراءتُه من الخزين لا من النموذج */
  const built = useRef<File | null>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const readyInput = useRef<HTMLInputElement>(null);

  /* روابطُ المعاينة تُحرَّر حين تُترك الصفحات */
  const pagesRef = useRef(pages);
  useEffect(() => { pagesRef.current = pages; }, [pages]);
  useEffect(() => () => pagesRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  /** لا كاميرا حيّة في هذا المتصفّح (منعٌ أو قِدَم) — فالتصويرُ العاديّ */
  const [liveUnavailable, setLiveUnavailable] = useState(false);

  /*
    الآيفون: كاميرا الجوال نفسُها — صورةٌ كاملة بمعالجة أبل (HDR وتركيز)، والمتصفّحُ هناك
    لا يعطي الصفحةَ إلّا إطارَ فيديو أضعف منها. ثمّ تُكتشف الورقةُ وتُقوَّم آليّاً. وغيرُه:
    الماسحُ الحيّ (أندرويد يلتقط صورةً حقيقيّة بدقّة المستشعر).
  */
  const ios = useSyncExternalStore(noSubscribe, isIOS, () => false);
  const openCamera = useCallback(() => {
    setError(null);
    if (ios || liveUnavailable || typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) cameraInput.current?.click();
    else setStage({ kind: "live" });
  }, [ios, liveUnavailable]);
  const openLive = useCallback(() => { setError(null); setStage({ kind: "live" }); }, []);

  /* النموذجُ يُحمَّل والباريستا ما زال في الصفحة الأولى — جاهزٌ حين يصوّر */
  useEffect(() => { warmDetector(); }, []);
  /* والقارئُ في الخادم يُسخَّن كذلك — يبدأ بارداً فيضيف ثوانيَ إلى أوّل فحص */
  useEffect(() => { void fetch("/api/capture/scan/check", { cache: "no-store" }).catch(() => undefined); }, []);

  const acceptRef = useRef<((source: Raster, url: string, quad: Quad, replaceId?: string) => Promise<void>) | null>(null);
  const onPicked = useCallback(async (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    setError(null);
    setStage({ kind: "preparing" });
    await paint();
    try {
      const { raster, url } = await loadRaster(file);
      const found = await detect(raster).catch(() => null);
      /* حوافُّ الورقة وُجدت: تُقصّ مباشرةً — كانت شاشةُ «تم» تُسأل في كلّ صورة، و«اقصص» تحت الصفحة لمن أراد */
      if (found && acceptRef.current) { await acceptRef.current(raster, url, found); return; }
      setStage({ kind: "adjust", source: raster, url, quad: found ?? insetQuad(raster.width, raster.height), detected: Boolean(found) });
    } catch {
      setError("لم يستطع الجوال فتح هذه الصورة. صوّرها مرة أخرى بالكاميرا.");
      setStage({ kind: pagesRef.current.length ? "pages" : "home" });
    }
  }, []);

  /*
    مسحٌ جاهز من ماسح الجوال نفسه («الملفات» أو «الملاحظات» في الآيفون — ماسحُ أبل):
    جودتُه جودةُ أبل، فلا يُقصّ ولا يُنظَّف ثانيةً. يُفحص ويُرسل كما هو.
  */
  const onReady = useCallback((list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    setError(null);
    if (file.size > MAX_SEND_BYTES) {
      setError("الملف أكبر من حد الإرسال. امسح صفحات أقل في المرة الواحدة.");
      return;
    }
    pagesRef.current.forEach((p) => URL.revokeObjectURL(p.url));
    setPages([]);
    built.current = file;
    setStage({ kind: "ready", name: file.name, pdf: file.type === "application/pdf" || /\.pdf$/i.test(file.name), url: file.type.startsWith("image/") ? URL.createObjectURL(file) : null });
  }, []);

  /** إطارٌ وزواياه ← صفحةٌ مقوَّمةٌ منظَّفة */
  const makePage = useCallback(async (source: Raster, quad: Quad, id = newId()): Promise<ScanPage> => {
    const warped = warpQuad(source, quad, OUTPUT_SIDE);
    const quality = assessQuality(warped, frameSpan(quad, source.width, source.height));
    const clean = enhanceScan(warped, mode);
    const jpeg = await encodeJpeg(clean);
    /* لا يُنتظر: الصفحةُ تظهر، والأصلُ يُضغط خلفها */
    const original = encodeJpeg(source, 0.92);
    original.catch(() => undefined);
    return {
      id, warped, jpeg, width: clean.width, height: clean.height, issues: quality.issues, source: original, sourceWidth: source.width, quad,
      url: URL.createObjectURL(new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" })),
    };
  }, [mode]);

  const acceptCrop = useCallback(async (source: Raster, url: string, quad: Quad, replaceId?: string) => {
    setStage({ kind: "preparing" });
    await paint();
    try {
      const page = await makePage(source, quad, replaceId);
      URL.revokeObjectURL(url);
      built.current = null;
      setPages((prev) => {
        if (!replaceId) return [...prev, page];
        return prev.map((p) => {
          if (p.id !== replaceId) return p;
          URL.revokeObjectURL(p.url);
          return page;
        });
      });
      setStage({ kind: "pages" });
    } catch {
      setError("تعذّر تجهيز الصورة. صوّرها مرة أخرى.");
      setStage({ kind: pagesRef.current.length ? "pages" : "home" });
    }
  }, [makePage]);

  useEffect(() => { acceptRef.current = acceptCrop; }, [acceptCrop]);

  /* ── الماسحُ الحيّ ── */
  const onLiveCapture = useCallback(async (frame: Raster, quad: Quad | null) => {
    if (quad) {
      const page = await makePage(frame, quad);
      built.current = null;
      setPages((prev) => [...prev, page]);
      return;
    }
    /* التُقطت باليد ولم تُعرف الورقة: تُحدَّد زواياها بالإصبع */
    const jpeg = await encodeJpeg(frame);
    const url = URL.createObjectURL(new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }));
    setStage({ kind: "adjust", source: frame, url, quad: insetQuad(frame.width, frame.height), detected: false });
  }, [makePage]);

  const onLiveDone = useCallback(() => {
    setStage({ kind: pagesRef.current.length ? "pages" : "home" });
  }, []);

  const onLiveFallback = useCallback((reason: string) => {
    setLiveUnavailable(true);
    setError(`${reason} اضغط «صوّر الفاتورة» مرة أخرى.`);
    setStage({ kind: pagesRef.current.length ? "pages" : "home" });
  }, []);

  /** «عدّل الحدود» لصفحةٍ التُقطت — من إطارها الأصل وزواياها */
  const adjustPage = useCallback(async (id: string) => {
    const page = pagesRef.current.find((p) => p.id === id);
    if (!page) return;
    setStage({ kind: "preparing" });
    await paint();
    try {
      const { raster, url } = await loadRaster(new Blob([new Uint8Array(await page.source)], { type: "image/jpeg" }));
      /* إطارُ الكاميرا قد يزيد على الحدّ فيُصغَّر عند فتحه — والزوايا معه */
      const k = raster.width / page.sourceWidth;
      const at = (p: Point): Point => ({ x: p.x * k, y: p.y * k });
      const quad: Quad = [at(page.quad[0]), at(page.quad[1]), at(page.quad[2]), at(page.quad[3])];
      setStage({ kind: "adjust", source: raster, url, quad, detected: true, replaceId: id });
    } catch {
      setError("تعذّر فتح الصورة الأصلية. صوّرها مرة أخرى.");
      setStage({ kind: "pages" });
    }
  }, []);

  /** النمطُ (مستند · ألوان) يُعاد على الصفحات كلّها من نسختها المقوَّمة */
  const switchMode = useCallback(async (next: ScanMode) => {
    if (next === mode) return;
    setMode(next);
    setStage({ kind: "preparing" });
    await paint();
    const redone: ScanPage[] = [];
    for (const p of pagesRef.current) {
      const clean = enhanceScan(p.warped, next);
      const jpeg = await encodeJpeg(clean);
      URL.revokeObjectURL(p.url);
      redone.push({ ...p, jpeg, url: URL.createObjectURL(new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" })) });
    }
    built.current = null;
    setPages(redone);
    setStage({ kind: "pages" });
  }, [mode]);

  /* صفحاتٌ كثيرة تجاوز حدَّ الإرسال: تُصغَّر معاً حتّى تسعه، بدل أن يُطلب من الباريستا حذفُ صفحة */
  useEffect(() => {
    const budget = MAX_SEND_BYTES - PDF_OVERHEAD_BYTES;
    if (pages.length < 2 || pages.reduce((n, p) => n + p.jpeg.length, 0) <= budget) return;
    let live = true;
    void pagesWithin(pages.map((p) => p.url), budget).then((smaller) => {
      if (!live || !smaller) return;
      const next = pages.map((p, i): ScanPage => ({ ...p, ...smaller[i], url: URL.createObjectURL(new Blob([new Uint8Array(smaller[i].jpeg)], { type: "image/jpeg" })) }));
      built.current = null;
      setPages(next);
      pages.forEach((p) => URL.revokeObjectURL(p.url));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [pages]);

  const removePage = useCallback((id: string) => {
    built.current = null;
    setPages((prev) => {
      const gone = prev.find((p) => p.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      const rest = prev.filter((p) => p.id !== id);
      if (rest.length === 0) setStage({ kind: "home" });
      return rest;
    });
  }, []);

  const startOver = useCallback(() => {
    pagesRef.current.forEach((p) => URL.revokeObjectURL(p.url));
    built.current = null;
    setPages([]);
    setNote("");
    setError(null);
    setStage({ kind: "home" });
  }, []);

  const fileForSending = useCallback((quiet = false): File | null => {
    if (built.current) return built.current;
    if (pagesRef.current.length === 0) return null;
    const file = buildFile(pagesRef.current);
    if (file.size > MAX_SEND_BYTES) {
      if (!quiet) setError("الصفحات أكبر من حد الإرسال. احذف صفحة وأرسلها في فاتورة مستقلة.");
      return null;
    }
    built.current = file;
    return file;
  }, []);

  /*
    القراءةُ تبدأ في الخلفية حين تجهز الصفحات، لا حين يُضغط «افحص الوضوح».

    كانت تبدأ بالضغط فينتظر الباريستا رفعَ الصورة وقراءتَها كاملتين (نحو ربع دقيقة
    في الإنتاج). والآن تجري وهو ينظر في صفحاته، فيجدها جاهزةً أو قاربت. ولكلّ ملفٍّ
    قراءتُه: إن تغيّرت الصفحاتُ صار ملفّاً آخر، وما قُرئ للأوّل يبقى في خزين الخادم.
  */
  /** `draftId`: الصورةُ محفوظةٌ في الخادم من الفحص، فيرسلها «أرسل» بمعرّفها لا بملفّها */
  const reading = useRef<{ file: File; startedAt: number; result: Promise<Check>; draftId: string | null } | null>(null);
  const [background, setBackground] = useState<{ key: object; result: Check | null } | null>(null);

  const startReading = useCallback((file: File, key: object) => {
    if (reading.current?.file === file) return reading.current;
    const body = new FormData();
    body.append("token", token);
    body.append("file", file);
    const entry: { file: File; startedAt: number; result: Promise<Check>; draftId: string | null } = {
      file, startedAt: Date.now(), result: Promise.resolve({ kind: "failed", message: "" }), draftId: null,
    };
    entry.result = (async (): Promise<Check> => {
      try {
        const res = await fetch("/api/capture/scan/check", { method: "POST", body });
        const read = await readResponse<{ verdict?: ClarityVerdict; outage?: boolean; message?: string; duplicate?: "DOCUMENT" | "CAPTURE"; draftId?: string | null; recorded?: { supplierName: string | null; invoiceNumber: string } }>(res);
        if (!read.ok) return { kind: "failed", message: read.error };
        const d = read.data;
        entry.draftId = d.draftId ?? null;
        if (d.duplicate) return { kind: "duplicate", where: d.duplicate };
        if (d.verdict) return { kind: "verdict", verdict: d.verdict, recorded: d.recorded ?? null };
        if (d.outage) return { kind: "outage", message: d.message ?? "" };
        return { kind: "failed", message: d.message ?? "تعذّرت قراءة الصورة." };
      } catch {
        return { kind: "failed", message: "لم يصل الفحص: الشبكة ضعيفة أو مقطوعة. يمكنك الإرسال، وتُقرأ عند المدير." };
      }
    })();
    const result = entry.result;
    reading.current = entry;
    setBackground({ key, result: null });
    void result.then((r) => {
      if (reading.current === entry) setBackground({ key, result: r });
    });
    return entry;
  }, [token]);

  /* ما يميّز ما على الشاشة: مصفوفةُ الصفحات، أو المسحُ الجاهز نفسُه */
  const readingKey: object | null = stage.kind === "pages" ? pages : stage.kind === "ready" ? stage : null;

  /*
    القراءةُ تبدأ وحدها حين تجهز الصفحات — لا زرَّ «افحص الوضوح» قبلها.

    كان المصوِّرُ يضغط «افحص» ثمّ ينتظر ثمّ يضغط «أرسل»: ثلاثُ شاشاتٍ لورقةٍ واحدة.
    والآن يرى الحكمَ يصل تحت صفحته وهو ينظر إليها، و«أرسل» في مكانها من أوّل لحظة.
  */
  useEffect(() => {
    if (!readingKey) return;
    /* مهلةٌ قصيرة: من يضيف صفحةً أو يبدّل النمط فوراً لا تُدفع له قراءةٌ تُرمى */
    const timer = setTimeout(() => {
      const file = fileForSending(true);
      if (file) startReading(file, readingKey);
    }, 700);
    return () => clearTimeout(timer);
  }, [readingKey, fileForSending, startReading]);

  const result = background && background.key === readingKey ? background.result : null;
  const readingNow = Boolean(background && background.key === readingKey && background.result === null);

  const recheck = useCallback(() => {
    const file = fileForSending();
    if (!file || !readingKey) return;
    reading.current = null;
    startReading(file, readingKey);
  }, [fileForSending, readingKey, startReading]);

  /*
    «أرسل» لا يُرسل مرّتين، ويصبر على الشبكة البطيئة.

    ضغطتان سريعتان كانتا تطلقان طلبين قبل أن تُرسم «يرسل…» — والخادمُ يردّ الثانيةَ بالبصمة،
    لكنّ جوال المقهى يرفع الصورةَ مرّتين على شبكةٍ ضعيفة. فالقفلُ هنا قبل أيّ رسم. وإن كانت
    القراءةُ جاريةً انتُظرت: معها معرّفُ المسودّة، فلا تُرفع الصورةُ ثانية. وانقطاعُ الشبكة
    يُعاد وحده مرّتين بمهلةٍ تطول، ثمّ يُقال بزرٍّ يعيده — والصورةُ باقيةٌ على الجوال.
  */
  const [noteOpen, setNoteOpen] = useState(false);
  const sendingLock = useRef(false);
  const [sendState, setSendState] = useState<{ attempt: number; slow: boolean } | null>(null);
  const [sendFailed, setSendFailed] = useState(false);

  const send = useCallback(async () => {
    if (sendingLock.current) return;
    const file = fileForSending();
    if (!file) return;
    sendingLock.current = true;
    setError(null);
    setSendFailed(false);
    const before = stage;
    setStage({ kind: "sending" });
    setSendState({ attempt: 1, slow: false });
    const slowTimer = setTimeout(() => setSendState((s) => (s ? { ...s, slow: true } : s)), 8000);

    const post = async (part: { draftId: string } | { file: File }) => {
      const body = new FormData();
      body.append("token", token);
      if ("draftId" in part) body.append("draftId", part.draftId);
      else body.append("file", part.file);
      if (note.trim()) body.append("note", note.trim());
      const abort = new AbortController();
      const cut = setTimeout(() => abort.abort(), SEND_TIMEOUT_MS);
      try {
        const res = await fetch("/api/capture/scan/submit", { method: "POST", body, signal: abort.signal });
        return await readResponse<{ id?: string; duplicate?: string; missing?: boolean }>(res);
      } finally {
        clearTimeout(cut);
      }
    };

    try {
      /* القراءةُ الجارية لهذا الملفّ تُنتظر — فيها معرّفُ المسودّة */
      if (reading.current?.file === file) await reading.current.result;
      let lastNetwork = false;
      for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt++) {
        setSendState((s) => ({ attempt, slow: s?.slow ?? false }));
        try {
          const draftId = reading.current?.file === file ? reading.current.draftId : null;
          let read = draftId ? await post({ draftId }) : null;
          if (!read || (read.ok && read.data.missing)) read = await post({ file });
          if (!read.ok) {
            /* ردٌّ من الخادم بسببه — لا يُعاد وحده */
            setError(read.error);
            setStage(before);
            return;
          }
          pagesRef.current.forEach((p) => URL.revokeObjectURL(p.url));
          built.current = null;
          reading.current = null;
          setPages([]);
          setNote("");
          setNoteOpen(false);
          setStage({ kind: "home", sent: { duplicate: Boolean(read.data.duplicate) } });
          router.refresh();
          return;
        } catch {
          lastNetwork = true;
          if (attempt < SEND_ATTEMPTS) await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt - 1] ?? 4000));
        }
      }
      if (lastNetwork) {
        setSendFailed(true);
        setError("لم تُرسَل: الشبكة مقطوعة أو ضعيفة جداً. صورتك ما زالت هنا، وتُرسل وحدها حين يعود الاتصال، أو اضغط «أعد الإرسال».");
        setStage(before);
      }
    } finally {
      clearTimeout(slowTimer);
      setSendState(null);
      sendingLock.current = false;
    }
  }, [fileForSending, note, router, stage, token]);

  /* عاد الاتصالُ بعد إرسالٍ تعثّر: يُعاد مرّةً وحده */
  useEffect(() => {
    if (!sendFailed) return;
    const again = () => { setSendFailed(false); void send(); };
    window.addEventListener("online", again, { once: true });
    return () => window.removeEventListener("online", again);
  }, [sendFailed, send]);

  const retakeLast = useCallback(() => {
    /* مسحٌ جاهز: يُعاد من البداية (ماسحُ الجوال أو ملفٌّ آخر) */
    if (pagesRef.current.length === 0) { startOver(); return; }
    const last = pagesRef.current[pagesRef.current.length - 1];
    if (last) removePage(last.id);
    openCamera();
  }, [openCamera, removePage, startOver]);

  const actions = (stage.kind === "pages" || stage.kind === "ready") && (
    <ActionBar embedded={embedded}>
      <Decision
        result={result}
        reading={readingNow}
        pages={pages.length}
        onSend={() => void send()}
        onRetake={retakeLast}
        onRecheck={recheck}
        onDone={startOver}
      />
    </ActionBar>
  );

  return (
    <Shell embedded={embedded}>
      <header className={`flex items-center gap-3 ${embedded ? "min-h-11" : "py-2"}`}>
        {embedded ? (
          <p className="min-w-0 text-sm text-ink-soft">صوّر الفاتورة الورقية حين تستلمها، وتصل للإدارة مباشرة.</p>
        ) : (
          <>
            <BrandMark className="h-8 w-auto text-accent" />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">أهلاً {label}</p>
              <p className="text-xs text-muted">صوّر الفاتورة الورقية حين تستلمها</p>
            </div>
          </>
        )}
        {(pages.length > 0 || stage.kind === "ready") && stage.kind !== "sending" && stage.kind !== "preparing" && (
          <button type="button" onClick={startOver} className={`${buttonClass("quiet", "sm")} ms-auto shrink-0`}>
            <X className="h-4 w-4" aria-hidden /> ألغِ
          </button>
        )}
      </header>

      <input ref={cameraInput} aria-label="صوّر الفاتورة بالكاميرا" type="file" accept="image/*" capture="environment" className="hidden"
        onChange={(e) => { void onPicked(e.target.files); e.target.value = ""; }} />
      <input ref={galleryInput} aria-label="اختر صورة الفاتورة من الجوال" type="file" accept="image/*" className="hidden"
        onChange={(e) => { void onPicked(e.target.files); e.target.value = ""; }} />
      {/* ملفٌّ جاهز من ماسح الآيفون (PDF) أو صورةٌ ممسوحة — يُرسل كما هو بلا قصٍّ ولا تنظيف */}
      <input ref={readyInput} aria-label="ارفع مسحاً جاهزاً من ماسح الجوال" type="file" accept="application/pdf,image/*" className="hidden"
        onChange={(e) => { onReady(e.target.files); e.target.value = ""; }} />

      {error && (
        <div role="alert" className="mt-3 flex flex-wrap items-start gap-2 rounded-xl border border-danger/30 bg-danger-bg px-3 py-2.5 text-sm text-danger">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 basis-48">{error}</span>
          {sendFailed && (
            <button type="button" onClick={() => void send()} className={`${buttonClass("secondary", "sm")} shrink-0`}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden /> أعد الإرسال
            </button>
          )}
        </div>
      )}

      {stage.kind === "home" && (
        <Home
          sent={stage.sent ?? null}
          onCamera={openCamera}
          onLive={ios && !liveUnavailable ? openLive : undefined}
          onGallery={() => galleryInput.current?.click()}
          onReady={() => readyInput.current?.click()}
          recent={recent}
        />
      )}

      {stage.kind === "preparing" && <Busy text="يجهّز الصورة…" />}

      {stage.kind === "ready" && (
        <section className="mt-4 flex flex-col">
          <div className="flex items-center gap-3 rounded-xl border border-line bg-raised p-3 shadow-raised">
            {stage.url ? (
              /* eslint-disable-next-line @next/next/no-img-element -- رابطٌ محلّيّ للمسح المختار */
              <img src={stage.url} alt="" className="h-20 w-16 rounded-md border border-line object-cover" />
            ) : (
              <span className="grid h-20 w-16 place-items-center rounded-md border border-line bg-sunken"><FileText className="h-6 w-6 text-muted" aria-hidden /></span>
            )}
            <div className="min-w-0">
              <p className="break-all text-sm font-bold" dir="auto">{stage.name}</p>
              <p className="text-xs text-muted">مسحٌ جاهز من ماسح الجوال، يُرسل كما هو.</p>
            </div>
          </div>
          <ReadingCard result={result} reading={readingNow} />
          <NoteField open={noteOpen} onOpen={() => setNoteOpen(true)} value={note} onChange={setNote} />
          {actions}
        </section>
      )}

      {stage.kind === "adjust" && (
        <Adjust
          stage={stage}
          embedded={embedded}
          onChange={(quad) => setStage({ ...stage, quad })}
          onDone={() => void acceptCrop(stage.source, stage.url, stage.quad, stage.replaceId)}
          onRetake={() => { URL.revokeObjectURL(stage.url); setStage({ kind: pages.length ? "pages" : "home" }); openCamera(); }}
          onFull={() => setStage({ ...stage, quad: [
            { x: 0, y: 0 }, { x: stage.source.width, y: 0 }, { x: stage.source.width, y: stage.source.height }, { x: 0, y: stage.source.height },
          ] })}
        />
      )}

      {stage.kind === "live" && (
        <LiveScanner
          pageCount={pages.length}
          lastThumb={pages[pages.length - 1]?.url ?? null}
          onCapture={onLiveCapture}
          onDone={onLiveDone}
          onFallback={onLiveFallback}
        />
      )}

      {stage.kind === "pages" && (
        <>
          <Pages
            pages={pages}
            mode={mode}
            onMode={(m) => void switchMode(m)}
            onRemove={removePage}
            onAdjust={(id) => void adjustPage(id)}
            onAdd={openCamera}
          />
          <ReadingCard result={result} reading={readingNow} />
          <NoteField open={noteOpen} onOpen={() => setNoteOpen(true)} value={note} onChange={setNote} />
          {actions}
        </>
      )}

      {stage.kind === "sending" && (
        <Busy
          text={sendState && sendState.attempt > 1 ? `الشبكة ضعيفة، يعيد المحاولة (${sendState.attempt} من ${SEND_ATTEMPTS})…` : "يرسل…"}
          hint={sendState?.slow ? "الشبكة بطيئة. لا تغلق الصفحة، وستصل." : undefined}
        />
      )}
    </Shell>
  );
}

/** محاولاتُ الإرسال عند انقطاع الشبكة، ومهلةُ كلّ محاولة. */
const SEND_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [1500, 4000];
const SEND_TIMEOUT_MS = 60_000;

/* ─────────────────────── الأجزاء ─────────────────────── */

/** صفحةٌ كاملة للرابط المشترك (`/c/`)، أو قسمٌ داخل «TPH Team». */
function Shell({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
  return embedded
    ? <div className="flex w-full flex-col">{children}</div>
    : <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col bg-surface px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">{children}</main>;
}

/**
 * شريطُ الفعل تحت الإبهام — ثابتٌ أسفل الشاشة فوق شريط التطبيق، فيُرسل باليد التي تمسك
 * الجوال ولو طالت الصفحاتُ فوقه.
 */
function ActionBar({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
  return (
    <div className={`sticky z-20 -mx-4 mt-4 border-t border-line bg-surface/95 px-4 pb-3 pt-3 backdrop-blur ${embedded ? "bottom-[calc(4rem+env(safe-area-inset-bottom))]" : "bottom-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]"}`}>
      {children}
    </div>
  );
}

function Busy({ text, hint, startedAt }: { text: string; hint?: string; startedAt?: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(t);
  }, [startedAt]);
  return (
    <section className="mt-16 flex flex-col items-center text-center" aria-live="polite">
      <ScanLine className="h-10 w-10 animate-pulse text-accent motion-reduce:animate-none" aria-hidden />
      <p className="mt-4 text-sm font-bold">{text}</p>
      {hint && <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">{hint}</p>}
      {startedAt && (
        <p className="mt-1 text-xs text-muted"><span className="nums">{countNoun(seconds, SECOND)}</span></p>
      )}
    </section>
  );
}

const STATUS: Record<SentItem["status"], { text: string; tone: string; Icon: typeof Clock }> = {
  PENDING: { text: "وصلت، وتنتظر المراجعة", tone: "text-muted", Icon: Clock },
  ARCHIVED: { text: "قُبلت وسُجّلت", tone: "text-ok", Icon: CircleCheck },
  REJECTED: { text: "لم تُقبل", tone: "text-danger", Icon: CircleAlert },
};

function Home({ sent, onCamera, onLive, onGallery, onReady, recent }: {
  sent: { duplicate: boolean } | null;
  onCamera: () => void;
  onLive?: () => void;
  onGallery: () => void;
  onReady: () => void;
  recent: SentItem[];
}) {
  const rejected = recent.filter((r) => r.status === "REJECTED").length;
  const waiting = recent.filter((r) => r.status === "PENDING").length;
  return (
    <>
      {sent && (
        <div role="status" className="mt-4 flex items-start gap-3 rounded-2xl border border-ok/30 bg-ok-bg px-4 py-3">
          <CircleCheck className="mt-0.5 h-6 w-6 shrink-0 text-ok" aria-hidden />
          <div className="min-w-0">
            <p className="text-base font-bold text-ok">{sent.duplicate ? "وصلت هذه الفاتورة من قبل" : "وصلت الفاتورة"}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
              {sent.duplicate ? "لا حاجة لإرسالها مرة أخرى." : "تراها في «ما أرسلته» أدناه، ويظهر هناك إن قُبلت أو لماذا لم تُقبل. احتفظ بالورقة في مكانها المعتاد."}
            </p>
          </div>
        </div>
      )}

      <section className="mt-4">
        <button type="button" onClick={onCamera} className={`${buttonClass("primary", "lg")} min-h-20 w-full text-lg`}>
          <Camera className="h-7 w-7" aria-hidden /> {sent ? "صوّر فاتورة أخرى" : "صوّر الفاتورة"}
        </button>
        <p className="mt-2 text-center text-xs leading-relaxed text-muted">من فوقها مباشرة، والورقة كلها في الإطار. يقصّها النظام ويقوّمها وحده.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={onGallery} className={`${buttonClass("secondary", "md")} w-full`}>
            <ImagePlus className="h-4 w-4" aria-hidden /> من الصور
          </button>
          <button type="button" onClick={onReady} className={`${buttonClass("secondary", "md")} w-full`}>
            <FileText className="h-4 w-4" aria-hidden /> ملف ممسوح
          </button>
        </div>
        {onLive && (
          <button type="button" onClick={onLive} className={`${buttonClass("quiet", "sm")} mt-1 w-full`}>
            <ScanLine className="h-4 w-4" aria-hidden /> الماسح الحيّ داخل الصفحة
          </button>
        )}
        {/*
          ماسحُ الجوال نفسه أوضحُ ما يكون (أبل تعالج الصورةَ بما لا تصله صفحةُ ويب). فطريقٌ
          ثانٍ: يمسح بماسح الآيفون ثمّ يختار الملفّ هنا — ويُرسل كما هو. مطويٌّ لمن يريده.
        */}
        <details className="mt-1 text-xs text-ink-soft">
          <summary className="flex min-h-11 cursor-pointer items-center justify-center font-bold text-muted">أوضح صورة: ماسح الآيفون نفسه</summary>
          <ol className="list-inside list-decimal space-y-1 rounded-xl border border-line bg-raised p-3 leading-relaxed">
            <li>افتح تطبيق «الملفات»، ثم «تصفح»، ثم النقاط الثلاث أعلى الشاشة، ثم «مسح المستندات».</li>
            <li>امسح الفاتورة (يلتقطها وحده)، ثم «حفظ» واحفظها في الملفات.</li>
            <li>ارجع هنا واضغط «ملف ممسوح»، ثم اختر الملف.</li>
          </ol>
        </details>
      </section>

      <section className="mt-6" aria-labelledby="sent-title">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="sent-title" className="text-sm font-bold">ما أرسلته</h2>
          {recent.length > 0 && (
            <p className="text-[11px] text-muted">
              {[waiting > 0 ? `${waiting} تنتظر` : null, rejected > 0 ? `${rejected} لم تُقبل` : null].filter(Boolean).join(" · ") || "كلها قُبلت"}
            </p>
          )}
        </div>
        {recent.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted">لم ترسل شيئاً بعد. ما ترسله يظهر هنا مع حاله.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised">
            {recent.map((r) => {
              const s = STATUS[r.status];
              const what = [r.read?.supplier, r.read?.total ? `${r.read.total} ريال` : null].filter(Boolean).join(" · ");
              return (
                <li key={r.id} className="flex items-start gap-3 px-3 py-2.5">
                  <s.Icon className={`mt-0.5 h-4 w-4 shrink-0 ${s.tone}`} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className={`font-bold ${s.tone}`}>{s.text}</span>
                      <span className="text-muted"> · {timeAgo(r.createdAt)}</span>
                    </p>
                    {what && <p className="mt-0.5 line-clamp-2 text-xs text-ink-soft">{what}</p>}
                    {r.status === "REJECTED" && (
                      <p className="mt-0.5 text-xs leading-relaxed text-danger">السبب: {r.decisionNote ?? "لم يُذكر. اسأل المدير."}</p>
                    )}
                    {r.note && <p className="mt-0.5 line-clamp-2 text-xs text-muted">ملاحظتك: {r.note}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

function Adjust({
  stage, embedded, onChange, onDone, onRetake, onFull,
}: {
  stage: Extract<Stage, { kind: "adjust" }>;
  embedded: boolean;
  onChange: (q: Quad) => void;
  onDone: () => void;
  onRetake: () => void;
  onFull: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const { source, url, quad } = stage;

  const toSource = (e: React.PointerEvent): Point | null => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return null;
    return {
      x: Math.min(source.width, Math.max(0, ((e.clientX - r.left) / r.width) * source.width)),
      y: Math.min(source.height, Math.max(0, ((e.clientY - r.top) / r.height) * source.height)),
    };
  };

  const move = (e: React.PointerEvent) => {
    if (drag.current === null) return;
    const p = toSource(e);
    if (!p) return;
    const i = drag.current;
    onChange([i === 0 ? p : quad[0], i === 1 ? p : quad[1], i === 2 ? p : quad[2], i === 3 ? p : quad[3]]);
  };

  const end = () => {
    if (drag.current === null) return;
    drag.current = null;
    /* زاويةٌ سُحبت إلى غير موضعها تُعاد إلى ترتيبها — فلا تنقلب الورقة */
    onChange(orderQuad(quad));
  };

  const pct = (p: Point) => ({ left: `${(p.x / source.width) * 100}%`, top: `${(p.y / source.height) * 100}%` });
  const poly = quad.map((p) => `${(p.x / source.width) * 100},${(p.y / source.height) * 100}`).join(" ");

  return (
    <section className="mt-3 flex flex-1 flex-col">
      <p className="text-sm font-bold">{stage.detected ? "هذه حدود الورقة" : "حدّد حدود الورقة"}</p>
      <p className="text-xs text-muted">
        {stage.detected ? "اسحب أي زاوية إن لم تكن على طرف الورقة." : "لم يجد النظام حواف الورقة. اسحب الزوايا الأربع إلى أطرافها."}
      </p>
      {/* هامشٌ لمقابض الزوايا: كانت تُقصّ ثلاثةُ أرباعها حين تقع الزاويةُ على حافة الصورة */}
      <div className="px-5 py-2">
        <div
          ref={box}
          className="relative mx-auto mt-3 w-full touch-none select-none rounded-xl bg-sunken"
          style={{ aspectRatio: `${source.width} / ${source.height}`, maxHeight: "52dvh", maxWidth: `calc(52dvh * ${source.width / source.height})` }}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- رابطٌ محلّيّ للصورة الملتقطة */}
          <img src={url} alt="الصورة الملتقطة" className="absolute inset-0 h-full w-full rounded-xl" draggable={false} />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
            <polygon points={poly} fill="rgb(90 84 68 / 0.18)" stroke="#fff" strokeWidth="0.6" vectorEffect="non-scaling-stroke" />
          </svg>
          {quad.map((p, i) => (
            <button
              key={i}
              type="button"
              aria-label={`زاوية ${i + 1}`}
              className="absolute grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 cursor-grab place-items-center rounded-full"
              style={pct(p)}
              onPointerDown={(e) => { drag.current = i; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); }}
            >
              <span className="h-5 w-5 rounded-full border-[3px] border-white bg-accent shadow-[0_0_0_1px_rgb(0_0_0/0.3)]" />
            </button>
          ))}
        </div>
      </div>
      <ActionBar embedded={embedded}>
        <button type="button" onClick={onDone} className={`${buttonClass("primary", "lg")} w-full`}>
          <Check className="h-5 w-5" aria-hidden /> الحدود صحيحة
        </button>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" onClick={onRetake} className={buttonClass("secondary", "md")}>
            <RotateCcw className="h-4 w-4" aria-hidden /> أعد التصوير
          </button>
          <button type="button" onClick={onFull} className={buttonClass("quiet", "md")}>الصورة كلها</button>
        </div>
      </ActionBar>
    </section>
  );
}


function Pages({
  pages, mode, onMode, onRemove, onAdjust, onAdd,
}: {
  pages: ScanPage[];
  mode: ScanMode;
  onMode: (m: ScanMode) => void;
  onRemove: (id: string) => void;
  onAdjust: (id: string) => void;
  onAdd: () => void;
}) {
  const issues = [...new Set(pages.flatMap((p) => p.issues))];
  return (
    <section className="mt-3 flex flex-col">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold">{countNoun(pages.length, PAGE)}</p>
        <div role="radiogroup" aria-label="شكل الصورة" className="inline-flex rounded-lg border border-line bg-raised p-0.5 text-xs">
          {([["document", "مستند", FileText], ["color", "ألوان", Palette]] as const).map(([m, text, Icon]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => onMode(m)}
              className={`inline-flex min-h-11 items-center gap-1 rounded-md px-3 font-bold ${mode === m ? "bg-accent text-accent-ink" : "text-ink-soft"}`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden /> {text}
            </button>
          ))}
        </div>
      </div>

      <ul className="mt-3 space-y-3">
        {pages.map((p, i) => (
          <li key={p.id} className="overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
            {/* eslint-disable-next-line @next/next/no-img-element -- رابطٌ محلّيّ للصفحة الممسوحة */}
            <img src={p.url} alt={`الصفحة ${i + 1}`} className="block max-h-[45dvh] w-full bg-white object-contain" />
            {/* الحذفُ تحت الصفحة لا فوقها — كان يغطّي أوّلَ سطرٍ منها */}
            <div className="flex flex-wrap items-center justify-between gap-1 border-t border-line-soft px-2 py-1">
              <span className="px-1 text-xs text-muted">الصفحة {(i + 1).toLocaleString("ar-SA-u-nu-latn")}</span>
              <span className="flex gap-1">
                <button type="button" onClick={() => onAdjust(p.id)} className={buttonClass("quiet", "sm")}>
                  <Crop className="h-3.5 w-3.5" aria-hidden /> اقصص
                </button>
                <button type="button" onClick={() => onRemove(p.id)} className={buttonClass("quiet", "sm")}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden /> احذف
                </button>
              </span>
            </div>
          </li>
        ))}
      </ul>

      {issues.length > 0 && (
        <ul className="mt-3 space-y-1.5 rounded-xl border border-warn/30 bg-warn-bg px-3 py-2.5">
          {issues.map((k) => (
            <li key={k} className="flex items-start gap-2 text-xs leading-relaxed text-warn">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {QUALITY_MESSAGE[k]}
            </li>
          ))}
        </ul>
      )}

      <button type="button" onClick={onAdd} className={`${buttonClass("secondary", "md")} mt-3 w-full`}>
        <Plus className="h-4 w-4" aria-hidden /> أضف صفحة من الفاتورة نفسها
      </button>
    </section>
  );
}

function ReadRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`min-w-0 break-words text-sm font-bold ${value ? "" : "text-danger"}`} dir="auto">
        {value ?? "لم يُقرأ"}
      </dd>
    </div>
  );
}

/**
 * ما قرأه النظام — يصل تحت الصفحات وحده وهي على الشاشة. لا حكمَ قبل أن يصل، ولا
 * يُمنع الإرسالُ لأجله: الفحصُ يحمي من صورةٍ لا تُقرأ، لا من الإرسال.
 */
function ReadingCard({ result, reading }: { result: Check | null; reading: boolean }) {
  if (!result) {
    return (
      <p className="mt-3 flex min-h-12 items-center gap-2 rounded-xl border border-line bg-raised px-4 text-xs text-ink-soft" aria-live="polite">
        <Clock className={`h-4 w-4 shrink-0 text-accent ${reading ? "animate-pulse motion-reduce:animate-none" : ""}`} aria-hidden />
        {reading ? "يقرأ النظام الفاتورة ليتأكد أنها واضحة…" : "تُقرأ الفاتورة بعد لحظة…"}
      </p>
    );
  }
  if (result.kind === "duplicate") {
    return (
      <div role="status" className="mt-3 rounded-xl border border-ok/30 bg-ok-bg px-4 py-3">
        <p className="flex items-center gap-2 text-base font-bold text-ok"><CircleCheck className="h-5 w-5" aria-hidden /> وصلت هذه الفاتورة من قبل</p>
        <p className="mt-1 text-xs text-ink-soft">{result.where === "DOCUMENT" ? "وهي مسجّلة في النظام." : "وهي تنتظر المراجعة."} لا حاجة لإرسالها.</p>
      </div>
    );
  }
  if (result.kind === "verdict" && result.recorded) {
    return (
      <div role="status" className="mt-3 rounded-xl border border-ok/30 bg-ok-bg px-4 py-3">
        <p className="flex items-center gap-2 text-base font-bold text-ok"><CircleCheck className="h-5 w-5" aria-hidden /> هذه الفاتورة مسجّلة من قبل</p>
        <p className="mt-1 text-xs leading-relaxed text-ink-soft">
          {result.recorded.supplierName ?? "المورّد"} · رقم <bdi dir="ltr">{result.recorded.invoiceNumber}</bdi>. لا حاجة لإرسالها.
        </p>
      </div>
    );
  }
  const v = result.kind === "verdict" ? result.verdict : null;
  const clear = v?.level === "CLEAR";
  return (
    <div aria-live="polite" className={`mt-3 rounded-xl border px-4 py-3 ${clear ? "border-ok/30 bg-ok-bg" : "border-warn/30 bg-warn-bg"}`}>
      <p className={`flex items-center gap-2 text-base font-bold ${clear ? "text-ok" : "text-warn"}`}>
        {clear ? <CircleCheck className="h-5 w-5" aria-hidden /> : <CircleAlert className="h-5 w-5" aria-hidden />}
        {clear ? "واضحة، وقُرئت" : v?.level === "UNREADABLE" ? "لم تُقرأ الفاتورة" : v ? "بعضها لم يُقرأ" : result.kind === "outage" ? "لم تُفحص الآن" : "لم تُفحص"}
      </p>
      {v && v.missing.length > 0 && (
        <p className="mt-1 text-xs leading-relaxed text-warn">لم يُقرأ: {v.missing.join("، ")}. صوّرها مرة أخرى أقرب وفي ضوء أفضل.</p>
      )}
      {(result.kind === "outage" || result.kind === "failed") && result.message && (
        <p className="mt-1 text-xs leading-relaxed text-ink-soft">{result.message}</p>
      )}
      {v && (
        <dl className="mt-2 divide-y divide-line-soft">
          <ReadRow label="المورّد" value={v.read.supplier} />
          <ReadRow label="رقم الفاتورة" value={v.read.invoiceNumber} />
          <ReadRow label="التاريخ" value={v.read.invoiceDate} />
          <ReadRow label="الإجمالي" value={v.read.total ? `${v.read.total} ريال` : null} />
        </dl>
      )}
      {v && v.level !== "UNREADABLE" && <p className="mt-2 text-[11px] text-muted">قارن ما قُرئ بالورقة في يدك.</p>}
    </div>
  );
}

function NoteField({ open, onOpen, value, onChange }: { open: boolean; onOpen: () => void; value: string; onChange: (s: string) => void }) {
  if (!open) {
    return (
      <button type="button" onClick={onOpen} className={`${buttonClass("quiet", "sm")} mt-2 self-start`}>
        <Plus className="h-3.5 w-3.5" aria-hidden /> أضف ملاحظة للمدير
      </button>
    );
  }
  return (
    <div className="mt-3">
      <label className="block text-xs font-bold" htmlFor="capture-note">ملاحظة للمدير (اختياري)</label>
      <textarea
        id="capture-note"
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, 300))}
        rows={2}
        placeholder="مثلاً: المندوب ينتظر الدفع، أو البضاعة ناقصة كرتون"
        className="mt-1 w-full rounded-lg border border-line-input bg-raised px-3 py-2 text-base sm:text-sm"
      />
    </div>
  );
}

/**
 * الفعلُ بحسب ما قُرئ: «أرسل» من أوّل لحظة، وإن لم تُقرأ صار «أعد التصوير» أوّلاً
 * و«أرسلها كما هي» تحته، وما وصل من قبل «تم».
 */
function Decision({
  result, reading, pages, onSend, onRetake, onRecheck, onDone,
}: {
  result: Check | null;
  reading: boolean;
  pages: number;
  onSend: () => void;
  onRetake: () => void;
  onRecheck: () => void;
  onDone: () => void;
}) {
  const big = `${buttonClass("primary", "lg")} min-h-14 w-full text-base`;
  const small = `${buttonClass("quiet", "md")} mt-1 w-full`;
  const retakeText = pages > 1 ? "أعد تصوير آخر صفحة" : "أعد التصوير";

  if (result?.kind === "duplicate") {
    return <button type="button" onClick={onDone} className={big}><Check className="h-5 w-5" aria-hidden /> تم</button>;
  }
  if (result?.kind === "verdict" && result.recorded) {
    return (
      <>
        <button type="button" onClick={onDone} className={big}><Check className="h-5 w-5" aria-hidden /> تم</button>
        <button type="button" onClick={onSend} className={small}><Send className="h-4 w-4" aria-hidden /> ليست هي، أرسلها</button>
      </>
    );
  }
  const unclear = result?.kind === "verdict" && result.verdict.level !== "CLEAR";
  if (unclear) {
    return (
      <>
        <button type="button" onClick={onRetake} className={big}><Camera className="h-5 w-5" aria-hidden /> {retakeText}</button>
        <button type="button" onClick={onSend} className={small}><Send className="h-4 w-4" aria-hidden /> أرسلها كما هي</button>
      </>
    );
  }
  return (
    <>
      <button type="button" onClick={onSend} className={big}><Send className="h-5 w-5" aria-hidden /> أرسل</button>
      {result?.kind === "failed" ? (
        <button type="button" onClick={onRecheck} className={small}><RotateCcw className="h-4 w-4" aria-hidden /> أعد الفحص</button>
      ) : (
        <p className="mt-1.5 text-center text-[11px] text-muted">
          {reading ? "يمكنك الإرسال الآن، وتكمل القراءة معه." : result?.kind === "outage" ? "تُقرأ عند المدير حين يعود القارئ." : "تصل للإدارة مباشرة."}
        </p>
      )}
    </>
  );
}
