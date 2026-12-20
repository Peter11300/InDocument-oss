/**
 * 用 Drive 內建 OCR：把圖檔 copy 成 Google Doc（自動 OCR）→ export 成純文字 → delete 暫時 Doc。
 *
 * try/finally 確保暫時 Doc 一定被 delete（避免污染老闆 Drive 配額）。
 *
 * 限制（Drive `files.copy` OCR）：
 * - 源檔大小 ≤ 2MB（image-preprocess 已壓縮到此上限）
 * - 支援 image/jpeg | image/png | image/gif | image/webp
 * - PDF 不在此處理（list 已過濾）
 *
 * 準確率（v4 plan B 路線）：
 * - POS 印刷繁中：80-90%
 * - 手寫繁中：30-40%（不夠時升級 D/E/F 方案）
 */

import type { drive_v3 } from 'googleapis/build/src/apis/drive';

export type DriveOcrResult = {
  rawText: string;
  charCount: number;
};

export type RunDriveOcrArgs = {
  drive: drive_v3.Drive;
  sourceFileId: string;
  /** 暫時 Doc 命名前綴，預設 'tmp-ocr'。老闆若看到也應一目瞭然 */
  tempDocPrefix?: string;
};

const OCR_LANGUAGE = 'zh'; // 繁簡通用，Drive OCR 內部會偵測腳本

export async function runDriveOcr({
  drive,
  sourceFileId,
  tempDocPrefix = 'tmp-ocr',
}: RunDriveOcrArgs): Promise<DriveOcrResult> {
  const tempName = `${tempDocPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // 1. files.copy：把 image 變成 Google Doc，Drive 自動跑 OCR
  // ocrLanguage 是 query parameter（不是 requestBody 欄位）
  const copyRes = await drive.files.copy({
    fileId: sourceFileId,
    requestBody: {
      name: tempName,
      mimeType: 'application/vnd.google-apps.document',
    },
    ocrLanguage: OCR_LANGUAGE,
    fields: 'id',
  });

  const docId = copyRes.data.id;
  if (!docId) {
    throw new Error('Drive files.copy 回應缺 id');
  }

  try {
    // 2. files.export：拉純文字
    const exportRes = await drive.files.export(
      { fileId: docId, mimeType: 'text/plain' },
      { responseType: 'text' },
    );
    // googleapis 在 responseType=text 回字串 (但 type 是 unknown)
    const rawText = String(exportRes.data ?? '').trim();
    return {
      rawText,
      charCount: rawText.length,
    };
  } finally {
    // 3. 一定 delete 暫時 Doc（即使 export 失敗）
    try {
      await drive.files.delete({ fileId: docId });
    } catch {
      // 清理失敗不擋整體流程；後續可寫個 cron 掃 tmp-ocr-* 補刪
    }
  }
}
