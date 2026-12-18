import { Skeleton } from '@/components/ui/skeleton';

export default function DraftsLoading() {
  return (
    <div className="px-4 py-5 sm:px-8">
      <div className="mb-4 flex items-center justify-between gap-3">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-9 w-28" />
      </div>
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-stretch overflow-hidden rounded-lg border border-border bg-surface">
            <div className="w-1 bg-border" />
            <div className="flex flex-1 flex-wrap items-center gap-3 px-4 py-3">
              <Skeleton className="h-16 w-16 shrink-0 rounded-md" />
              <div className="min-w-[160px] flex-1 space-y-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-48" />
              </div>
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-7 w-32" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
