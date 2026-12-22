"use client";

import { ViewTransition, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isDesk, type DesignVersion } from "@/lib/design-version";
import { useShellPath } from "@/components/use-shell-path";

const DesignContext = createContext<DesignVersion | null>(null);

export function DesignProvider({ version, children }: { version: DesignVersion | null; children: React.ReactNode }) {
  return <DesignContext.Provider value={version}>{children}</DesignContext.Provider>;
}

export const useDesign = (): DesignVersion | null => useContext(DesignContext);

const stageName = (path: string) => `stage-${path === "/" ? "home" : path.replace(/[^A-Za-z0-9]+/g, "_")}`;

/**
 * الصفحةُ على خشبتها: في «المكتب» و«المجرى» اسمُها اسمُ اللوح الذي فُتحت منه (`Stage`)، فيكبر هو حتى
 * يصيرها. وفي غيرهما الانتقالُ القائم كما هو.
 */
export function PageStage({ children }: { children: React.ReactNode }) {
  const design = useDesign();
  const path = useShellPath();
  if (design === null || design === "a") return <ViewTransition enter="page-in" exit="page-out" default="none">{children}</ViewTransition>;
  return (
    <ViewTransition name={stageName(path)} share="stage-grow" enter="page-in" exit="page-out" default="none">
      {children}
    </ViewTransition>
  );
}

/** لوحٌ يفتح صفحةً — ينمو حتى يصيرها ويعود إلى مكانه. `to` مسارُ الصفحة بلا سؤالٍ ولا مرساة. */
export function Stage({ to, children }: { to: string; children: React.ReactNode }) {
  const design = useDesign();
  if (!isDesk(design) && design !== "c") return <>{children}</>;
  return (
    <ViewTransition name={stageName(to)} share="stage-grow" enter="page-in" exit="page-out" default="none">
      {children}
    </ViewTransition>
  );
}

export interface MarkerBox { x: number; y: number; w: number; h: number }

/**
 * مؤشّرٌ واحد ينزلق إلى المختار — لا مؤشّرٌ يختفي وآخرُ يظهر. يقيس `[data-current]` داخل الحاوية،
 * ويعيد القياسَ حين يتغيّر المختارُ أو المقاس.
 */
export function useMarker<T extends HTMLElement>(key: string) {
  const box = useRef<T>(null);
  const [at, setAt] = useState<MarkerBox | null>(null);
  useLayoutEffect(() => {
    const el = box.current?.querySelector<HTMLElement>("[data-current]");
    setAt(el ? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight } : null);
  }, [key]);
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const ro = new ResizeObserver(() => {
      const el = root.querySelector<HTMLElement>("[data-current]");
      setAt(el ? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight } : null);
    });
    ro.observe(root);
    return () => ro.disconnect();
  }, []);
  return { box, at };
}
