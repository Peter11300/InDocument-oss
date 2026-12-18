/**
 * Phase 2A pipeline 整合 POC：
 *   image → preprocessForVision → extractEinvoiceFromImage → validators → confidence
 *
 * 用法: npx tsx scripts/poc/einvoice-pipeline.ts <image-path>
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

async function loadEnv() {
  const envContent = await readFile(path.resolve('.env'), 'utf-8');
  for (const line of envContent.split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.+)$/);
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

async function main() {
  await loadEnv();
  // 動態 import：env 必須先載入。tsx 對 .ts 路徑直接解析。
  const { preprocessForVision } = await import('../../src/lib/image/preprocess');
  const { extractEinvoiceFromImage } = await import('../../src/lib/extract/einvoice-vision');
  const {
    isValidTaiwanTaxId,
    isValidInvoiceNumber,
    isValidRandomCode,
    isReasonableInvoiceDate,
    checkTotalSum,
    checkItemsSum,
    computeFinalConfidence,
  } = await import('../../src/lib/extract/validators');

  const inputPath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve('tests/fixtures/einvoices/sample-b2c-synthetic.png');

  console.log(`▶ ${inputPath}\n`);
  const imgBuf = await readFile(inputPath);

  // 1. Preprocess
  console.log('1. preprocess...');
  const pp = await preprocessForVision(imgBuf);
  console.log(`   原圖 ${pp.metadata.originalWidth}×${pp.metadata.originalHeight}`);
  console.log(`   final ${pp.metadata.finalWidth}×${pp.metadata.finalHeight}`);
  console.log(`   耗時 ${pp.metadata.elapsedMs}ms\n`);

  await mkdir('tmp/qr-debug', { recursive: true });
  await writeFile('tmp/qr-debug/preprocessed.jpg', pp.buffer);
  console.log('   存 tmp/qr-debug/preprocessed.jpg 供肉眼比對\n');

  // 2. Vision extract
  console.log('2. Gemini Vision...');
  const t0 = Date.now();
  const { result, error, tokensIn, tokensOut, rawResponse } = await extractEinvoiceFromImage({
    imageBuffer: pp.buffer,
  });
  console.log(`   耗時 ${Date.now() - t0}ms, tokens ${tokensIn}+${tokensOut}\n`);

  if (!result) {
    console.log(`   ✗ 失敗: ${error}\n   raw: ${rawResponse?.slice(0, 200)}`);
    return;
  }

  console.log('  ', JSON.stringify(result, null, 2).split('\n').join('\n   '));

  // 3. Validators
  console.log('\n3. 業務規則驗證...');
  const taxIdValid = result.sellerTaxId ? isValidTaiwanTaxId(result.sellerTaxId) : true;
  const invoiceNumberValid = result.invoiceNumber ? isValidInvoiceNumber(result.invoiceNumber) : true;
  const randomCodeValid = result.randomCode ? isValidRandomCode(result.randomCode) : true;
  const dateRes = result.invoiceDate
    ? isReasonableInvoiceDate(new Date(result.invoiceDate))
    : { ok: true };
  const sumRes = checkTotalSum(result.subtotal ?? null, result.taxAmount ?? null, result.totalAmount ?? null);
  const itemsRes = checkItemsSum(result.items, result.subtotal ?? null);

  console.log(`   sellerTaxId checksum: ${taxIdValid ? '✓' : '✗ (suspect)'}`);
  console.log(`   invoiceNumber 格式:   ${invoiceNumberValid ? '✓' : '✗'}`);
  console.log(`   randomCode 格式:      ${randomCodeValid ? '✓' : '✗'}`);
  console.log(`   date 合理性:          ${dateRes.ok ? '✓' : `✗ ${dateRes.reason}`}`);
  console.log(`   total sum:            ${sumRes.ok ? '✓' : `✗ ${sumRes.reason}`}`);
  console.log(`   items sum:            ${itemsRes.ok ? '✓' : `✗ ${itemsRes.reason}`}`);

  // 4. Final confidence
  const final = computeFinalConfidence({
    geminiConfidence: result.confidence,
    taxIdValid,
    invoiceNumberValid,
    invoiceDateOk: dateRes.ok,
    sumOk: sumRes.ok,
    itemsSumOk: itemsRes.ok,
  });
  console.log(`\n4. 最終 confidence: ${final.level.toUpperCase()}`);
  if (final.reasons.length) console.log(`   warnings: ${final.reasons.join(', ')}`);

  // 5. Assertions（給 CI / smoke test 用）
  if (process.env.E2E_ASSERT === '1') {
    console.log('\n5. E2E assertions（E2E_ASSERT=1）...');
    const fail: string[] = [];
    const expect = (label: string, actual: unknown, expected: unknown) => {
      if (actual !== expected) {
        fail.push(`  ✗ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
      } else {
        console.log(`   ✓ ${label}`);
      }
    };

    expect('documentType', result.documentType, 'EINVOICE_B2C');
    expect('invoiceNumber', result.invoiceNumber, 'AB12345678');
    expect('totalAmount', result.totalAmount, 350);
    expect('randomCode', result.randomCode, '4321');
    expect('sellerTaxId', result.sellerTaxId, '00001234');
    expect('sellerTaxId checksum', taxIdValid, false); // POS 內部碼，預期 fail
    expect('invoiceNumber format', invoiceNumberValid, true);
    expect('finalConfidence', final.level, 'medium'); // taxId fail 降一級
    expect('items empty (B2C 無明細)', result.items.length, 0);

    if (fail.length > 0) {
      console.log(`\n💥 ${fail.length} assertions failed:`);
      fail.forEach((f) => console.log(f));
      process.exit(1);
    }
    console.log('\n✓ all assertions passed');
  }
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
