/**
 * 自動建立「InDocument 收據」folder 在 user 的 Drive root，存 folder ID 到 User.driveFolderId。
 *
 * idempotent：已存在就回傳現有 ID；race condition 由 DB unique 防（單 user）。
 *
 * 用 drive.file scope，app 自己建立的 folder 完全可控（後續 list / copy / delete 都有權限）。
 */

import type { drive_v3 } from 'googleapis/build/src/apis/drive';
import { prisma } from '../prisma';
import { withDriveAuth } from './oauth-client';

export const FOLDER_NAME = 'InDocument 收據';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

/**
 * 確保 user 在 Drive 上有 InDocument 收據 folder，並把 ID 存到 User table。
 * 已連結則直接 return 現有 folderId。
 */
export async function ensureInDocumentFolder(userId: string): Promise<{
  folderId: string;
  folderName: string;
  webViewLink: string | null;
}> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { driveFolderId: true, driveFolderName: true },
  });

  // 已建過 → 驗證 folder 還存在
  if (user?.driveFolderId) {
    const verified = await withDriveAuth(userId, async (drive) => {
      try {
        const res = await drive.files.get({
          fileId: user.driveFolderId!,
          fields: 'id,name,trashed,webViewLink',
        });
        if (res.data.trashed) return null;
        return {
          folderId: res.data.id!,
          folderName: res.data.name ?? FOLDER_NAME,
          webViewLink: res.data.webViewLink ?? null,
        };
      } catch (e) {
        // 只有確定不在了才重建。Google 暫時出錯也重建的話，會多出一個同名資料夾：
        // 手機繼續傳到舊的，系統只看新的，照片全部收不到
        if ((e as { response?: { status?: number } }).response?.status !== 404) throw e;
        return null;
      }
    });
    if (verified) return verified;
  }

  // 未建過或失效 → 建新 folder
  return withDriveAuth(userId, async (drive) => {
    const created = await drive.files.create({
      requestBody: { name: FOLDER_NAME, mimeType: FOLDER_MIME },
      fields: 'id,name,webViewLink',
    });

    const folderId = created.data.id;
    if (!folderId) {
      throw new Error('Drive files.create 回應缺 id');
    }

    await prisma.user.update({
      where: { id: userId },
      data: { driveFolderId: folderId, driveFolderName: created.data.name ?? FOLDER_NAME },
    });

    return {
      folderId,
      folderName: created.data.name ?? FOLDER_NAME,
      webViewLink: created.data.webViewLink ?? null,
    };
  });
}

/** 取現有 folderId（連結後才有），不在則 null。 */
export async function getCurrentFolderId(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { driveFolderId: true },
  });
  return user?.driveFolderId ?? null;
}

export type { drive_v3 };
