import { Skeleton } from '@/components/ui/skeleton';

export default function DriveSettingsLoading() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-8">
      <div className="space-y-4">
        <div className="rounded-lg border border-border bg-surface p-5">
          <Skeleton className="h-5 w-32" />
          <div className="mt-4 space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-4/6" />
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-5">
          <Skeleton className="h-5 w-40" />
          <div className="mt-4 space-y-2">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-3/4" />
          </div>
        </div>
        <Skeleton className="h-10 w-48" />
      </div>
    </div>
  );
}
