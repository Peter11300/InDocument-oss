import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { preprocessImage, MAX_BYTES } from '../image-preprocess';

/** 用 sharp 即時生成測試 buffer。 */
async function generateImage(
  width: number,
  height: number,
  opts: { quality?: number; format?: 'jpeg' | 'png' } = {},
): Promise<Buffer> {
  const channels = opts.format === 'png' ? 4 : 3;
  const bg = { r: 200, g: 220, b: 240, alpha: 1 };
  let pipeline = sharp({
    create: { width, height, channels, background: bg },
  });
  if (opts.format === 'png') {
    pipeline = pipeline.png();
  } else {
    pipeline = pipeline.jpeg({ quality: opts.quality ?? 90 });
  }
  return pipeline.toBuffer();
}

describe('preprocessImage', () => {
  it('小圖 (< 2MB) 直接通過，輸出 JPEG', async () => {
    const input = await generateImage(800, 600);
    const out = await preprocessImage(input);
    expect(out.fileSize).toBeLessThanOrEqual(MAX_BYTES);
    expect(out.mimeType).toBe('image/jpeg');
    expect(out.width).toBeGreaterThan(0);
    expect(out.height).toBeGreaterThan(0);
  });

  it('大圖（4000x3000）→ 縮到 ≤ 2400 邊長', async () => {
    const input = await generateImage(4000, 3000);
    const out = await preprocessImage(input);
    expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(2400);
    expect(out.fileSize).toBeLessThanOrEqual(MAX_BYTES);
  });

  it('PNG 輸入也能正確處理 → 輸出 JPEG', async () => {
    const input = await generateImage(1200, 900, { format: 'png' });
    const out = await preprocessImage(input);
    expect(out.mimeType).toBe('image/jpeg');
    expect(out.fileSize).toBeLessThanOrEqual(MAX_BYTES);
  });

  it('輸出 buffer 可被 sharp 重新讀（合法 JPEG）', async () => {
    const input = await generateImage(1000, 800);
    const out = await preprocessImage(input);
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe('jpeg');
  });
});
