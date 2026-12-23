"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { pathOf } from "@/lib/inspector";
import { slideFrom } from "@/lib/motion/springs";

/** صفُّ الجدول الظاهر الذي يفتح هذا المسار — لا بطاقتُه على الجوّال ولا صفٌّ أخفاه البحث. */
export function findRow(path: string): HTMLTableRowElement | null {
  for (const tr of document.querySelectorAll<HTMLTableRowElement>("#app-content .data-table > tbody > tr[data-href]")) {
    if (pathOf(tr.dataset.href ?? "") === path && tr.offsetParent !== null) return tr;
  }
  return null;
}

/**
 * مكانٌ يُفتح تحت السطر نفسه: صفٌّ جديد في الجدول يحمل التفصيل، وما تحته ينزلق إلى موضعه.
 * يُرجع `null` حين لا سطرَ في الصفحة (رابطٌ من البحث أو من الرئيسية) — فيُفتح اللوحُ كعادته.
 */
export function useRowHost(enabled: boolean, closing: boolean): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!enabled) return;
    const row = findRow(window.location.pathname);
    if (!row) return;
    const tr = document.createElement("tr");
    tr.className = "row-host";
    const td = document.createElement("td");
    td.colSpan = row.cells.length;
    tr.append(td);
    row.after(tr);
    queueMicrotask(() => setHost(td));
    /* السطرُ المفتوح تحت الشريط العلويّ مباشرةً إن كان خارج النظر */
    const top = row.getBoundingClientRect().top;
    if (top < 64 || top > window.innerHeight * 0.6) row.scrollIntoView({ block: "center", behavior: "smooth" });
    return () => { tr.remove(); setHost(null); };
  }, [enabled]);

  /* الإغلاق: ما تحته يصعد قبل أن يُنزع، فلا قفزة */
  useEffect(() => {
    const tr = host?.parentElement;
    if (!closing || !tr) return;
    const h = tr.getBoundingClientRect().height;
    return () => {
      requestAnimationFrame(() => {
        document.querySelectorAll("#app-content .data-table > tbody > tr").forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.top < window.innerHeight && r.top > (window.innerHeight * 0.2)) slideFrom(el, Math.min(h, 160));
        });
      });
    };
  }, [closing, host]);
  return host;
}

/** الضغطةُ وصلت: السطرُ يُعلَّم في الإطار نفسه ريثما يصل تفصيلُه. */
export function RowPending({ path }: { path: string }) {
  useLayoutEffect(() => {
    const row = findRow(path);
    row?.setAttribute("data-opening", "");
    return () => row?.removeAttribute("data-opening");
  }, [path]);
  return null;
}
