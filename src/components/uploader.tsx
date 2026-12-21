"use client";

import { ExtractionEvidencePanel } from "@/components/extraction-evidence";
import { PriceMovesNote, readPriceMoves } from "./price-moves-note";
import { parseEvidence } from "@/lib/extraction/evidence";
import { useCallback, useEffect, useRef, useState, Fragment } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Camera, Check, CircleAlert, CircleCheck, ExternalLink, FileText, FolderOpen, Info, Layers, Link2, Plus,
  RotateCw, TriangleAlert, Upload, X,
} from "lucide-react";
import { Paper } from "./paper";
import { ReviewLines, reviewLinesTitle } from "./review-lines";
import { lineDoubt, reviewLinesOf, type ReviewLine } from "@/lib/extraction/review-lines";
import { formatRiyals, formatRiyalsDisplay } from "@/lib/money";
import { NETWORK_ERROR, postJson, readResponse, request } from "@/lib/http-client";
import { SimilarSuppliers, readSimilar, type SimilarSupplier } from "./similar-suppliers";
import { FIELD, FILE, countNoun } from "@/lib/arabic";
import { ISSUE } from "@/lib/issue-codes";
import { documentHref } from "@/lib/document-labels";
import { buttonClass, fieldClass } from "./ui-tokens";
import { createLimiter } from "@/lib/async-pool";
import { MAX_STAGED_BYTES, stagingPathname } from "@/lib/blob-staging-policy";
import { CAPTURE_MAX_BYTES } from "@/lib/capture-limits";
import { fitScale } from "@/lib/scan/geometry";
import { deleteDraft, loadDrafts, saveDraft } from "@/lib/review-drafts";
import { Sheet, toast } from "./ui-client";
import { imagesToPdf, type JpegPage } from "@/lib/images-to-pdf";
import { Money } from "./money";
import { captureIdOf, onCaptured, tagCapture, takeCaptured } from "@/lib/capture-queue";
import { takeShared } from "@/lib/shared-inbox";
import { TeamCaptures, type BulkProgress, type TeamCaptureItem, type TeamCaptureStatus } from "./team-captures";
import { bulkSkipReason } from "@/lib/bulk-approve";
import { T } from "@/components/i18n/t";

interface Finding {
  code: string;
  severity: "INFO" | "WARN" | "BLOCKER";
  message: string;
}

interface AnalysisResponse {
  originalFileName: string;
  /** بصمةُ الملفّ — بها يُعاد الحكمُ بعد التعديل على ما قرأه الخادم */
  sha256?: string;
  sizeBytes: number;
  model?: string;
  provider?: string;
  extraction?: Record<string, unknown>;
  /** بنودٌ صحّحها صاحبُ العمل في البطاقة — تحلّ محلّ المقروء (`review-lines.tsx`) */
  handLines?: ReviewLine[];
  /** أدلّةُ القراءة للعرض (رمزُ الفاتورة ومصادرُ الحقول) — والخادمُ يقرؤها من حفظه لا من هنا */
  evidence?: unknown;
  /** ما تحرّك سعرُه عن آخر توريدٍ من المورّد المطابَق — يحسبه الخادم، ويُقرأ بفحص. */
  priceMoves?: unknown;
  result: {
    documentKind: string;
    supplier?: { id: string; slug: string; nameAr: string };
    supplierCandidates: { id: string; slug: string; nameAr: string }[];
    invoiceNumber?: string;
    invoiceDate?: string;
    periodMonth?: string;
    subtotalMinor?: number;
    vatMinor?: number;
    totalMinor?: number;
    sellerVat?: string;
    buyerVat?: string;
    beneficiary?: string;
    proposedFileName?: string;
    proposedFolderPath?: string;
    proposedFolderName?: string;
    isTaxValid: boolean;
    inputVatEligible: boolean;
    isFixedAsset: boolean;
    findings: Finding[];
    lowConfidenceFields: string[];
    canArchive: boolean;
    /** موانعُه كلُّها ممّا يُتجاوز بإقرار صاحب العمل (`OVERRIDABLE_BLOCKERS`) — اختياريٌّ لقراءاتٍ محفوظة قبله */
    canArchiveWithAck?: boolean;
    /** يكمل فاتورةً مقيَّدةً من كشف المورّد بلا ملفّ — تُربط به ولا تُكرَّر */
    completesStatementInvoice?: string;
    /** خصمٌ قبل الضريبة: المجموعُ قبله والخصم — و`subtotalMinor` بعده */
    preVatDiscount?: { grossMinor: number; discountMinor: number };
  };
}

interface Archived {
  fileName: string;
  folder: string;
  link?: string;
  renamed: boolean;
  /** رفعه من لا يرى المبالغ — ينتظر من يؤكّدها. */
  needsReview: boolean;
  /** ملفُّ فاتورةٍ أُرشف ولم تُقيَّد له فاتورة — يُقال ولا يُسكَت عنه */
  invoiceMissing: boolean;
  documentId?: string;
}

/**
 * مسارُ الملفّ الواحد: يُقرأ ← يُراجَع ← يُؤرشَف. ولكلّ مرحلةٍ شكلُها في
 * القائمة، فيُرى في لمحةٍ أين كلُّ ملفٍّ وما ينتظره.
 *
 * `previewUrl` رابطٌ محلّيّ للملفّ نفسه (`blob:`) — تُقارَن القراءةُ بالورقة
 * بجانبها لا في نافذةٍ أخرى. ولا يغادر الجهاز.
 */
type Item =
  /** ينتظر دوره — يُقرأ ثلاثةٌ معاً لا عشرون (`READ_CONCURRENCY`) */
  | { id: string; fileName: string; state: "queued"; previewUrl?: string; mime: string; captureId?: string }
  | { id: string; fileName: string; state: "reading"; startedAt: number; previewUrl: string; mime: string; captureId?: string }
  /** `file` لما يُعاد: فشلٌ عابر لا يُطلب له البحثُ عن الملفّ ثانيةً */
  | { id: string; fileName: string; state: "failed"; error: string; file?: File; previewUrl?: string; mime: string; captureId?: string }
  | {
      id: string;
      fileName: string;
      state: "done";
      data: AnalysisResponse;
      edited: Record<string, string>;
      /** فارغٌ لصورة الفريق المفتوحة بمعرّفها — بايتاتُها في القاعدة، والأرشفةُ تأخذها من هناك */
      fileBase64: string;
      /** ملفٌّ كبير رُفع إلى المحطّة المؤقّتة (`blob-staging-policy.ts`) — الأرشفةُ تأخذه من هناك */
      blobUrl?: string;
      mimeType: string;
      previewUrl: string;
      /** صورةٌ من الفريق — تُعتمد بهذه الأرشفة */
      captureId?: string;
      archiving?: boolean;
      startedAt?: number;
      finishedInMs?: number;
      archiveError?: string;
      /** يُعاد الحكمُ بعد تعديل — الزرُّ ينتظره */
      reviewing?: boolean;
      reviewError?: string;
    }
  | { id: string; fileName: string; state: "archived"; archived: Archived; previewUrl: string; mime: string; captureId?: string };

const KIND_LABEL: Record<string, string> = {
  TAX_INVOICE: "فاتورة ضريبية",
  SIMPLIFIED_INVOICE: "فاتورة مبسطة",
  STATEMENT: "كشف حساب",
  QUOTATION: "عرض سعر",
  PROFORMA: "فاتورة مبدئية",
  DELIVERY_NOTE: "سند تسليم",
  RECEIPT: "إيصال سداد",
  CASH_RECEIPT: "إيصال نقدي",
  CONTRACT: "عقد",
  UTILITY: "مرافق وحكومي",
  UNKNOWN: "غير محدّد",
};

/** ما يُصحَّح نوعُه عند الرفع — الفاتورةُ وما يشبهها في الورق */
const RECLASSIFIABLE: ReadonlySet<string> = new Set(["TAX_INVOICE", "SIMPLIFIED_INVOICE", "DELIVERY_NOTE", "QUOTATION", "PROFORMA"]);

/** أسماءُ الثقة كما يكتبها مسارُ القراءة (`pipeline.ts`) — عربيّةٌ لا مفاتيح. */
const LOW = {
  supplier: "المورّد",
  number: "رقم الفاتورة",
  date: "التاريخ",
  amounts: "المبالغ",
} as const;
/** حقولٌ لا تُحرَّر هنا — يُقال إنّها ضعيفة ولا يُعرَض لها حقل. */
const LOW_OTHER: Record<string, string> = { النوع: "نوع المستند", "الأرقام الضريبية": "الأرقام الضريبية" };

/**
 * كم ملفّاً يُقرأ معاً. كلُّ قراءةٍ طلبٌ يستدعي الذكاء تحت مهلة ٦٠ ثانية — وعشرون
 * معاً يتعثّر بعضُها بحدّ المعدّل أو المهلة فيُعرَض «فشل» لملفٍّ سليم.
 */
const READ_CONCURRENCY = 3;

/** كم صورةً من الفريق تُهيَّأ أمام المفتوحة — قليلةٌ عمداً: المستحقّاتُ والتكرارُ تتغيّر بكلّ اعتماد */
const PREPARE_AHEAD = 2;

/** ما يُحفَظ من بطاقة المراجعة في هذا المتصفّح حتّى تُؤرشَف (`review-drafts.ts`). */
interface DraftPayload {
  fileName: string;
  mimeType: string;
  fileBase64: string;
  data: AnalysisResponse;
  edited: Record<string, string>;
  chosen?: SupplierOption;
  /** صورةُ الفريق التي تُحسم بهذه الأرشفة — كانت تضيع بتحديث الصفحة فتبقى الصورةُ «تنتظر» */
  captureId?: string;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** المحفوظُ يُفحَص شكلُه قبل أن يُرسَم — نسخةٌ قديمة أو تالفة تُمحى ولا تُسقط الصفحة. */
function isDraftPayload(x: unknown): x is DraftPayload {
  if (!isRecord(x)) return false;
  if (typeof x.fileName !== "string" || typeof x.mimeType !== "string" || typeof x.fileBase64 !== "string") return false;
  if (!isRecord(x.edited) || !Object.values(x.edited).every((v) => typeof v === "string")) return false;
  if (x.chosen !== undefined && !(isRecord(x.chosen) && typeof x.chosen.id === "string" && typeof x.chosen.nameAr === "string")) return false;
  if (x.captureId !== undefined && typeof x.captureId !== "string") return false;
  const data = x.data;
  if (!isRecord(data) || typeof data.originalFileName !== "string" || !isRecord(data.result)) return false;
  const r = data.result;
  return typeof r.documentKind === "string" && typeof r.canArchive === "boolean"
    && Array.isArray(r.findings) && Array.isArray(r.lowConfidenceFields) && Array.isArray(r.supplierCandidates);
}

const MAX_BYTES = 3 * 1024 * 1024;

/** الحقولُ التي يصحّحها صاحبُ العمل، كما قرأها الخادم — نقطةُ بدء البطاقة */
function editedFrom(data: AnalysisResponse): Record<string, string> {
  return {
    invoiceNumber: data.result.invoiceNumber ?? "",
    invoiceDate: data.result.invoiceDate ?? "",
    total: data.result.totalMinor !== undefined ? formatRiyalsDisplay(data.result.totalMinor) : "",
    vat: data.result.vatMinor !== undefined ? formatRiyalsDisplay(data.result.vatMinor) : "",
    discount: data.result.preVatDiscount ? formatRiyalsDisplay(data.result.preVatDiscount.discountMinor) : "",
    fileName: data.result.proposedFileName ?? "",
  };
}

/** بنودُ البطاقة الآن: ما صُحّح بيدٍ، وإلّا ما قُرئ */
const linesOf = (data: AnalysisResponse): ReviewLine[] => data.handLines ?? reviewLinesOf(data.extraction);

/** سندُ سداد (إيصال) لا فاتورة — لا يُسأل «من أين سُدّدت» */
const PAYMENT_DOC_KINDS = new Set(["RECEIPT", "CASH_RECEIPT"]);
const PAID_BY_OWNER_CHOICES = [
  ["", "لم تُسدَّد، أو بحوالة المقهى"],
  ["TRANSFERS", "نقداً من تحويلات المقهى لي"],
  ["PERSONAL", "من مالي الخاص"],
] as const;

/** الحقولُ التي يصحّحها صاحبُ العمل وحدها — لمعرفة أصحّحها بيده (`bulkSkipReason`) */
function pickEdited(e: Record<string, string>) {
  return [e.invoiceNumber ?? "", e.invoiceDate ?? "", e.total ?? "", e.vat ?? "", e.discount ?? ""];
}

const captureFileUrl = (captureId: string) => `/api/capture/file?id=${encodeURIComponent(captureId)}`;

/**
 * الملفُّ نصّاً base64 — بقارئ المتصفّح نفسه.
 *
 * كان يُبنى بحلقةٍ تلصق النصَّ قطعةً قطعة ثمّ `btoa`، في الخيط الرئيس: ثلاثةُ
 * ميجابايت تجمّد واجهةَ الجوّال لحظةً لكلّ بطاقة. و`FileReader` يُخرج النصَّ نفسَه
 * (ما بعد الفاصلة في `data:`) ولا يحجز الواجهة.
 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("تعذّرت قراءة الملف من جهازك."));
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      const comma = url.indexOf(",");
      if (comma < 0) reject(new Error("تعذّرت قراءة الملف من جهازك."));
      else resolve(url.slice(comma + 1));
    };
    reader.readAsDataURL(blob);
  });
}
/** صورةٌ أكبر من هذا تُصغَّر في المتصفّح قبل الإرسال */
const IMAGE_SHRINK_BYTES = 1.5 * 1024 * 1024;
const IMAGE_MAX_SIDE = 2400;

/**
 * صورةُ الجوّال تُصغَّر هنا قبل أن تُرسَل — لا تُردّ.
 *
 * كانت كلُّ صورةٍ فوق ٣ ميجابايت تُردّ «صغّره»، وصورةُ كاميرا الهاتف ٣–٦ ميجابايت:
 * فلا تُقرأ صورةٌ تقريباً. وHEIC (الآيفون) يرسلها كروم بنوعٍ فارغ فتُردّ «غير مدعوم».
 * فتُرسم على لوحٍ بأطولِ ضلعٍ ٢٤٠٠ وتُحفظ JPEG — وهي ما يُؤرشَف (يُقرأ ويُطبع كالأصل).
 * وما لا يفكّه المتصفّح (HEIC في كروم) يُرسَل كما هو ويحوّله الخادم.
 */
async function prepareForUpload(file: File): Promise<File> {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const heif = ext === "heic" || ext === "heif" || /image\/hei[cf]/.test(file.type);
  const isImage = file.type.startsWith("image/") || heif;
  if (!isImage) return file;
  if (!heif && file.size <= IMAGE_SHRINK_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = fitScale(bitmap.width, bitmap.height, IMAGE_MAX_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    /* لا يفكّه المتصفّح — يُرسَل كما هو بنوعٍ من امتداده، والخادمُ يحوّله */
    return heif && !file.type ? new File([file], file.name, { type: ext === "heif" ? "image/heif" : "image/heic" }) : file;
  }
}

/**
 * صورةٌ من رابطها المحلّيّ إلى صفحة JPEG بأطول ضلعٍ `maxSide` — لضمّ الصفحات.
 * تُرسَم على لوحٍ فتخرج JPEG مهما كان أصلُها (PNG · WebP)، وبحجمٍ يُبقي الملفَّ
 * المضموم تحت حدّ الرفع.
 */
async function pageFromImage(url: string, maxSide: number, quality: number): Promise<JpegPage> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("تعذّر رسم الصورة في هذا المتصفح.");
  /* أرضيّةٌ بيضاء: JPEG بلا شفافيّة، وPNG شفّافٌ كان يخرج أسود */
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("تعذّر تحويل الصورة.");
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
}

/** درجاتُ الضمّ: الأدقُّ أوّلاً، ثمّ أصغرُ حتّى يقع الملفُّ تحت حدّ الرفع. */
const MERGE_STEPS: readonly (readonly [number, number])[] = [[2000, 0.85], [1600, 0.78], [1300, 0.7]];

/* ─────────────────────────── الأجزاء الصغيرة ─────────────────────────── */

/**
 * عدّادٌ حيّ — الطلبُ الواحد لا يبلّغ عن تقدّمه، فلا نسبةَ تُخترَع.
 * الشريطُ يدلّ على أنّ العمل جارٍ، والثواني هي المعلومة الصادقة.
 */
function Elapsed({ startedAt, slowAfter, slowText, text }: { startedAt?: number; slowAfter: number; slowText: string; text: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const tick = () => setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [startedAt]);
  const slow = elapsed >= slowAfter;
  return (
    <div className="w-full">
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className={slow ? "font-bold text-warn" : "text-ink-soft"} aria-live="polite">{slow ? slowText : text}</span>
        <span className="nums shrink-0 text-muted" dir="ltr">{elapsed}s</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunken">
        <div className="upload-bar h-full w-1/3 rounded-full bg-accent" />
      </div>
    </div>
  );
}

type StepState = "done" | "current" | "todo" | "failed";

/** قراءة ← مراجعة ← أرشفة: أين الملفّ الآن. */
function Steps({ at }: { at: [StepState, StepState, StepState] }) {
  const names = ["قراءة", "مراجعة", "أرشفة"];
  return (
    <ol className="flex items-center gap-1.5 text-[11px]" aria-label="مراحل الملف">
      {names.map((n, i) => {
        const s = at[i];
        return (
          <li key={n} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden className={`h-px w-3 sm:w-5 ${at[i - 1] === "done" ? "bg-ok" : "bg-line"}`} />}
            <span
              className={`inline-flex items-center gap-1 font-bold ${
                s === "done" ? "text-ok" : s === "current" ? "text-accent" : s === "failed" ? "text-danger" : "text-muted"
              }`}
            >
              <span
                aria-hidden
                className={`grid h-4 w-4 place-items-center rounded-full border ${
                  s === "done" ? "border-ok bg-ok text-raised"
                  : s === "current" ? "border-accent bg-accent-soft"
                  : s === "failed" ? "border-danger bg-danger-bg"
                  : "border-line"
                }`}
              >
                {s === "done" ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : s === "failed" ? <X className="h-2.5 w-2.5" strokeWidth={3} /> : s === "current" ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" /> : null}
              </span>
              {n}
              <span className="sr-only">
                {s === "done" ? "، تمت" : s === "current" ? "، الآن" : s === "failed" ? "، تعثّرت" : ""}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * حقلٌ يُصحَّح بيد — والضعيفُ منه يُقال بكلمةٍ ورمز، لا بلونٍ وحده.
 */
function Field({
  id,
  label,
  value,
  weak,
  onChange,
  type = "text",
  inputMode,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  weak?: boolean;
  onChange: (v: string) => void;
  /** التاريخ `date` يفتح منتقي التاريخ على الجوّال بدل لوحة الأحرف. */
  type?: "text" | "date";
  /** المبالغ `decimal` تفتح لوحة الأرقام. */
  inputMode?: "decimal" | "numeric" | "text";
  placeholder?: string;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="flex items-center justify-between gap-2 text-xs">
        <span className="font-bold text-ink-soft">{label}</span>
        {weak && (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-warn">
            <T s="{0}راجعه" a={[<TriangleAlert key="0" className="h-3 w-3" strokeWidth={2.25} aria-hidden />]} /></span>
        )}
      </label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        type={type}
        inputMode={inputMode}
        placeholder={placeholder ?? "اكتبه من الورقة"}
        aria-describedby={weak ? `${id}-weak` : undefined}
        dir="auto"
        className={`nums mt-1.5 placeholder:font-sans ${fieldClass("md")} ${weak ? "border-warn! bg-warn-bg/40!" : ""}`}
      />
      {weak && <p id={`${id}-weak`} className="mt-1 text-[11px] text-warn">قُرئ بثقة ضعيفة، فقارنه بالورقة.</p>}
    </div>
  );
}

function Group({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <legend className="text-[11px] font-bold tracking-wide text-muted">{title}</legend>
        {aside}
      </div>
      {children}
    </fieldset>
  );
}

export interface SupplierOption {
  id: string;
  nameAr: string;
}

/**
 * اختيار المورّد أو إنشاؤه.
 *
 * المورّد غير المعروف كان طريقاً مسدوداً: الخادم يرفض الأرشفة بلا مورّد،
 * والشاشة تقول «غير معروف» ولا تتيح شيئاً. فيقف صاحب العمل أمام فاتورة
 * صحيحة لا يستطيع حفظها.
 */
function SupplierPicker({
  id,
  detected,
  candidates,
  suppliers,
  chosen,
  weak,
  onChoose,
  onCreated,
  canCreate = true,
}: {
  id: string;
  /** إنشاء المورّد يحتاج `supplier:edit` — مدير المشتريات يختار ولا يُنشئ */
  canCreate?: boolean;
  detected?: SupplierOption;
  candidates: { id: string; nameAr: string }[];
  suppliers: SupplierOption[];
  chosen?: SupplierOption;
  weak?: boolean;
  onChoose: (s: SupplierOption) => void;
  onCreated: (s: SupplierOption) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [similar, setSimilar] = useState<SimilarSupplier[]>([]);

  const active = chosen ?? detected;

  const create = async (confirmNew = false) => {
    const nameAr = name.trim();
    if (nameAr.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const r = await postJson<{ supplier: { id: string; nameAr: string } }>("/api/supplier", { nameAr, ...(confirmNew ? { confirmNew: true } : {}) });
      if (!r.ok) {
        /* يشبه مسجَّلاً — يُسأل «أهو هو؟» ولا يُنشأ ثانٍ بصمت */
        const alike = r.status === 409 ? readSimilar(r.data) : [];
        setSimilar(alike);
        if (alike.length === 0) setError(r.error);
        return;
      }
      setSimilar([]);
      onCreated({ id: r.data.supplier.id, nameAr: r.data.supplier.nameAr });
      toast({ tone: "ok", title: "أُنشئ المورّد", body: r.data.supplier.nameAr });
      setCreating(false);
      setName("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <label htmlFor={id} className="flex items-center justify-between gap-2 text-xs">
        <span className="font-bold text-ink-soft">المورّد</span>
        {!active ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-danger">
            <T s="{0}لم يُعرف المورّد، فاختره أو أنشئه" a={[<CircleAlert key="0" className="h-3 w-3" strokeWidth={2.25} aria-hidden />]} /></span>
        ) : chosen ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-ok">
            <T s="{0}اخترته بنفسك" a={[<Check key="0" className="h-3 w-3" strokeWidth={2.5} aria-hidden />]} /></span>
        ) : weak ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-warn">
            <T s="{0}راجعه" a={[<TriangleAlert key="0" className="h-3 w-3" strokeWidth={2.25} aria-hidden />]} /></span>
        ) : (
          <span className="text-[11px] text-muted">تعرّف عليه النظام</span>
        )}
      </label>

      <select
        id={id}
        value={active?.id ?? ""}
        onChange={(e) => {
          const sup = suppliers.find((x) => x.id === e.target.value)
            ?? candidates.find((x) => x.id === e.target.value);
          if (sup) onChoose({ id: sup.id, nameAr: sup.nameAr });
        }}
        className={`mt-1.5 min-h-11 w-full rounded-lg border bg-raised px-3 text-sm font-bold sm:min-h-10 ${
          !active ? "border-danger" : weak && !chosen ? "border-warn bg-warn-bg/40" : "border-line-input"
        }`}
      >
        <option value="">اختر المورّد…</option>
        {candidates.length > 0 && (
          <optgroup label="مرشّحون من قراءة الملف">
            {candidates.map((c) => (
              <option key={`c-${c.id}`} value={c.id}>{c.nameAr}</option>
            ))}
          </optgroup>
        )}
        <optgroup label="كل المورّدين">
          {suppliers.map((x) => (
            <option key={x.id} value={x.id}>{x.nameAr}</option>
          ))}
        </optgroup>
      </select>

      {creating ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <input
            aria-label="اسم المورّد الجديد"
            value={name}
            onChange={(e) => { setName(e.target.value); setSimilar([]); }}
            onKeyDown={(e) => { if (e.key === "Enter") void create(); }}
            placeholder="اسم المورّد كما في الفاتورة"
            dir="auto"
            autoFocus
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-line-input bg-raised px-3 text-sm sm:min-h-9"
          />
          <button
            aria-busy={busy}
            type="button"
            onClick={() => void create()}
            disabled={busy || name.trim().length < 2}
            className={buttonClass("primary", "sm")}
          >
            أنشئه
          </button>
          <button type="button" onClick={() => { setCreating(false); setError(null); setSimilar([]); }} className={buttonClass("quiet", "sm")}>
            إلغاء
          </button>
          <div className="w-full">
            <SimilarSuppliers
              similar={similar}
              busy={busy}
              onPick={(s) => { onChoose({ id: s.id, nameAr: s.nameAr }); setSimilar([]); setCreating(false); setName(""); }}
              onCreateAnyway={() => void create(true)}
            />
          </div>
        </div>
      ) : canCreate ? (
        <button type="button" onClick={() => setCreating(true)} className={`mt-1.5 ${buttonClass("quiet", "sm")} -ms-2`}>
          <T s="{0}مورّد جديد" a={[<Plus key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></button>
      ) : null}

      {error && <p role="alert" className="mt-1 text-[11px] font-bold text-danger">{error}</p>}
    </div>
  );
}

/* ─────────────────────────── القارئ ─────────────────────────── */

export function Uploader({
  canSeeAmounts = true,
  canCreateSupplier = true,
  suppliers: initialSuppliers = [],
  team = [],
  largeUploads = false,
  presignedUploads = false,
}: {
  /** مخزنُ الملفّات الكبيرة موصول — ما فوق ٣ ميجابايت يُرفع إلى المحطّة المؤقّتة لا يُردّ */
  largeUploads?: boolean;
  /** المخزنُ بـOIDC لا بمفتاح — الرفعُ برابطٍ موقَّع (`uploadPresigned`) واسمٍ فريد */
  presignedUploads?: boolean;
  canSeeAmounts?: boolean;
  canCreateSupplier?: boolean;
  suppliers?: SupplierOption[];
  /** صورُ الفريق المنتظِرة — تُراجَع في مكانها من القائمة، واحدةً بعد واحدة */
  team?: TeamCaptureItem[];
}) {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  /** قائمة المورّدين، تنمو حين يُنشئ المستخدم مورّداً جديداً من هنا */
  const [suppliers, setSuppliers] = useState<SupplierOption[]>(initialSuppliers);
  /** المورّد الذي اختاره المستخدم لكل ملف، يغلب ما استنتجه النظام */
  const [chosen, setChosen] = useState<Record<string, SupplierOption>>({});
  const [dragging, setDragging] = useState(false);

  /**
   * مرجع حيّ للعناصر.
   *
   * قراءة الحالة من داخل دالة تحديث setState خطأ: React ينفّذها متأخّراً
   * وقد يكرّرها، فتبقى القيمة المقروءة فارغة ويخرج الكود صامتاً — وهو ما
   * كان يُبقي زرّ الرفع على «يرفع…» بلا أن يُرسَل طلب أصلاً.
   */
  const itemsRef = useRef<Item[]>([]);
  itemsRef.current = items;
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;

  /*
    ── الحكمُ بعد التعديل ──
    كان يُبنى مرّةً حين يُقرأ الملفّ: كشفٌ لم يُقرأ تاريخُه فكتبه صاحبُه بيده، وبقي الزرُّ
    مقفلاً والشهرُ فارغاً (أوراق الزيتون، ٣ أكتوبر ٢٠٢٦). فكلُّ تعديلٍ أو اختيارِ مورّدٍ
    يعيد الحكمَ في الخادم على قراءته هو — والزرُّ ينتظره.
  */
  const reviewTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const rejudge = useCallback((id: string) => {
    const prevTimer = reviewTimers.current.get(id);
    if (prevTimer) clearTimeout(prevTimer);
    setItems((prev) => prev.map((x) => (x.id === id && x.state === "done" ? { ...x, reviewing: true, reviewError: undefined } : x)));
    reviewTimers.current.set(id, setTimeout(async () => {
      reviewTimers.current.delete(id);
      const it = itemsRef.current.find((x) => x.id === id);
      if (!it || it.state !== "done" || !it.data.sha256) {
        setItems((prev) => prev.map((x) => (x.id === id && x.state === "done" ? { ...x, reviewing: false } : x)));
        return;
      }
      const sent = it.edited;
      const r = await postJson<{ result: AnalysisResponse["result"] }>("/api/analyze/review", {
        sha256: it.data.sha256,
        originalFileName: it.data.originalFileName,
        supplierId: chosenRef.current[id]?.id ?? null,
        invoiceNumber: sent.invoiceNumber,
        invoiceDate: sent.invoiceDate,
        vat: sent.vat,
        total: sent.total,
        discount: sent.discount,
        documentKind: sent.documentKind || undefined,
      });
      setItems((prev) => prev.map((x) => {
        if (x.id !== id || x.state !== "done") return x;
        /* تعديلٌ أحدث وصل في أثناء الطلب — حكمُه في الطريق */
        if (x.edited !== sent) return x;
        if (!r.ok) return { ...x, reviewing: false, reviewError: r.error };
        const oldName = x.data.result.proposedFileName ?? "";
        /* الاسمُ يتبع الحكمَ ما لم يكتبه صاحبُه بيده */
        const fileName = !x.edited.fileName || x.edited.fileName === oldName ? r.data.result.proposedFileName ?? "" : x.edited.fileName;
        return { ...x, reviewing: false, data: { ...x.data, result: r.data.result }, edited: { ...x.edited, fileName } };
      }));
    }, 400));
  }, []);

  /* روابطُ المعاينة تُحرَّر حين تُغادَر الصفحة — لا تبقى ملفّاتٌ في الذاكرة */
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const all = urls.current;
    return () => { all.forEach((u) => URL.revokeObjectURL(u)); all.clear(); };
  }, []);

  /** يقرأ ملفّاً واحداً حان دورُه — والبندُ في القائمة منذ اختير («ينتظر دوره»). */
  const read = useCallback(async (id: string, picked: File) => {
    const captureId = captureIdOf(picked);
    const file = await prepareForUpload(picked);
    /* «أعد المحاولة» يقرأ الملفَّ المُعَدّ — فيحمل المعرّفَ هو أيضاً */
    if (captureId) tagCapture(file, captureId);

    /*
      الحدّ يُقال قبل الإرسال — لا ٤١٣ نصّيّ من المنصّة بعده. وإن وُصل مخزنُ الملفّات الكبيرة
      فما فوق ٣ ميجابايت يُرفع إليه مباشرةً (حتى ٢٥) ويُقرأ من هناك.
    */
    const staged = largeUploads && file.size > MAX_BYTES;
    if (staged && file.size > MAX_STAGED_BYTES) {
      const tooBig: Item = {
        id, fileName: file.name, state: "failed", mime: file.type, captureId, file,
        error: "الملف أكبر من 25 ميجابايت، وهو الحد الأقصى للرفع. صغّره أو قسّمه ثم أعد المحاولة.",
      };
      setItems((prev) => prev.map((it) => (it.id === id ? tooBig : it)));
      return;
    }
    if (!staged && file.size > MAX_BYTES) {
      const tooBig: Item = {
        id, fileName: file.name, state: "failed", mime: file.type, captureId, file,
        error: file.type.startsWith("image/")
          ? "الصورة أكبر من 3 ميجابايت، ولم يستطع المتصفح تصغيرها. صدّرها بصيغة JPG من تطبيق الصور ثم أعد المحاولة."
          : "الملف أكبر من 3 ميجابايت، وهو الحد الأقصى للأرشفة. صغّر ملف PDF ثم أعد المحاولة.",
      };
      setItems((prev) => prev.map((it) => (it.id === id ? tooBig : it)));
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    urls.current.add(previewUrl);
    const reading: Item = { id, fileName: file.name, state: "reading", startedAt: Date.now(), previewUrl, mime: file.type, captureId };
    setItems((prev) => prev.map((it) => (it.id === id ? reading : it)));

    const failed = (error: string): Item => ({ id, fileName: file.name, state: "failed", error, file, previewUrl, mime: file.type, captureId });

    try {
      /*
        الملفّ الكبير: يُرفع إلى المحطّة ثمّ يُقرأ برابطه — والأرشفةُ تأخذه من هناك، فلا
        تُحمل بايتاتُه في الصفحة. وغيرُه: البايتاتُ هنا لأنّ الأرشفة ترفع الملف الأصلي نفسه.
      */
      let fileBase64 = "";
      let blobUrl: string | undefined;
      let r: Awaited<ReturnType<typeof request<AnalysisResponse>>>;
      if (staged) {
        try {
          const { upload, uploadPresigned } = await import("@vercel/blob/client");
          /* الرابطُ الموقَّع لاسمٍ بعينه — فاللاحقةُ الفريدة من هنا لا من الخادم */
          const put = await (presignedUploads ? uploadPresigned : upload)(stagingPathname(file.name, presignedUploads ? crypto.randomUUID().slice(0, 8) : undefined), file, {
            access: "private",
            handleUploadUrl: "/api/upload/blob",
            ...(file.type ? { contentType: file.type, clientPayload: JSON.stringify({ contentType: file.type }) } : {}),
          });
          blobUrl = put.url;
        } catch {
          setItems((prev) => prev.map((it) => (it.id === id ? failed("تعذّر رفع الملف الكبير. تأكد من الشبكة ثم أعد المحاولة.") : it)));
          return;
        }
        r = await postJson<AnalysisResponse>("/api/analyze", { blobUrl, fileName: file.name, mimeType: file.type });
      } else {
        fileBase64 = await blobToBase64(file);
        const body = new FormData();
        body.append("file", file);
        r = await request<AnalysisResponse>("/api/analyze", { method: "POST", body });
      }

      if (!r.ok) {
        setItems((prev) => prev.map((it) => (it.id === id ? failed(r.error) : it)));
        return;
      }

      const data = r.data;
      setItems((prev) =>
        prev.map((it) =>
          it.id === id
            ? {
                id,
                fileName: file.name,
                state: "done",
                data,
                fileBase64,
                blobUrl,
                mimeType: file.type,
                previewUrl,
                captureId,
                edited: editedFrom(data),
              }
            : it,
        ),
      );
    } catch (e) {
      setItems((prev) => prev.map((it) => (it.id === id ? failed((e as Error).message) : it)));
    }
  }, [largeUploads, presignedUploads]);

  /*
    ── طابورُ القراءة ──
    الملفُّ يظهر في القائمة فور اختياره «ينتظر دوره»، ويُقرأ ثلاثةٌ معاً. وما أُزيل
    وهو ينتظر لا يُقرأ — لا يُدفَع ثمنُ قراءةِ ما لم يُرَد.
  */
  const [limit] = useState(() => createLimiter(READ_CONCURRENCY));
  const cancelled = useRef(new Set<string>());
  const analyze = useCallback((picked: File) => {
    const id = `${picked.name}-${Date.now()}-${Math.random()}`;
    const captureId = captureIdOf(picked);
    setItems((prev) => [{ id, fileName: picked.name, state: "queued", mime: picked.type, captureId }, ...prev]);
    void limit(async () => {
      if (cancelled.current.delete(id)) return;
      try {
        await read(id, picked);
      } catch (e) {
        /* تصغيرُ الصورة أو قراءةُ بايتاتها تعثّر قبل الإرسال — يُقال ولا يبقى «ينتظر دوره» إلى الأبد */
        setItems((prev) => prev.map((it) => (it.id === id ? { id, fileName: picked.name, state: "failed", error: (e as Error).message || "تعذّرت قراءة الملف من جهازك.", file: picked, mime: picked.type, captureId } : it)));
      }
    });
  }, [limit, read]);

  /*
    ── ما صُحّح لا يضيع بتحديث الصفحة ──
    بطاقاتُ المراجعة (القراءةُ والتصحيحاتُ والمورّدُ المختار والملفّ) تُحفَظ في هذا
    المتصفّح حتّى تُؤرشَف أو تُزال، وتُستعاد عند العودة. والخادمُ يعيد الفحصَ عند
    التأكيد كما يفعل دائماً — المحفوظُ مدخلٌ لا حكم.
  */
  const savedSig = useRef(new Map<string, string>());
  const [draftsFailed, setDraftsFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadDrafts().then(async (rows) => {
      if (!alive || rows.length === 0) return;
      /*
        مسوّدةُ صورةِ فريقٍ اعتُمدت أو رُفضت من مكانٍ آخر («اعتمد المحدَّد»، جهازٌ آخر) لا تُستعاد:
        كانت تعود «تنتظر مراجعتك» لفاتورةٍ مؤرشفة، وصورتُها فارغة. وإن تعذّر السؤالُ بقيت كما هي.
      */
      const captureIds = rows.map((r) => r.payload).filter(isDraftPayload).flatMap((p) => (p.captureId ? [p.captureId] : []));
      let waiting: Set<string> | null = null;
      if (captureIds.length > 0) {
        const r = await postJson<{ waiting: string[] }>("/api/capture/state", { ids: captureIds });
        if (r.ok) waiting = new Set(r.data.waiting);
      }
      if (!alive) return;
      const restored: Item[] = [];
      const picks: Record<string, SupplierOption> = {};
      let settled = 0;
      for (const row of rows) {
        const p = row.payload;
        if (!isDraftPayload(p)) { void deleteDraft(row.id); continue; }
        if (p.captureId && waiting && !waiting.has(p.captureId)) { void deleteDraft(row.id); settled++; continue; }
        let previewUrl: string;
        if (p.fileBase64 === "" && p.captureId) {
          /* صورةُ فريقٍ فُتحت بمعرّفها: لا بايتاتَ هنا، والصورةُ من الخادم */
          previewUrl = captureFileUrl(p.captureId);
        } else {
          try {
            const bytes = Uint8Array.from(atob(p.fileBase64), (c) => c.charCodeAt(0));
            previewUrl = URL.createObjectURL(new Blob([bytes], { type: p.mimeType }));
          } catch {
            void deleteDraft(row.id);
            continue;
          }
          urls.current.add(previewUrl);
        }
        restored.push({ id: row.id, fileName: p.fileName, state: "done", data: p.data, edited: p.edited, fileBase64: p.fileBase64, mimeType: p.mimeType, previewUrl, captureId: p.captureId });
        if (p.chosen) picks[row.id] = p.chosen;
      }
      if (settled > 0) {
        toast({ tone: "info", title: `أُزيلت ${countNoun(settled, FILE)} من المراجعة`, body: "صورها من الفريق اعتُمدت أو رُفضت من قبل، فلا شيء ينتظرك فيها." });
      }
      if (restored.length === 0) return;
      setItems((prev) => [...prev, ...restored.filter((r) => !prev.some((x) => x.id === r.id))]);
      setChosen((prev) => ({ ...picks, ...prev }));
      toast({
        tone: "info",
        title: restored.length === 1 ? "استُعيد مستند لم يُؤرشف" : `استُعيدت ${countNoun(restored.length, FILE)} لم تُؤرشف`,
        body: "ومعه تصحيحاتك قبل أن تغادر الصفحة. راجعها ثم أكّد.",
      });
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      const live = new Set<string>();
      for (const it of items) {
        if (it.state !== "done") continue;
        /* الملفّ الكبير في المحطّة لا يُحفظ في المتصفّح (بايتاتُه هناك) — ويُنبَّه عند الخروج */
        if (it.blobUrl) continue;
        live.add(it.id);
        const pick = chosen[it.id];
        const sig = JSON.stringify([it.edited, it.data.result, it.data.handLines ?? null, pick?.id ?? null]);
        if (savedSig.current.get(it.id) === sig) continue;
        savedSig.current.set(it.id, sig);
        const payload: DraftPayload = { fileName: it.fileName, mimeType: it.mimeType, fileBase64: it.fileBase64, data: it.data, edited: it.edited, chosen: pick, captureId: it.captureId };
        void saveDraft(it.id, payload).then((ok) => { if (!ok) setDraftsFailed(true); });
      }
      for (const id of [...savedSig.current.keys()]) {
        if (live.has(id)) continue;
        savedSig.current.delete(id);
        void deleteDraft(id);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [items, chosen]);

  /*
    تحذيرُ الخروج لما يضيع فعلاً: ملفٌّ ينتظر أو يُقرأ (لم يصل بعد)، وبطاقةُ مراجعةٍ
    تعذّر حفظُها في المتصفّح. وما حُفظ يُستعاد فلا يُسأل عنه.
  */
  const atRisk = items.some((i) => i.state === "queued" || i.state === "reading" || (i.state === "done" && (draftsFailed || Boolean(i.blobUrl))));
  useEffect(() => {
    if (!atRisk) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk]);

  const editField = useCallback((id: string, key: string, value: string) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === id && it.state === "done" ? { ...it, edited: { ...it.edited, [key]: value } } : it,
      ),
    );
    /* اسمُ الملفّ ومصدرُ السداد والإقرارُ لا تغيّر الحكم */
    if (key !== "fileName" && key !== "paidByOwner" && key !== "ackBlockers") rejudge(id);
  }, [rejudge]);

  const editLines = useCallback((id: string, lines: ReviewLine[]) => {
    setItems((prev) => prev.map((it) => (it.id === id && it.state === "done" ? { ...it, data: { ...it.data, handLines: lines } } : it)));
  }, []);

  const remove = useCallback((id: string) => {
    const it = itemsRef.current.find((x) => x.id === id);
    if (it?.state === "queued") cancelled.current.add(id);
    if (it?.previewUrl) { URL.revokeObjectURL(it.previewUrl); urls.current.delete(it.previewUrl); }
    setItems((prev) => prev.filter((x) => x.id !== id));
  }, []);

  /**
   * يؤرشف بطاقةً واحدة — بابٌ واحد لـ«أكّد وأرشف» ولـ«اعتمد المحدَّد». و`bulk`: لا إشعارَ لكلّ
   * واحدة ولا انتقالَ ولا تحديثَ للصفحة (يقع مرّةً في آخر الدفعة).
   */
  const archiveItem = useCallback(async (it: Extract<Item, { state: "done" }>, bulk = false): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (it.archiving) return { ok: false, error: "تُؤرشف الآن" };
    const id = it.id;
    const r = it.data.result;

    setItems((prev) =>
      prev.map((x) =>
        x.id === id && x.state === "done"
          ? { ...x, archiving: true, archiveError: undefined, startedAt: Date.now() }
          : x,
      ),
    );

    // مهلة صريحة: الطلب الذي لا يردّ خلال دقيقتين يُلغى برسالة مفهومة
    // بدل أن يبقى الزرّ «يرفع…» إلى الأبد.
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 120_000);

    try {
      /* الحمولةُ كما هي — الخادمُ يعيد الحكم ويحسب؛ الشاشةُ لا تقرّر شيئاً */
      const res = await fetch("/api/archive", {
        method: "POST",
        signal: abort.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileName: it.edited.fileName || r.proposedFileName,
          folderName: r.proposedFolderName,
          periodMonth: r.periodMonth,
          mimeType: it.mimeType,
          /* صورةُ الفريق المفتوحة بمعرّفها لا ترفع ملفّاً: الخادمُ يأخذه من صفّها */
          fileBase64: it.fileBase64 || undefined,
          /* الملفّ الكبير برابطه في المحطّة — الخادمُ يقرؤه ويفحص بصمته ويحذفه بعد الأرشفة */
          blobUrl: it.blobUrl,
          documentKind: r.documentKind,
          supplierId: chosenRef.current[id]?.id ?? r.supplier?.id,
          invoiceNumber: it.edited.invoiceNumber,
          invoiceDate: it.edited.invoiceDate,
          subtotal: r.subtotalMinor !== undefined ? formatRiyals(r.subtotalMinor) : "",
          vat: it.edited.vat.replace(/,/g, ""),
          total: it.edited.total.replace(/,/g, ""),
          sellerVat: r.sellerVat,
          buyerVat: r.buyerVat,
          beneficiary: r.beneficiary,
          isTaxValid: r.isTaxValid,
          inputVatEligible: r.inputVatEligible,
          isFixedAsset: r.isFixedAsset,
          findings: r.findings,
          lines: linesOf(it.data),
          captureId: it.captureId,
          paidByOwner: it.edited.paidByOwner || undefined,
          /* المانعُ الذي أقرّ به صاحبُ العمل — والخادمُ لا يتجاوز به إلّا ما يُتجاوز */
          acknowledgedBlockers: !r.canArchive && r.canArchiveWithAck && it.edited.ackBlockers === "1"
            ? r.findings.filter((f) => f.severity === "BLOCKER").map((f) => f.code)
            : undefined,
        }),
      });
      const read = await readResponse<{ fileName: string; documentId?: string; webViewLink?: string; renamed?: boolean; needsReview?: boolean; invoiceMissing?: boolean; ownerPaid?: { amountMinor: number; fromTransfers: boolean } | null; ownerPaidSkipped?: boolean }>(res);

      if (read.ok) {
        const json = read.data;
        const done: Archived = {
          fileName: json.fileName,
          folder: r.proposedFolderPath ?? "",
          link: json.webViewLink,
          renamed: Boolean(json.renamed),
          needsReview: Boolean(json.needsReview),
          invoiceMissing: Boolean(json.invoiceMissing),
          documentId: json.documentId,
        };
        /* البطاقةُ أدّت غرضها: تصير سطراً مختصراً وتُخلي الشاشة للملفّ التالي */
        setItems((prev) =>
          prev.map((x) =>
            x.id === id && x.state === "done"
              ? { id, fileName: x.fileName, state: "archived", archived: done, previewUrl: x.previewUrl, mime: x.mimeType, captureId: x.captureId }
              : x,
          ),
        );
        /* الملفُّ في الأرشيف والفاتورةُ لم تُقيَّد: لا يُقال «أُرشف» وكفى (الخبرُ نفسُه في الصفّ بعد ذلك، فلا يضيع في الجماعيّ) */
        if (done.invoiceMissing) toast({
          tone: "warn",
          title: "أُرشف الملف ولم تُسجَّل فاتورته",
          body: "لن تظهر عند المورّد ولا في المستحقّات حتى تُسجَّل. افتح المستند وأكمِل بياناته.",
          link: done.documentId ? { label: "افتح المستند", href: documentHref(done.documentId, "fix") } : undefined,
        });
        else if (!bulk) toast({
          tone: json.ownerPaidSkipped ? "warn" : "ok",
          title: "أُرشف المستند",
          body: json.ownerPaidSkipped
            ? "لكن لم تُسجَّل مسدّدة من مالك: رُبط الملف بفاتورة قُيّدت من قبل في شهر مقفل."
            : json.ownerPaid
              ? `وسُجّلت مسدّدة من مالك بـ${formatRiyalsDisplay(json.ownerPaid.amountMinor)} ريال${json.ownerPaid.fromTransfers ? "، وتُخصم من تحويلات المقهى إليك." : "، دون خصم من التحويلات."}`
              : done.needsReview ? "وينتظر من يملك صلاحية رؤية المبالغ ليؤكدها." : json.fileName,
        });
        /* صورةُ فريقٍ اعتُمدت وهي المفتوحة: تُفتح التالية في مكانها — جاهزةً، قُرئت في الخلفية */
        if (!bulk && it.captureId && focusRef.current === it.captureId) advance.current(it.captureId);
        // تحديث أرقام الصفحة: عدد المستندات المؤرشفة وغيرها
        if (!bulk) router.refresh();
        return { ok: true };
      } else {
        setItems((prev) =>
          prev.map((x) =>
            x.id === id && x.state === "done"
              ? {
                  ...x,
                  archiving: false,
                  finishedInMs: Date.now() - (x.startedAt ?? Date.now()),
                  archiveError: read.error,
                }
              : x,
          ),
        );
        return { ok: false, error: read.error };
      }
    } catch (e) {
      const aborted = (e as Error).name === "AbortError";
      setItems((prev) =>
        prev.map((x) =>
          x.id === id && x.state === "done"
            ? {
                ...x,
                archiving: false,
                finishedInMs: Date.now() - (x.startedAt ?? Date.now()),
                archiveError: aborted
                  ? "تأخر الخادم أكثر من دقيقتين ولم يرد. تأكد من الدرايف قبل إعادة المحاولة."
                  : NETWORK_ERROR,
              }
            : x,
        ),
      );
      return { ok: false, error: aborted ? "تأخر الخادم أكثر من دقيقتين" : NETWORK_ERROR };
    } finally {
      clearTimeout(timer);
    }
  }, [router]);

  const archive = useCallback((id: string) => {
    const it = itemsRef.current.find((x) => x.id === id);
    if (it?.state === "done") void archiveItem(it);
  }, [archiveItem]);

  const handleFiles = useCallback(
    (files: FileList | null) => {
      if (!files?.length) return;
      for (const f of Array.from(files)) analyze(f);
    },
    [analyze],
  );

  /*
    ما التقطه زرُّ الكاميرا أو أُفلِت في صفحةٍ أخرى يصل هنا — يُقرأ حين
    تُركَّب الصفحة، وما يصل بعدها يُقرأ حين يصل.
  */
  useEffect(() => {
    const take = () => {
      for (const f of takeCaptured()) analyze(f);
    };
    take();
    return onCaptured(take);
  }, [analyze]);

  /*
    ما شورِك إلى التطبيق المثبَّت (واتساب ← مشاركة) يضعه عاملُ الخدمة في صندوقٍ
    مؤقّت ويفتح هذه الصفحة بـ`?shared=`. فيُؤخذ ويُقرأ، ويُنظَّف العنوان كي لا
    يُعاد السؤالُ عند التحديث. و«٠» تعني أنّ المشاركة لم تحمل ملفّاً يُقرأ.
  */
  useEffect(() => {
    const flag = new URLSearchParams(window.location.search).get("shared");
    let alive = true;
    void takeShared().then((files) => {
      if (!alive) return;
      for (const f of files) analyze(f);
      if (flag !== null) {
        if (files.length === 0) {
          toast({ tone: "warn", title: "لم يصل أي ملف من المشاركة.", body: "شارك صورة أو ملف PDF، فالنصوص والروابط لا تُقرأ. أو اختر الملف من هنا." });
        }
        router.replace("/upload", { scroll: false });
      }
    });
    return () => { alive = false; };
  }, [analyze, router]);

  /*
    ── صفحاتُ مستندٍ واحد ──
    فاتورةٌ من ورقتين صُوّرتا تصلان بطاقتَين تُقرآن ناقصتَين (البنودُ في واحدةٍ
    والإجماليُّ في أخرى). فتُضمّ الصورُ المختارة بترتيب اختيارها في PDF واحد هنا
    في المتصفّح، وتُزال بطاقاتُها، ويُقرأ المضمومُ مستنداً واحداً.
  */
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergePick, setMergePick] = useState<string[]>([]);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const mergeable = items.filter((i): i is Extract<Item, { state: "done" }> => i.state === "done" && i.mimeType.startsWith("image/") && !i.archiving);

  async function mergePages() {
    if (mergeBusy) return;
    const chosenPages = mergePick
      .map((id) => itemsRef.current.find((x) => x.id === id))
      .filter((x): x is Extract<Item, { state: "done" }> => x?.state === "done" && !x.archiving);
    if (chosenPages.length < 2) return;
    setMergeBusy(true);
    setMergeError(null);
    try {
      let pdf: Uint8Array<ArrayBuffer> | null = null;
      for (const [side, quality] of MERGE_STEPS) {
        const pages: JpegPage[] = [];
        for (const it of chosenPages) pages.push(await pageFromImage(it.previewUrl, side, quality));
        const built = imagesToPdf(pages);
        if (built.length <= MAX_BYTES) { pdf = built; break; }
      }
      if (!pdf) {
        setMergeError("الصفحات المضمومة أكبر من 3 ميجابايت حتى بعد التصغير. اضمم عدداً أقل منها، أو ارفعها مستندات منفصلة.");
        return;
      }
      const file = new File([pdf], `مستند-${chosenPages.length}-صفحات.pdf`, { type: "application/pdf" });
      chosenPages.forEach((it) => remove(it.id));
      analyze(file);
      setMergeOpen(false);
      setMergePick([]);
      toast({ tone: "info", title: `ضُمّت ${chosenPages.length} صفحات في مستند واحد`, body: "يقرؤه النظام من جديد، فراجعه ثم أكّد." });
    } catch (e) {
      setMergeError((e as Error).message || "تعذّر ضمّ الصفحات.");
    } finally {
      setMergeBusy(false);
    }
  }

  /*
    ── صورُ الفريق: تُراجَع في مكانها، واحدةً بعد واحدة ──

    كانت «راجعها» تضع البطاقةَ في القارئ تحت قائمةٍ من مئة صورة وتنزل إليها، ثمّ يصعد
    صاحبُ العمل ليبحث عن التالية. فصارت البطاقةُ تُفتح تحت صورتها، والتاليةُ تُقرأ في
    الخلفية وهو يراجع، و«اعتمد» يفتحها في المكان نفسه. ولا يُعتمد شيءٌ وحده: كلُّ
    صورةٍ تنتظر ضغطةَ «اعتمد» كما كانت — والخادمُ يعيد الحكمَ والحساب عند كلّ واحدة.
  */
  const teamRef = useRef(team);
  teamRef.current = team;
  const [focus, setFocus] = useState<string | null>(null);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());
  const openingRef = useRef(new Set<string>());

  /**
   * يهيّئ صورةَ فريقٍ للمراجعة: بمعرّفها، فلا تُنزَّل ولا تُرفع — الخادمُ يأخذ بايتاتِها
   * وقراءتَها المحفوظة من القاعدة (`/api/capture/analyze`) — حتى حدّ الالتقاط نفسه، فالأرشفةُ
   * بمعرّفها لا يحدّها حدُّ الملفّ المرفوع. وما فوقه (لا يقبله الالتقاطُ اليوم) يمرّ بالطريق القديم.
   */
  const openCapture = useCallback(async (cap: TeamCaptureItem) => {
    if (itemsRef.current.some((x) => x.captureId === cap.id) || openingRef.current.has(cap.id)) return;
    const name = `من-${cap.sender}.${cap.mimeType === "application/pdf" ? "pdf" : "jpg"}`;

    if (cap.sizeBytes > CAPTURE_MAX_BYTES) {
      openingRef.current.add(cap.id);
      setOpening(new Set(openingRef.current));
      try {
        const res = await fetch(captureFileUrl(cap.id));
        if (!res.ok) {
          const read = await readResponse(res);
          toast({ tone: "danger", title: "تعذّر فتح الصورة", body: read.ok ? undefined : read.error });
          if (res.status === 404) router.refresh();
          return;
        }
        analyze(tagCapture(new File([await res.blob()], name, { type: cap.mimeType }), cap.id));
      } catch {
        toast({ tone: "danger", title: "تعذّر الاتصال", body: "تأكد من الشبكة ثم أعد المحاولة." });
      } finally {
        openingRef.current.delete(cap.id);
        setOpening(new Set(openingRef.current));
      }
      return;
    }

    const id = `capture-${cap.id}-${Date.now()}`;
    const previewUrl = captureFileUrl(cap.id);
    const base = { id, fileName: name, mime: cap.mimeType, captureId: cap.id };
    setItems((prev) => [{ ...base, state: "queued" }, ...prev]);
    void limit(async () => {
      if (cancelled.current.delete(id)) return;
      setItems((prev) => prev.map((it) => (it.id === id ? { ...base, state: "reading", startedAt: Date.now(), previewUrl } : it)));
      const r = await postJson<AnalysisResponse>("/api/capture/analyze", { id: cap.id });
      if (!r.ok) {
        setItems((prev) => prev.map((it) => (it.id === id ? { ...base, state: "failed", error: r.error, previewUrl } : it)));
        if (r.status === 404) router.refresh();
        return;
      }
      const data = r.data;
      setItems((prev) => prev.map((it) => (it.id === id
        ? { id, fileName: name, state: "done", data, fileBase64: "", mimeType: cap.mimeType, previewUrl, captureId: cap.id, edited: editedFrom(data) }
        : it)));
    });
  }, [analyze, limit, router]);

  /** أعِد تهيئةَ صورةٍ تعثّرت — بمعرّفها كما فُتحت أوّل مرّة */
  const retryCapture = useCallback((itemId: string, captureId: string) => {
    const cap = teamRef.current.find((c) => c.id === captureId);
    remove(itemId);
    if (cap) void openCapture(cap);
  }, [openCapture, remove]);

  /** ما يُعرض من القائمة إن صُفّيت (`TeamCaptures`) — فالتاليةُ من داخل التصفية */
  const visibleRef = useRef<string[] | null>(null);
  const onVisible = useCallback((ids: string[] | null) => { visibleRef.current = ids; }, []);

  /** التاليةُ بعد هذه في القائمة — وما اعتُمد في هذه الجلسة ولم تُحدَّث القائمةُ بعد يُتخطّى */
  const nextAfter = useCallback((captureId: string | null): TeamCaptureItem | null => {
    const visible = visibleRef.current;
    const list = visible ? teamRef.current.filter((c) => visible.includes(c.id)) : teamRef.current;
    const at = captureId ? list.findIndex((c) => c.id === captureId) : -1;
    for (let i = at + 1; i < list.length; i++) {
      if (itemsRef.current.some((x) => x.captureId === list[i].id && x.state === "archived")) continue;
      return list[i];
    }
    return null;
  }, []);

  const focusCapture = useCallback((cap: TeamCaptureItem | null, scroll = true) => {
    setFocus(cap?.id ?? null);
    if (!cap) return;
    void openCapture(cap);
    /* اثنتان أمامها تُهيَّآن في الخلفية — تكون التاليةُ جاهزةً حين تُعتمد هذه */
    let ahead = nextAfter(cap.id);
    for (let n = 0; ahead && n < PREPARE_AHEAD; n++) {
      void openCapture(ahead);
      ahead = nextAfter(ahead.id);
    }
    if (!scroll) return;
    requestAnimationFrame(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById(`capture-${cap.id}`)?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    });
  }, [nextAfter, openCapture]);

  /*
    تبدأ التهيئةُ حين تُفتح الصفحة لا حين يُضغط: الأقدمُ تُفتح بطاقتُها (وهي أوّلُ القائمة،
    فلا قفزة) واللتان بعدها تُهيَّآن. ومرّةً واحدة — ما يفعله صاحبُ العمل بعدها له.
  */
  const started = useRef(false);
  useEffect(() => {
    if (started.current || team.length === 0) return;
    started.current = true;
    focusCapture(team[0], false);
  }, [team, focusCapture]);

  const advance = useRef<(fromId: string) => void>(() => {});
  advance.current = (fromId) => focusCapture(nextAfter(fromId));

  /** رُفضت صورةٌ من القائمة: بطاقتُها تُغلق، وإن كانت المفتوحةَ فُتحت التالية */
  const onCaptureRejected = useCallback((captureId: string) => {
    for (const it of itemsRef.current) if (it.captureId === captureId) remove(it.id);
    if (focusRef.current === captureId) advance.current(captureId);
  }, [remove]);

  /*
    ── «اعتمد المحدَّد» ──
    واحدةً بعد واحدة، كلٌّ بفحص الخادم نفسه (`archiveItem`). وما يحتاج عيناً (`bulkSkipReason`)
    يُترك ويُسمّى سببُه — لا يُعتمد عن صاحبه شيءٌ لم يثق به النظام.
  */
  const [bulk, setBulk] = useState<BulkProgress | null>(null);
  const approveMany = useCallback(async (caps: TeamCaptureItem[]) => {
    setBulk({ running: true, done: 0, approved: 0, total: caps.length, skipped: {} });
    for (const cap of caps) {
      let reason: string | null = null;
      let ok = false;
      const existing = itemsRef.current.find((x) => x.captureId === cap.id);
      if (existing?.state === "archived") {
        ok = true;
      } else {
        let item = existing?.state === "done" ? existing : null;
        if (!item) {
          if (cap.sizeBytes > CAPTURE_MAX_BYTES) {
            reason = "الصورة كبيرة، فراجعها وحدها";
          } else {
            const r = await postJson<AnalysisResponse>("/api/capture/analyze", { id: cap.id });
            if (!r.ok) {
              reason = r.error;
            } else {
              const name = `من-${cap.sender}.${cap.mimeType === "application/pdf" ? "pdf" : "jpg"}`;
              const built: Extract<Item, { state: "done" }> = {
                id: `capture-${cap.id}-${Date.now()}`, fileName: name, state: "done", data: r.data, fileBase64: "",
                mimeType: cap.mimeType, previewUrl: captureFileUrl(cap.id), captureId: cap.id, edited: editedFrom(r.data),
              };
              setItems((prev) => [built, ...prev.filter((x) => x.captureId !== cap.id)]);
              item = built;
            }
          }
        }
        if (item) {
          const res = item.data.result;
          const evidence = parseEvidence(item.data.evidence);
          reason = bulkSkipReason({
            canArchive: res.canArchive,
            acknowledged: !res.canArchive && Boolean(res.canArchiveWithAck) && item.edited.ackBlockers === "1",
            firstBlocker: res.findings.find((f) => f.severity === "BLOCKER")?.message ?? null,
            supplierKnown: Boolean(chosenRef.current[item.id] ?? res.supplier),
            lowConfidenceFields: res.lowConfidenceFields,
            editedByHand: Boolean(item.data.handLines) || JSON.stringify(pickEdited(item.edited)) !== JSON.stringify(pickEdited(editedFrom(item.data))),
            evidence,
            reviewing: Boolean(item.reviewing),
          });
          if (!reason) {
            const out = await archiveItem(item, true);
            if (out.ok) ok = true;
            else reason = out.error;
          }
        }
      }
      setBulk((b) => b && ({
        ...b,
        done: b.done + 1,
        approved: b.approved + (ok ? 1 : 0),
        skipped: reason ? { ...b.skipped, [cap.id]: reason } : b.skipped,
      }));
    }
    setBulk((b) => b && { ...b, running: false });
    router.refresh();
  }, [archiveItem, router]);

  const teamIds = new Set(team.map((c) => c.id));
  /** ما يُعرض في قائمة الجلسة: صورُ الفريق المنتظِرة تُعرض في مكانها من قائمتها لا هنا */
  const sessionItems = items.filter((i) => !(i.captureId && teamIds.has(i.captureId)));

  const captureStatus = (captureId: string): TeamCaptureStatus => {
    const it = items.find((x) => x.captureId === captureId);
    if (!it) return opening.has(captureId) ? "opening" : null;
    if (it.state === "queued" || it.state === "reading") return "opening";
    if (it.state === "done") return "ready";
    return it.state;
  };

  const count = (s: Item["state"]) => sessionItems.filter((i) => i.state === s).length;
  const reading = count("reading");
  const queued = count("queued");
  const review = count("done");
  const archivedN = count("archived");
  const failedN = count("failed");
  const compact = sessionItems.length > 0;

  /** بطاقةُ الملفّ بحاله — في قائمة الجلسة، أو تحت صورته في قائمة الفريق */
  const renderItem = (item: Item) => (
    item.state === "queued" ? (
      <Row name={item.fileName} steps={["todo", "todo", "todo"]} onRemove={() => remove(item.id)}>
        <p className="text-xs text-muted"><T s="ينتظر دوره. نقرأ {0} فقط في الوقت نفسه حتى لا تتعثر القراءة." a={[READ_CONCURRENCY === 3 ? "ثلاثة ملفات" : `${READ_CONCURRENCY} ملفات`]} /></p>
      </Row>
    ) : item.state === "reading" ? (
      <Row name={item.fileName} steps={["current", "todo", "todo"]}>
        <Elapsed startedAt={item.startedAt} slowAfter={25} text="يقرأ الورقة ويستخرج بياناتها…" slowText="القراءة أبطأ من المعتاد، وما زالت مستمرة" />
      </Row>
    ) : item.state === "failed" ? (
      <Row
        name={item.fileName}
        steps={["failed", "todo", "todo"]}
        tone="danger"
        onRemove={() => remove(item.id)}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p role="alert" className="flex min-w-0 flex-1 items-start gap-2 text-xs leading-relaxed text-danger">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            <span>{item.error}</span>
          </p>
          {item.captureId && !item.file ? (
            <button
              type="button"
              onClick={() => retryCapture(item.id, item.captureId!)}
              className={buttonClass("secondary", "sm")}
            >
              <T s="{0}أعد المحاولة" a={[<RotateCw key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></button>
          ) : item.file && (
            <button
              type="button"
              onClick={() => {
                const file = item.file!;
                remove(item.id);
                analyze(file);
              }}
              className={buttonClass("secondary", "sm")}
            >
              <T s="{0}أعد القراءة" a={[<RotateCw key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></button>
          )}
        </div>
      </Row>
    ) : item.state === "archived" ? (
      <Row name={item.archived.fileName} steps={["done", "done", "done"]} tone="ok" mono>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <p className="min-w-0 text-ink-soft">
            <span className={`font-bold ${item.archived.invoiceMissing ? "text-warn" : "text-ok"}`}>
              {item.archived.invoiceMissing ? "أُرشف الملف ولم تُسجَّل فاتورته" : "أُرشف"}
            </span>
            {item.archived.folder && <> <T s=" في {0}" a={[<bdi key="0" dir="ltr" className="text-muted">{item.archived.folder}</bdi>]} /></>}
            {item.archived.invoiceMissing && (
              <span className="block text-[11px] text-warn">لن تظهر عند المورّد ولا في المستحقّات حتى تُسجَّل. افتح المستند وأكمِل بياناته.</span>
            )}
            {item.archived.renamed && <span className="block text-[11px] text-warn">أُضيف إلى الاسم رقم نسخة، ولم يُستبدل أي ملف موجود.</span>}
            {item.archived.needsReview && <span className="block text-[11px] text-warn">ينتظر من يملك صلاحية رؤية المبالغ ليؤكدها.</span>}
          </p>
          <span className="flex gap-1.5">
            {item.archived.invoiceMissing && item.archived.documentId && (
              <Link href={documentHref(item.archived.documentId, "fix")} className={buttonClass("secondary", "sm")}>أكمِل تسجيلها</Link>
            )}
            {item.archived.link && (
              <a href={item.archived.link} target="_blank" rel="noreferrer" className={buttonClass("quiet", "sm")}>
                <T s="{0}الدرايف" a={[<ExternalLink key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></a>
            )}
          </span>
        </div>
      </Row>
    ) : (
      <ReviewCard
        item={item}
        canSeeAmounts={canSeeAmounts}
        canCreateSupplier={canCreateSupplier}
        suppliers={suppliers}
        chosen={chosen[item.id]}
        onChoose={(sup) => {
          chosenRef.current = { ...chosenRef.current, [item.id]: sup };
          setChosen((prev) => ({ ...prev, [item.id]: sup }));
          rejudge(item.id);
        }}
        onCreated={(sup) => {
          setSuppliers((prev) =>
            prev.some((x) => x.id === sup.id) ? prev : [...prev, sup].sort((a, b) => a.nameAr.localeCompare(b.nameAr, "ar")),
          );
          chosenRef.current = { ...chosenRef.current, [item.id]: sup };
          setChosen((prev) => ({ ...prev, [item.id]: sup }));
          rejudge(item.id);
        }}
        onEdit={(k, v) => editField(item.id, k, v)}
        onLines={(lines) => editLines(item.id, lines)}
        onArchive={() => archive(item.id)}
        onRemove={() => {
          remove(item.id);
          if (item.captureId && focusRef.current === item.captureId) setFocus(null);
        }}
      />
    )
  );

  return (
    <section aria-label="ارفع مستنداً">
      {team.length > 0 && (
        <TeamCaptures
          items={team}
          canSeeAmounts={canSeeAmounts}
          focus={focus}
          statusOf={captureStatus}
          renderOpen={(captureId) => {
            const it = items.find((x) => x.captureId === captureId);
            return it ? renderItem(it) : (
              <Row name="" steps={["current", "todo", "todo"]}>
                <p className="text-xs text-muted">تُهيَّأ للمراجعة…</p>
              </Row>
            );
          }}
          onReview={(cap) => focusCapture(cap)}
          onRejected={onCaptureRejected}
          onVisible={onVisible}
          bulk={bulk}
          onApproveMany={(caps) => void approveMany(caps)}
        />
      )}
      {/*
        ── منطقة الالتقاط ──

        على الجوّال زرّان بعرض الشاشة: الكاميرا أوّلاً (`capture="environment"`
        تفتح الخلفيّة مباشرةً) ثمّ الملفّات. وعلى الحاسوب منطقةُ إفلاتٍ
        كبيرة. وكلُّ زرٍّ `label` يلفّ حقلاً `sr-only` لا `hidden` — فيُبلَغ
        بلوحة المفاتيح ويُقرأ بقارئ الشاشة. و`data-dropzone` يقول لإفلات
        القشرة إنّ هذه المنطقة تتولّى ما يُفلَت عليها.
      */}
      <div
        data-dropzone=""
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`rounded-2xl border-2 border-dashed border-line-input bg-raised/70 transition-colors ${dragging ? "dropping" : ""} ${
          compact ? "p-3 sm:p-4" : "p-4 sm:px-8 sm:py-12"
        }`}
      >
        <div className={compact ? "flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between" : "text-center"}>
          {!compact && (
            <span className="mx-auto hidden h-14 w-14 place-items-center rounded-2xl bg-accent-soft text-accent sm:grid">
              <Upload className="h-6 w-6" strokeWidth={1.75} aria-hidden />
            </span>
          )}
          <div className={compact ? "min-w-0" : "sm:mt-4"}>
            <p className={`font-bold ${compact ? "text-sm" : "text-lg sm:text-xl"}`}>
              {dragging ? "أفلت الملفات هنا" : compact ? "ملف آخر؟" : (
                <>
                  <span className="sm:hidden">صوّر الفاتورة أو اختر ملفها</span>
                  <span className="hidden sm:inline">اسحب الفواتير هنا</span>
                </>
              )}
            </p>
            {!compact && (
              <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-soft">
                <T s="{0}اسم الملف الأصلي لا يهم، فالنظام يقرأ الورقة نفسها." a={[<span key="0" className="hidden sm:inline">أو اخترها من جهازك، صوراً أو ملفات PDF، ملفاً واحداً أو أكثر. </span>]} /></p>
            )}
          </div>

          <div className={`flex flex-col gap-2 sm:flex-row ${compact ? "" : "mt-5 sm:justify-center"}`}>
            <label className={`${buttonClass(compact ? "secondary" : "primary", compact ? "md" : "lg")} cursor-pointer focus-within:outline-2 focus-within:outline-[var(--ring)] sm:hidden`}>
              <T s="{0}{1}صوّر بالكاميرا" a={[<input key="0"
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
              />, <Camera key="1" className="h-5 w-5" strokeWidth={2} aria-hidden />]} /></label>
            <label
              className={`${buttonClass(compact ? "secondary" : "secondary", compact ? "md" : "lg")} cursor-pointer focus-within:outline-2 focus-within:outline-[var(--ring)] ${
                compact ? "" : "sm:bg-accent sm:text-accent-ink sm:border-transparent sm:hover:bg-accent-strong"
              }`}
            >
              <T s="{0}{1}اختر ملفات" a={[<input key="0"
                type="file"
                multiple
                accept=".pdf,image/*"
                className="sr-only"
                onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
              />, <FolderOpen key="1" className="h-5 w-5" strokeWidth={2} aria-hidden />]} /></label>
          </div>
        </div>
        {!compact && (
          <p className="mt-5 text-center text-[11px] text-muted">
            {largeUploads
              ? "حتى 25 ميجابايت للملف · لا يُحفظ شيء قبل أن تؤكد ما قرأه النظام"
              : "حتى 3 ميجابايت للملف · لا يُحفظ شيء قبل أن تؤكد ما قرأه النظام"}
          </p>
        )}
      </div>

      {/* ── ما في هذه الجلسة ── */}
      {items.length > 0 && (
        <div className="mt-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15px] font-bold">
              <T s="في هذه الجلسة {0}" a={[<span key="0" className="nums ms-1 rounded-full bg-sunken px-2 py-0.5 text-[11px] text-ink-soft">{items.length}</span>]} /></h2>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted" aria-live="polite">
              {reading > 0 && <span><T s="يقرأ {0}" a={[countNoun(reading, FILE)]} /></span>}
              {queued > 0 && <span><T s="في الانتظار: {0}" a={[countNoun(queued, FILE)]} /></span>}
              {review > 0 && <span className="font-bold text-accent"><T s="بانتظار تأكيدك: {0}" a={[countNoun(review, FILE)]} /></span>}
              {archivedN > 0 && <span className="text-ok"><T s="أُرشف {0}" a={[countNoun(archivedN, FILE)]} /></span>}
              {mergeable.length >= 2 && (
                <button
                  type="button"
                  onClick={() => { setMergePick([]); setMergeError(null); setMergeOpen(true); }}
                  className={buttonClass("quiet", "sm")}
                >
                  <T s="{0}صفحات من مستند واحد؟ اضممها" a={[<Layers key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></button>
              )}
              {failedN > 0 && (
                /*
                  «مسح» كان يرمي كلّ القراءات — ومنها ما دُفع ثمنُ قراءته ولم
                  يُرفع بعد. فصار يمسح ما فشل وحده.
                */
                <button
                  type="button"
                  onClick={() => items.filter((i) => i.state === "failed").forEach((i) => remove(i.id))}
                  className={buttonClass("quiet", "sm")}
                >
                  <T s="امسح الملفات المتعثرة ({0})" a={[failedN]} /></button>
              )}
            </p>
          </div>

          <ul className="space-y-3">
            {sessionItems.map((item) => (
              <li key={item.id}>{renderItem(item)}</li>
            ))}
          </ul>

          <Sheet
            open={mergeOpen}
            onClose={() => { if (!mergeBusy) setMergeOpen(false); }}
            title="ضمّ صفحات مستند واحد"
            description="اختر الصور بترتيب صفحاتها. ستصير ملف PDF واحداً يُقرأ من جديد، وتختفي بطاقاتها المنفردة."
            footer={
              <>
                <button type="button" onClick={() => setMergeOpen(false)} disabled={mergeBusy} className={buttonClass("quiet", "sm")}>
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => void mergePages()}
                  aria-busy={mergeBusy}
                  disabled={mergeBusy || mergePick.length < 2}
                  title={mergePick.length < 2 ? "اختر صفحتين على الأقل" : undefined}
                  className={buttonClass("primary", "sm")}
                >
                  {/* سببُ التعطيل على الزرّ نفسه — اللمسُ لا يُظهر التلميح */}
                  <span>{mergePick.length >= 2 ? `ضمّ ${mergePick.length} صفحات` : "اختر صفحتين على الأقل"}</span>
                </button>
              </>
            }
          >
            <ul className="space-y-2">
              {mergeable.map((it) => {
                const at = mergePick.indexOf(it.id);
                return (
                  <li key={it.id}>
                    <label className={`flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 ${at !== -1 ? "border-accent-line bg-accent-soft" : "border-line bg-raised"}`}>
                      <input
                        type="checkbox"
                        checked={at !== -1}
                        disabled={mergeBusy}
                        onChange={(e) => setMergePick((prev) => (e.target.checked ? [...prev, it.id] : prev.filter((x) => x !== it.id)))}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      {/* eslint-disable-next-line @next/next/no-img-element -- رابطٌ محلّيّ (blob:) لا يمرّ بمحسِّن الصور */}
                      <img src={it.previewUrl} alt="" className="h-12 w-12 shrink-0 rounded-md border border-line object-cover" />
                      <bdi dir="ltr" className="min-w-0 flex-1 font-mono text-xs [overflow-wrap:anywhere]">{it.fileName}</bdi>
                      {at !== -1 && (
                        <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-accent-ink">
                          <T s="صفحة {0}" a={[<span key="0" className="nums nums-count">{at + 1}</span>]} /></span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
            {mergeError && (
              <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-xs leading-relaxed text-danger">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                <span>{mergeError}</span>
              </p>
            )}
          </Sheet>

          {archivedN > 0 && (
            <p className="mt-4 text-xs text-muted">
              <T s="ما أُرشف تجده في {0}. وما ينتظر تأكيد غيرك تجده تحت «ينتظر المراجعة»." a={[<Link key="0" href="/documents?status=ARCHIVED" className="font-bold text-accent hover:underline">المستندات</Link>]} /></p>
          )}
        </div>
      )}
    </section>
  );
}

/** سطرُ ملفٍّ في القائمة: اسمُه ومرحلتُه، وتحته ما يخصّ حالَه. */
function Row({
  name,
  steps,
  tone,
  mono,
  onRemove,
  children,
}: {
  name: string;
  steps: [StepState, StepState, StepState];
  tone?: "danger" | "ok";
  mono?: boolean;
  onRemove?: () => void;
  children: React.ReactNode;
}) {
  return (
    <article
      className={`rounded-xl border bg-raised p-4 shadow-raised animate-rise ${
        tone === "danger" ? "border-danger/30" : tone === "ok" ? "border-ok/25" : "border-line"
      }`}
    >
      <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className={`flex min-w-0 items-center gap-2 text-xs font-bold ${mono ? "font-mono" : ""}`}>
          {tone === "ok"
            ? <CircleCheck className="h-4 w-4 shrink-0 text-ok" strokeWidth={2} aria-hidden />
            : <FileText className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />}
          <bdi dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{name}</bdi>
        </p>
        <span className="flex items-center gap-2">
          <Steps at={steps} />
          {onRemove && (
            <button type="button" onClick={onRemove} aria-label="أزله من القائمة" className="-me-1 grid h-11 w-11 place-items-center sm:h-9 sm:w-9 rounded-lg text-muted hover:bg-hover hover:text-ink">
              <X className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
          )}
        </span>
      </header>
      {children}
    </article>
  );
}

/**
 * بطاقةُ المراجعة — النموذج يقترح، والخادم يحسب، والإنسان يُقرّ.
 *
 * ── لا يُعرَض إلّا ما يحتاج قراراً أوّلاً ──
 *
 * حين تُقرأ الحقول كلّها بثقة، فمطالبة المستخدم بتأكيدها واحداً واحداً
 * عملٌ بلا فائدة — يعلّمه أن يضغط «موافق» بلا نظر. فيُقال ذلك في سطر،
 * والحقولُ ظاهرةٌ لمن أراد. وإن كان فيه ما يحتاج مراجعة، ذُكر عدده
 * ووُسم كلُّ حقلٍ ضعيف بكلمةٍ ورمز.
 */
function ReviewCard({
  item,
  canSeeAmounts,
  canCreateSupplier,
  suppliers,
  chosen,
  onChoose,
  onCreated,
  onEdit,
  onLines,
  onArchive,
  onRemove,
}: {
  item: Extract<Item, { state: "done" }>;
  canSeeAmounts: boolean;
  canCreateSupplier: boolean;
  suppliers: SupplierOption[];
  chosen?: SupplierOption;
  onChoose: (s: SupplierOption) => void;
  onCreated: (s: SupplierOption) => void;
  onEdit: (key: string, value: string) => void;
  onLines: (lines: ReviewLine[]) => void;
  onArchive: () => void;
  onRemove: () => void;
}) {
  const r = item.data.result;
  const low = new Set(r.lowConfidenceFields);
  const blocking = r.findings.filter((f) => f.severity === "BLOCKER");
  const needsSupplier = !chosen && !r.supplier;
  const isInvoice = r.documentKind === "TAX_INVOICE" || r.documentKind === "SIMPLIFIED_INVOICE";
  const lines = linesOf(item.data);
  /* إجماليٌّ صحيح وتحته صنفٌ خطأ ليس «قُرئ كل شيء بثقة» */
  const weakLines = isInvoice && lines.some((l) => lineDoubt(l) !== null);
  const decisions = low.size + blocking.length + (needsSupplier ? 1 : 0) + (weakLines ? 1 : 0);
  const otherWeak = [...low].filter((k) => LOW_OTHER[k]).map((k) => LOW_OTHER[k]);
  /*
    ضعفُ الحقول يُرى في الحقول نفسها — فلا يُكرَّر بنصّه في القائمة. أمّا ما **يمنع**
    فيُقال ولو كان رمزُه رمزَ الضعف: «لم يُقرأ تاريخ المستند» كان يُخفى فيبقى الزرُّ
    مقفلاً بلا سببٍ مكتوب (كشف أوراق الزيتون، ٣ أكتوبر ٢٠٢٦).
  */
  const findings = r.findings.filter((f) => f.code !== ISSUE.LOW_CONFIDENCE_FIELD || f.severity === "BLOCKER");
  const isStatement = r.documentKind === "STATEMENT";
  /* أقرّ صاحبُ العمل بمانعٍ يُتجاوز (رقم المشتري) — وما زال وحدَه ما يمنع */
  const acked = !r.canArchive && Boolean(r.canArchiveWithAck) && item.edited.ackBlockers === "1";
  /* على الجوّال الورقةُ فوق الحقول ومفتوحةٌ للصورة: المقارنةُ تبدأ من الورقة، لا من زرٍّ في آخر البطاقة */
  const [showPaper, setShowPaper] = useState(item.mimeType.startsWith("image/"));
  const fid = (k: string) => `${item.id}-${k}`;
  /* بندٌ كُتب تصحيحُه ولم يُحفظ يضيع لو أُرشفت البطاقةُ الآن */
  const [lineOpen, setLineOpen] = useState(false);
  const archivable = (r.canArchive || acked) && !item.archiving && !item.reviewing && !lineOpen;
  /* ما يمنع بعينه في الذيل الملتصق — كان يقول «مذكور في ملاحظات الفحص» وهي تحت شاشتين */
  const firstBlocker = blocking[0]?.message ?? null;
  /* الحقولُ الضعيفة أزرارٌ تنقل التركيزَ إليها: «راجع» بلا طريقٍ إلى ما يُراجَع تمريرٌ وبحث */
  const weakTargets = [
    ...(needsSupplier || low.has(LOW.supplier) ? [{ label: "المورّد", id: fid("supplier") }] : []),
    ...(low.has(LOW.number) && !isStatement ? [{ label: "رقم الفاتورة", id: fid("number") }] : []),
    ...(low.has(LOW.date) ? [{ label: "التاريخ", id: fid("date") }] : []),
    ...(low.has(LOW.amounts) && canSeeAmounts ? [{ label: "المبالغ", id: fid("total") }] : []),
    ...(weakLines ? [{ label: "الأصناف", id: fid("lines") }] : []),
  ];
  const focusField = (id: string) => {
    const el = document.getElementById(id) ?? document.querySelector<HTMLElement>(`[id^="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
  };

  return (
    /* `overflow-clip` لا `hidden`: `hidden` يجعل البطاقةَ وعاءَ تمريرٍ فلا يلتصق ذيلُها بأسفل الشاشة */
    /* ⌘↵ / Ctrl+↵ من أيّ حقلٍ في البطاقة يؤكّدها — الزرُّ نفسُه بحراسته، فلا يؤرشف ما يمنعه مانع */
    <article
      className="overflow-clip rounded-2xl border border-accent-line bg-raised shadow-lifted animate-rise"
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
        e.preventDefault();
        if (archivable) onArchive();
      }}
    >
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line-soft px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          {/* نوعُ الورقة يصحّحه من يرفعها: سندُ التسليم (أمرُ التوريد) يُحفظ ولا يُقيَّد فاتورة */}
          {/* «غير محدّد» يُسأل عنه لا يُترك: ورقةٌ لم يعرفها النموذجُ تُسمّى بيد صاحبها وإلّا لم تُسجَّل فاتورتُها */}
          {(RECLASSIFIABLE.has(r.documentKind) || r.documentKind === "UNKNOWN") && !item.archiving ? (
            <select
              aria-label="نوع المستند"
              value={r.documentKind}
              onChange={(e) => onEdit("documentKind", e.target.value)}
              className={`min-h-11 shrink-0 rounded-full border px-2 text-[11px] font-bold sm:min-h-7 ${
                r.documentKind === "UNKNOWN" ? "border-warn bg-warn-bg text-warn" : "border-line bg-sunken text-ink-soft"
              }`}
            >
              {r.documentKind === "UNKNOWN" && <option value="UNKNOWN" disabled>اختر نوع المستند…</option>}
              {[...RECLASSIFIABLE].map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          ) : (
            <span className="inline-flex shrink-0 items-center rounded-full border border-line bg-sunken px-2 py-0.5 text-[11px] font-bold text-ink-soft">
              {KIND_LABEL[r.documentKind] ?? r.documentKind}
            </span>
          )}
          <bdi dir="auto" className="min-w-0 font-mono text-xs text-ink-soft [overflow-wrap:anywhere]">{item.fileName}</bdi>
        </div>
        <span className="flex items-center gap-2">
          <Steps at={["done", item.archiving ? "done" : "current", item.archiving ? "current" : "todo"]} />
          {!item.archiving && (
            <button type="button" onClick={onRemove} aria-label="أزله دون أرشفة" className="-me-1 grid h-11 w-11 place-items-center sm:h-9 sm:w-9 rounded-lg text-muted hover:bg-hover hover:text-ink">
              <X className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
          )}
        </span>
      </header>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-5 p-4 sm:p-5">
          {/*
            الورقةُ على الجوّال فوق الحقول — المراجعةُ مقارنةٌ تبدأ بالورقة. كانت خلف زرٍّ في
            آخر البطاقة، فيُصحَّح الرقمُ من الذاكرة. ارتفاعُها محدود كي تبقى الحقولُ قريبة.
          */}
          <div className="lg:hidden">
            {showPaper ? (
              <div className="rounded-xl border border-line bg-sunken p-2">
                {item.mimeType.startsWith("image/") ? (
                  <div className="max-h-[55vh] overflow-auto">
                    <Paper url={item.previewUrl} mime={item.mimeType} name={item.fileName} />
                  </div>
                ) : (
                  <a href={item.previewUrl} target="_blank" rel="noreferrer" className={buttonClass("secondary", "sm")}>
                    <T s="{0}افتح الملف" a={[<ExternalLink key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></a>
                )}
              </div>
            ) : null}
            <button type="button" onClick={() => setShowPaper((v) => !v)} className={`${buttonClass("quiet", "sm")} mt-1`} aria-expanded={showPaper}>
              <FileText className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              {showPaper ? "أخفِ الورقة" : "اعرض الورقة للمقارنة"}
            </button>
          </div>

          {/* فاتورةٌ قُيِّدت من كشف المورّد ولم يصل ملفُّها — وهذا ملفُّها: يُربط بقيدها ولا يُكرّره */}
          {r.completesStatementInvoice && (
            <p className="flex items-start gap-2 rounded-xl border border-info/25 bg-info-bg px-3.5 py-2.5 text-xs leading-relaxed text-info">
              <Link2 className="mt-px h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              <span>
                <span className="font-bold">هذا ملف فاتورة {r.completesStatementInvoice} المسجّلة من كشف المورّد بلا ملف.</span>{" "}
                حين تؤكده يُربط بقيدها ويُرفع إلى الدرايف، ولا تُسجَّل فاتورة ثانية. ويبقى ما سُدّد عليها كما هو.
              </span>
            </p>
          )}
          {/* ── الحكمُ في سطر ── */}
          {decisions === 0 ? (
            <p className="flex items-start gap-2 rounded-xl border border-ok/25 bg-ok-bg px-3.5 py-2.5 text-xs font-bold text-ok">
              <T s="{0}قُرئ كل شيء بثقة. قارن بالورقة إن شئت، ثم أكّد." a={[<CircleCheck key="0" className="mt-px h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />]} /></p>
          ) : (
            <p className="flex items-start gap-2 rounded-xl border border-warn/25 bg-warn-bg px-3.5 py-2.5 text-xs font-bold text-warn">
              <TriangleAlert className="mt-px h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              <span>
                <T s="{0} {1} إلى مراجعتك قبل الأرشفة، وعليها علامة «راجعه».{2}" a={[countNoun(decisions, FIELD), decisions <= 2 ? (decisions === 1 ? "يحتاج" : "يحتاجان") : "تحتاج", otherWeak.length > 0 && <span key="2" className="block font-normal text-ink-soft"><T s="وقُرئ بثقة ضعيفة: {0}." a={[otherWeak.join(" · ")]} /></span>]} />
                {weakTargets.length > 0 && (
                  <span className="mt-2 flex flex-wrap gap-1.5">
                    {weakTargets.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => focusField(w.id)}
                        className="inline-flex min-h-11 items-center rounded-full border border-warn/40 bg-raised px-3 text-[11px] font-bold text-warn hover:bg-hover sm:min-h-8"
                      >
                        {w.label} ←
                      </button>
                    ))}
                  </span>
                )}
              </span>
            </p>
          )}

          <div>
            <SupplierPicker
              id={fid("supplier")}
              canCreate={canCreateSupplier}
              detected={r.supplier}
              candidates={r.supplierCandidates}
              suppliers={suppliers}
              chosen={chosen}
              weak={low.has(LOW.supplier)}
              onChoose={onChoose}
              onCreated={onCreated}
            />
          </div>

          <Group title="المستند">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {/* الكشفُ لا رقمَ فاتورةٍ له — هويّتُه مورّدُه وآخرُ أيّامه */}
              {!isStatement && <Field id={fid("number")} label="رقم الفاتورة" value={item.edited.invoiceNumber} weak={low.has(LOW.number)} onChange={(v) => onEdit("invoiceNumber", v)} />}
              <Field id={fid("date")} label={isStatement ? "آخر يوم في الكشف" : "التاريخ"} type="date" value={item.edited.invoiceDate} weak={low.has(LOW.date)} onChange={(v) => onEdit("invoiceDate", v)} />
              <div className="col-span-2 min-w-0 sm:col-span-1">
                <p className="flex items-center justify-between gap-2 text-xs font-bold text-ink-soft">الشهر المحاسبي <span className="text-[10px] font-normal text-muted">يحسبه النظام</span></p>
                <p className="nums mt-1.5 flex min-h-11 items-center rounded-lg bg-sunken px-3 text-sm sm:min-h-10">
                  {r.periodMonth ?? <span className="font-sans text-muted">يُحدَّد من التاريخ</span>}
                </p>
              </div>
            </div>
          </Group>

          {canSeeAmounts && (
            <Group
              title="المبالغ"
              aside={low.has(LOW.amounts) ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-warn">
                  <T s="{0}قُرئت بثقة ضعيفة" a={[<TriangleAlert key="0" className="h-3 w-3" strokeWidth={2.25} aria-hidden />]} /></span>
              ) : undefined}
            >
              {isStatement ? (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                  {/* الكشفُ يُقيَّد ولو لم يُقرأ رصيدُه — أسطرُه تُقرأ منه بعد الأرشفة */}
                  <Field id={fid("total")} label="الرصيد الختامي (اختياري)" inputMode="decimal" value={item.edited.total} weak={low.has(LOW.amounts)} onChange={(v) => onEdit("total", v)} />
                </div>
              ) : (
              <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {/*
                  الخصمُ قبل الضريبة حقلٌ دائم: يُكتب إن غاب عن القراءة، ويُصحَّح إن أخطأته.
                  والخادمُ يحسب الوعاءَ بعده (`apply-edits.ts`) — لا الشاشة.
                */}
                <Field id={fid("discount")} label="الخصم (إن وُجد)" inputMode="decimal" value={item.edited.discount ?? ""} weak={false} onChange={(v) => onEdit("discount", v)} />
                <div className="min-w-0">
                  <p className="flex items-center justify-between gap-2 text-xs font-bold text-ink-soft">{r.preVatDiscount ? "بعد الخصم، قبل الضريبة" : "قبل الضريبة"} <span className="text-[10px] font-normal text-muted">يحسبه النظام</span></p>
                  <p className="mt-1.5 flex min-h-11 items-center rounded-lg bg-sunken px-3 text-sm sm:min-h-10">
                    {r.subtotalMinor !== undefined ? <Money minor={r.subtotalMinor} /> : <span className="text-muted">غير معروف</span>}
                  </p>
                </div>
                <Field id={fid("vat")} label="الضريبة" inputMode="decimal" value={item.edited.vat} weak={low.has(LOW.amounts)} onChange={(v) => onEdit("vat", v)} />
                <Field id={fid("total")} label="الإجمالي" inputMode="decimal" value={item.edited.total} weak={low.has(LOW.amounts)} onChange={(v) => onEdit("total", v)} />
              </div>
              {r.preVatDiscount && (
                <p className="mt-2 text-xs text-ink-soft">
                  المجموع قبل الخصم <Money minor={r.preVatDiscount.grossMinor} /> − الخصم <Money minor={r.preVatDiscount.discountMinor} /> = الخاضع للضريبة <Money minor={r.subtotalMinor ?? 0} />
                </p>
              )}
              </>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                يعيد النظام حساب المبالغ والحالة الضريبية عند التأكيد، فما تكتبه هنا يُفحص ولا يُعتمد كما هو.
              </p>
            </Group>
          )}

          {/* ── الأصناف: ما يدخل الجردَ ومقارنةَ الأسعار، يُقارَن بالورقة قبل أن يدخل ── */}
          {isInvoice && (
            <Group title={reviewLinesTitle(lines)}>
              <ReviewLines
                id={fid("lines")}
                lines={lines}
                head={{ subtotalMinor: r.subtotalMinor, totalMinor: r.totalMinor, discountMinor: r.preVatDiscount?.discountMinor }}
                showAmounts={canSeeAmounts}
                disabled={Boolean(item.archiving)}
                onChange={onLines}
                onEditing={setLineOpen}
              />
            </Group>
          )}

          {/*
            ── هل سُدّدت من مالك؟ ──
            التحويلاتُ لحسابك مصروف، فما سدّدتَه منها نقداً لهذه الفاتورة يُخصم منها كي لا يُحسب
            مرّتين. وما دفعتَه من مالك الخاصّ لا يُخصم. ولا يُفترض شيء: الأصلُ «لم تُسدَّد».
          */}
          {canSeeAmounts && !isStatement && !PAYMENT_DOC_KINDS.has(r.documentKind) && (
            <Group title="السداد">
              <div role="radiogroup" aria-label="من أين سُدّدت" className="flex flex-wrap gap-1.5">
                {PAID_BY_OWNER_CHOICES.map(([value, label]) => {
                  const on = (item.edited.paidByOwner ?? "") === value;
                  return (
                    <button
                      key={value || "none"}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => onEdit("paidByOwner", value)}
                      className={`min-h-11 rounded-full border px-3 text-xs sm:min-h-9 ${on ? "border-accent bg-accent-soft font-bold" : "border-line"}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                {item.edited.paidByOwner === "TRANSFERS"
                  ? "تُسجَّل مسدّدة من حسابك، ويُخصم مبلغها من تحويلات المقهى إليك في «كم ربحت؟» فلا يُحسب مرتين."
                  : item.edited.paidByOwner === "PERSONAL"
                    ? "تُسجَّل مسدّدة من حسابك، ولا يُخصم شيء من التحويلات: دفعتها من مالك الخاص."
                    : "تبقى مستحقة للمورّد، وتُخصم منها حوالات المقهى له إن وُجدت."}
              </p>
            </Group>
          )}

          {/*
            السعرُ مقابل آخر توريد — للمورّد الذي طابقه الخادمُ وحده: من اختار غيرَه
            بيده لا تُعرَض له مقارنةٌ بأسعار مورّدٍ آخر.
          */}
          {canSeeAmounts && !isStatement && r.supplier && (!chosen || chosen.id === r.supplier.id) && (
            <PriceMovesNote moves={readPriceMoves(item.data.priceMoves)} supplierName={r.supplier.nameAr} />
          )}

          <ExtractionEvidencePanel evidence={parseEvidence(item.data.evidence)} showAmounts={canSeeAmounts} />

          {findings.length > 0 && (
            <Group title="ملاحظات الفحص">
              <ul className="space-y-1.5">
                {findings.map((f, i) => {
                  const Icon = f.severity === "BLOCKER" ? CircleAlert : f.severity === "WARN" ? TriangleAlert : Info;
                  const cls = f.severity === "BLOCKER" ? "border-danger/25 bg-danger-bg text-danger" : f.severity === "WARN" ? "border-warn/25 bg-warn-bg text-warn" : "border-line bg-sunken text-ink-soft";
                  return (
                    <li key={i} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed ${cls}`}>
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                      <span className="min-w-0">
                        <b>{f.severity === "BLOCKER" ? "يمنع الأرشفة: " : f.severity === "WARN" ? "انتبه: " : "للعلم: "}</b>
                        <span className="text-ink-soft">{f.message}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Group>
          )}

          {r.proposedFileName && (
            <details className="group rounded-xl border border-line bg-sunken/40 px-3.5 py-2.5">
              <summary className="flex min-h-11 sm:min-h-9 cursor-pointer list-none items-center justify-between gap-2 text-xs font-bold text-ink-soft">
                <T s="اسم الملف ومكانه في الدرايف{0}" a={[<span key="0" className="text-[11px] font-normal text-muted group-open:hidden">اعرضه</span>]} /></summary>
              <label htmlFor={fid("file")} className="mt-2 block text-[11px] text-muted">الاسم الجديد</label>
              <input
                id={fid("file")}
                value={item.edited.fileName}
                onChange={(e) => onEdit("fileName", e.target.value)}
                dir="ltr"
                className="mt-1 min-h-11 w-full rounded-lg border border-line-input bg-raised px-3 font-mono text-xs sm:min-h-9"
              />
              <p className="mt-2 text-[11px] text-muted">المجلد</p>
              <p className="mt-0.5 break-all font-mono text-[11px]" dir="ltr">{r.proposedFolderPath}</p>
            </details>
          )}

        </div>

        <aside className="hidden border-s border-line-soft bg-sunken/60 p-3 lg:block" aria-label="الورقة">
          <p className="mb-2 px-1 text-[11px] font-bold text-muted">الورقة للمقارنة</p>
          <div className="sticky top-24">
            <Paper url={item.previewUrl} mime={item.mimeType} name={item.fileName} />
          </div>
        </aside>
      </div>

      {/*
        على الجوّال الذيلُ يلتصق فوق شريط التنقّل ما دامت البطاقةُ على الشاشة: من قرأ
        «قُرئ كلُّ شيءٍ بثقة» يؤكّد من حيث هو، ومعه الإجماليّ — كان يمرّر شاشتين إلى الزرّ.
      */}
      <footer className="sticky bottom-(--above-tabbar) z-10 border-t border-line-soft bg-raised px-4 py-3 shadow-raised sm:px-5 lg:py-3.5">
        {item.archiving && (
          <div className="mb-3">
            <Elapsed startedAt={item.startedAt} slowAfter={30} text="يرفع إلى الدرايف ويسجّل…" slowText="يرفع الآن، والخادم بطيء، فامنحه لحظة" />
          </div>
        )}
        {item.archiveError && (
          <div role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-bg px-3.5 py-2.5 text-xs leading-relaxed text-danger">
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            <div>
              <p className="font-bold">
                <T s="فشلت الأرشفة{0}" a={[item.finishedInMs !== undefined && <Fragment key="0"> <T s=" بعد {0} ثانية" a={[<span key="0" className="nums">{(item.finishedInMs / 1000).toFixed(1)}</span>]} /></Fragment>]} /></p>
              <p className="mt-0.5 text-ink-soft">{item.archiveError}</p>
            </div>
          </div>
        )}
        {canSeeAmounts && !isStatement && (
          <p className="mb-2 flex items-baseline justify-between gap-3 text-xs text-muted lg:hidden">
            <span>الإجمالي كما سيُسجَّل</span>
            {item.edited.total.trim()
              ? <bdi dir="ltr" className="nums text-[15px] font-bold text-ink">{item.edited.total}</bdi>
              : <span className="font-bold text-warn">غير معروف</span>}
          </p>
        )}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* الطمأنةُ المعتادة لا تزاحم الزرَّ الملتصق على الجوّال — وما يمنع أو يتعثّر يُقال دائماً */}
          {!r.canArchive && r.canArchiveWithAck && !item.reviewing && (
            <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-warn/30 bg-warn-bg px-3 py-2 text-xs leading-relaxed text-ink sm:max-w-md">
              <input
                type="checkbox"
                checked={acked}
                onChange={(e) => onEdit("ackBlockers", e.target.checked ? "1" : "")}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span>الفاتورة لنا رغم اختلاف رقم المشتري، فاعتمدها. <span className="text-ink-soft">تُسجَّل ولا تُخصم ضريبتها في الإقرار، ويُحفظ إقرارك في سجل التدقيق.</span></span>
            </label>
          )}
          <p className={`text-xs text-muted ${!item.reviewing && !item.reviewError && !lineOpen && (r.canArchive || acked) ? "hidden sm:block" : ""}`}>
            {item.reviewing
              ? "يعيد الفحص بتصحيحاتك…"
              : item.reviewError
                ? `تعذّرت إعادة الفحص: ${item.reviewError}`
                : (r.canArchive || acked) && lineOpen
                  ? "احفظ البند المفتوح في «الأصناف» أو ألغِ تعديله، ثم أكّد."
                  : r.canArchive || acked
                  ? "لا يُحفظ شيء قبل تأكيدك، ثم يُرفع الملف الأصلي إلى مجلده ويُسجَّل."
                  : r.canArchiveWithAck
                    ? "يمنعها اختلاف رقم المشتري. صحّحه إن كانت القراءة خاطئة، أو أقرّ بأن الفاتورة لك."
                    : firstBlocker
                      ? <><b className="text-danger">يمنعها: </b>{firstBlocker}{blocking.length > 1 ? <T s=" (و{0} غيره في «ملاحظات الفحص»)" a={[<span key="0" className="nums">{blocking.length - 1}</span>]} /> : null}</>
                      : "لا تتم الأرشفة قبل معالجة ما يمنعها، وهو مذكور في «ملاحظات الفحص»."}
          </p>
          <button
            type="button"
            onClick={onArchive}
            disabled={!archivable}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            className={`${buttonClass("primary", "md")} w-full sm:w-auto`}
          >
            {item.archiving ? "يؤرشف…" : item.archiveError ? (
              <><T s="{0}أعد المحاولة" a={[<RotateCw key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></>
            ) : (
              <><T s="{0}أكّد وأرشف" a={[<Check key="0" className="h-4 w-4" strokeWidth={2.25} aria-hidden />]} /><kbd aria-hidden className="hidden rounded border border-current/30 px-1 text-[10px] font-bold leading-4 opacity-70 lg:inline">⌘↵</kbd></>
            )}
          </button>
        </div>
      </footer>
    </article>
  );
}
