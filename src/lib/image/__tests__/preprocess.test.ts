import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { preprocessForVision } from '../preprocess';

// 產一張測試圖（純色 jpg），sharp 在 Node 直接 in-memory 生成
async function makeTestImage(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 240, g: 240, b: 235 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('preprocessForVision', () => {
  it('小圖（500×500）不放大，輸出尺寸 ≤ 1536', async () => {
    const input = await makeTestImage(500, 500);
    const out = await preprocessForVision(input);
    expect(out.metadata.originalWidth).toBe(500);
    expect(out.metadata.originalHeight).toBe(500);
    expect(out.metadata.finalWidth).toBeLessThanOrEqual(1536);
    expect(out.metadata.finalHeight).toBeLessThanOrEqual(1536);
    expect(out.metadata.finalWidth).toBe(500);
  });

  it('大圖（3000×4000）縮到 ≤ 1536，維持 aspect ratio', async () => {
    const input = await makeTestImage(3000, 4000);
    const out = await preprocessForVision(input);
    expect(out.metadata.finalWidth).toBeLessThanOrEqual(1536);
    expect(out.metadata.finalHeight).toBeLessThanOrEqual(1536);
    // 高 > 寬，所以高應該打到 1536，寬按比例縮
    expect(out.metadata.finalHeight).toBe(1536);
    const expectedW = Math.round((1536 / 4000) * 3000);
    expect(Math.abs(out.metadata.finalWidth - expectedW)).toBeLessThanOrEqual(1);
  });

  it('輸出 buffer 為合法 JPEG', async () => {
    const input = await makeTestImage(800, 1000);
    const out = await preprocessForVision(input);
    // JPEG SOI marker
    expect(out.buffer[0]).toBe(0xff);
    expect(out.buffer[1]).toBe(0xd8);
    // sharp 應該能反讀
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe('jpeg');
  });

  it('elapsedMs > 0（sanity check）', async () => {
    const input = await makeTestImage(1000, 1000);
    const out = await preprocessForVision(input);
    expect(out.metadata.elapsedMs).toBeGreaterThan(0);
    expect(out.metadata.elapsedMs).toBeLessThan(5000); // 5s 內
  });
});
