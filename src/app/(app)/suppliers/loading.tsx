import { Skeleton } from '@/components/ui/skeleton';

export default function SuppliersLoading() {
  return (
    <div className="px-4 py-5 sm:px-8 sm:py-7">
      <div className="rounded-lg border border-border bg-surface p-0">
        <div className="border-b border-border px-5 py-3.5">
          <Skeleton className="h-9 w-full max-w-md" />
        </div>
        <div className="px-5 py-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="my-3 h-12 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}
