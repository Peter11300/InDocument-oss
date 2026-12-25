/**
 * /inbox/drafts — 待確認進貨單 review 列表。
 *
 * 顯示 user 所有 DRIVE_AUTO + DRAFT + 未 discard 的 PO。
 * 每行：confidence 色條 + 廠商 / 日期 / 總額 + 確認 / 編輯 / 捨棄。
 * Header：立即同步按鈕。
 *
 * MVS：列表 + 簡單按鈕。展開編輯 / batch confirm / lightbox / 縮圖牆 留 v2。
 */

import { Icon } from '@/components/ui/icon';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { auth } from '@/lib/auth';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { TopBar } from '@/components/ui/topbar';
import { SyncNowButton } from '@/components/drive/sync-now-button';
import {
  QuickUploadButton,
  OpenDriveFolderLink,
} from '@/components/drive/quick-upload-button';
import { DraftActions } from '@/components/drafts/draft-actions';
import { ProcessingBanner } from '@/components/drafts/processing-banner';
import { BatchConfirmHighConfidence } from '@/components/drafts/batch-confirm-high-confidence';
import { DirectReceiptUpload } from '@/components/drafts/direct-receipt-upload';
import { PLACEHOLDER_SUPPLIER_NAME } from '@/lib/drive/sync';
import { checkDailyOcrQuota } from '@/lib/ocr-quota';
import { env } from '@/lib/env';
import { formatDate } from '@/lib/i18n/zh-TW';
import { AUTO_DRAFT_SOURCES } from '@/lib/po/draft-sources';

export const dynamic = 'force-dynamic';

type FieldConfidence = {
  supplierName: number;
  supplierTaxId: number;
  orderDate: number;
  total: number;
  items: number;
  overall: number;
};

type ValidationWarning = { code: string; field: string; message: string };

type OcrConfidenceJson = {
  confidence?: FieldConfidence;
  warnings?: ValidationWarning[];
  ocrSupplierName?: string | null;
  sumCheckOk?: boolean;
  // Vision path 額外欄位（v1.3）
  documentType?: 'EINVOICE_B2C' | 'EINVOICE_B2B' | 'PAPER_RECEIPT' | 'OTHER' | 'UNREADABLE';
  sellerTaxIdValid?: boolean;
  confidenceReasons?: string[];
  visionFallbackReason?: string;
};

export default async function DraftsInboxPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const userQ = unsafePrisma.user.findUnique({
    where: { id: session.user.id },
    select: { driveSyncEnabled: true, driveFolderId: true },
  });

  // 「正在辨識中」紀錄（user 拍照後 cron 處理 ~5-15s/張，期間 status='processing'）
  const processingQ = unsafePrisma.driveFile.count({
    where: { userId: session.user.id, status: 'processing' },
  });
  // 失敗中等 retry 的紀錄（永不放棄策略下 cron 每 5 min 自動重試）
  const failedQ = unsafePrisma.driveFile.count({
    where: { userId: session.user.id, status: 'failed' },
  });

  const draftsQ = unsafePrisma.purchaseOrder.findMany({
    where: {
      userId: session.user.id,
      status: 'PENDING_REVIEW',
      sourceType: { in: AUTO_DRAFT_SOURCES },
      discardedAt: null,
    },
    include: {
      supplier: { select: { id: true, name: true } },
      items: { take: 3, select: { itemName: true } },
      attachments: { select: { id: true, fileName: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  // 五個查詢互不相依，一起送出
  const [user, processingCount, failedCount, drafts, quota] = await Promise.all([
    userQ,
    processingQ,
    failedQ,
    draftsQ,
    checkDailyOcrQuota(session.user.id),
  ]);
  const directOcrEnabled = Boolean(env.GEMINI_API_KEY);

  const totalCount = drafts.length;
  // 高信任 = confidenceLevel='high' 且非 placeholder supplier
  const highConfidenceIds = drafts
    .filter((d) => d.confidenceLevel === 'high' && d.supplier?.name !== PLACEHOLDER_SUPPLIER_NAME)
    .map((d) => d.id);

  return (
    <>
      <TopBar
        title="待確認"
        sub={totalCount > 0 ? `${totalCount} 張等待 review` : '已全部處理'}
      />

      <div className="mx-auto max-w-[1320px] px-4 py-5 sm:px-6 sm:py-6">
        <div className="mb-4 flex flex-wrap items-center gap-2 sm:gap-3">
          {directOcrEnabled && (
            <DirectReceiptUpload
              quotaRemaining={quota.remaining}
              quotaLimit={quota.limit}
              disabled={quota.exceeded}
            />
          )}
          {user?.driveSyncEnabled && (
            <>
              <QuickUploadButton />
              <OpenDriveFolderLink folderId={user?.driveFolderId ?? null} />
              <div className="ml-auto flex items-center gap-2">
                <SyncNowButton />
              </div>
            </>
          )}
        </div>

        {processingCount > 0 && (
          <ProcessingBanner count={processingCount} />
        )}
        {failedCount > 0 && processingCount === 0 && (
          <div className="mb-3 rounded-md border border-warning/30 border-l-4 border-l-warning bg-warning-soft px-4 py-3 text-sm font-medium text-warning">
            有 {failedCount} 張單據暫時辨識失敗，系統會於背景自動重試。
          </div>
        )}

        {/* v1.3：高信任 PO 一鍵成批確認（不自動，仍走 PENDING_REVIEW 由 user 拍板） */}
        <BatchConfirmHighConfidence highConfidenceIds={highConfidenceIds} />

        {totalCount === 0 ? (
          <EmptyState
            driveSyncEnabled={!!user?.driveSyncEnabled}
            directOcrEnabled={directOcrEnabled}
          />
        ) : null}

        <div className="space-y-2">
          {drafts.map((d) => {
            const conf = (d.ocrConfidence as OcrConfidenceJson | null) ?? {};
            const overall = conf.confidence?.overall ?? 0;
            const isPlaceholder = d.supplier?.name === PLACEHOLDER_SUPPLIER_NAME;
            const ocrSupplierName = conf.ocrSupplierName ?? null;
            const itemsPreview = d.items.map((it) => it.itemName).join('、');
            // v1.3：偏好新欄位 confidenceLevel；舊資料 fallback 到 overall score
            const level: 'high' | 'medium' | 'low' =
              d.confidenceLevel === 'high' || d.confidenceLevel === 'medium' || d.confidenceLevel === 'low'
                ? d.confidenceLevel
                : overall >= 0.9 ? 'high' : overall >= 0.7 ? 'medium' : 'low';
            return (
              <div
                key={d.id}
                className="flex items-stretch overflow-hidden rounded-lg border border-border bg-surface"
              >
                <ConfidenceBar level={level} />

                <div className="flex flex-1 flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-[180px] flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold text-text">
                        {isPlaceholder
                          ? <span className="text-warning"><Icon name="alert" size="sm" className="inline-block align-text-bottom" /> 未確認廠商</span>
                          : (d.supplier?.name ?? '—')}
                      </span>
                      <ConfidenceBadge level={level} />
                      <ExtractionBadge method={d.extractionMethod} docType={conf.documentType} />
                    </div>
                    {d.invoiceNumber ? (
                      <div className="mt-0.5 font-mono text-xs text-text-3">
                        發票 {d.invoiceNumber}
                      </div>
                    ) : null}
                    {isPlaceholder && ocrSupplierName ? (
                      <div className="text-xs text-text-3">OCR 抓到：{ocrSupplierName}</div>
                    ) : null}
                    {itemsPreview ? (
                      <div className="mt-1 truncate text-xs text-text-3">{itemsPreview}{d.items.length >= 3 ? ' ...' : ''}</div>
                    ) : null}
                  </div>

                  <div className="text-sm text-text-2">
                    {formatDate(d.orderDate)}
                  </div>

                  <div className="min-w-[110px] text-right text-sm font-semibold text-text">
                    NT$ {Number(d.total).toLocaleString('zh-TW')}
                  </div>

                  <DraftActions draftId={d.id} canConfirm={!isPlaceholder} />
                </div>
              </div>
            );
          })}
        </div>

        {totalCount > 0 ? <ConfidenceLegend /> : null}
      </div>
    </>
  );
}

function ConfidenceBar({ level }: { level: 'high' | 'medium' | 'low' }) {
  const color =
    level === 'high' ? 'bg-success' : level === 'medium' ? 'bg-warning' : 'bg-danger';
  return (
    <div className={`w-1 ${color}`} role="img" aria-label={`信心度 ${level}`} />
  );
}

function ConfidenceBadge({ level }: { level: 'high' | 'medium' | 'low' }) {
  const cls =
    level === 'high'
      ? 'bg-success-soft text-success border-success/25'
      : level === 'medium'
        ? 'bg-warning-soft text-warning border-warning/25'
        : 'bg-danger-soft text-danger border-danger/25';
  const label = level === 'high' ? '高信任' : level === 'medium' ? '中信任' : '低信任';
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-xs font-semibold ${cls}`}>
      {label}
    </span>
  );
}

function ExtractionBadge({
  method,
  docType,
}: {
  method: string | null;
  docType?: 'EINVOICE_B2C' | 'EINVOICE_B2B' | 'PAPER_RECEIPT' | 'OTHER' | 'UNREADABLE';
}) {
  if (method === 'einvoice-vision') {
    const subLabel = docType === 'EINVOICE_B2C' ? 'B2C' : docType === 'EINVOICE_B2B' ? 'B2B' : '';
    return (
      <span
        className="inline-flex items-center rounded border border-info/25 bg-info-soft px-1.5 py-0.5 text-xs font-semibold text-info"
        title="Gemini Vision 辨識（直接讀圖，含發票號碼/統編）"
      >
        Vision{subLabel ? ` ${subLabel}` : ''}
      </span>
    );
  }
  if (method === 'ocr-text') {
    return (
      <span
        className="inline-flex items-center rounded border border-border bg-surface-2 px-1.5 py-0.5 text-xs font-semibold text-text-2"
        title="Drive OCR + Gemini 文字結構化（fallback 路線）"
      >
        OCR
      </span>
    );
  }
  return null;
}

function ConfidenceLegend() {
  return (
    <div className="mt-6 flex flex-wrap gap-4 text-xs text-text-3">
      <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-success" />高信任（直接確認 / 一鍵成批確認）</span>
      <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-warning" />中信任（建議快速檢查）</span>
      <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-danger" />低信任（請逐欄編輯）</span>
      <span className="ml-auto">Vision = 電子發票直讀；OCR = 文字辨識（fallback）</span>
    </div>
  );
}

function EmptyState({
  driveSyncEnabled,
  directOcrEnabled,
}: {
  driveSyncEnabled: boolean;
  directOcrEnabled: boolean;
}) {
  if (!driveSyncEnabled && directOcrEnabled) {
    return (
      <div className="rounded-lg border border-border bg-surface px-6 py-12 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-brand-soft-text text-xl">
          <Icon name="camera" size="lg" className="inline-block align-text-bottom" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-text">目前沒有待確認的單據</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-text-2">
          點上方「拍照／上傳收據辨識」即可直接以 AI 辨識電子發票並建立草稿，無需綁定 Google Drive。
        </p>
        <Link
          href="/settings/drive"
          className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-text-3 hover:text-brand-soft-text hover:underline"
        >
          或設定 Google Drive 資料夾自動同步 →
        </Link>
      </div>
    );
  }
  if (!driveSyncEnabled) {
    return (
      <div className="rounded-lg border border-border bg-surface px-6 py-12 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-brand-soft-text text-xl">
          <Icon name="receipt" size="lg" className="inline-block align-text-bottom" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-text">尚未啟用 Drive 自動建單</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-text-2">
          連結 Google Drive 後，把收據照片存到指定資料夾，系統會自動辨識並建立待確認進貨單。
        </p>
        <Link
          href="/settings/drive"
          className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-semibold text-brand-fg shadow-sm transition-colors hover:bg-brand-hover"
        >
          前往設定 →
        </Link>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-surface px-6 py-12 text-center shadow-sm">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success-soft text-success text-xl">
        <Icon name="check" size="lg" className="inline-block align-text-bottom" />
      </div>
      <h2 className="mt-4 text-lg font-bold text-text">全部處理完畢</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-text-2">
        把收據存到 Google Drive 的「InDocument 收據」資料夾，系統會自動建立草稿。
      </p>
    </div>
  );
}
