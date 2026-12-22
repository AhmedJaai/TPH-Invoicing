/**
 * عميلُ الدرايف — ما يحتاجه هذا النظامُ منه، ولا شيء غيره.
 *
 * كانت مكتبةُ جوجل كلُّها (`googleapis`) تُحمَّل لأجل سبعة نداءات: ٢٠٧ ميجابايت على القرص، و١٢ في
 * كلّ دالّةٍ على الخادم، وربعُ ثانيةٍ في كلّ إقلاع. وكانت تحمل معها ما لا يجوز هنا: `files.delete`
 * ونقلَ الملفّ بين المجلّدات. فهنا **لا حذفَ ولا نقل ولا نداءً عامّاً يُمرَّر إليه عنوان** — أوّلُ قيود
 * المشروع محفوظٌ بأنّ الفعل غيرُ موجود، لا بأنّ أحداً لا يستدعيه (`google-drive.test.ts`).
 *
 * والسلوكُ كما كان: القراءةُ تُعاد عند العطب العابر، والكتابةُ لا تُعاد أبداً (رفعٌ أُعيد = ملفّان).
 */
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CONSENT_URL = "https://accounts.google.com/o/oauth2/v2/auth";

/** ما يعود عن ملفّ — الحقولُ التي نطلبها وحدها. */
export interface DriveResource {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  createdTime?: string;
  parents?: string[];
  md5Checksum?: string;
  sha256Checksum?: string;
  lastModifyingUser?: { displayName?: string };
  trashed?: boolean;
  webViewLink?: string;
}

export interface DriveListPage { files?: DriveResource[]; nextPageToken?: string }

/** كلُّ ما يُفعل بالدرايف. ما ليس هنا لا يقع. */
export interface DriveClient {
  about: { get(params: { fields: string }): Promise<{ data: { user?: { emailAddress?: string } } }> };
  files: {
    list(params: { q: string; fields: string; pageSize?: number; orderBy?: string; pageToken?: string }): Promise<{ data: DriveListPage }>;
    get(params: { fileId: string; fields: string }): Promise<{ data: DriveResource }>;
    /** المحتوى كلُّه في الذاكرة، ويقف عند السقف ولو كذب الحجمُ المعلَن. */
    download(fileId: string, maxBytes: number): Promise<Buffer>;
    /** المحتوى تدفّقاً (للنسخة الاحتياطيّة). و`exportAs` لمستندات جوجل التي لا ملفَّ لها. */
    stream(fileId: string, exportAs?: string): Promise<Readable>;
    createFolder(input: { parentId: string; name: string; mimeType: string }): Promise<DriveResource>;
    upload(input: { folderId: string; fileName: string; mimeType: string; data: Buffer }): Promise<DriveResource>;
    /** الاسمُ وحده — لا مجلّدَ يتغيّر ولا محتوى. */
    rename(fileId: string, name: string): Promise<void>;
  };
}

/** خطأُ جوجل بشكله الذي تقرؤه `isDriveAuthError` و`isDriveNotFound`. */
export class GoogleApiError extends Error {
  readonly status: number;
  readonly code: number;
  readonly reason: string | null;
  readonly response: { status: number; data: { error?: string } };
  constructor(status: number, message: string, reason: string | null = null, tokenError?: string) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
    this.code = status;
    this.reason = reason;
    this.response = { status, data: tokenError ? { error: tokenError } : {} };
  }
}

export class ResponseTooLargeError extends Error {
  readonly bytes: number;
  constructor(bytes: number) {
    super(`الردّ أكبر من السقف (${bytes} بايت)`);
    this.name = "ResponseTooLargeError";
    this.bytes = bytes;
  }
}

/* ── الاعتماد ── */

export interface GoogleApp { clientId: string; clientSecret: string }

interface TokenAnswer { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string }

async function tokenRequest(app: GoogleApp, params: Record<string, string>): Promise<TokenAnswer> {
  const res = await send(TOKEN_URL, () => ({
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...params }).toString(),
    signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
  }), true);
  return await res.json() as TokenAnswer;
}

/** رابطُ الموافقة لأداة الطرفيّة (`drive:auth`). */
export function googleConsentUrl(app: GoogleApp, redirectUri: string, scopes: readonly string[]): string {
  return `${CONSENT_URL}?${new URLSearchParams({
    client_id: app.clientId, redirect_uri: redirectUri, response_type: "code",
    access_type: "offline", prompt: "consent", scope: scopes.join(" "),
  })}`;
}

export const exchangeGoogleCode = (app: GoogleApp, code: string, redirectUri: string): Promise<TokenAnswer> =>
  tokenRequest(app, { grant_type: "authorization_code", code, redirect_uri: redirectUri });

/** رمزُ الوصول يعيش ساعة: يُحفظ في ذاكرة الخادم ببصمة صاحبه، فلا يُطلب مع كلّ ملفّ. */
const issued = new Map<string, { token: Promise<string>; until: number }>();
const TOKEN_MARGIN_MS = 5 * 60_000;

export async function googleAccessToken(app: GoogleApp, refreshToken: string, opts: { fresh?: boolean } = {}): Promise<string> {
  const key = createHash("sha256").update(`${app.clientId}\n${refreshToken}`).digest("hex");
  const held = issued.get(key);
  if (held && !opts.fresh && held.until > Date.now()) return held.token;

  const entry = { until: Date.now() + JSON_TIMEOUT_MS, token: Promise.resolve("") };
  entry.token = tokenRequest(app, { grant_type: "refresh_token", refresh_token: refreshToken }).then((t) => {
    if (!t.access_token) throw new GoogleApiError(400, "invalid_grant", null, "invalid_grant");
    entry.until = Date.now() + (t.expires_in ?? 3600) * 1000 - TOKEN_MARGIN_MS;
    return t.access_token;
  });
  issued.set(key, entry);
  /* ما رُدّ لا يُحفظ — وإلّا بقي التفويضُ المُلغى مُلغىً بعد أن يتجدّد */
  entry.token.catch(() => { if (issued.get(key) === entry) issued.delete(key); });
  return entry.token;
}

/* ── النقل ── */

const JSON_TIMEOUT_MS = 25_000;
const MEDIA_TIMEOUT_MS = 55_000;
const STREAM_TIMEOUT_MS = 10 * 60_000;
const RETRY_DELAYS_MS = [100, 600, 1600];

const transient = (status: number, reason: string | null) =>
  status === 408 || status === 429 || status >= 500
  || (status === 403 && (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded"));

async function failure(res: Response): Promise<GoogleApiError> {
  const text = await res.text().catch(() => "");
  let body: { error?: string | { message?: string; errors?: { reason?: string }[] } } = {};
  try { body = JSON.parse(text) as typeof body; } catch { /* صفحةُ خطأٍ لا JSON */ }
  /* خادمُ الرموز يردّ `{error:"invalid_grant"}`، والدرايفُ يردّ `{error:{message,errors}}` */
  if (typeof body.error === "string") return new GoogleApiError(res.status, body.error, null, body.error);
  return new GoogleApiError(res.status, body.error?.message ?? `ردّ الدرايف ${res.status}`, body.error?.errors?.[0]?.reason ?? null);
}

/** `init` دالّةٌ لا قيمة: لكلّ محاولةٍ مهلتُها. و`safe` ما يجوز أن يُعاد — ما لا يكتب في الدرايف. */
async function send(url: string, init: () => RequestInit | Promise<RequestInit>, safe: boolean): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = !safe || attempt >= RETRY_DELAYS_MS.length;
    let error: unknown;
    try {
      const res = await fetch(url, await init());
      if (res.ok) return res;
      const e = await failure(res);
      if (last || !transient(e.status, e.reason)) throw e;
      error = e;
    } catch (e) {
      /* ردٌّ مفهوم أو مهلةٌ نفدت: لا يُعاد. وانقطاعُ الشبكة وحده يُعاد */
      if (last || (e instanceof GoogleApiError && e !== error) || (e as Error)?.name === "TimeoutError") throw e;
    }
    await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
  }
}

/** المحتوى قطعةً قطعة؛ ومن خرج قبل آخره أُلغي تنزيلُه. */
async function* chunksOf(res: Response): AsyncGenerator<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

const query = (params: Record<string, string | number | boolean | undefined>) =>
  Object.entries(params).flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${encodeURIComponent(String(v))}`])).join("&");

/** جسمُ الرفع: الوصفُ ثمّ المحتوى في طلبٍ واحد (`multipart/related`). */
export function multipartBody(meta: object, mimeType: string, data: Buffer, boundary: string): Buffer {
  return Buffer.concat([
    Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\ncontent-type: ${mimeType}\r\n\r\n`, "utf8"),
    data,
    Buffer.from(`\r\n--${boundary}--`, "utf8"),
  ]);
}

export function googleDrive(app: GoogleApp, refreshToken: string): DriveClient {
  /** نداءٌ برمز الوصول؛ والرمزُ المردود (٤٠١) يُجدَّد مرّةً ويُعاد — لم يقع شيءٌ في الدرايف بعد. */
  async function call(url: string, init: Omit<RequestInit, "signal"> = {}, timeoutMs = JSON_TIMEOUT_MS): Promise<Response> {
    const safe = (init.method ?? "GET") === "GET";
    const once = (fresh: boolean) => send(url, async () => ({
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${await googleAccessToken(app, refreshToken, { fresh })}` },
      signal: AbortSignal.timeout(timeoutMs),
    }), safe);
    try {
      return await once(false);
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 401) return once(true);
      throw e;
    }
  }
  const json = async <T>(url: string, init?: Omit<RequestInit, "signal">) => await (await call(url, init)).json() as T;
  const file = (fileId: string) => `${API}/files/${encodeURIComponent(fileId)}`;
  const jsonBody = (body: object) => ({ headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  return {
    about: { get: async ({ fields }) => ({ data: await json(`${API}/about?${query({ fields })}`) }) },
    files: {
      list: async (p) => ({
        data: await json<DriveListPage>(`${API}/files?${query({ ...p, supportsAllDrives: true, includeItemsFromAllDrives: true })}`),
      }),
      get: async ({ fileId, fields }) => ({ data: await json<DriveResource>(`${file(fileId)}?${query({ fields, supportsAllDrives: true })}`) }),
      async download(fileId, maxBytes) {
        const res = await call(`${file(fileId)}?${query({ alt: "media", supportsAllDrives: true })}`, {}, MEDIA_TIMEOUT_MS);
        const chunks: Uint8Array[] = [];
        let total = 0;
        for await (const chunk of chunksOf(res)) {
          total += chunk.byteLength;
          if (total > maxBytes) throw new ResponseTooLargeError(total); // الخروجُ من الحلقة يُلغي التنزيل
          chunks.push(chunk);
        }
        return Buffer.concat(chunks, total);
      },
      async stream(fileId, exportAs) {
        const url = exportAs
          ? `${file(fileId)}/export?${query({ mimeType: exportAs })}`
          : `${file(fileId)}?${query({ alt: "media", supportsAllDrives: true })}`;
        const res = await call(url, {}, STREAM_TIMEOUT_MS);
        return Readable.from(chunksOf(res));
      },
      createFolder: ({ parentId, name, mimeType }) =>
        json<DriveResource>(`${API}/files?${query({ fields: "id", supportsAllDrives: true })}`, { method: "POST", ...jsonBody({ name, mimeType, parents: [parentId] }) }),
      async upload({ folderId, fileName, mimeType, data }) {
        const boundary = randomUUID();
        const res = await call(`${UPLOAD}?${query({ fields: "id, name, webViewLink", supportsAllDrives: true, uploadType: "multipart" })}`, {
          method: "POST",
          headers: { "content-type": `multipart/related; boundary=${boundary}` },
          body: new Uint8Array(multipartBody({ name: fileName, parents: [folderId] }, mimeType, data, boundary)),
        }, MEDIA_TIMEOUT_MS);
        return await res.json() as DriveResource;
      },
      async rename(fileId, name) {
        await call(`${file(fileId)}?${query({ supportsAllDrives: true })}`, { method: "PATCH", ...jsonBody({ name }) });
      },
    },
  };
}
