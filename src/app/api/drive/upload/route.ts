/**
 * POST /api/drive/upload
 *
 * 從 web app 直接上傳圖片到 user 的 Google Drive「InDocument 收據」資料夾。
 * 上傳完不直接建單，靠 cron（每 5 min）或下次 sync-now 自動辨識。
 *
 * Body: multipart/form-data, 欄位 `file`（image/* MIME）
 * 限制: ≤ 10MB（手機相機典型輸出 2-5MB）
 */

import { Readable } from 'node:stream';
import { fileTypeFromBuffer } from 'file-type';
import { withAuth } from '@/lib/api/with-auth';
import { ok, err } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import {
  withDriveAuth,
  DriveNotConnectedError,
  DriveAuthInvalidError,
} from '@/lib/drive/oauth-client';
import { ensureInDocumentFolder, getCurrentFolderId } from '@/lib/drive/folder-bootstrap';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs'; // 需要 Node Buffer / Stream

const MAX_BYTES = 10 * 1024 * 1024; // 10MB
const ALLOWED_MIME = /^image\/(jpe?g|png|webp|heic|heif)$/i;

export const POST = withAuth(async (req, { user }) => {
  const rl = checkRateLimit(`drive-upload:${user.id}`, { limit: 20, windowMs: 60_000 });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '上傳過於頻繁，請稍候再試');
  }

  // 確認 user 已啟用 Drive 同步
  const u = await unsafePrisma.user.findUnique({
    where: { id: user.id },
    select: { driveSyncEnabled: true, driveAuthInvalid: true },
  });
  if (!u?.driveSyncEnabled) {
    return err('DRIVE_NOT_CONNECTED', '尚未連結 Drive，請先到「設定」啟用', 400);
  }
  if (u.driveAuthInvalid) {
    return err('DRIVE_AUTH_INVALID', 'Drive 授權已失效，請重新連結', 401);
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return err('INVALID_BODY', '無法解析 multipart/form-data', 400);
  }

  const file = formData.get('file');
  if (!file || !(file instanceof File)) {
    return err('NO_FILE', '缺少 file 欄位', 400);
  }
  if (file.size > MAX_BYTES) {
    return err('FILE_TOO_LARGE', `檔案超過 ${MAX_BYTES / 1024 / 1024}MB 上限`, 413);
  }
  if (!ALLOWED_MIME.test(file.type)) {
    return err('UNSUPPORTED_MIME', `僅支援圖片格式，收到 ${file.type}`, 415);
  }

  // 取 folderId（不存在自動 ensure）
  let folderId = await getCurrentFolderId(user.id);
  if (!folderId) {
    const info = await ensureInDocumentFolder(user.id);
    folderId = info.folderId;
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !ALLOWED_MIME.test(detected.mime)) {
    return err('UNSUPPORTED_MIME', '檔案內容非有效圖片格式', 415);
  }
  // googleapis files.create.media 接受 Readable stream
  const stream = Readable.from(buffer);

  try {
    const created = await withDriveAuth(user.id, async (drive) => {
      const res = await drive.files.create({
        requestBody: {
          name: file.name || `receipt-${Date.now()}.jpg`,
          parents: [folderId],
          mimeType: file.type,
        },
        media: { mimeType: file.type, body: stream },
        fields: 'id,name,size,webViewLink',
      });
      return res.data;
    });

    return ok({
      fileId: created.id,
      fileName: created.name,
      size: created.size ? Number(created.size) : buffer.length,
      webViewLink: created.webViewLink,
    });
  } catch (e) {
    if (e instanceof DriveNotConnectedError) {
      return err('DRIVE_NOT_CONNECTED', e.message, 400);
    }
    if (e instanceof DriveAuthInvalidError) {
      return err('DRIVE_AUTH_INVALID', e.message, 401);
    }
    return err(
      'DRIVE_UPLOAD_FAILED',
      `Drive 上傳失敗: ${(e as Error).message.slice(0, 200)}`,
      502,
    );
  }
}, { upload: true });
