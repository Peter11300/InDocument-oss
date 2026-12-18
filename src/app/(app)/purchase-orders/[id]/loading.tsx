import { Skeleton } from '@/components/ui/skeleton';

export default function PoDetailLoading() {
  return (
    <div className="px-4 py-5 sm:px-8 sm:py-7">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-md border border-border bg-surface px-4 py-3">
              <Skeleton className="h-3 w-12" />
              <Skeleton className="mt-2 h-5 w-24" />
            </div>
          ))}
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-lg border border-border bg-surface p-5">
            <Skeleton className="h-5 w-20" />
            <Skeleton className="mt-4 aspect-[4/3] w-full" />
          </div>
          <div className="space-y-5">
            <div className="rounded-lg border border-border bg-surface p-5">
              <Skeleton className="h-5 w-16" />
              <div className="mt-4 space-y-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-8 w-full" />
                ))}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-surface p-5">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="mt-4 h-20 w-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
