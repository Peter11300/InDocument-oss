import { Skeleton } from '@/components/ui/skeleton';

export default function DashboardLoading() {
  return (
    <div className="px-4 py-5 sm:px-8 sm:py-7">
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-lg border border-border bg-surface p-6">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="mt-3 h-7 w-40" />
              <Skeleton className="mt-2 h-3 w-24" />
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-border bg-surface p-6">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-5 h-72 w-full" />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-lg border border-border bg-surface p-6">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="mt-5 h-64 w-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
