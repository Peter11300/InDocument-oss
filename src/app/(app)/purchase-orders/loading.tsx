import { Skeleton } from '@/components/ui/skeleton';

export default function PurchaseOrdersLoading() {
  return (
    <div className="px-4 py-5 sm:px-8 sm:py-7">
      <div className="flex flex-col gap-5">
        <div className="rounded-lg border border-border bg-surface px-5 py-3.5">
          <Skeleton className="h-7 w-48" />
        </div>

        <div className="rounded-lg border border-border bg-surface p-0">
          <div className="flex gap-6 border-b border-border px-5 py-3.5">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-7 w-24" />
            ))}
          </div>
          <div className="px-5 py-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="my-3 h-12 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
