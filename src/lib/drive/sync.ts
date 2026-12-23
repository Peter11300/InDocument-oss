/**
 * syncUserDrive — 單一 user 的 Drive 同步 orchestrator。
 *
 * 流程：
 *   1. 取 Drive client + folderId
 *   2. 列出資料夾全部圖檔，扣掉 DriveFile 表已經有的
 *   3. 新檔（新的先做）＋該重試的，順序處理：
 *      a. download from Drive → Buffer
 *      b. preprocessImage (≤ 2MB)
 *      c. upload MinIO
 *      d. runDriveOcr (純文字)
 *      e. extractStructured (Gemini → JSON)
 *      f. validate (規則 confidence)
 *      g. Prisma transaction：建 DRAFT PO + Attachment + DriveFile
 *   4. 寫 driveLastSyncAt
 *
 * 單 user 內順序執行（不並行 OCR），保護 Anthropic / Gemini API 速率。
 * 跨 user 由上層 cron 用 p-limit 5 並行。
 *
 * 失敗策略：每檔 try/catch 隔離，失敗 → DriveFile.status='failed' + errorCode；不影響其他檔。
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { uploadFile } from '../storage-minio';
import type { drive_v3 } from 'googleapis/build/src/apis/drive';
import { withDriveAuth, needsReauth, DriveAuthInvalidError } from './oauth-client';
import { ensureInDocumentFolder, getCurrentFolderId } from './folder-bootstrap';
import { listFolderImages, type DriveFileEntry } from './list-folder-images';
import { downloadFile } from './download-file';
import { runDriveOcr } from './drive-ocr';
import { preprocessImage, MAX_BYTES } from '../extract/image-preprocess';
import { heicToJpeg } from '../image/heic';
import { preprocessForVision } from '../image/preprocess';
import { extractStructured } from '../extract/gemini-extractor';
import { validate } from '../extract/validate';
import { isValidTaiwanTaxId } from '../extract/validators';
import { maskRawText, type GeminiResult } from '../extract/parse-result';
import { nextOrderNumber } from '../po/order-number';
import { releaseDiscardedAttachment } from '../po/discarded-attachment';
import { draftDueDate } from '../po/draft-due-date';
import { capConfidence, draftAmounts } from '../po/draft-amounts';
import { getTaiwanDateIso } from '../taiwan-time';
import { tryVisionExtract, type VisionExtractSuccess } from './vision-pipeline';
import { checkDailyOcrQuota } from '../ocr-quota';
import { GeminiBudgetExceededError } from '../gemini-budget';
import { env } from '../env';

/** OCR 抓不到 supplierName 才用這個 fallback。一般情況都會用 OCR 抓到的廠商名建新 supplier。 */
const PLACEHOLDER_SUPPLIER_NAME = '（OCR 待確認廠商）';
/** 單輪單一使用者最多處理張數，避免單一帳號一次上傳數百張圖拖垮整體排程與 Gemini 配額 */
const MAX_FILES_PER_RUN = 10;
/** 拍了超過這麼久的照片：每天最多用掉一半額度（留給今天的收據），也不給「高信任」 */
const OLD_PHOTO_MS = 30 * 24 * 60 * 60 * 1000;
const isOldPhoto = (f: DriveFileEntry) => Date.now() - f.modifiedTime.getTime() > OLD_PHOTO_MS;
/** 超過 20MB 直接 skip（OCR 處不來） */
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
/** 失敗檔案重試冷卻（15 分鐘），避免壞檔每 5 分鐘就消耗一次 API 配額 */
const RETRY_COOLDOWN_MS = 15 * 60 * 1000;
const RETRY_MAX_WAIT_MS = 24 * 60 * 60 * 1000;
/** 不是照片本身的問題，原因解除後馬上可以重試 */
const NOT_THE_PHOTOS_FAULT = ['OCR_QUOTA_EXCEEDED', 'DRIVE_AUTH_INVALID'];

export type SyncResult = {
  userId: string;
  processed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  driveAuthInvalid?: boolean;
};

export async function syncUserDrive(userId: string): Promise<SyncResult> {
  const t0 = Date.now();
  try {
    return await withDriveAuth(userId, (drive) => syncWithClient(userId, drive, t0));
  } catch (err) {
    if (err instanceof DriveAuthInvalidError) {
      return { userId, processed: 0, failed: 0, skipped: 0, durationMs: Date.now() - t0, driveAuthInvalid: true };
    }
    throw err;
  }
}

async function syncWithClient(userId: string, drive: drive_v3.Drive, t0: number): Promise<SyncResult> {
  let processed = 0;
  let failed = 0;
  let skipped = 0;

  // 1. 取 folderId（自動 ensure）
  let folderId = await getCurrentFolderId(userId);
  if (!folderId) {
    const info = await ensureInDocumentFolder(userId);
    folderId = info.folderId;
  }

  // 2. 列出資料夾全部圖檔；處理過沒有只看 DriveFile 有沒有紀錄，不看時間（原因見 list-folder-images.ts）。
  //    失敗與做到一半的也算有紀錄，由 4b 依冷卻時間重試，不在這裡當新檔，否則每輪都會重跑一次耗額度
  const images = await listFolderImages(drive, folderId);
  const known = await prisma.driveFile.findMany({ where: { userId }, select: { id: true } });
  const knownIds = new Set(known.map((f) => f.id));
  const todoNew = images.filter((f) => !knownIds.has(f.id));

  // 4b. 抓該重試的失敗紀錄。processing 超過冷卻時間代表上次處理到一半程式就重啟了，一樣要撿回來。
  //     不設「幾天內」的下限：那會讓斷線超過幾天的人，照片再也補不回來
  const unfinished = await prisma.driveFile.findMany({
    where: {
      userId,
      status: { in: ['failed', 'processing'] },
      processedAt: { lte: new Date(Date.now() - RETRY_COOLDOWN_MS) },
    },
    orderBy: { processedAt: 'asc' },
    select: { id: true, fileName: true, driveModifiedTime: true, processedAt: true, errorCode: true, attempts: true },
  });
  const failedRecords = unfinished.filter(isDueForRetry).slice(0, MAX_FILES_PER_RUN);

  const todoRetry: DriveFileEntry[] = [];
  for (const rf of failedRecords) {
    try {
      const res = await drive.files.get({
        fileId: rf.id,
        fields: 'id,name,mimeType,modifiedTime,size,md5Checksum,trashed',
      });
      const data = res.data;
      if (data.id && data.mimeType?.startsWith('image/') && !data.trashed) {
        todoRetry.push({
          id: data.id,
          name: data.name ?? rf.fileName,
          mimeType: data.mimeType,
          modifiedTime: data.modifiedTime ? new Date(data.modifiedTime) : rf.driveModifiedTime,
          size: data.size ? Number(data.size) : null,
          md5Checksum: data.md5Checksum ?? null,
        });
      } else {
        await prisma.driveFile.update({ where: { id: rf.id }, data: GONE });
      }
    } catch (err) {
      if (needsReauth(err)) throw err;
      // 一定要改紀錄：原封不動的話它永遠排最前面，占滿名額後別的照片都輪不到
      const deleted = (err as { response?: { status?: number } }).response?.status === 404;
      await prisma.driveFile.update({ where: { id: rf.id }, data: deleted ? GONE : { processedAt: new Date() } });
    }
  }

  // 4c. 合併 newFiles + retry，去重並套用單輪配額與每日租戶配額上限（新檔優先，剩餘下輪自動接續）
  const quota = await checkDailyOcrQuota(userId);
  const allowedCount = Math.min(MAX_FILES_PER_RUN, quota.remaining);
  if (allowedCount <= 0) {
    return {
      userId,
      processed: 0,
      failed: 0,
      skipped: todoNew.length,
      durationMs: Date.now() - t0,
    };
  }

  // 一次補一大批舊照片（換手機、搬相簿、以前漏掉的）時，今天的收據不可以等到明天才辨識
  const oldAllowed = Math.max(0, quota.remaining - Math.ceil(quota.limit / 2));
  let oldTaken = 0;
  const seen = new Set<string>();
  const todo = [...todoNew, ...todoRetry]
    .filter((f) => {
      if (seen.has(f.id)) return false;
      seen.add(f.id);
      return !isOldPhoto(f) || ++oldTaken <= oldAllowed;
    })
    .slice(0, allowedCount);

  // 5. 抓 user 既有 supplier（給 fuzzy match）
  const knownSuppliers = await prisma.supplier.findMany({
    where: { userId },
    select: { id: true, name: true },
  });

  // 7. 順序處理每檔（觸發預算熔斷時立刻停止，不繼續消耗其他檔案）
  for (const f of todo) {
    try {
      await processOneFile({
        userId,
        driveFile: f,
        drive,
        knownSuppliers,
      });
      processed += 1;
    } catch (err: unknown) {
      if (err instanceof GeminiBudgetExceededError) {
        // 已標成 processing，不改回 failed 的話沒有任何一條路會再撿它
        await recordFailure(userId, f, 'OCR_QUOTA_EXCEEDED', err);
        if (err.isGlobal) throw err;
        skipped += 1;
        break;
      }
      const code = needsReauth(err) ? 'DRIVE_AUTH_INVALID' : errorCodeOf(err);
      if (FINAL_STATUS[code]) {
        skipped += 1;
      } else {
        failed += 1;
      }
      await recordFailure(userId, f, code, err);
      if (code === 'DRIVE_AUTH_INVALID') throw err;
    }
  }

  // 8. 只供畫面顯示與排程排序；沒輪到的照片沒有 DriveFile 紀錄，下一輪自然會再出現
  await prisma.user.update({ where: { id: userId }, data: { driveLastSyncAt: new Date() } });

  return {
    userId,
    processed,
    failed,
    skipped,
    durationMs: Date.now() - t0,
  };
}

/** 照片已從 Drive 刪除（或換成別的檔案），不再重試 */
const GONE = { status: 'skipped', errorCode: 'DRIVE_FILE_GONE' };

/** 每失敗一次間隔加倍，最長一天一次：一直辨識不了、甚至會讓程式當掉的照片，才不會吃光每天的 AI 額度 */
function isDueForRetry(f: { processedAt: Date; errorCode: string | null; attempts: number }): boolean {
  if (NOT_THE_PHOTOS_FAULT.includes(f.errorCode ?? '')) return true;
  const wait = Math.min(RETRY_COOLDOWN_MS * 2 ** Math.max(0, f.attempts - 1), RETRY_MAX_WAIT_MS);
  return Date.now() - f.processedAt.getTime() >= wait;
}

// ============================================================
// 單檔處理：下載 → 預處理 → 上傳 MinIO → Drive OCR → Gemini → 建單
// ============================================================

type ProcessOneFileArgs = {
  userId: string;
  driveFile: DriveFileEntry;
  drive: drive_v3.Drive;
  knownSuppliers: Array<{ id: string; name: string }>;
};

async function processOneFile({
  userId,
  driveFile,
  drive,
  knownSuppliers,
}: ProcessOneFileArgs): Promise<void> {
  // 0. 先 mark 'processing' — inbox/drafts UI 看得到「正在辨識中」狀態
  // recordFailure 會把 'processing' 改回 'failed'；processed transaction 會改成 'processed'。
  await prisma.driveFile.upsert({
    where: { id: driveFile.id },
    create: {
      id: driveFile.id,
      userId,
      fileName: driveFile.name,
      mimeType: driveFile.mimeType,
      driveModifiedTime: driveFile.modifiedTime,
      status: 'processing',
      attempts: 1,
    },
    update: { status: 'processing', errorCode: null, rawResponse: null, processedAt: new Date(), attempts: { increment: 1 } },
  });

  // 1. download（清單已經有大小，太大的不必抓；抓不完會逾時、一直重試）
  if ((driveFile.size ?? 0) > MAX_DOWNLOAD_BYTES) throw makeError('FILE_TOO_LARGE', `${driveFile.size} bytes`);
  const downloaded = await downloadFile(drive, driveFile.id);
  if (downloaded.length > MAX_DOWNLOAD_BYTES) {
    throw makeError('FILE_TOO_LARGE', `${downloaded.length} bytes`);
  }
  const rawBuf = await heicToJpeg(downloaded);

  // 2. preprocess（給 Drive OCR 用，壓到 ≤ 2MB；MinIO 也存這版做縮圖預覽）
  const processed = await preprocessImage(rawBuf);
  if (processed.fileSize > MAX_BYTES) {
    throw makeError('FILE_TOO_LARGE', `${processed.fileSize} bytes after preprocess`);
  }

  // 3. upload MinIO
  const minioFileName = driveFile.name.replace(/\.[^.]+$/, '') + '.jpg';
  const uploaded = await uploadFile({
    userId,
    buffer: processed.buffer,
    fileName: minioFileName,
    mimeType: 'image/jpeg',
  });

  // 4. 先試 Gemini Vision（v1.3 新路線）。成功 → 跳過 Drive OCR + 文字 Gemini。
  //    Vision 用獨立 preprocess（≤1536px 適合 Gemini Vision tile size）
  const visionPp = await preprocessForVision(rawBuf);
  const visionAttempt = await tryVisionExtract(visionPp.buffer, { userId });

  let result: GeminiResult;
  let validation: ReturnType<typeof validate>;
  let rawResponse: string | null;
  let extractionMethod: 'einvoice-vision' | 'ocr-text';
  let extractorProvider: string;
  let ocrProvider: string;
  let ocrRawText: string | null;
  let visionSuccess: VisionExtractSuccess | null = null;
  let extractionFallbackReason: string | null = null;

  if (visionAttempt.source === 'vision') {
    // ✓ Vision 成功路徑
    visionSuccess = visionAttempt;
    result = visionAttempt.geminiResult;
    rawResponse = visionAttempt.rawResponse;
    extractionMethod = 'einvoice-vision';
    extractorProvider = `${env.EXTRACTOR_MODEL}-vision`;
    ocrProvider = 'gemini-vision';
    ocrRawText = null; // Vision 不產生純文字 OCR

    // 還是用既有 fuzzy supplier match（taxId 精確 match 留給 Phase 2B）
    validation = validate({ result, knownSuppliers });
  } else {
    // ✗ Vision fallback → 走原本 Drive OCR + Gemini text
    extractionFallbackReason = visionAttempt.reason;
    extractionMethod = 'ocr-text';

    const ocr = await runDriveOcr({ drive, sourceFileId: driveFile.id });
    if (!ocr.rawText) {
      throw makeError('EMPTY_OCR_TEXT', `Drive OCR 回空字串 (vision fallback: ${extractionFallbackReason})`);
    }

    const extracted = await extractStructured({ rawText: ocr.rawText, userId });
    if (!extracted.result) {
      const raw = (extracted.rawResponse ?? '').slice(0, 1500);
      throw makeError(
        extracted.error?.split(':')[0] ?? 'GEMINI_FAILED',
        `${extracted.error ?? 'unknown'} (vision fallback: ${extractionFallbackReason})\n--- LLM RAW ---\n${raw}`,
      );
    }
    result = extracted.result;
    rawResponse = extracted.rawResponse;
    extractorProvider = env.EXTRACTOR_MODEL;
    ocrProvider = 'drive-builtin';
    ocrRawText = maskRawText(ocr.rawText);

    validation = validate({ result, knownSuppliers });
  }

  // 7. 計算金額與稅別（server-side 由品項重算，與確認時同一套算法）
  const totals = draftAmounts(result);

  // 8. Transaction：建 PO + items + Attachment + DriveFile
  // supplier 處理：
  //   1. 既有 supplier fuzzy match 到 → 用既有
  //   2. 沒 match 但 OCR 抓到名字 → 自動建新 supplier（待 user review 補資訊）
  //   3. OCR 抓不到名字 → fallback 「（OCR 待確認廠商）」placeholder
  const supplierId = await resolveOrCreateSupplier({
    userId,
    matchedSupplierId: validation.matchedSupplierId,
    ocrSupplierName: result.supplierName ?? null,
    ocrSupplierTaxId: result.supplierTaxId ?? null,
  });
  // 沒讀到日期 → 台灣今天（直接 new Date() 在台灣 08:00 前會落在 UTC 的前一天）
  const orderDate = new Date(`${result.orderDate ?? getTaiwanDateIso()}T12:00:00Z`);

  await prisma.$transaction(async (tx) => {
    // 進貨單號：用既有 nextOrderNumber 邏輯生 P-YYYYMMDD-NNN
    const orderNumber = await nextOrderNumber(
      tx,
      userId,
      orderDate.toISOString().slice(0, 10),
    );

    const po = await tx.purchaseOrder.create({
      data: {
        userId,
        supplierId,
        orderNumber,
        sourceType: 'DRIVE_AUTO',
        status: 'PENDING_REVIEW', // OCR 自動建立 → 待 user 確認轉正式
        driveFileId: driveFile.id,
        orderDate,
        // 依供應商付款條件；確認時再依最新條件重算（confirm-draft.ts）
        dueDate: await draftDueDate(tx, userId, supplierId, orderDate),
        subtotal: new Prisma.Decimal(totals.subtotal),
        taxAmount: new Prisma.Decimal(totals.taxAmount),
        total: new Prisma.Decimal(totals.total),
        taxRate: totals.taxRate,
        taxIncluded: totals.taxIncluded,
        notes: result.notes ? maskRawText(result.notes) : null,
        // 新 e-invoice 欄位（Vision path 才有，fallback path 為 null）
        invoiceNumber: visionSuccess?.einvoiceFields.invoiceNumber ?? null,
        invoiceDate: visionSuccess?.einvoiceFields.invoiceDate ?? null,
        invoiceRandomCode: visionSuccess?.einvoiceFields.invoiceRandomCode ?? null,
        extractionMethod,
        confidenceLevel: visionSuccess
          // 很久以前的照片多半已經手動登打過：要人看過才能確認，不可一鍵入帳記成兩次
          ? capConfidence(visionSuccess.einvoiceFields.confidenceLevel, totals.matchesFace && !isOldPhoto(driveFile))
          : null,
        ocrConfidence: {
          confidence: validation.confidence,
          warnings: validation.warnings,
          ocrSupplierName: result.supplierName ?? null,
          ocrSupplierTaxId: result.supplierTaxId ?? null,
          sumCheckOk: validation.sumCheckOk,
          // Vision path 額外資訊
          ...(visionSuccess && {
            documentType: visionSuccess.einvoiceFields.documentType,
            sellerTaxIdValid: visionSuccess.einvoiceFields.sellerTaxIdValid,
            confidenceReasons: visionSuccess.einvoiceFields.confidenceReasons,
          }),
          ...(extractionFallbackReason && { visionFallbackReason: extractionFallbackReason }),
        } as Prisma.InputJsonValue,
        ocrRawText,
        items: {
          create: totals.items,
        },
      },
    });

    await releaseDiscardedAttachment(tx, userId, uploaded.storageKey);
    const att = await tx.attachment.create({
      data: {
        userId,
        purchaseOrderId: po.id,
        fileName: minioFileName,
        mimeType: 'image/jpeg',
        fileSize: uploaded.fileSize,
        fileHash: uploaded.fileHash,
        storageKey: uploaded.storageKey,
        ocrStatus: 'done',
        ocrProvider: `${ocrProvider}+${extractorProvider}`,
        ocrResult: result as unknown as Prisma.InputJsonValue,
      },
    });

    // upsert：retry 場景下 DriveFile row 已存在 status='failed'，要 update 成 processed
    await tx.driveFile.upsert({
      where: { id: driveFile.id },
      create: {
        id: driveFile.id,
        userId,
        fileName: driveFile.name,
        mimeType: driveFile.mimeType,
        driveModifiedTime: driveFile.modifiedTime,
        fileHash: uploaded.fileHash,
        status: 'processed',
        ocrProvider,
        extractorProvider,
        attachmentId: att.id,
        rawResponse: rawResponse ? maskRawText(rawResponse).slice(0, 8000) : null,
      },
      update: {
        fileName: driveFile.name,
        mimeType: driveFile.mimeType,
        driveModifiedTime: driveFile.modifiedTime,
        fileHash: uploaded.fileHash,
        status: 'processed',
        ocrProvider,
        extractorProvider,
        errorCode: null,
        attachmentId: att.id,
        rawResponse: rawResponse ? maskRawText(rawResponse).slice(0, 8000) : null,
        processedAt: new Date(),
      },
    });
  });

  // Phase 2B：vision path 成功且 sellerTaxId 通過 checksum → 寫 KnownMerchant 緩存
  // best-effort：失敗 log 不擋（不在 transaction 內，PO 已建好）
  if (
    visionSuccess &&
    visionSuccess.einvoiceFields.sellerTaxIdValid &&
    result.supplierTaxId &&
    result.supplierName
  ) {
    try {
      await upsertKnownMerchant({
        userId,
        taxId: result.supplierTaxId,
        name: result.supplierName,
        supplierId,
      });
    } catch (e) {
      console.warn(
        `[sync] KnownMerchant upsert failed for taxId=${result.supplierTaxId}:`,
        (e as Error).message,
      );
    }
  }
}

// ============================================================
// Supplier resolution — fuzzy match 找不到就用 OCR 抓的名字自動建立
// ============================================================

type ResolveSupplierArgs = {
  userId: string;
  matchedSupplierId: string | null; // validate.ts fuzzy match 結果
  ocrSupplierName: string | null;
  ocrSupplierTaxId: string | null;
};

/** 辨識結果 → 供應商 id（找不到就建）。Drive 同步與收據直傳共用 */
export async function resolveOrCreateSupplier({
  userId,
  matchedSupplierId,
  ocrSupplierName,
  ocrSupplierTaxId,
}: ResolveSupplierArgs): Promise<string> {
  // 1. 統編精確 match 優先（最可靠的 identifier；統編是政府唯一發配的 8 碼 + checksum）
  //    通過 checksum 才信任：B2C 證明聯常印「賣方 00001234」這種 POS 內部碼，
  //    checksum 不過 → 不能拿來當 supplier match 依據
  const validTaxId = ocrSupplierTaxId && isValidTaiwanTaxId(ocrSupplierTaxId) ? ocrSupplierTaxId : null;
  if (validTaxId) {
    const byTaxId = await prisma.supplier.findFirst({
      where: { userId, taxId: validTaxId },
      select: { id: true },
    });
    if (byTaxId) return byTaxId.id;
  }

  // 2. fuzzy name match 找到 → 用既有。但兩邊統編都有且不同就是兩家公司（大明蔬果行／大成蔬果行），不可併帳
  if (matchedSupplierId) {
    const other = validTaxId
      ? await prisma.supplier.findFirst({
          where: { id: matchedSupplierId, userId, taxId: { not: null } },
          select: { id: true },
        })
      : null;
    if (!other) return matchedSupplierId;
  }

  const ocrName = ocrSupplierName?.trim() || null;

  // 3. OCR 抓不到名字 → fallback placeholder（不太會發生，prompts 強制要回 supplierName 才合理）
  if (!ocrName) {
    return ensureSupplierByName(userId, PLACEHOLDER_SUPPLIER_NAME, null, '系統 placeholder：OCR 沒抓到廠商名稱');
  }

  // 4. 用 OCR 名字自動建（待 user 在 review 時補/改）；若 taxId 合法一起寫入 Supplier.taxId
  //    Supplier.taxId 在 Phase 0 schema 加 unique，多筆 user 同統編會 throw — 但能走到這裡代表
  //    上面 step 1 沒找到，所以這裡 create 是安全的
  return ensureSupplierByName(
    userId,
    ocrName,
    validTaxId,
    'OCR 自動建立 — 請於 review 時確認 / 補齊資料',
  );
}

/**
 * 寫入 / 更新 KnownMerchant 表（Phase 2B）。
 *
 * 用途：
 *   - 累積「看過的合法商家」的 taxId → name + 付款條件偏好
 *   - 之後新增進貨單 / supplier auto-fill 來源
 *   - 統計每家供應商的 sync 穩定度（seenCount）
 *
 * 規則：只有 taxId 通過 checksum 才寫；POS 內部碼不寫進來。
 */
async function upsertKnownMerchant(args: {
  userId: string;
  taxId: string; // 已驗 checksum
  name: string;
  supplierId: string;
}): Promise<void> {
  await prisma.knownMerchant.upsert({
    where: { userId_taxId: { userId: args.userId, taxId: args.taxId } },
    create: {
      userId: args.userId,
      taxId: args.taxId,
      name: args.name,
      supplierId: args.supplierId,
      seenCount: 1,
      lastSeenAt: new Date(),
    },
    update: {
      name: args.name, // 用最新 OCR 抓到的版本（商家可能改名）
      supplierId: args.supplierId,
      seenCount: { increment: 1 },
      lastSeenAt: new Date(),
    },
  });
}

/** 依 (userId, name) 找既有 supplier；找不到才 create。{userId, name} 在 schema 是 unique，安全。 */
async function ensureSupplierByName(
  userId: string,
  name: string,
  taxId: string | null,
  notes: string | null,
): Promise<string> {
  const existing = await prisma.supplier.findFirst({
    where: { userId, name },
    select: { id: true },
  });
  if (existing) return existing.id;

  try {
    const created = await prisma.supplier.create({
      data: {
        userId,
        name,
        taxId,
        paymentTermType: 'CASH',
        paymentTermDays: 0,
        notes,
      },
      select: { id: true },
    });
    return created.id;
  } catch (e) {
    // 一次傳兩張同一家新廠商的照片：兩邊都查不到、都去建，後到的沿用先建好的那筆
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    const winner = await prisma.supplier.findFirstOrThrow({
      where: { userId, OR: [{ name }, ...(taxId ? [{ taxId }] : [])] },
      select: { id: true },
    });
    return winner.id;
  }
}

export { PLACEHOLDER_SUPPLIER_NAME };

// ============================================================
// Failure recording
// ============================================================

async function recordFailure(
  userId: string,
  f: DriveFileEntry,
  code: string,
  err: unknown,
): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await prisma.driveFile.upsert({
    where: { id: f.id },
    create: {
      id: f.id,
      userId,
      fileName: f.name,
      mimeType: f.mimeType,
      driveModifiedTime: f.modifiedTime,
      status: FINAL_STATUS[code] ?? 'failed',
      errorCode: code,
      rawResponse: maskRawText(message).slice(0, 2000),
    },
    update: {
      status: FINAL_STATUS[code] ?? 'failed',
      errorCode: code,
      rawResponse: maskRawText(message).slice(0, 2000),
      ...(NOT_THE_PHOTOS_FAULT.includes(code) ? { attempts: { decrement: 1 } } : {}),
    },
  });
}

// ============================================================
// 自訂錯誤類型 — 帶 errorCode
// ============================================================

class CodedError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'CodedError';
  }
}

function makeError(code: string, message: string): CodedError {
  return new CodedError(code, message);
}

/** 重試也不會有不同結果的錯誤 → 直接定案的狀態；其餘一律 failed 等重試 */
const FINAL_STATUS: Record<string, string | undefined> = {
  FILE_TOO_LARGE: 'skipped',
  DUPLICATE: 'duplicate',
};

function errorCodeOf(err: unknown): string {
  // 同一張發票或同一個檔案已經建過單：每次重試都會再耗一次辨識額度
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2002' &&
    /invoiceNumber|storageKey|driveFileId/.test(String(err.meta?.target ?? ''))
  ) {
    return 'DUPLICATE';
  }
  if (err instanceof CodedError) return err.code;
  if (err instanceof Error && err.message?.includes('SCHEMA_FAIL')) return 'SCHEMA_FAIL';
  if (err instanceof Error && err.message?.includes('timeout')) return 'TIMEOUT';
  return 'UNKNOWN';
}
