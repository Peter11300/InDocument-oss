/**
 * 載入骨架：高 RTT（歐洲 VPS 250-300ms）下避免空白頁讓老闆以為系統壞掉。
 */
import { Skeleton } from '@/components/ui/skeleton';

export default function PayablesLoading() {
  return (
    <div className="px-4 py-5 sm:px-8 sm:py-7">
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-lg border border-border bg-surface p-6">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="mt-3 h-9 w-40" />
              <Skeleton className="mt-2 h-3 w-24" />
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-border bg-surface p-0">
          <div className="border-b border-border px-5 py-3.5">
            <Skeleton className="h-7 w-full max-w-md" />
          </div>
          <div className="flex gap-2 border-b border-border px-5 py-3.5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-7 w-20 rounded-full" />
            ))}
          </div>
          <div className="px-5 py-3">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="my-3 h-12 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
