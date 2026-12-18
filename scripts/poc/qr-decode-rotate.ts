/**
 * QR Decode POC v4 — rotation sweep + 多 lib 並聯
 * 用法: npx tsx scripts/poc/qr-decode-rotate.ts <image-path>
 *
 * 策略：對 receipt-area crop 做 -10° ~ +10° 旋轉，每個角度餵 jsqr + @nuintun，找到就停。
 */
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import jsQR from 'jsqr';
import { Decoder } from '@nuintun/qrcode';

const DEBUG_DIR = path.resolve('tmp/qr-debug');
const decoder = new Decoder();

interface Crop {
  left: number;
  top: number;
  width: number;
  height: number;
}

async function attemptOne(
  imgBuf: Buffer,
  label: string,
  crop: Crop,
  rotation: number,
): Promise<string | null> {
  let pipeline = sharp(imgBuf).rotate().extract(crop);
  if (rotation !== 0) {
    pipeline = pipeline.rotate(rotation, { background: { r: 255, g: 255, b: 255, alpha: 1 } });
  }
  pipeline = pipeline
    .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
    .normalise();

  // 存最後一張 debug
  if (rotation === 0) {
    await pipeline.clone().toFile(path.join(DEBUG_DIR, `rot-${label}.png`));
  }

  const { data, info } = await pipeline
    .toColorspace('srgb')
    .removeAlpha()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // jsqr
  const j = jsQR(new Uint8ClampedArray(data), info.width, info.height, {
    inversionAttempts: 'attemptBoth',
  });
  if (j?.data) return `[jsqr]${j.data}`;

  // @nuintun fallback
  try {
    const n = decoder.decode(new Uint8ClampedArray(data), info.width, info.height);
    if (n?.data) return `[nuintun]${n.data}`;
  } catch {}

  return null;
}

async function tryRotations(
  imgBuf: Buffer,
  label: string,
  crop: Crop,
): Promise<{ payload: string; rotation: number } | null> {
  // 從 0 開始，往兩邊試
  const angles = [0, -2, 2, -4, 4, -6, 6, -8, 8, -10, 10, -1, 1, -3, 3, -5, 5];
  for (const rot of angles) {
    const r = await attemptOne(imgBuf, label, crop, rot);
    if (r) return { payload: r, rotation: rot };
  }
  return null;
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

  const crops: Record<string, Crop> = {
    'receipt-tight': {
      left: Math.floor(w * 0.18),
      top: Math.floor(h * 0.13),
      width: Math.floor(w * 0.55),
      height: Math.floor(h * 0.7),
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
    // 更寬鬆的 QR crop
    'qr-left-loose': {
      left: Math.floor(w * 0.18),
      top: Math.floor(h * 0.55),
      width: Math.floor(w * 0.32),
      height: Math.floor(h * 0.3),
    },
    'qr-right-loose': {
      left: Math.floor(w * 0.42),
      top: Math.floor(h * 0.55),
      width: Math.floor(w * 0.32),
      height: Math.floor(h * 0.3),
    },
  };

  const found = new Map<string, { src: string; rotation: number }>();
  for (const [name, crop] of Object.entries(crops)) {
    const r = await tryRotations(imgBuf, name, crop);
    if (r) {
      console.log(`  ✓ ${name.padEnd(18)} (rotation ${r.rotation}°) ${r.payload.length} chars`);
      const text = r.payload.replace(/^\[\w+\]/, '');
      if (!found.has(text)) found.set(text, { src: name, rotation: r.rotation });
    } else {
      console.log(`  ✗ ${name}`);
    }
  }

  console.log(`\n📦 解到 ${found.size} 個唯一 QR:\n`);
  let i = 0;
  for (const [payload, info] of found) {
    i++;
    console.log(`── QR #${i} (${info.src}, rot ${info.rotation}°) ──────`);
    console.log(`Length: ${payload.length}`);
    console.log(`Text:   ${JSON.stringify(payload)}`);
    console.log('');
  }
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
