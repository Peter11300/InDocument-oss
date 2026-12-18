'use client';

import { Icon } from '@/components/ui/icon';
import { useEffect, useRef, useState } from 'react';

export type AttachmentItem = {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
};

/**
 * PO detail page 附件檢視：
 * - 1 張：直接大圖滿版（max-h 70vh）
 * - 多張：左邊縮圖直欄 (列表) + 右邊主圖
 * - 點主圖 → lightbox 全屏放大（pinch-zoom on mobile, mouse wheel zoom desktop）
 * - 點 lightbox 背景 / Esc 關閉
 */
export function AttachmentViewer({ attachments }: { attachments: AttachmentItem[] }) {
  const [selectedId, setSelectedId] = useState<string>(attachments[0]?.id ?? '');
  const [lightboxOpen, setLightboxOpen] = useState(false);

  if (attachments.length === 0) return null;

  const selected = attachments.find((a) => a.id === selectedId) ?? attachments[0];
  const isImage = selected.mimeType.startsWith('image/');
  const downloadUrl = `/api/attachments/${selected.id}/download`;

  // ESC 關 lightbox
  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [lightboxOpen]);

  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      {/* 多張時：左邊縮圖列 */}
      {attachments.length > 1 && (
        <div className="order-2 flex shrink-0 gap-2 overflow-x-auto sm:order-1 sm:w-24 sm:flex-col sm:overflow-y-auto">
          {attachments.map((att, i) => {
            const thumbUrl = `/api/attachments/${att.id}/download`;
            const isSelected = att.id === selected.id;
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => setSelectedId(att.id)}
                className={`relative shrink-0 overflow-hidden rounded-md border-2 transition ${
                  isSelected ? 'border-brand' : 'border-border hover:border-text-3'
                }`}
                aria-label={`切換到附件 ${i + 1}：${att.fileName}`}
              >
                {att.mimeType.startsWith('image/') ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={thumbUrl}
                    alt={att.fileName}
                    className="h-16 w-24 object-cover sm:h-20 sm:w-full"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-16 w-24 items-center justify-center bg-surface-2 text-2xl sm:h-20 sm:w-full">
                    <Icon name="fileText" size="lg" className="inline-block align-text-bottom" />
                  </div>
                )}
                <div className="absolute bottom-0 left-0 right-0 truncate bg-black/60 px-1 py-0.5 text-xs text-white">
                  {i + 1} / {attachments.length}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* 主圖區 */}
      <div className="order-1 flex-1 sm:order-2">
        {isImage ? (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            className="group relative block w-full overflow-hidden rounded-md bg-surface-2"
            aria-label="點擊放大看原圖"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={downloadUrl}
              alt={selected.fileName}
              className="mx-auto block max-h-[70vh] w-auto max-w-full object-contain"
            />
            <div className="pointer-events-none absolute right-2 top-2 rounded-md bg-black/60 px-2 py-1 text-xs text-white opacity-0 transition group-hover:opacity-100">
              <Icon name="search" size="sm" className="inline-block align-text-bottom" /> 點擊放大
            </div>
          </button>
        ) : (
          <a
            href={downloadUrl}
            target="_blank"
            rel="noreferrer"
            className="flex aspect-[4/3] items-center justify-center rounded-md bg-surface-2 text-text-2"
          >
            <Icon name="fileText" size="sm" className="inline-block align-text-bottom" /> {selected.fileName}（點擊下載）
          </a>
        )}
        <div className="mt-2 flex items-center justify-between text-xs text-text-3">
          <span className="truncate">{selected.fileName}</span>
          <span>{(selected.fileSize / 1024).toFixed(0)} KB</span>
        </div>
      </div>

      {/* Lightbox 全屏 — 行動端優化：原生 pinch-zoom + swipe 切換附件 */}
      {lightboxOpen && isImage && (
        <Lightbox
          attachments={attachments}
          initialId={selected.id}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </div>
  );
}

// ── Lightbox（行動端 pinch-zoom + swipe 切換）─────────────

function Lightbox({
  attachments,
  initialId,
  onClose,
}: {
  attachments: AttachmentItem[];
  initialId: string;
  onClose: () => void;
}) {
  const initialIdx = Math.max(0, attachments.findIndex((a) => a.id === initialId));
  const [idx, setIdx] = useState(initialIdx);

  // touch swipe state（橫滑切換附件，僅在沒 pinch 時觸發）
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const touchCount = useRef<number>(0);

  function handleTouchStart(e: React.TouchEvent) {
    touchCount.current = e.touches.length;
    if (e.touches.length === 1) {
      touchStartX.current = e.touches[0].clientX;
      touchStartY.current = e.touches[0].clientY;
    } else {
      // 兩指以上 → pinch zoom，取消 swipe 偵測
      touchStartX.current = null;
    }
  }

  function handleTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current === null || touchCount.current !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    const dy = (touchStartY.current ?? 0) - e.changedTouches[0].clientY;
    // 橫滑距離 > 60px 且大於垂直位移 → 切換
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
      if (dx > 0 && idx > 0) setIdx(idx - 1);
      else if (dx < 0 && idx < attachments.length - 1) setIdx(idx + 1);
    }
    touchStartX.current = null;
    touchStartY.current = null;
  }

  // 鍵盤左右切換 + ESC 關閉
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && idx > 0) setIdx(idx - 1);
      else if (e.key === 'ArrowRight' && idx < attachments.length - 1) setIdx(idx + 1);
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [idx, attachments.length, onClose]);

  const current = attachments[idx];
  const downloadUrl = `/api/attachments/${current.id}/download`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col bg-black/95"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {/* 頂部：附件計數 + 檔名 */}
      <div className="flex shrink-0 items-center justify-between px-4 py-3 text-white">
        <span className="num text-sm font-semibold">
          {idx + 1} / {attachments.length}
        </span>
        <span className="mx-3 truncate text-xs text-white/70">{current.fileName}</span>
        <button
          type="button"
          aria-label="關閉"
          onClick={onClose}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-lg text-white backdrop-blur hover:bg-white/20"
        >
          <Icon name="x" size="lg" className="inline-block align-text-bottom" />
        </button>
      </div>

      {/* 主圖區：overflow-auto 讓 pinch-zoom 後可滑動，touch-action: pinch-zoom 啟用原生雙指縮放 */}
      <div
        className="flex-1 overflow-auto"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        style={{ touchAction: 'pinch-zoom' }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={current.id}
          src={downloadUrl}
          alt={current.fileName}
          className="mx-auto my-auto block min-h-full max-w-none object-contain"
          style={{ maxHeight: 'calc(100vh - 8rem)', maxWidth: '100vw' }}
          draggable={false}
        />
      </div>

      {/* 底部：左右切換按鈕（手機友善大型 tap 區） */}
      {attachments.length > 1 && (
        <div
          className="flex shrink-0 items-center justify-between px-4 py-3"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={idx === 0}
            onClick={() => setIdx(idx - 1)}
            aria-label="上一張"
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-2xl text-white backdrop-blur hover:bg-white/20 disabled:opacity-30"
          >
            <Icon name="chevronLeft" size="lg" className="inline-block align-text-bottom" />
          </button>
          <span className="text-xs text-white/60">← 滑動 切換 →</span>
          <button
            type="button"
            disabled={idx === attachments.length - 1}
            onClick={() => setIdx(idx + 1)}
            aria-label="下一張"
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-2xl text-white backdrop-blur hover:bg-white/20 disabled:opacity-30"
          >
            <Icon name="chevronRight" size="lg" className="inline-block align-text-bottom" />
          </button>
        </div>
      )}
    </div>
  );
}
