'use client';

import { Icon } from '@/components/ui/icon';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { serverReachable } from '@/lib/api/client';

/**
 * 「正在辨識中」banner — 顯示處理中數量，每 5 秒自動 refresh server component
 * 直到 processingCount 變 0（user 等待過程的視覺反饋）。
 */
export function ProcessingBanner({ count }: { count: number }) {
  const router = useRouter();

  useEffect(() => {
    if (count <= 0) return;
    const id = setInterval(async () => {
      if (await serverReachable()) router.refresh();
    }, 5000);
    return () => clearInterval(id);
  }, [count, router]);

  return (
    <div className="mb-3 flex items-center gap-3 rounded-md border-l-4 border-l-brand bg-brand-soft px-4 py-3 text-sm text-text">
      <span className="inline-flex h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-brand border-t-transparent" />
      <span>
        <Icon name="clock" size="sm" className="inline-block align-text-bottom" /> <b>正在辨識 {count} 張單據</b>… 每張約 5-15 秒，自動更新中。
      </span>
    </div>
  );
}
