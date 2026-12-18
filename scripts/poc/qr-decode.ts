/**
 * QR Decode POC — Taiwan 電子發票
 *
 * 用法: npx tsx scripts/poc/qr-decode.ts <image-path>
 * 預設: tests/fixtures/einvoices/sample-b2c-synthetic.png
 *
 * 目標：驗證 jsqr 能不能在拍照的小紙條 B2C 電子發票上抓到左右兩個 QR。
 * 策略：縮放到合理大小 + binarize + 多策略 crop；同時存中間圖檔供肉眼除錯。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import jsQR from 'jsqr';

interface Crop {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface DecodeAttempt {
  label: string;
  payload: string | null;
  pixelDims: string;
}

const DEBUG_DIR = path.resolve('tmp/qr-debug');

async function decode(
  imgBuf: Buffer,
  label: string,
  crop: Crop | null,
  opts: { binarize?: boolean; maxDim?: number } = {},
): Promise<DecodeAttempt> {
  let pipeline = sharp(imgBuf).rotate();
  if (crop) pipeline = pipeline.extract(crop);
  if (opts.maxDim) {
    pipeline = pipeline.resize({
      width: opts.maxDim,
      height: opts.maxDim,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }
  pipeline = pipeline.normalise();
  if (opts.binarize) pipeline = pipeline.threshold(140);

  // 存 debug 圖
  await pipeline.clone().toFile(path.join(DEBUG_DIR, `${label}.png`));

  const { data, info } = await pipeline
    .toColorspace('srgb')
    .removeAlpha()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (data.length !== info.width * info.height * 4) {
    return { label, payload: null, pixelDims: `${info.width}×${info.height} BAD` };
  }

  const result = jsQR(new Uint8ClampedArray(data), info.width, info.height, {
    inversionAttempts: 'attemptBoth',
  });
  return {
    label,
    payload: result?.data ?? null,
    pixelDims: `${info.width}×${info.height}`,
  };
}

async function main() {
  const inputPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve('tests/fixtures/einvoices/sample-b2c-synthetic.png');

  await mkdir(DEBUG_DIR, { recursive: true });
  console.log(`▶ 讀取: ${inputPath}`);
  console.log(`▶ Debug 圖檔: ${DEBUG_DIR}\n`);
  const imgBuf = await readFile(inputPath);
  const meta = await sharp(imgBuf).rotate().metadata();
  const w = meta.width!;
  const h = meta.height!;
  console.log(`原圖: ${w}×${h}px\n`);

  // 基於肉眼觀察：收據佔中央，QR 在收據下半。給 4 種 crop:
  // 1. 整張縮小
  // 2. 中央收據區（取消相機背景）
  // 3. 收據下半部左 QR
  // 4. 收據下半部右 QR
  // 每組都做 binarize / not-binarize 兩版

  const cropMap: Record<string, Crop | null> = {
    full: null,
    'receipt-area': {
      left: Math.floor(w * 0.18),
      top: Math.floor(h * 0.13),
      width: Math.floor(w * 0.55),
      height: Math.floor(h * 0.65),
    },
    'qr-band': {
      left: Math.floor(w * 0.18),
      top: Math.floor(h * 0.55),
      width: Math.floor(w * 0.55),
      height: Math.floor(h * 0.25),
    },
    'qr-left': {
      left: Math.floor(w * 0.2),
      top: Math.floor(h * 0.55),
      width: Math.floor(w * 0.27),
      height: Math.floor(h * 0.25),
    },
    'qr-right': {
      left: Math.floor(w * 0.45),
      top: Math.floor(h * 0.55),
      width: Math.floor(w * 0.27),
      height: Math.floor(h * 0.25),
    },
  };

  const tasks: Array<Promise<DecodeAttempt>> = [];
  for (const [name, crop] of Object.entries(cropMap)) {
    tasks.push(decode(imgBuf, `${name}_raw`, crop, { maxDim: 1200 }));
    tasks.push(decode(imgBuf, `${name}_bin`, crop, { maxDim: 1200, binarize: true }));
  }

  const results = await Promise.all(tasks);
  const found = new Map<string, DecodeAttempt>();
  for (const r of results) {
    const status = r.payload ? '✓ 解到' : '✗';
    console.log(`  · ${r.label.padEnd(22)} ${r.pixelDims.padEnd(12)} ${status}`);
    if (r.payload && !found.has(r.payload)) found.set(r.payload, r);
  }

  console.log(`\n📦 解到 ${found.size} 個唯一 QR payload:\n`);
  let i = 0;
  for (const [payload, r] of found) {
    i++;
    console.log(`── QR #${i} (從 ${r.label}) ────────────`);
    console.log(`Length: ${payload.length} chars`);
    console.log(`Text:   ${JSON.stringify(payload)}`);
    console.log('');
  }
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
