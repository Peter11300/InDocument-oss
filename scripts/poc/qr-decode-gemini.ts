/**
 * QR Decode POC v5 — 用 Gemini Vision 直接讀 QR
 * 用法: npx tsx scripts/poc/qr-decode-gemini.ts <image-path>
 *
 * 思路：純 JS QR lib 對拍照 perspective 變形無能為力，但 Gemini Vision 看圖識字
 * 含 QR 內容辨識能力很強。直接餵原圖 + 明確 prompt。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { GoogleGenerativeAI } from '@google/generative-ai';

// 讀 .env 不依賴 dotenv，自己 parse
async function loadEnv() {
  const envContent = await readFile(path.resolve('.env'), 'utf-8');
  for (const line of envContent.split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.+)$/);
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const PROMPT = `這是一張台灣電子發票證明聯的照片，下方有左右兩個 QR Code。

⚠️ 極度重要：QR Code 的內容是 raw bit pattern，**你無法從像素直接解碼 QR pixels**。請不要從紙面印出的文字（發票號碼、日期、隨機碼等）猜測 QR payload — 那是錯誤的，QR payload 包含 hex 編碼金額、加密驗證碼等紙面看不到的欄位。

如果你不能精確讀出 QR Code 二進位內容，leftQrPayload / rightQrPayload 一律回 null（**不要編造、不要從紙面文字推導**）。

只回報你「真的看得到的紙面印刷文字」：

{
  "canDecodeQrPixels": "string — 老實說：'yes 我能讀 QR bit pattern' 或 'no 我只能 OCR 讀紙面文字'",
  "leftQrPayload": "string or null（只在 canDecodeQrPixels=yes 時填）",
  "rightQrPayload": "string or null（只在 canDecodeQrPixels=yes 時填）",
  "merchantName": "string or null（紙面印的商家名）",
  "invoiceNumber": "string or null（紙面印的發票號碼，移除 dash）",
  "invoicePeriod": "string or null（紙面印的期別）",
  "invoiceDateTime": "string or null（紙面印的開立時間）",
  "randomCode": "string or null（紙面印的隨機碼）",
  "sellerTaxId": "string or null（紙面印的賣方統編）",
  "totalAmount": "number or null（紙面印的總計）"
}`;

async function main() {
  await loadEnv();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY missing');

  const inputPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve('tests/fixtures/einvoices/sample-b2c-synthetic.png');

  console.log(`▶ ${inputPath}`);
  let imgBuf = await readFile(inputPath);

  // 預處理：縮到 ≤2MB / ≤1500px，同現有 pipeline
  const meta = await sharp(imgBuf).rotate().metadata();
  console.log(`  原圖: ${meta.width}×${meta.height}px, ${(imgBuf.length / 1024).toFixed(1)}KB`);
  imgBuf = await sharp(imgBuf)
    .rotate()
    .resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  console.log(`  預處理後: ${(imgBuf.length / 1024).toFixed(1)}KB`);

  const client = new GoogleGenerativeAI(apiKey);
  const model = client.getGenerativeModel({
    model: process.env.EXTRACTOR_MODEL || 'gemini-2.5-flash',
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1,
      maxOutputTokens: 8192,
      // 關掉 thinking mode，避免吃光 token budget；2.5 Flash 才有效
      thinkingConfig: { thinkingBudget: 0 },
    } as any,
  });

  console.log(`\n▶ 呼叫 ${process.env.EXTRACTOR_MODEL || 'gemini-2.5-flash'} (Vision)...`);
  const t0 = Date.now();
  const res = await model.generateContent([
    { text: PROMPT },
    {
      inlineData: {
        mimeType: 'image/jpeg',
        data: imgBuf.toString('base64'),
      },
    },
  ]);
  const elapsed = Date.now() - t0;
  console.log(`  耗時: ${elapsed}ms`);

  const text = res.response.text();
  console.log(`\n📦 Gemini 回應 (${text.length} chars):\n`);
  try {
    const parsed = JSON.parse(text);
    console.log(JSON.stringify(parsed, null, 2));

    console.log('\n── 評估 ──');
    if (parsed.leftQrPayload) {
      console.log(`✓ 左 QR 解到 ${parsed.leftQrPayload.length} chars`);
    } else {
      console.log('✗ 左 QR 沒解到');
    }
    if (parsed.rightQrPayload) {
      console.log(`✓ 右 QR 解到 ${parsed.rightQrPayload.length} chars`);
    } else {
      console.log('✗ 右 QR 沒解到');
    }
  } catch {
    console.log(text);
  }

  if (res.response.usageMetadata) {
    console.log('\n── Token 用量 ──');
    console.log(`  prompt: ${res.response.usageMetadata.promptTokenCount}`);
    console.log(`  completion: ${res.response.usageMetadata.candidatesTokenCount}`);
    console.log(`  total: ${res.response.usageMetadata.totalTokenCount}`);
  }
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
