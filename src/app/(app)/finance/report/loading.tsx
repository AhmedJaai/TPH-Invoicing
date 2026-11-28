import { PageSkeleton } from "@/components/page-skeleton";

/* العنوانُ عنوانُ الصفحة نفسه (يحرسه `nav.test.ts`) — الأشهر، فالجوابُ بجانب قائمة الدخل، فالمصروفات والمشتريات */
export default function Loading() {
  return (
    <PageSkeleton
      title="تقرير الشهر"
      eyebrow="مؤسسة ذا بوبليك هاوس"
      actions={3}
      layout={[{ kind: "chips", count: 7 }, { kind: "hero", chart: false }, { kind: "table", rows: 8, heading: true }, { kind: "table", rows: 6, heading: true }]}
    />
  );
}
