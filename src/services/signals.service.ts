/**
 * عمَّ كانت الملاحظة؟ — المفتاحُ يحمل معرّفاتٍ (`foodics-purchase:inv-…`) لا أسماء، ودفترُ الاختيارات
 * يحتاج أن يقول «فاتورة ٤٥٢ — زيد» لا المعرّف. استعلامٌ واحد لكلّ الأنواع: المعرّفُ فريدٌ أينما كان.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { SignalSubject } from "@/lib/choices";
import { txHref } from "@/lib/inspector";
import { invoiceHref } from "@/lib/invoice-profile";
import { formatDay, todayInRiyadh } from "@/lib/riyadh-time";
import { silencedKeys, type SignalPrefix } from "@/lib/signal-decisions";

type Conn = Pick<typeof db, "execute">;

/** مفاتيحُ ما أُسكت أو أُجِّل من ملاحظات نوعٍ بعينه — والمؤجَّلُ الذي مضى يومُه خرج. */
export async function loadSilenced(prefix: SignalPrefix, conn: Conn = db): Promise<Set<string>> {
  const { rows } = await conn.execute<{ key: string; decision: string }>(sql`
    select key, decision from alert_resolutions where key like ${`${prefix}:%`}`);
  return silencedKeys(rows, todayInRiyadh());
}

type Kind = "invoice" | "purchase" | "till" | "product" | "tx" | "supplier" | "item" | "line" | "obligation" | "document" | "statement" | "foodics-supplier";

const HREF: Record<Kind, (id: string, ref: string | null) => string> = {
  invoice: (id) => invoiceHref(id),
  purchase: () => "/purchases/foodics",
  till: () => "/finance/position#cash",
  product: (id) => `/inventory/items/${id}`,
  tx: (id) => txHref(id),
  supplier: (_, slug) => `/suppliers/${slug ?? ""}`,
  item: (_, slug) => `/suppliers/${slug ?? ""}`,
  line: (_, invoiceId) => (invoiceId ? invoiceHref(invoiceId) : "/invoices"),
  obligation: () => "/settings/obligations",
  document: (id) => `/documents/file/${encodeURIComponent(id)}`,
  statement: (_, slug) => `/suppliers/${slug ?? ""}`,
  "foodics-supplier": () => "/purchases/foodics",
};

export async function loadSignalSubjects(ids: readonly string[], conn: Conn = db): Promise<Map<string, SignalSubject>> {
  if (ids.length === 0) return new Map();
  const list = sql`(select unnest(${sql.param([...new Set(ids)])}::text[]))`;
  const { rows } = await conn.execute<{ kind: Kind; id: string; name: string | null; day: string | null; amount: string | null; ref: string | null }>(sql`
    select 'invoice' as kind, i.id::text as id, s.name_ar || ' · ' || coalesce(nullif(i.invoice_number, ''), 'بلا رقم') as name,
           to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, i.total_minor::text as amount, null as ref
      from invoices i join suppliers s on s.id = i.supplier_id where i.id::text in ${list}
    union all
    select 'purchase', p.id::text, coalesce(f.name, 'مورّد غير مسمى') || coalesce(' · ' || nullif(p.invoice_number, ''), ''), p.business_date::text, p.total_minor::text, null
      from foodics_purchases p left join foodics_suppliers f on f.id = p.foodics_supplier_id where p.id::text in ${list}
    union all
    select 'till', t.id::text, 'صندوق', t.business_date::text, abs(t.variance_minor)::text, null from foodics_tills t where t.id::text in ${list}
    union all
    select 'product', p.id::text, p.name_ar, null, null, null from products p where p.id::text in ${list}
    union all
    select 'tx', b.id::text, coalesce(nullif(b.beneficiary_raw, ''), 'حوالة'), to_char(b.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), b.amount_minor::text, null
      from bank_transactions b where b.id::text in ${list}
    union all
    select 'supplier', s.id::text, s.name_ar, null, null, s.slug from suppliers s where s.id::text in ${list} or s.slug in ${list}
    union all
    select 'item', sp.id::text, sp.display_name || ' · ' || s.name_ar, null, null, s.slug
      from supplier_products sp join suppliers s on s.id = sp.supplier_id where sp.id::text in ${list}
    union all
    select 'line', l.id::text, l.description, to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), l.line_total_minor::text, i.id::text
      from invoice_lines l join invoices i on i.id = l.invoice_id where l.id::text in ${list}
    union all
    select 'obligation', o.id::text, o.title, o.expires_on::text, null, null from obligations o where o.id::text in ${list}
    union all
    select 'document', d.id::text, d.file_name, null, null, d.drive_file_id from documents d where d.id::text in ${list} or d.drive_file_id in ${list}
    union all
    select 'statement', st.id::text, 'كشف ' || s.name_ar, to_char(st.period_end at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), null, s.slug
      from statements st join suppliers s on s.id = st.supplier_id where st.id::text in ${list}
    union all
    select 'foodics-supplier', f.id::text, f.name, null, null, null from foodics_suppliers f where f.id::text in ${list}
  `);
  const out = new Map<string, SignalSubject>();
  for (const r of rows) {
    const subject = {
      name: r.day ? `${r.name ?? ""} — ${formatDay(r.day)}` : r.name ?? "",
      amountMinor: r.amount === null ? null : Number(r.amount),
      href: HREF[r.kind](r.id, r.ref),
    };
    out.set(r.id, subject);
    /* ملاحظاتُ الكشف تعرف المورّدَ باسمه في الرابط، واسمُ الملفّ بمعرّفه في الدرايف */
    if (r.ref && (r.kind === "supplier" || r.kind === "document")) out.set(r.ref, subject);
  }
  return out;
}
