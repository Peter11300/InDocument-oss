/**
 * POST /api/drive/connect
 *
 * 啟用 user 的 Drive 自動同步：
 *   1. 建/取得 InDocument 收據 folder
 *   2. 設 driveSyncEnabled=true、driveAuthInvalid=false
 *   3. 寫 ocrConsentAt（個資法 §8 同意時間）
 *
 * 前置條件：
 *   - user 已登入並有 google account 連結（refresh_token 已存）
 *   - 若 scope 缺 drive.file，folder-bootstrap 會 catch invalid_grant，
 *     回傳 DRIVE_AUTH_INVALID — UI 提示 user 重新登入授權
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, err } from '@/lib/api/response';
import { unsafePrisma } from '@/lib/scoped-prisma';
import {
  ensureInDocumentFolder,
} from '@/lib/drive/folder-bootstrap';
import {
  DriveAuthInvalidError,
  DriveNotConnectedError,
} from '@/lib/drive/oauth-client';

export const POST = withAuth(async (_req, { user }) => {
  try {
    const folder = await ensureInDocumentFolder(user.id);

    await unsafePrisma.user.update({
      where: { id: user.id },
      data: {
        driveSyncEnabled: true,
        driveAuthInvalid: false,
        ocrConsentAt: new Date(),
      },
    });

    return ok({
      folderId: folder.folderId,
      folderName: folder.folderName,
      webViewLink: folder.webViewLink,
    });
  } catch (e) {
    if (e instanceof DriveAuthInvalidError) {
      return err('DRIVE_AUTH_INVALID', '請重新登入並授權 Google Drive', 403);
    }
    if (e instanceof DriveNotConnectedError) {
      return err('DRIVE_NOT_CONNECTED', '請先用 Google 登入', 403);
    }
    throw e;
  }
});
