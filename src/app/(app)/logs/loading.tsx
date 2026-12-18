import { Skeleton } from '@/components/ui/skeleton';

export default function LogsLoading() {
  return (
    <div className="px-4 py-5 sm:px-8 sm:py-7">
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-lg border border-border bg-surface p-6">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="mt-3 h-7 w-32" />
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-border bg-surface p-0">
          <Skeleton className="m-5 h-9 w-full max-w-md" />
          <div className="border-t border-border px-5 py-3">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <Skeleton key={i} className="my-3 h-10 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
