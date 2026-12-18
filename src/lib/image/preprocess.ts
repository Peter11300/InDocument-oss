/**
 * 影像預處理 — 給 Gemini Vision 餵更乾淨的輸入。
 *
 * 設計原則：
 *   - default path (preprocessForVision) 走純 sharp，不依賴 OpenCV，
 *     POC v2 已證明 Gemini Vision 對輕微透視變形容忍度高，
 *     B2C 小紙條原圖縮到 1500px 直接送就能穩出正確結果。
 *   - 進階 path (preprocessWithWarp) 用 OpenCV 4 點透視校正，
 *     之後若真實環境出現低自信 case，可由上游觸發重試（lazy load OpenCV）。
 *
 * 當前 Phase 2A：只 wire default path。OpenCV 模組保留供未來啟用。
 */

import sharp from 'sharp';
import { sharpLimit } from './sharp-limit';

const TARGET_MAX_DIM = 1536; // Gemini Vision tile = 768²，1536 = 4 tiles
const JPEG_QUALITY = 90;

export interface PreprocessOutput {
  buffer: Buffer;
  metadata: {
    originalWidth: number;
    originalHeight: number;
    finalWidth: number;
    finalHeight: number;
    elapsedMs: number;
  };
}

/**
 * Default preprocessing pipeline：sharp-only，快又穩。
 *
 * Steps:
 *   1. EXIF auto-rotate
 *   2. normalise（拉灰階對比，幫助 Vision 看清楚字）
 *   3. resize 到 ≤ TARGET_MAX_DIM（fit:'inside'，不放大）
 *   4. JPEG quality 90 編碼
 */
export async function preprocessForVision(input: Buffer): Promise<PreprocessOutput> {
  return sharpLimit(async () => {
    const t0 = Date.now();
    const meta = await sharp(input).rotate().metadata();
    const originalWidth = meta.width ?? 0;
    const originalHeight = meta.height ?? 0;

    const final = await sharp(input)
      .rotate()
      .normalise()
      .resize({
        width: TARGET_MAX_DIM,
        height: TARGET_MAX_DIM,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();

    const finalMeta = await sharp(final).metadata();

    return {
      buffer: final,
      metadata: {
        originalWidth,
        originalHeight,
        finalWidth: finalMeta.width ?? 0,
        finalHeight: finalMeta.height ?? 0,
        elapsedMs: Date.now() - t0,
      },
    };
  });
}

// ── 進階 path（OpenCV 4 點透視校正）保留給未來低自信 case 重試 ──
// 實作見 git history（abandoned in Phase 2A 因 default path 已足夠）。
// 啟用時機：當監控顯示 confidenceLevel='low' 比例 > 10% 且 root cause 是
// 拍照透視變形時，再 wire 進來。
