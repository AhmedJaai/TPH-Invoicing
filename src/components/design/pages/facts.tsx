import Link from "next/link";
import { Delta } from "@/components/ui";

export interface Fact { label: string; value: React.ReactNode | null; delta?: number | null; sub?: React.ReactNode; tone?: "warn" | "danger"; href?: string }

/** أرقامٌ متجاورة يفصلها خطٌّ — لا بطاقةَ لكلّ رقم. */
export function FactRow({ facts, className = "" }: { facts: readonly Fact[]; className?: string }) {
  return (
    <dl className={`grid grid-cols-2 gap-x-6 gap-y-6 ${facts.length > 2 ? "sm:grid-cols-3" : ""} ${className}`}>
      {facts.map((f) => <FactCell key={f.label} f={f} />)}
    </dl>
  );
}

export function FactCell({ f }: { f: Fact }) {
  return (
    <div className="min-w-0 border-s border-(--rule,var(--line)) ps-4">
      <dt className="text-xs text-muted">{f.href ? <Link href={f.href} className="relative underline decoration-line-strong underline-offset-4 after:absolute after:-inset-2.5 hover:text-accent">{f.label}</Link> : f.label}</dt>
      <dd className={`mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-(length:--fs-figure) font-bold leading-none ${f.tone === "warn" ? "text-warn" : f.tone === "danger" ? "text-danger" : ""}`}>
        {f.value ?? <span className="text-base text-muted">غير معروف</span>}
        {f.delta !== null && f.delta !== undefined && <span className="text-xs"><Delta pct={f.delta} /></span>}
      </dd>
      {f.sub && <dd className="mt-1.5 text-xs leading-relaxed text-muted">{f.sub}</dd>}
    </div>
  );
}
