/**
 * 圖片預處理：旋轉校正 + 壓縮到 ≤ 2MB（Drive `files.copy` OCR 對源檔有 2MB 上限）。
 *
 * 不做 CLAHE / 二值化：Drive OCR 自有 preprocessing pipeline，餵自然照片更準。
 */

import sharp from 'sharp';
import { sharpLimit } from '@/lib/image/sharp-limit';

export const MAX_BYTES = 2 * 1024 * 1024; // 2MB

export type PreprocessResult = {
  buffer: Buffer;
  fileSize: number;
  width: number;
  height: number;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
};

/**
 * 處理圖檔：
 * 1. EXIF 旋轉自動校正
 * 2. 若超過 2MB，逐步壓縮（先縮 maxSide 再降 quality）
 *
 * 始終輸出 JPEG（OCR 友善 + 壓縮率高），除非原檔是 PNG 且尺寸夠小才保留。
 */
export async function preprocessImage(input: Buffer): Promise<PreprocessResult> {
  return sharpLimit(async () => {
    let pipeline = sharp(input).rotate(); // EXIF 旋轉
    let metadata = await sharp(input).rotate().metadata();
    let width = metadata.width ?? 0;
    let height = metadata.height ?? 0;

    // 太大才縮（避免 over-process 小檔失真）
    let maxSide = Math.max(width, height);
    if (maxSide > 2400) {
      pipeline = pipeline.resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true });
      maxSide = 2400;
    }

    // 起始 quality
    let quality = 85;
    let buffer = await pipeline.jpeg({ quality, progressive: true }).toBuffer();

    // 還超過 2MB → 降 quality / 縮 maxSide 直到符合
    while (buffer.length > MAX_BYTES && quality >= 50) {
      quality -= 10;
      buffer = await sharp(input)
        .rotate()
        .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality, progressive: true })
        .toBuffer();
    }

    // 還超過 → 縮尺寸再來
    while (buffer.length > MAX_BYTES && maxSide > 1200) {
      maxSide -= 200;
      quality = 80;
      buffer = await sharp(input)
        .rotate()
        .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality, progressive: true })
        .toBuffer();
    }

    // 拿最終 metadata
    metadata = await sharp(buffer).metadata();
    width = metadata.width ?? width;
    height = metadata.height ?? height;

    if (buffer.length > MAX_BYTES) {
      throw new Error(
        `圖片無法壓縮到 ${MAX_BYTES} 以下（最終 ${buffer.length} bytes）—— 圖片尺寸或內容異常`,
      );
    }

    return {
      buffer,
      fileSize: buffer.length,
      width,
      height,
      mimeType: 'image/jpeg',
    };
  });
}
