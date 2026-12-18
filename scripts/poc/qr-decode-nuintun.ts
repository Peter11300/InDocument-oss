/**
 * QR Decode POC v3 — 用 @nuintun/qrcode
 * 用法: npx tsx scripts/poc/qr-decode-nuintun.ts <image-path>
 */
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { Decoder, binarize } from '@nuintun/qrcode';

const DEBUG_DIR = path.resolve('tmp/qr-debug');

interface Crop {
  left: number;
  top: number;
  width: number;
  height: number;
}

async function decode(imgBuf: Buffer, label: string, crop: Crop | null): Promise<string | null> {
  let pipeline = sharp(imgBuf).rotate();
  if (crop) pipeline = pipeline.extract(crop);
  pipeline = pipeline
    .resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true })
    .normalise();

  await pipeline.clone().toFile(path.join(DEBUG_DIR, `nu-${label}.png`));

  // @nuintun/qrcode Decoder 需要 RGBA Uint8ClampedArray
  const { data, info } = await pipeline
    .toColorspace('srgb')
    .removeAlpha()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const decoder = new Decoder();
  try {
    const result = decoder.decode(new Uint8ClampedArray(data), info.width, info.height);
    return result?.data ?? null;
  } catch (e) {
    return null;
  }
}

async function main() {
  const inputPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve('tests/fixtures/einvoices/sample-b2c-synthetic.png');
  await mkdir(DEBUG_DIR, { recursive: true });

  console.log(`▶ ${inputPath}\n`);
  const imgBuf = await readFile(inputPath);
  const meta = await sharp(imgBuf).rotate().metadata();
  const w = meta.width!;
  const h = meta.height!;

  const crops: Record<string, Crop | null> = {
    full: null,
    'receipt-area': {
      left: Math.floor(w * 0.18),
      top: Math.floor(h * 0.13),
      width: Math.floor(w * 0.55),
      height: Math.floor(h * 0.7),
    },
    'qr-band': {
      left: Math.floor(w * 0.2),
      top: Math.floor(h * 0.6),
      width: Math.floor(w * 0.55),
      height: Math.floor(h * 0.22),
    },
    'qr-left': {
      left: Math.floor(w * 0.22),
      top: Math.floor(h * 0.6),
      width: Math.floor(w * 0.26),
      height: Math.floor(h * 0.22),
    },
    'qr-right': {
      left: Math.floor(w * 0.46),
      top: Math.floor(h * 0.6),
      width: Math.floor(w * 0.27),
      height: Math.floor(h * 0.22),
    },
  };

  const found = new Map<string, string>();
  for (const [name, crop] of Object.entries(crops)) {
    const r = await decode(imgBuf, name, crop);
    console.log(`  · ${name.padEnd(18)} ${r ? '✓ 解到 ' + r.length + ' chars' : '✗'}`);
    if (r && !found.has(r)) found.set(r, name);
  }

  console.log(`\n📦 解到 ${found.size} 個唯一 QR:\n`);
  let i = 0;
  for (const [payload, src] of found) {
    i++;
    console.log(`── QR #${i} (從 ${src}) ────────────`);
    console.log(`Length: ${payload.length}`);
    console.log(`Text:   ${JSON.stringify(payload)}`);
    console.log('');
  }
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
