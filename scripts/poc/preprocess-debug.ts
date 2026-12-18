/**
 * Debug preprocess.ts 哪一步卡住
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

async function main() {
  const inputPath = path.resolve('tests/fixtures/einvoices/sample-b2c-synthetic.png');
  console.log(`▶ ${inputPath}`);
  const imgBuf = await readFile(inputPath);
  console.log(`  原始 buffer ${(imgBuf.length / 1024).toFixed(1)}KB`);

  console.log('\n[1] sharp rotate ...');
  const t1 = Date.now();
  const rotated = await sharp(imgBuf).rotate().toBuffer();
  console.log(`    ${Date.now() - t1}ms, ${(rotated.length / 1024).toFixed(1)}KB`);

  console.log('\n[2] sharp metadata ...');
  const t2 = Date.now();
  const meta = await sharp(rotated).metadata();
  console.log(`    ${Date.now() - t2}ms, ${meta.width}×${meta.height}`);

  console.log('\n[3] 載入 OpenCV ...');
  const t3 = Date.now();
  const cvModule = await import('@techstark/opencv-js');
  const cv: any = (cvModule as any).default ?? cvModule;
  if (!cv.Mat) {
    await new Promise<void>((resolve) => {
      cv.onRuntimeInitialized = () => resolve();
    });
  }
  console.log(`    ${Date.now() - t3}ms`);

  console.log('\n[4] sharp resize → raw RGBA (800px work size) ...');
  const t4 = Date.now();
  const SCALE_MAX = 800;
  const ratio = Math.min(SCALE_MAX / meta.width!, SCALE_MAX / meta.height!, 1);
  const workW = Math.floor(meta.width! * ratio);
  const workH = Math.floor(meta.height! * ratio);
  const { data: rgbaBytes } = await sharp(rotated)
    .resize({ width: workW, height: workH, fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  console.log(`    ${Date.now() - t4}ms, ${workW}×${workH}, ${(rgbaBytes.length / 1024).toFixed(1)}KB`);

  console.log('\n[5] cv.matFromImageData ...');
  const t5 = Date.now();
  const src = cv.matFromImageData({
    data: new Uint8ClampedArray(rgbaBytes),
    width: workW,
    height: workH,
  });
  console.log(`    ${Date.now() - t5}ms, src ${src.rows}×${src.cols} channels=${src.channels()}`);

  console.log('\n[6] cvtColor RGBA→GRAY ...');
  const t6 = Date.now();
  const gray = new cv.Mat();
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  console.log(`    ${Date.now() - t6}ms`);

  console.log('\n[7] GaussianBlur ...');
  const t7 = Date.now();
  const blurred = new cv.Mat();
  cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
  console.log(`    ${Date.now() - t7}ms`);

  console.log('\n[8] Canny ...');
  const t8 = Date.now();
  const edges = new cv.Mat();
  cv.Canny(blurred, edges, 50, 150);
  console.log(`    ${Date.now() - t8}ms`);

  console.log('\n[9] findContours ...');
  const t9 = Date.now();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  cv.findContours(edges, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  console.log(`    ${Date.now() - t9}ms, found ${contours.size()} contours`);

  await mkdir('tmp/qr-debug', { recursive: true });

  // 存 edges 圖看看 Canny 抓到什麼
  const edgeData = new Uint8Array(edges.data);
  const edgeRgba = new Uint8Array(workW * workH * 4);
  for (let i = 0; i < workW * workH; i++) {
    edgeRgba[i * 4] = edgeData[i];
    edgeRgba[i * 4 + 1] = edgeData[i];
    edgeRgba[i * 4 + 2] = edgeData[i];
    edgeRgba[i * 4 + 3] = 255;
  }
  await sharp(Buffer.from(edgeRgba), { raw: { width: workW, height: workH, channels: 4 } })
    .png()
    .toFile('tmp/qr-debug/canny.png');
  console.log('    存 tmp/qr-debug/canny.png');

  // 列出 top 5 contour 面積
  console.log('\n[10] contour 面積 ranking:');
  const totalArea = workW * workH;
  const areas: Array<{ i: number; area: number; pct: number }> = [];
  for (let i = 0; i < contours.size(); i++) {
    const cnt = contours.get(i);
    const a = cv.contourArea(cnt);
    areas.push({ i, area: a, pct: (a / totalArea) * 100 });
    cnt.delete();
  }
  areas.sort((a, b) => b.area - a.area);
  for (const a of areas.slice(0, 5)) {
    console.log(`     #${a.i}: ${a.area.toFixed(0)} (${a.pct.toFixed(2)}% of total)`);
  }

  src.delete();
  gray.delete();
  blurred.delete();
  edges.delete();
  contours.delete();
  hierarchy.delete();

  console.log('\n✓ done');
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
