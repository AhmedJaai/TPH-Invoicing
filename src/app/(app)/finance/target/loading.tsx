import { PageSkeleton } from "@/components/page-skeleton";

/* العنوانُ عنوانُ الصفحة نفسه (يحرسه `nav.test.ts`) — الأشهر، فالحكمُ وشريطُه، فثلاثةُ أرقام، فالرسمُ والجدول */
export default function Loading() {
  return (
    <PageSkeleton
      title="هدف البيع"
      layout={[{ kind: "chips", count: 7 }, { kind: "notice" }, { kind: "stats", count: 3 }, { kind: "table", rows: 6, heading: true }]}
    />
  );
}
