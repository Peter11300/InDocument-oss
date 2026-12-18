/**
 * QR Decode POC v6 — Gemini Vision production prompt 雛形
 *
 * 目標：用一個 prompt + responseSchema 把所有需要的欄位一次抽出，並且
 *      - 自我分類文件類型（B2C 電子發票 / B2B / 收據 / 不確定）
 *      - 標出 confidence
 *      - 嚴格禁止幻想（特別是 QR pixel content）
 *      - 列出實際看得到的欄位（給上游 audit）
 *
 * 用法: npx tsx scripts/poc/qr-decode-gemini-v2.ts <image-path>
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';

async function loadEnv() {
  const envContent = await readFile(path.resolve('.env'), 'utf-8');
  for (const line of envContent.split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.+)$/);
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const SYSTEM_PROMPT = `你是台灣餐飲業進貨憑證辨識 agent。任務是從上傳的影像中抽取結構化欄位給進貨付款管理系統落地。

【絕對紀律】
1. ❌ 不准幻想 QR Code 內容：QR 是 raw bit pattern，你「無法 pixel-decode」。即使紙面有印發票號碼/日期/隨機碼，那是紙面 OCR 的結果，**不是** QR payload。任何時候都不要在輸出裡塞 QR payload 字串。
2. ❌ 不准猜測看不到的數字：金額、稅額只能從紙面實際印出的數字讀。看不到的欄位一律 null。
3. ❌ 不准把賣方名稱當買方統編、不准把日期算成今天，所有欄位嚴格從紙面讀。
4. ✅ 文件類型分類要誠實：分不清就回 "UNCERTAIN"。

【欄位語意】
- invoiceNumber：發票號碼（移除 dash，例 AB-12345678 → AB12345678）
- sellerTaxId：賣方統一編號，台灣 8 碼數字
- buyerTaxId：買方統編，B2B 三聯式才有；B2C 二聯式為 null
- totalAmount：含稅總額（紙面「總計」/ "TOTAL"）
- subtotal：未稅小計
- taxAmount：稅額
- items：商品明細列表；B2C 證明聯通常無明細，回空陣列；B2B 三聯式會列商品名/數量/單價
- documentType：EINVOICE_B2C（二聯式證明聯，無買方統編） / EINVOICE_B2B（三聯式有買方統編） / PAPER_RECEIPT（普通收據沒有發票號碼/QR 的） / OTHER（菜單、傳票等） / UNREADABLE（拍糊 / 反光 / 截到一半）
- confidence：high（所有關鍵欄位清晰）/ medium（部分欄位需要猜測）/ low（很多欄位不清楚）
- fieldsActuallyVisible：列出你「真的肉眼看得到」的欄位 key（用來給 server 端 audit，避免 hallucination）`;

const SCHEMA = {
  type: SchemaType.OBJECT,
  properties: {
    documentType: {
      type: SchemaType.STRING,
      enum: ['EINVOICE_B2C', 'EINVOICE_B2B', 'PAPER_RECEIPT', 'OTHER', 'UNREADABLE'],
    },
    confidence: { type: SchemaType.STRING, enum: ['high', 'medium', 'low'] },
    invoiceNumber: { type: SchemaType.STRING, nullable: true },
    invoiceDate: { type: SchemaType.STRING, nullable: true, description: 'YYYY-MM-DD' },
    invoicePeriod: { type: SchemaType.STRING, nullable: true, description: '例 115年03-04月' },
    randomCode: { type: SchemaType.STRING, nullable: true },
    sellerTaxId: { type: SchemaType.STRING, nullable: true },
    sellerName: { type: SchemaType.STRING, nullable: true },
    buyerTaxId: { type: SchemaType.STRING, nullable: true },
    totalAmount: { type: SchemaType.NUMBER, nullable: true },
    subtotal: { type: SchemaType.NUMBER, nullable: true },
    taxAmount: { type: SchemaType.NUMBER, nullable: true },
    taxRate: { type: SchemaType.NUMBER, nullable: true },
    items: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          name: { type: SchemaType.STRING },
          quantity: { type: SchemaType.NUMBER },
          unitPrice: { type: SchemaType.NUMBER },
          amount: { type: SchemaType.NUMBER },
        },
        required: ['name', 'quantity', 'unitPrice', 'amount'],
      },
    },
    notes: { type: SchemaType.STRING, nullable: true },
    fieldsActuallyVisible: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    rejectReason: {
      type: SchemaType.STRING,
      nullable: true,
      description: 'documentType=UNREADABLE/OTHER 時填具體原因，否則 null',
    },
  },
  required: ['documentType', 'confidence', 'items', 'fieldsActuallyVisible'],
} as const;

async function main() {
  await loadEnv();
  const apiKey = process.env.GEMINI_API_KEY!;
  const inputPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve('tests/fixtures/einvoices/sample-b2c-synthetic.png');

  console.log(`▶ ${inputPath}`);
  let imgBuf = await readFile(inputPath);
  imgBuf = await sharp(imgBuf)
    .rotate()
    .resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  console.log(`  預處理後: ${(imgBuf.length / 1024).toFixed(1)}KB\n`);

  const client = new GoogleGenerativeAI(apiKey);
  const model = client.getGenerativeModel({
    model: process.env.EXTRACTOR_MODEL || 'gemini-2.5-flash',
    systemInstruction: SYSTEM_PROMPT,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: SCHEMA,
      temperature: 0.1,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingBudget: 0 },
    } as any,
  });

  const t0 = Date.now();
  const res = await model.generateContent([
    { text: '請辨識這張影像並依 schema 輸出。' },
    { inlineData: { mimeType: 'image/jpeg', data: imgBuf.toString('base64') } },
  ]);
  const elapsed = Date.now() - t0;
  console.log(`▶ ${elapsed}ms\n`);

  const text = res.response.text();
  const parsed = JSON.parse(text);
  console.log(JSON.stringify(parsed, null, 2));

  // 驗證
  console.log('\n── 對比實際紙面 ──');
  const expected = {
    documentType: 'EINVOICE_B2C',
    invoiceNumber: 'AB12345678',
    sellerTaxId: '00001234',
    totalAmount: 350,
    randomCode: '4321',
  };
  for (const [k, v] of Object.entries(expected)) {
    const ok = (parsed as any)[k] === v;
    console.log(`  ${ok ? '✓' : '✗'} ${k}: expected ${v}, got ${(parsed as any)[k]}`);
  }

  if (res.response.usageMetadata) {
    const u = res.response.usageMetadata;
    console.log(`\n── Token: prompt ${u.promptTokenCount} + completion ${u.candidatesTokenCount} = ${u.totalTokenCount}`);
  }
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
