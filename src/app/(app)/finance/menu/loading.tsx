import { PageSkeleton } from "@/components/page-skeleton";

/* العنوانُ عنوانُ الصفحة نفسه (يحرسه `nav.test.ts`) — ثلاثةُ أرقام، فتجربةُ السعر، فالجدول */
export default function Loading() {
  return <PageSkeleton title="القائمة" layout={[{ kind: "stats", count: 3 }, { kind: "table", rows: 10, heading: true }]} />;
}
