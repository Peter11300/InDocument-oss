import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { preprocessImage } from '@/lib/extract/image-preprocess';
import { heicToJpeg } from '../heic';

// 合成圖（heif-enc 產生）：左上紅、右上綠、左下藍、右下白，640×480
const HEIC = readFileSync('tests/fixtures/images/quad.heic');
// 同一張圖，但像手機直拍那樣「轉 90 度存、用標記轉正」
const ROTATED = readFileSync('tests/fixtures/images/quad-rotated.heic');
const jpeg = () => sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } }).jpeg().toBuffer();

/** 缺尺寸資訊：解碼函式庫會在自己的 callback 裡丟例外，原本的 promise 永遠沒有結果 */
function hangingHeic() {
  const b = Buffer.from(HEIC);
  b.write('free', b.indexOf('ispe'), 'latin1');
  return b;
}

describe('heicToJpeg', () => {
  it.each([['一般', HEIC], ['帶旋轉標記', ROTATED]])('手機的 HEIC 照片（%s）轉得出來，顏色與方向都對', async (_name, input) => {
    const { buffer, width, height } = await preprocessImage(await heicToJpeg(input));
    expect([width, height]).toEqual([640, 480]);
    const { data } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => [...data.subarray((y * 640 + x) * 3, (y * 640 + x) * 3 + 3)].map((v) => Math.round(v / 64));
    expect({ 左上: at(100, 100), 右上: at(540, 100), 左下: at(100, 380), 右下: at(540, 380) }).toEqual({
      左上: [3, 0, 0], 右上: [0, 3, 0], 左下: [0, 0, 3], 右下: [4, 4, 4],
    });
  });

  it('其他格式原封不動', async () => {
    const input = await jpeg();
    expect(await heicToJpeg(input)).toBe(input);
  });

  it('只解 JPEG、PNG、WebP：其他格式的解碼程式有漏洞，換了標記混進來也不能碰', async () => {
    const input = await jpeg();
    for (const ok of [input, await sharp(input).png().toBuffer(), await sharp(input).webp().toBuffer()]) {
      expect((await preprocessImage(ok)).width).toBe(10);
    }
    const avif = await sharp(input).avif().toBuffer();
    avif.write('mif1', 8, 'latin1'); // 檔案檢查會當成 HEIF 放行
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    for (const bad of [await heicToJpeg(avif), svg, await sharp(input).gif().toBuffer(), await sharp(input).tiff().toBuffer()]) {
      await expect(preprocessImage(bad)).rejects.toThrow('unsupported image format');
    }
  });

  it('壞照片連續進來：每張都要報錯，不能卡住後面的照片', async () => {
    const bad = [hangingHeic(), hangingHeic(), hangingHeic(), HEIC.subarray(0, 900), HEIC.subarray(0, 60)];
    const results = await Promise.allSettled(bad.map((b) => heicToJpeg(b)));
    expect(results.map((r) => r.status)).toEqual(bad.map(() => 'rejected'));
    expect((await preprocessImage(await jpeg())).width).toBe(10);
    expect((await heicToJpeg(HEIC)).length).toBeGreaterThan(0);
  }, 30_000); // 要開六次解碼執行緒，機器忙的時候超過預設的 5 秒

  it('解太久就放棄，下一張照常處理', async () => {
    await expect(heicToJpeg(HEIC, 1)).rejects.toThrow('逾時');
    expect((await heicToJpeg(HEIC)).length).toBeGreaterThan(0);
  });
});
