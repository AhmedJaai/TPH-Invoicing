import { PageSkeleton } from "@/components/page-skeleton";

/* العنوانُ عنوانُ الصفحة نفسه (يحرسه `nav.test.ts`) — الأشهر، فالحكمُ في سطر، فأربعةُ أرقام، فالمعتادُ والجدول */
export default function Loading() {
  return (
    <PageSkeleton
      title="الأداء"
      actions={1}
      layout={[{ kind: "chips", count: 7 }, { kind: "notice" }, { kind: "stats", count: 4 }, { kind: "stats", count: 3 }, { kind: "table", rows: 6, heading: true }]}
    />
  );
}
