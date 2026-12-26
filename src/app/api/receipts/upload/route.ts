/**
 * POST /api/receipts/upload
 *
 * 免 Google Drive OAuth 的「直接拍照／上傳收據 → AI 辨識建單」端點。
 *
 * 為什麼需要：
 *   Google Drive 自動同步需要 `drive.readonly`（Google Restricted Scope，Testing 模式限 100 人，
 *   公開上線須通過年度 CASA Tier 2 審查）。提供內建直傳 MinIO + Gemini Vision 路線後，
 *   所有雲端多租戶使用者（不限人數）皆可一鍵拍照辨識建單，不再受 Google OAuth 審查與人數上限卡關。
 *
 * 這個路由只負責：限流（15 次 / 分 / user）、解析表單；
 * 檔案驗證、額度、辨識、建單都在共用的 ingestReceiptImage（src/lib/receipts/ingest.ts）。
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, err } from '@/lib/api/response';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { ingestReceiptImage, MAX_UPLOAD_BYTES } from '@/lib/receipts/ingest';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = withAuth(async (req, { user }) => {
  const rl = checkRateLimit(`receipts-upload:${user.id}`, { limit: 15, windowMs: 60_000 });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '上傳過於頻繁，請稍候再試');
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return err('INVALID_BODY', '無法解析上傳表單', 400);
  }

  const file = formData.get('file');
  if (!file || !(file instanceof File)) {
    return err('NO_FILE', '請選擇一張收據或發票圖片', 400);
  }
  // 讀進記憶體前先擋超大檔
  if (file.size > MAX_UPLOAD_BYTES) {
    return err('FILE_TOO_LARGE', '單張圖片不可超過 10MB', 413);
  }

  const result = await ingestReceiptImage({
    userId: user.id,
    buffer: Buffer.from(await file.arrayBuffer()),
    fileName: file.name,
  });
  if (!result.ok) {
    return err(result.code, result.message, result.status, result.details);
  }

  return ok(
    {
      purchaseOrderId: result.purchaseOrderId,
      orderNumber: result.orderNumber,
      confidenceLevel: result.confidenceLevel,
      recognized: result.recognized,
      quotaRemaining: result.quotaRemaining,
    },
    { status: 201 },
  );
}, { upload: true });
