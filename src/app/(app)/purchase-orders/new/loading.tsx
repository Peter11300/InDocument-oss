import { Skeleton } from '@/components/ui/skeleton';

export default function PoNewLoading() {
  return (
    <div className="px-4 py-5 sm:px-8 sm:py-7">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i}>
              <Skeleton className="h-3 w-16" />
              <Skeleton className="mt-2 h-10 w-full" />
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-border bg-surface p-5">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="mt-4 h-32 w-full" />
        </div>
      </div>
    </div>
  );
}
