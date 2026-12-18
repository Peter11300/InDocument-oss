/**
 * POST /api/receipts/upload
 *
 * 免 Google Drive OAuth 的「直接拍照／上傳收據 → AI 辨識建單」端點。
 *
 * 為什麼需要：
 *   Google Drive 自動同步需要 `drive.readonly`（Google Restricted Scope，Testing 模式限 100 人，
 *   公開上線須通過年度 CASA Tier 2 審查）。提供內建直傳 MinIO + Gemini Vision 路線後，
 *   所有雲端多租戶使用者（不限人數）皆可一鍵拍照辨識建單，不再受 Google OAuth 審查與人數上限卡關。
 *
 * 流程：
 *   1. Rate limit（15 次 / 分 / user）+ 每租戶每日 OCR 額度檢查（OCR_DAILY_LIMIT_PER_USER）
 *   2. 檔案大小（≤ 10MB）+ `file-type` magic bytes 驗證（不信任瀏覽器 MIME）
 *   3. Sharp 限流前處理（MinIO 儲存版 ≤ 2MB + Vision 辨識版 ≤ 1536px）
 *   4. 同 user SHA-256 圖片去重（避免重複上傳浪費 Gemini 配額）
 *   5. 上傳 MinIO + Gemini Vision 辨識（若無法辨識為電子發票，仍建低信任待確認草稿供對照原圖填寫）
 *   6. Transaction 建立 PENDING_REVIEW PO（sourceType='OCR'）+ items + Attachment + AuditLog
 */

import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { fileTypeFromBuffer } from 'file-type';
import { withAuth } from '@/lib/api/with-auth';
import { ok, err } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { uploadFile } from '@/lib/storage-minio';
import { preprocessImage, MAX_BYTES as MAX_COMPRESSED_BYTES } from '@/lib/extract/image-preprocess';
import { preprocessForVision } from '@/lib/image/preprocess';
import { tryVisionExtract } from '@/lib/drive/vision-pipeline';
import { validate } from '@/lib/extract/validate';
import { isValidTaiwanTaxId } from '@/lib/extract/validators';
import { maskRawText } from '@/lib/extract/parse-result';
import { nextOrderNumber } from '@/lib/po/order-number';
import { writeAuditLog } from '@/lib/audit-log';
import { PLACEHOLDER_SUPPLIER_NAME } from '@/lib/drive/sync';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { checkDailyOcrQuota } from '@/lib/ocr-quota';
import { GeminiBudgetExceededError } from '@/lib/gemini-budget';
import { getTaiwanDateIso } from '@/lib/taiwan-time';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export const POST = withAuth(async (req, { db, user }) => {
  // 1. Rate limit
  const rl = checkRateLimit(`receipts-upload:${user.id}`, {
    limit: 15,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '上傳過於頻繁，請稍候再試');
  }

  // 2. 檢查系統是否已設定 Gemini API Key
  if (!env.GEMINI_API_KEY) {
    return err('OCR_NOT_CONFIGURED', '系統尚未啟用 AI 辨識服務，請聯絡管理員', 503);
  }

  // 3. 每租戶每日 OCR 額度檢查
  const quota = await checkDailyOcrQuota(user.id);
  if (quota.exceeded) {
    return err(
      'OCR_DAILY_QUOTA_EXCEEDED',
      `已達今日辨識上限（${quota.limit} 張／日），明日 00:00 自動重置`,
      429,
      { used: quota.used, limit: quota.limit },
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return err('INVALID_BODY', '無法解析上傳表單', 400);
  }

  const file = formData.get('file');
  if (!file || !(file instanceof File)) {
    return err('NO_FILE', '請選擇一張收據或發票圖片', 400);
  }
  if (file.size === 0) {
    return err('EMPTY_FILE', '檔案是空的', 400);
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return err('FILE_TOO_LARGE', '單張圖片不可超過 10MB', 413);
  }

  const rawBuf = Buffer.from(await file.arrayBuffer());

  // 4. Magic bytes 驗證（防偽造副檔名或 Content-Type）
  const detected = await fileTypeFromBuffer(rawBuf);
  const actualMime = detected?.mime ?? '';
  if (!ALLOWED_MIME.has(actualMime)) {
    return err(
      'UNSUPPORTED_MIME',
      `僅支援 JPG / PNG / WebP / HEIC 圖片格式${actualMime ? `（偵測到 ${actualMime}）` : ''}`,
      415,
    );
  }

  // 5. Sharp 限流前處理（MinIO 儲存版 ≤ 2MB + Vision 辨識版 ≤ 1536px）
  const compressed = await preprocessImage(rawBuf);
  if (compressed.fileSize > MAX_COMPRESSED_BYTES) {
    return err('FILE_TOO_LARGE', '圖片壓縮後仍超過 2MB 上限', 413);
  }

  // 6. 圖片雜湊去重（先比對壓縮後 hash，與 storage-minio 一致）
  const fileHash = createHash('sha256').update(compressed.buffer).digest('hex');
  const duplicateAtt = await db.attachment.findFirst({
    where: { fileHash },
    select: { id: true, purchaseOrderId: true },
  });
  if (duplicateAtt) {
    return err(
      'DUPLICATE_RECEIPT',
      '這張收據圖片已經上傳辨識過了',
      409,
      { purchaseOrderId: duplicateAtt.purchaseOrderId },
    );
  }

  // 7. 上傳 MinIO
  const baseName = (file.name || `receipt-${Date.now()}`).replace(/\.[^.]+$/, '');
  const minioFileName = `${baseName}.jpg`;
  const uploaded = await uploadFile({
    userId: user.id,
    buffer: compressed.buffer,
    fileName: minioFileName,
    mimeType: 'image/jpeg',
  });

  // 8. Gemini Vision 辨識（內部會再執行原子資料庫預扣，杜絕並發繞過與全站超支）
  const visionPp = await preprocessForVision(rawBuf);
  let visionAttempt: Awaited<ReturnType<typeof tryVisionExtract>>;
  try {
    visionAttempt = await tryVisionExtract(visionPp.buffer, { userId: user.id });
  } catch (e) {
    if (e instanceof GeminiBudgetExceededError) {
      return err('OCR_QUOTA_EXCEEDED', e.message, 429, { scope: e.scope });
    }
    throw e;
  }

  const knownSuppliers = await db.supplier.findMany({
    select: { id: true, name: true },
  });

  const todayIso = getTaiwanDateIso();

  let supplierId: string;
  let orderDateStr = todayIso;
  let subtotal = 0;
  let taxAmount = 0;
  let total = 0;
  let notes: string | null = null;
  let invoiceNumber: string | null = null;
  let invoiceDate: Date | null = null;
  let invoiceRandomCode: string | null = null;
  let confidenceLevel: 'high' | 'medium' | 'low' = 'low';
  let ocrConfidence: Prisma.InputJsonValue;
  let ocrResultJson: Prisma.InputJsonValue;
  let itemsCreate: Array<{
    itemName: string;
    unit: string;
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    amount: Prisma.Decimal;
  }> = [];

  if (visionAttempt.source === 'vision') {
    const result = visionAttempt.geminiResult;
    const validation = validate({ result, knownSuppliers });

    const subtotalRaw = (result.items ?? []).reduce(
      (s, it) => s + (it.quantity ?? 0) * (it.unitPrice ?? 0),
      0,
    );
    subtotal = Math.round(subtotalRaw);
    taxAmount = Math.round(result.taxAmount ?? 0);
    total = subtotal + taxAmount;
    orderDateStr = result.orderDate || todayIso;
    notes = result.notes ? maskRawText(result.notes) : null;
    invoiceNumber = visionAttempt.einvoiceFields.invoiceNumber;
    invoiceDate = visionAttempt.einvoiceFields.invoiceDate;
    invoiceRandomCode = visionAttempt.einvoiceFields.invoiceRandomCode;
    confidenceLevel = visionAttempt.einvoiceFields.confidenceLevel;

    supplierId = await resolveSupplier({
      userId: user.id,
      matchedSupplierId: validation.matchedSupplierId,
      ocrSupplierName: result.supplierName ?? null,
      ocrSupplierTaxId: result.supplierTaxId ?? null,
    });

    itemsCreate = (result.items ?? []).map((it) => ({
      itemName: it.itemName,
      unit: it.unit ?? '',
      quantity: new Prisma.Decimal(it.quantity ?? 0),
      unitPrice: new Prisma.Decimal(it.unitPrice ?? 0),
      amount: new Prisma.Decimal(Math.round((it.quantity ?? 0) * (it.unitPrice ?? 0))),
    }));

    ocrConfidence = {
      confidence: validation.confidence,
      warnings: validation.warnings,
      ocrSupplierName: result.supplierName ?? null,
      ocrSupplierTaxId: result.supplierTaxId ?? null,
      sumCheckOk: validation.sumCheckOk,
      documentType: visionAttempt.einvoiceFields.documentType,
      sellerTaxIdValid: visionAttempt.einvoiceFields.sellerTaxIdValid,
      confidenceReasons: visionAttempt.einvoiceFields.confidenceReasons,
    } as Prisma.InputJsonValue;
    ocrResultJson = result as unknown as Prisma.InputJsonValue;
  } else {
    // 非電子發票或字跡模糊：仍保留圖片與待確認草稿，讓老闆點進去對照圖片補填
    supplierId = await resolveSupplier({
      userId: user.id,
      matchedSupplierId: null,
      ocrSupplierName: null,
      ocrSupplierTaxId: null,
    });
    notes = `直傳收據（AI 未能完整辨識：${visionAttempt.reason}），請對照原圖補填明細`;
    ocrConfidence = {
      warnings: [
        {
          code: 'VISION_FALLBACK',
          field: 'overall',
          message: `無法自動辨識為台灣電子發票（${visionAttempt.reason}），請手動核對原圖`,
        },
      ],
      visionFallbackReason: visionAttempt.reason,
    } as Prisma.InputJsonValue;
    ocrResultJson = { fallbackReason: visionAttempt.reason } as Prisma.InputJsonValue;
  }

  const orderDate = new Date(`${orderDateStr}T12:00:00Z`);

  try {
    const created = await unsafePrisma.$transaction(async (tx) => {
      const orderNumber = await nextOrderNumber(tx, user.id, orderDateStr);
      const po = await tx.purchaseOrder.create({
        data: {
          userId: user.id,
          supplierId,
          orderNumber,
          sourceType: 'OCR',
          status: 'PENDING_REVIEW',
          orderDate,
          dueDate: orderDate,
          subtotal: new Prisma.Decimal(subtotal),
          taxAmount: new Prisma.Decimal(taxAmount),
          total: new Prisma.Decimal(total),
          taxRate: new Prisma.Decimal(0.05),
          taxIncluded: false,
          notes,
          invoiceNumber,
          invoiceDate,
          invoiceRandomCode,
          extractionMethod: visionAttempt.source === 'vision' ? 'einvoice-vision' : null,
          confidenceLevel,
          ocrConfidence,
          items: { create: itemsCreate },
        },
      });

      await tx.attachment.create({
        data: {
          userId: user.id,
          purchaseOrderId: po.id,
          fileName: minioFileName,
          mimeType: 'image/jpeg',
          fileSize: uploaded.fileSize,
          fileHash: uploaded.fileHash,
          storageKey: uploaded.storageKey,
          ocrStatus: visionAttempt.source === 'vision' ? 'done' : 'fallback',
          ocrProvider: `direct-upload+${env.EXTRACTOR_MODEL}-vision`,
          ocrResult: ocrResultJson,
        },
      });

      try {
        await writeAuditLog(tx, {
          userId: user.id,
          action: 'PURCHASE_ORDER_CREATED',
          entityType: 'PurchaseOrder',
          entityId: po.id,
          diff: {
            after: {
              orderNumber,
              status: 'PENDING_REVIEW',
              total: String(total),
              itemCount: itemsCreate.length,
            },
          },
        });
      } catch {
        // audit log 不阻斷業務
      }

      return po;
    });

    // Best-effort 更新 KnownMerchant 緩存
    if (
      visionAttempt.source === 'vision' &&
      visionAttempt.einvoiceFields.sellerTaxIdValid &&
      visionAttempt.geminiResult.supplierTaxId &&
      visionAttempt.geminiResult.supplierName
    ) {
      try {
        await unsafePrisma.knownMerchant.upsert({
          where: {
            userId_taxId: {
              userId: user.id,
              taxId: visionAttempt.geminiResult.supplierTaxId,
            },
          },
          create: {
            userId: user.id,
            taxId: visionAttempt.geminiResult.supplierTaxId,
            name: visionAttempt.geminiResult.supplierName,
            supplierId,
            seenCount: 1,
            lastSeenAt: new Date(),
          },
          update: {
            name: visionAttempt.geminiResult.supplierName,
            supplierId,
            seenCount: { increment: 1 },
            lastSeenAt: new Date(),
          },
        });
      } catch {
        // best-effort
      }
    }

    return ok(
      {
        purchaseOrderId: created.id,
        orderNumber: created.orderNumber,
        confidenceLevel,
        recognized: visionAttempt.source === 'vision',
        quotaRemaining: Math.max(0, quota.remaining - 1),
      },
      { status: 201 },
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return err(
        'DUPLICATE_INVOICE',
        `發票號碼 ${invoiceNumber ?? ''} 已存在於系統中，未重複建單`,
        409,
      );
    }
    throw e;
  }
});

async function resolveSupplier(args: {
  userId: string;
  matchedSupplierId: string | null;
  ocrSupplierName: string | null;
  ocrSupplierTaxId: string | null;
}): Promise<string> {
  if (args.ocrSupplierTaxId && isValidTaiwanTaxId(args.ocrSupplierTaxId)) {
    const byTaxId = await unsafePrisma.supplier.findFirst({
      where: { userId: args.userId, taxId: args.ocrSupplierTaxId },
      select: { id: true },
    });
    if (byTaxId) return byTaxId.id;
  }
  if (args.matchedSupplierId) return args.matchedSupplierId;

  const name = args.ocrSupplierName?.trim() || PLACEHOLDER_SUPPLIER_NAME;
  const existing = await unsafePrisma.supplier.findFirst({
    where: { userId: args.userId, name },
    select: { id: true },
  });
  if (existing) return existing.id;

  const created = await unsafePrisma.supplier.create({
    data: {
      userId: args.userId,
      name,
      taxId:
        args.ocrSupplierTaxId && isValidTaiwanTaxId(args.ocrSupplierTaxId)
          ? args.ocrSupplierTaxId
          : null,
      paymentTermType: 'CASH',
      paymentTermDays: 0,
      notes:
        name === PLACEHOLDER_SUPPLIER_NAME
          ? '系統 placeholder：請對照原圖設定供應商'
          : 'OCR 自動建立 — 請於 review 時確認 / 補齊資料',
    },
    select: { id: true },
  });
  return created.id;
}
