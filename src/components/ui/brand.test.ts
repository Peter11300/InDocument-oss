import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { expect, test } from 'vitest';

const asset = (url: string) => readFileSync('public' + url.split('?')[0]);

test('主畫面圖示符合宣告尺寸與後台主色', async () => {
  const manifest = JSON.parse(asset('/brand/site.webmanifest').toString());
  expect(manifest.theme_color).toBe('#152f48');
  for (const icon of manifest.icons) {
    const { width, height } = await sharp(asset(icon.src)).metadata();
    expect(icon.sizes).toBe(`${width}x${height}`);
  }
});

test('各尺寸頁籤圖示都來自同一個品牌標誌', async () => {
  const svg = asset('/brand/logo-mark.svg');
  for (const size of [16, 32, 48]) {
    const png = asset(`/brand/favicon-${size}.png`);
    const pixels = await sharp(svg, { density: 288 }).resize(size).raw().toBuffer();
    // SVG anti-aliasing can vary slightly across operating systems.
    const actual = await sharp(png).raw().toBuffer();
    expect(actual.length).toBe(pixels.length);
    const error = pixels.reduce((sum, value, i) => sum + Math.abs(value - actual[i]), 0);
    expect(error / pixels.length).toBeLessThan(2);
    expect(asset('/favicon.ico').includes(png)).toBe(true);
  }
});
