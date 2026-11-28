import { PageSkeleton } from "@/components/page-skeleton";

/* العنوانُ عنوانُ الصفحة نفسه (يحرسه `nav.test.ts`) — الرصيدُ وهل يكفي بجانب الثلاثة، فلمن تدين وما يحلّ، فالنقدُ المطلوب */
export default function Loading() {
  return (
    <PageSkeleton
      title="الوضع الآن"
      layout={[{ kind: "hero", side: 3, chart: false }, { kind: "list", rows: 4, heading: true }, { kind: "table", rows: 4, heading: true }]}
    />
  );
}
