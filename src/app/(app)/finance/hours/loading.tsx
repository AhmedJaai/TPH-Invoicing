import { PageSkeleton } from "@/components/page-skeleton";

/* العنوانُ عنوانُ الصفحة نفسه (يحرسه `nav.test.ts`) — ثلاثةُ أرقام، فالخريطة، فالجدول */
export default function Loading() {
  return <PageSkeleton title="الساعات" layout={[{ kind: "stats", count: 3 }, { kind: "table", rows: 7, heading: true }]} />;
}
