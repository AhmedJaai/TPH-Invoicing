/**
 * صفحةُ الدرايف بلا قاعدة — جوابُ «هل كلُّ ما في الدرايف عندنا؟ وما الذي ينتظر؟»
 * من وقائعٍ جُمعت، ومعاينةُ التسمية بالحكم الواحد (`canonicalName`).
 *
 * نقيّةٌ عمداً: الصفحةُ ومسارُ `/api/drive-rename` يبنيان منها الشيءَ نفسَه، والاختبارُ
 * يمسك كلَّ حالٍ بجوابها وفعلها.
 */
import { canonicalName, type NamedDocument } from "./canonical-name";
import type { DriveState } from "./drive-state";
import { timeAgo } from "./arabic";

/* ─────────────────────────── أثرُ التدقيق ─────────────────────────── */

/** الحركاتُ وعلامةُ المدّ — «سُجّلت» و«سجّلت» مفتاحٌ واحد. */
const HARAKAT = /[ً-ْٰـ]/g;
const bare = (s: string) => s.replace(HARAKAT, "");

/**
 * حقلٌ من أثر التدقيق (`jsonb`) بمفتاحه العربيّ — بلا اعتبارٍ للتشكيل.
 *
 * كانت صفحةُ الدرايف تقرأ «سجّلت» والكاتبُ يكتب «سُجّلت»، وتقرأ «الملفات» والكاتبُ
 * «الملفّات» — فقال الخطُّ الزمنيّ «وصل من الدرايف لا مستندات» عن مزامنةٍ سجّلت اثنين،
 * ولم يُظهر اسماً واحداً لما سُمّي. حرفٌ واحد صامت كذب في كلّ سطر.
 */
export function auditField(after: unknown, key: string): unknown {
  if (typeof after !== "object" || after === null || Array.isArray(after)) return undefined;
  if (Object.hasOwn(after, key)) return Reflect.get(after, key);
  const want = bare(key);
  for (const k of Object.keys(after)) if (bare(k) === want) return Reflect.get(after, k);
  return undefined;
}

/* ─────────────────────────── معاينةُ التسمية ─────────────────────────── */

export type NamedForPreview = NamedDocument & { documentId: string; pending: boolean };

export interface RenameProposal {
  fileId: string;
  documentId: string;
  current: string;
  proposed: string;
  reason: string;
  /** ينتظر المراجعة: اسمُه من قراءةٍ لم تُحسَم — يُسمّى آلياً حين يُعتمَد. */
  pending: boolean;
}

export interface RenameBlocked {
  documentId: string;
  current: string;
  reason: string;
  /** عرضُ سعرٍ أو عقد: لا صيغةَ له عمداً، ولا شيء مطلوب. */
  byDesign: boolean;
  /** يُحسم بـ«الرقم المسجّل صحيح» — `null`: نقصٌ يُكمَل لا اختيار. */
  settleKey: string | null;
}

export interface RenamePreview {
  summary: { archived: number; onStandard: number; toRename: number; cannot: number };
  proposals: RenameProposal[];
  cannot: RenameBlocked[];
}

const NAMED_KINDS = new Set(["TAX_INVOICE", "SIMPLIFIED_INVOICE", "STATEMENT"]);

/** المعتمدُ أوّلاً (يُسمّى في الدورة القادمة)، ثمّ ما ينتظر اعتماده. */
export function renamePreview(docs: readonly NamedForPreview[], settled: ReadonlySet<string> = new Set()): RenamePreview {
  const proposals: RenameProposal[] = [];
  const cannot: RenameBlocked[] = [];
  let off = 0;
  for (const d of docs) {
    const v = canonicalName(d);
    if (v.status === "OK" || (v.status === "CANNOT" && v.settleKey !== undefined && settled.has(v.settleKey))) continue;
    off++;
    if (v.status === "RENAME") {
      proposals.push({ fileId: d.driveFileId, documentId: d.documentId, current: d.fileName, proposed: v.proposed, reason: v.reason, pending: d.pending });
    } else {
      cannot.push({ documentId: d.documentId, current: d.fileName, reason: v.reason, byDesign: !NAMED_KINDS.has(d.kind), settleKey: v.settleKey ?? null });
    }
  }
  proposals.sort((a, b) => Number(a.pending) - Number(b.pending));
  /* الناقصُ الذي يُكمَل قبل ما لا صيغةَ له عمداً */
  cannot.sort((a, b) => Number(a.byDesign) - Number(b.byDesign));
  return {
    summary: { archived: docs.length, onStandard: docs.length - off, toRename: proposals.length, cannot: cannot.length },
    proposals,
    cannot,
  };
}

/* ─────────────────────────── الجوابُ أعلى الصفحة ─────────────────────────── */

export type AnswerTone = "ok" | "warn" | "danger" | "info";
export type AnswerAction = "sync" | "reconnect" | "none";

export interface DriveAnswer {
  tone: AnswerTone;
  headline: string;
  detail: string;
  action: AnswerAction;
  /** نصُّ الزرّ — والزرُّ أساسيٌّ إلّا في الحال السليمة. */
  actionLabel: string;
  primary: boolean;
}

export interface DriveAnswerFacts {
  state: DriveState;
  checkedAt: Date | null;
  failure: { at: Date; reason: string } | null;
  /** آخرُ تشغيلٍ مجدول — `null`: لم يجرِ قطّ. */
  scheduled: { at: Date; ok: boolean; result: string } | null;
  writesAllowed: boolean;
}

/** نصُّ تعثّرٍ يُصلحه ربطٌ جديد لا إعادةُ محاولة. */
export function isAuthFailure(reason: string): boolean {
  return /invalid_grant|unauthori[sz]ed|\b401\b|token|تفويض|صلاحي|أعد الربط|أعد ربط|سجّل الخروج|ادخل من جديد/i.test(reason);
}

/** «قبل ٥ دقائق» — و«الآن» تُقال «قبل لحظات» لتستقيم بعد «آخر فحص». */
const ago = (d: Date, now: Date) => {
  const t = timeAgo(d, now);
  return t === "الآن" ? "قبل لحظات" : t;
};

/** الرياض بلا توقيتٍ صيفيّ: +٣ ساعات ثابتة. */
const riyadhHour = (d: Date) => (d.getUTCHours() + 3) % 24;

/**
 * كم يُحتمل أن يمضي بين فحصين قبل أن يُقال «تأخّر» — المجدولُ كلَّ ساعة من ٠٧:٤١
 * حتى ٠٠:٤١، فليلاً تمضي سبعُ ساعاتٍ بلا فحصٍ ولا عطب.
 */
export function staleAfterMs(now: Date): number {
  const h = riyadhHour(now);
  const night = h >= 1 && h < 9;
  return (night ? 8 : 2.5) * 3600 * 1000;
}

const SCOPE = "مجلدات آخر شهرين، ويُفحص كل ساعة من السابعة صباحاً حتى منتصف الليل";

export function driveAnswer(f: DriveAnswerFacts, now: Date = new Date()): DriveAnswer {
  switch (f.state) {
    case "preview":
      return {
        tone: "info",
        headline: "نسخة تجربة: الدرايف غير مربوط هنا عن قصد",
        detail: "هذه النسخة لا تستخدم صلاحية الدرايف الخاصة بالمالك حتى لا تكتب في الأرشيف الحقيقي. الأرقام والأسماء أدناه من البيانات المنسوخة.",
        action: "none",
        actionLabel: "زامن الآن",
        primary: false,
      };
    case "disconnected":
      return {
        tone: "danger",
        headline: "الدرايف غير مربوط، فلا يصل منه شيء",
        detail: "لا توجد صلاحية درايف محفوظة في حسابك. اربطه بحساب جوجل ووافق على صلاحية الدرايف، وتبدأ المزامنة وحدها بعدها.",
        action: "reconnect",
        actionLabel: "اربط الدرايف",
        primary: true,
      };
    case "failing": {
      const reason = f.failure?.reason ?? "تعذّر فحص الدرايف.";
      const auth = isAuthFailure(reason);
      return {
        tone: "danger",
        headline: `توقفت المزامنة ${f.failure ? ago(f.failure.at, now) : ""}`.trim(),
        detail: auth
          ? `${reason} يُصلحه ربطٌ جديد بحساب جوجل، ولا يضيع شيء: ما وصل في أثناء التوقف يُسجَّل في أول فحص بعده.`
          : `${reason} ما وصل في أثناء التوقف يُسجَّل في أول فحص ينجح.`,
        action: auth ? "reconnect" : "sync",
        actionLabel: auth ? "أعد ربط الدرايف" : "أعد المحاولة",
        primary: true,
      };
    }
    case "unchecked":
      return {
        tone: "warn",
        headline: "لم يُفحص الدرايف بعد",
        detail: "لا نعرف بعدُ إن كان في الدرايف ما ليس عندنا. افحصه الآن، أو انتظر الفحص المجدول القادم.",
        action: "sync",
        actionLabel: "افحص الدرايف الآن",
        primary: true,
      };
    case "ok": {
      const checked = f.checkedAt ?? now;
      const age = now.getTime() - checked.getTime();
      const scheduledFailed = f.scheduled && !f.scheduled.ok && f.scheduled.at > checked ? f.scheduled : null;
      const renames = f.writesAllowed ? "" : " وإعادة التسمية لا تجري إلا من نسخة الإنتاج.";
      if (scheduledFailed || age > staleAfterMs(now)) {
        return {
          tone: "warn",
          headline: `آخر فحص للدرايف ${ago(checked, now)}`,
          detail: scheduledFailed
            ? `تعثّر آخر تشغيل مجدول ${ago(scheduledFailed.at, now)}: ${scheduledFailed.result} افحصه الآن لتعرف إن وصل جديد.`
            : `لم يُفحص منذ ذلك الحين، وما وُضع في الدرايف بعده لم يُسجَّل بعد. افحصه الآن.${renames}`,
          action: "sync",
          actionLabel: "افحص الدرايف الآن",
          primary: true,
        };
      }
      return {
        tone: "ok",
        headline: "كل ما في الدرايف عندنا",
        detail: `حتى آخر فحص ${ago(checked, now)}: ${SCOPE}.${renames}`,
        action: "sync",
        actionLabel: "زامن الآن",
        primary: false,
      };
    }
  }
}
