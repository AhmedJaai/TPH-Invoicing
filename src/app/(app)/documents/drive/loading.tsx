import { PageSkeleton } from "@/components/page-skeleton";

/* بشكل الصفحة: بطاقةُ الجواب، ثمّ سطرُ ما ينتظر، ثمّ قائمتُه */
export default function Loading() {
  return (
    <PageSkeleton
      title="الدرايف"
      layout={[
        { kind: "hero", chart: false },
        { kind: "notice" },
        { kind: "list", rows: 4 },
      ]}
    />
  );
}
