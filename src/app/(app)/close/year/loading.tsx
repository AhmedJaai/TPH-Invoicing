import { PageSkeleton } from "@/components/page-skeleton";

/** بلا هذا يرث هيكلَ `/close` فيُكتب «إقفال الشهر» ثمّ يتبدّل. */
export default function Loading() {
  return <PageSkeleton title="إقفال السنة" stats={3} width="wide" />;
}
