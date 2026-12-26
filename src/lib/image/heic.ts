/**
 * 手機的 HEIC 照片 → JPEG。
 *
 * sharp 的預編譯版只解得開 AVIF，HEIC（HEVC 編碼）一律失敗（`source: bad seek`）。
 * iPhone 與部分 Android 用 Drive App 上傳的就是 HEIC。
 */
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileTypeFromBuffer } from 'file-type';
import pLimit from 'p-limit';
import sharp from 'sharp';
import { sharpLimit } from './sharp-limit';

/** next.config.mjs 的 outputFileTracingIncludes 會把它和 heic-decode 帶進正式版 */
const WORKER_PATH = path.join(process.cwd(), 'src/lib/image/heic-worker.mjs');
/** 解開後每像素 4 bytes；手機的 5,000 萬畫素模式實際是 8192×6144，再大就不收 */
const MAX_PIXELS = 52_000_000;
const DECODE_TIMEOUT_MS = 20_000;

type RawImage = { width: number; height: number; data: Uint8ClampedArray };

// ponytail: 一次只解一張，記憶體才不會爆（5,000 萬畫素一張約數百 MB）；同時上傳多到要排隊時再放寬
const heicLimit = pLimit(1);

/** 不是 HEIC 就原封不動回傳；解不開或逾時會丟錯 */
export async function heicToJpeg(input: Buffer, timeoutMs = DECODE_TIMEOUT_MS): Promise<Buffer> {
  const mime = (await fileTypeFromBuffer(input))?.mime ?? '';
  if (!/^image\/hei[cf]/.test(mime) || isAvif(input)) return input;

  return heicLimit(async () => {
    const { width, height, data } = await decodeInWorker(input, timeoutMs);
    return sharpLimit(() =>
      sharp(data, { raw: { width, height, channels: 4 } }).flatten({ background: '#fff' }).jpeg({ quality: 95 }).toBuffer(),
    );
  });
}

/** AVIF 的主標記可以是通用的 mif1，要看後面的相容標記。不收 AVIF：留給 sharp 擋掉（sharp-limit.ts） */
function isAvif(input: Buffer): boolean {
  return input.toString('latin1', 8, Math.min(input.readUInt32BE(0), 256)).includes('avif');
}

function decodeInWorker(input: Buffer, timeoutMs: number): Promise<RawImage> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_PATH, { workerData: { input, maxPixels: MAX_PIXELS } });
    let settle = () => reject(new Error('HEIC 解碼中斷'));
    const stop = (outcome: () => void) => {
      settle = outcome;
      void worker.terminate();
    };
    const timer = setTimeout(() => stop(() => reject(new Error('HEIC 解碼逾時'))), timeoutMs);
    worker.once('message', (image: RawImage) => stop(() => resolve(image)));
    worker.once('error', (e) => stop(() => reject(e)));
    // 一律等執行緒真的結束、記憶體還回來才給結果，下一張才輪得到
    worker.once('exit', () => {
      clearTimeout(timer);
      settle();
    });
  });
}
