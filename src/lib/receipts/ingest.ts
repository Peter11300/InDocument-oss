/**
 * 收據圖片 → 待確認草稿（PENDING_REVIEW）的共用流程。
 * 網頁直傳（/api/receipts/upload）走這裡；之後新增收單管道也要呼叫這裡，避免兩份流程漂移。
 *
 * 流程：額度檢查 → 檔案驗證（大小、magic bytes）→ 壓縮 → 同租戶去重 → AI 辨識
 *       → 上傳 MinIO → transaction 建 PO + items + Attachment + AuditLog → 更新 KnownMerchant
 *
 * 呼叫端負責：登入／身分、限流。
 *
 * 注意：
 *   - 這裡沒有 scoped db，所有查詢都明寫 userId（呼叫端可能是沒有登入 session 的背景工作）。
 *   - 辨識在上傳 MinIO 之前：額度在辨識時才會被擋下，先辨識可避免留下孤兒檔。
 *   - 到期日在建單時就依供應商付款條件計算，確認時再依最新條件重算（confirm-draft.ts）。
 */

import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { fileTypeFromBuffer } from 'file-type';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { uploadFile } from '@/lib/storage-minio';
import { preprocessImage, MAX_BYTES as MAX_COMPRESSED_BYTES } from '@/lib/extract/image-preprocess';
import { heicToJpeg } from '@/lib/image/heic';
import { preprocessForVision } from '@/lib/image/preprocess';
import { tryVisionExtract, type VisionExtractResult } from '@/lib/drive/vision-pipeline';
import { validate } from '@/lib/extract/validate';
import { maskRawText } from '@/lib/extract/parse-result';
import { releaseDiscardedAttachment } from '@/lib/po/discarded-attachment';
import { nextOrderNumber } from '@/lib/po/order-number';
import { draftDueDate } from '@/lib/po/draft-due-date';
import { writeAuditLog } from '@/lib/audit-log';
import { capConfidence, draftAmounts } from '@/lib/po/draft-amounts';
import { resolveOrCreateSupplier } from '@/lib/drive/sync';
import { checkDailyOcrQuota } from '@/lib/ocr-quota';
import { GeminiBudgetExceededError } from '@/lib/gemini-budget';
import { getTaiwanDateIso } from '@/lib/taiwan-time';
import { env } from '@/lib/env';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

export interface IngestInput {
  userId: string;
  buffer: Buffer;
  /** 原始檔名（只用來組 MinIO 檔名） */
  fileName: string;
  /**
   * AI 未設定或額度用完時：false（網頁預設）→ 回錯誤、不建單；
   * true（照片無法請使用者重傳的管道）→ 照片已經傳出來了，照樣存圖並建一張不辨識的低信任草稿。
   */
  keepWithoutRecognition?: boolean;
  /**
   * 暫時性的限制（每分鐘上限、上游冷卻、計數器暫時不可用）預設回 OCR_TEMPORARILY_UNAVAILABLE 讓呼叫端稍後重試；
   * 最後一次重試時設 true，才把照片存成不辨識的草稿（照片不可遺失）。
   */
  skipRecognitionOnTransient?: boolean;
}

/** 過一下就會恢復的額度限制：不可因此把照片永久存成「不辨識」 */
const TRANSIENT_BUDGET_SCOPES = new Set(['global_rpm', 'upstream_quota', 'storage_unavailable']);

export interface IngestSuccess {
  ok: true;
  purchaseOrderId: string;
  orderNumber: string | null;
  confidenceLevel: 'high' | 'medium' | 'low';
  recognized: boolean;
  /** AI 未設定或額度用完，這張沒有送辨識（只會在 keepWithoutRecognition 時出現） */
  recognitionSkipped: boolean;
  /** 有送辨識但 AI 服務本身出錯（帳務、金鑰、網路…），不是照片的問題 */
  aiServiceFailed: boolean;
  quotaRemaining: number;
  supplierId: string;
  total: number;
  dueDate: Date;
}

export interface IngestFailure {
  ok: false;
  code:
    | 'OCR_NOT_CONFIGURED'
    | 'OCR_DAILY_QUOTA_EXCEEDED'
    | 'OCR_QUOTA_EXCEEDED'
    | 'OCR_TEMPORARILY_UNAVAILABLE'
    | 'EMPTY_FILE'
    | 'FILE_TOO_LARGE'
    | 'UNSUPPORTED_MIME'
    | 'DUPLICATE_RECEIPT'
    | 'DUPLICATE_INVOICE';
  message: string;
  /** 對應的 HTTP 狀態 */
  status: number;
  details?: Record<string, unknown>;
}

export type IngestResult = IngestSuccess | IngestFailure;

const fail = (
  code: IngestFailure['code'],
  message: string,
  status: number,
  details?: Record<string, unknown>,
): IngestFailure => ({ ok: false, code, message, status, ...(details ? { details } : {}) });

export async function ingestReceiptImage({
  userId,
  buffer,
  fileName,
  keepWithoutRecognition = false,
  skipRecognitionOnTransient = false,
}: IngestInput): Promise<IngestResult> {
  // 辨識不了時的原因（只有 keepWithoutRecognition 才會帶著它繼續建單）
  let skipReason: string | null = null;
  if (!env.GEMINI_API_KEY) {
    if (!keepWithoutRecognition) return fail('OCR_NOT_CONFIGURED', '系統尚未啟用 AI 辨識服務，請聯絡管理員', 503);
    skipReason = 'OCR_NOT_CONFIGURED';
  }
  const quota = await checkDailyOcrQuota(userId);
  if (quota.exceeded && !skipReason) {
    if (keepWithoutRecognition) skipReason = 'OCR_DAILY_QUOTA_EXCEEDED';
    else return fail(
      'OCR_DAILY_QUOTA_EXCEEDED',
      `已達今日辨識上限（${quota.limit} 張／日），明日 00:00 自動重置`,
      429,
      { used: quota.used, limit: quota.limit },
    );
  }

  const prepared = await validateAndCompress(buffer);
  if (!prepared.ok) return prepared;

  // 同租戶去重：明寫 userId，不依賴 scoped db
  const duplicate = await unsafePrisma.attachment.findFirst({
    // 捨棄的不算：誤按捨棄後要能用同一個檔案重新建單
    where: { userId, fileHash: prepared.fileHash, purchaseOrder: { discardedAt: null } },
    select: { purchaseOrderId: true },
  });
  if (duplicate) {
    return fail('DUPLICATE_RECEIPT', '這張收據圖片已經上傳辨識過了', 409, {
      purchaseOrderId: duplicate.purchaseOrderId,
    });
  }

  let vision: VisionExtractResult;
  if (skipReason) {
    vision = { source: 'fallback-needed', reason: skipReason, rawResponse: null };
  } else {
    try {
      const visionPp = await preprocessForVision(prepared.readable);
      vision = await tryVisionExtract(visionPp.buffer, { userId });
    } catch (e) {
      if (!(e instanceof GeminiBudgetExceededError)) throw e;
      if (!keepWithoutRecognition) return fail('OCR_QUOTA_EXCEEDED', e.message, 429, { scope: e.scope });
      if (TRANSIENT_BUDGET_SCOPES.has(e.scope) && !skipRecognitionOnTransient) {
        return fail('OCR_TEMPORARILY_UNAVAILABLE', e.message, 503, { scope: e.scope });
      }
      skipReason = `OCR_QUOTA_EXCEEDED:${e.scope}`;
      vision = { source: 'fallback-needed', reason: skipReason, rawResponse: null };
    }
  }

  const minioFileName = `${(fileName || `receipt-${Date.now()}`).replace(/\.[^.]+$/, '')}.jpg`;
  const uploaded = await uploadFile({
    userId,
    buffer: prepared.compressed,
    fileName: minioFileName,
    mimeType: 'image/jpeg',
  });

  const draft = await buildDraftFields(userId, vision);
  try {
    const po = await createDraftPo(userId, draft, vision, { ...uploaded, fileName: minioFileName });
    await rememberMerchant(userId, draft.supplierId, vision);
    return {
      ok: true,
      purchaseOrderId: po.id,
      orderNumber: po.orderNumber,
      confidenceLevel: draft.confidenceLevel,
      recognized: vision.source === 'vision',
      recognitionSkipped: skipReason !== null,
      aiServiceFailed: vision.source !== 'vision' && vision.reason.startsWith('GEMINI_VISION_FAILED'),
      quotaRemaining: Math.max(0, quota.remaining - (skipReason ? 0 : 1)),
      supplierId: draft.supplierId,
      total: Number(draft.total),
      dueDate: po.dueDate,
    };
  } catch (e) {
    // 同一張圖並行上傳：兩邊都通過了去重檢查，後到的撞到附件的唯一索引
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === 'P2002' &&
      String(e.meta?.target ?? '').includes('storageKey')
    ) {
      const winner = await unsafePrisma.attachment.findFirst({
        where: { userId, fileHash: prepared.fileHash },
        select: { purchaseOrderId: true },
      });
      return fail('DUPLICATE_RECEIPT', '這張收據圖片已經上傳辨識過了', 409, {
        purchaseOrderId: winner?.purchaseOrderId ?? null,
      });
    }
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === 'P2002' &&
      String(e.meta?.target ?? '').includes('invoiceNumber')
    ) {
      return fail('DUPLICATE_INVOICE', `發票號碼 ${draft.invoiceNumber ?? ''} 已存在於系統中，未重複建單`, 409);
    }
    throw e;
  }
}

/** readable：解得開的原尺寸圖（HEIC 已轉 JPEG），給辨識用 */
type Prepared = { ok: true; readable: Buffer; compressed: Buffer; fileHash: string };

async function validateAndCompress(raw: Buffer): Promise<Prepared | IngestFailure> {
  if (raw.length === 0) return fail('EMPTY_FILE', '檔案是空的', 400);
  if (raw.length > MAX_UPLOAD_BYTES) return fail('FILE_TOO_LARGE', '單張圖片不可超過 10MB', 413);

  // magic bytes 驗證（不信任副檔名或 Content-Type）
  const actualMime = (await fileTypeFromBuffer(raw))?.mime ?? '';
  if (!ALLOWED_MIME.has(actualMime)) {
    return fail(
      'UNSUPPORTED_MIME',
      `僅支援 JPG / PNG / WebP / HEIC 圖片格式${actualMime ? `（偵測到 ${actualMime}）` : ''}`,
      415,
    );
  }

  let readable: Buffer;
  let compressed: Awaited<ReturnType<typeof preprocessImage>>;
  try {
    readable = await heicToJpeg(raw);
    compressed = await preprocessImage(readable);
  } catch (e) {
    console.error('[receipts] 圖片讀不出來', actualMime, (e as Error).message);
    return fail('UNSUPPORTED_MIME', '這張圖片讀不出來，請重拍一張，或轉成 JPG 再上傳', 415);
  }
  if (compressed.fileSize > MAX_COMPRESSED_BYTES) {
    return fail('FILE_TOO_LARGE', '圖片壓縮後仍超過 2MB 上限', 413);
  }
  // 與 storage-minio 一致：hash 壓縮後的內容
  const fileHash = createHash('sha256').update(compressed.buffer).digest('hex');
  return { ok: true, readable, compressed: compressed.buffer, fileHash };
}

interface DraftFields {
  supplierId: string;
  orderDateIso: string;
  subtotal: string;
  taxAmount: string;
  total: string;
  taxRate: string;
  taxIncluded: boolean;
  notes: string | null;
  invoiceNumber: string | null;
  invoiceDate: Date | null;
  invoiceRandomCode: string | null;
  confidenceLevel: 'high' | 'medium' | 'low';
  ocrConfidence: Prisma.InputJsonValue;
  ocrResult: Prisma.InputJsonValue;
  items: Array<{
    itemName: string;
    unit: string;
    quantity: string;
    unitPrice: string;
    amount: string;
  }>;
}

async function buildDraftFields(userId: string, vision: VisionExtractResult): Promise<DraftFields> {
  const todayIso = getTaiwanDateIso();

  if (vision.source !== 'vision') {
    // 非電子發票或字跡模糊：仍保留圖片與待確認草稿，讓老闆對照原圖補填
    return {
      supplierId: await resolveOrCreateSupplier({ userId, matchedSupplierId: null, ocrSupplierName: null, ocrSupplierTaxId: null }),
      orderDateIso: todayIso,
      subtotal: '0',
      taxAmount: '0',
      total: '0',
      taxRate: '0.05',
      taxIncluded: false,
      notes: `直傳收據（AI 未能完整辨識：${vision.reason}），請對照原圖補填明細`,
      invoiceNumber: null,
      invoiceDate: null,
      invoiceRandomCode: null,
      confidenceLevel: 'low',
      ocrConfidence: {
        warnings: [
          {
            code: 'VISION_FALLBACK',
            field: 'overall',
            message: `無法自動辨識為台灣電子發票（${vision.reason}），請手動核對原圖`,
          },
        ],
        visionFallbackReason: vision.reason,
      },
      ocrResult: { fallbackReason: vision.reason },
      items: [],
    };
  }

  const result = vision.geminiResult;
  const knownSuppliers = await unsafePrisma.supplier.findMany({
    where: { userId },
    select: { id: true, name: true },
  });
  const validation = validate({ result, knownSuppliers });
  const { matchesFace, ...amounts } = draftAmounts(result);

  return {
    supplierId: await resolveOrCreateSupplier({
      userId,
      matchedSupplierId: validation.matchedSupplierId,
      ocrSupplierName: result.supplierName ?? null,
      ocrSupplierTaxId: result.supplierTaxId ?? null,
    }),
    orderDateIso: result.orderDate || todayIso,
    ...amounts,
    notes: result.notes ? maskRawText(result.notes) : null,
    invoiceNumber: vision.einvoiceFields.invoiceNumber,
    invoiceDate: vision.einvoiceFields.invoiceDate,
    invoiceRandomCode: vision.einvoiceFields.invoiceRandomCode,
    confidenceLevel: capConfidence(vision.einvoiceFields.confidenceLevel, matchesFace),
    ocrConfidence: {
      confidence: validation.confidence,
      warnings: validation.warnings,
      ocrSupplierName: result.supplierName ?? null,
      ocrSupplierTaxId: result.supplierTaxId ?? null,
      sumCheckOk: validation.sumCheckOk,
      documentType: vision.einvoiceFields.documentType,
      sellerTaxIdValid: vision.einvoiceFields.sellerTaxIdValid,
      confidenceReasons: vision.einvoiceFields.confidenceReasons,
    } as Prisma.InputJsonValue,
    ocrResult: result as unknown as Prisma.InputJsonValue,
  };
}

async function createDraftPo(
  userId: string,
  draft: DraftFields,
  vision: VisionExtractResult,
  file: { storageKey: string; fileSize: number; fileHash: string; fileName: string },
) {
  const orderDate = new Date(`${draft.orderDateIso}T12:00:00Z`);

  return unsafePrisma.$transaction(async (tx) => {
    const orderNumber = await nextOrderNumber(tx, userId, draft.orderDateIso);
    const po = await tx.purchaseOrder.create({
      data: {
        userId,
        supplierId: draft.supplierId,
        orderNumber,
        sourceType: 'OCR',
        status: 'PENDING_REVIEW',
        orderDate,
        dueDate: await draftDueDate(tx, userId, draft.supplierId, orderDate),
        subtotal: draft.subtotal,
        taxAmount: draft.taxAmount,
        total: draft.total,
        taxRate: draft.taxRate,
        taxIncluded: draft.taxIncluded,
        notes: draft.notes,
        invoiceNumber: draft.invoiceNumber,
        invoiceDate: draft.invoiceDate,
        invoiceRandomCode: draft.invoiceRandomCode,
        extractionMethod: vision.source === 'vision' ? 'einvoice-vision' : null,
        confidenceLevel: draft.confidenceLevel,
        ocrConfidence: draft.ocrConfidence,
        items: { create: draft.items },
      },
    });

    await releaseDiscardedAttachment(tx, userId, file.storageKey);
    await tx.attachment.create({
      data: {
        userId,
        purchaseOrderId: po.id,
        fileName: file.fileName,
        mimeType: 'image/jpeg',
        fileSize: file.fileSize,
        fileHash: file.fileHash,
        storageKey: file.storageKey,
        ocrStatus: vision.source === 'vision' ? 'done' : 'fallback',
        ocrProvider: `direct-upload+${env.EXTRACTOR_MODEL}-vision`,
        ocrResult: draft.ocrResult,
      },
    });

    try {
      await writeAuditLog(tx, {
        userId,
        action: 'PURCHASE_ORDER_CREATED',
        entityType: 'PurchaseOrder',
        entityId: po.id,
        diff: {
          after: {
            orderNumber,
            status: 'PENDING_REVIEW',
            total: String(draft.total),
            itemCount: draft.items.length,
          },
        },
      });
    } catch {
      // audit log 不阻斷業務（沿用原直傳路由行為）
    }

    return po;
  });
}

/** Best-effort 更新 KnownMerchant 緩存（統編 → 商家名稱 → 供應商） */
async function rememberMerchant(userId: string, supplierId: string, vision: VisionExtractResult) {
  if (vision.source !== 'vision') return;
  const { supplierTaxId: taxId, supplierName: name } = vision.geminiResult;
  if (!vision.einvoiceFields.sellerTaxIdValid || !taxId || !name) return;
  try {
    await unsafePrisma.knownMerchant.upsert({
      where: { userId_taxId: { userId, taxId } },
      create: { userId, taxId, name, supplierId, seenCount: 1, lastSeenAt: new Date() },
      update: { name, supplierId, seenCount: { increment: 1 }, lastSeenAt: new Date() },
    });
  } catch {
    // best-effort
  }
}
