import { PageSkeleton } from "@/components/page-skeleton";

/* العنوانُ عنوانُ الصفحة نفسه (يحرسه `nav.test.ts`) — الأشهر وأبوابُ الرقم، فالمجموع، فصفوفُه */
export default function Loading() {
  return (
    <PageSkeleton
      title="تفصيل الرقم"
      actions={1}
      layout={[{ kind: "chips", count: 7 }, { kind: "chips", count: 4 }, { kind: "hero", chart: false }, { kind: "table", rows: 10 }]}
    />
  );
}
