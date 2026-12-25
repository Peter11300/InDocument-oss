'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** 用物件不用字串：同一句話再出現一次，才會再捲過去 */
export type FormErrorState = { message: string } | null;

/** 進貨單表單的錯誤提示。送出按鈕在最上面、提示在最下面，手機上不捲過去會像沒反應 */
export function FormError({ error, children }: { error: FormErrorState; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) ref.current?.scrollIntoView({ block: 'center' });
  }, [error]);

  if (!error) return null;
  return (
    <div ref={ref} role="alert" className="rounded-md border-l-4 border-l-danger bg-danger-soft px-4 py-3 text-sm text-danger">
      {error.message}
      {children}
    </div>
  );
}
