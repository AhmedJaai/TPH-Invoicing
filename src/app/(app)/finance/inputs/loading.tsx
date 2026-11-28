import { PageSkeleton } from "@/components/page-skeleton";

/* العنوانُ عنوانُ الصفحة نفسه (يحرسه `nav.test.ts`) — ما بقي أن تقوله، ثمّ ما أضفته */
export default function Loading() {
  return (
    <PageSkeleton
      title="ما لا يظهر في الكشف"
      width="page"
      intro={2}
      actions={1}
      layout={[{ kind: "list", rows: 3, heading: true }, { kind: "list", rows: 4, heading: true }]}
    />
  );
}
