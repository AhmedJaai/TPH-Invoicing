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
const secondary = (n: number): Column<Row>[] => Array.from({ length: n }, (_, i) => ({ key: `s${i}`, header: `ثانويّ ${i}`, secondary: true, cell: () => `قيمة ${i}` }));

describe("بطاقاتُ الجدول على الجوّال", () => {
  it("عشرٌ ثمّ «اعرض الباقي» — والصفوفُ كلُّها في الصفحة للبحث", () => {
    const s = table(20);
    expect(s.match(/<tr[^>]*data-more/g)).toHaveLength(10);
    expect(s.match(/<tr/g)).toHaveLength(21);
    expect(s).toContain("data-more-cards");
  });
  it("واثنتا عشرة لا تُطوى: زرٌّ يُظهر بطاقتين أطولُ منهما", () => {
    expect(table(12)).not.toMatch(/<tr[^>]*data-more/);
  });
  it("والصفُّ يُرسم مرّةً واحدة: هو الجدولُ وهو البطاقة — لا نسخةٌ مخفيّة ثانية", () => {
    expect(table(1).match(/صنف 1/g)).toHaveLength(1);
    expect(table(3)).not.toContain("<li");
  });
  it("ورقمُ العنوان ما اختاره الجدول لا أوّلُ عمود", () => {
    expect(table(1)).toMatch(/<td[^>]*class="dt-amount[^"]*"[^>]*>200</);
    expect(table(1)).toMatch(/<td[^>]*class="dt-main[^"]*"[^>]*>100</);
  });
  it("وكلُّ خانةٍ تحمل اسمَ عمودها، فالبطاقةُ تقوله بلا رأسِ جدول", () => {
    expect(table(1)).toContain('data-label="قبل"');
    expect(table(1)).not.toContain('data-label="الصنف"');
  });
  it("وما زاد على عمودين ثانويَّين يُطوى خلف «المزيد» — وعمودان يُعرضان مع إخوتهما", () => {
    expect(table(1, [...columns, ...secondary(3)])).toContain("المزيد");
    expect(table(1, [...columns, ...secondary(3)]).match(/dt-extra/g)).toHaveLength(3);
    expect(table(1, [...columns, ...secondary(2)])).not.toContain("المزيد");
  });
});
