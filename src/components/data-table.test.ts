import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { DataTable, type Column } from "./ui";

interface Row { id: number; before: number; after: number }
const rows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, before: 100 + i, after: 200 + i }));
const columns: Column<Row>[] = [
  { key: "name", header: "الصنف", primary: true, cell: (r) => `صنف ${r.id}` },
  { key: "before", header: "قبل", numeric: true, cell: (r) => r.before },
  { key: "after", header: "بعد", numeric: true, headline: true, cell: (r) => r.after },
];
const html = (el: ReactElement) => renderToStaticMarkup(el);
const table = (n: number, cols = columns) => html(createElement(DataTable<Row>, { rows: rows(n), columns: cols, keyOf: (r: Row) => String(r.id) }));
const cards = (s: string) => s.slice(s.indexOf("<li"));

describe("بطاقاتُ الجدول على الجوّال", () => {
  it("عشرٌ ثمّ «اعرض الباقي» — والصفوفُ كلُّها في الصفحة للبحث", () => {
    const s = table(20);
    expect(s.match(/<li[^>]*data-more/g)).toHaveLength(10);
    expect(s.match(/<li/g)!.length).toBeGreaterThanOrEqual(20);
    expect(s).toContain("data-more-cards");
  });
  it("واثنتا عشرة لا تُطوى: زرٌّ يُظهر بطاقتين أطولُ منهما", () => {
    expect(table(12)).not.toMatch(/<li[^>]*data-more/);
  });
  it("ورقمُ العنوان ما اختاره الجدول لا أوّلُ عمود", () => {
    const first = cards(table(1));
    expect(first.indexOf("200")).toBeLessThan(first.indexOf("100"));
  });
});
