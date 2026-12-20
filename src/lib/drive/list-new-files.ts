/**
 * 列出 user Drive folder 內 modifiedTime > since 的圖檔。
 *
 * Overlap 法：since = lastSyncAt - DRIVE_SYNC_OVERLAP_SEC，防 server 時鐘偏差 / 上傳的瞬間競態。
 * 配合 PurchaseOrder.driveFileId @unique，重複處理會被 DB 擋下不會重建單。
 */

import type { drive_v3 } from 'googleapis/build/src/apis/drive';
import { env } from '../env';

export type DriveFileEntry = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: Date;
  size: number | null;
  md5Checksum: string | null;
};

export type ListNewFilesArgs = {
  drive: drive_v3.Drive;
  folderId: string;
  /** 上次同步時間；null 代表第一次同步（拉所有） */
  lastSyncAt: Date | null;
  /** Overlap 秒數，default 從 env 取 */
  overlapSec?: number;
  /** 最多回幾筆（防一輪太大），default 50 */
  limit?: number;
};

export async function listNewFiles({
  drive,
  folderId,
  lastSyncAt,
  overlapSec = env.DRIVE_SYNC_OVERLAP_SEC,
  limit = 50,
}: ListNewFilesArgs): Promise<DriveFileEntry[]> {
  const since = lastSyncAt
    ? new Date(lastSyncAt.getTime() - overlapSec * 1000)
    : null;

  const conditions = [
    `'${folderId}' in parents`,
    `trashed = false`,
    `mimeType contains 'image/'`,
  ];
  if (since) {
    // Drive query 用 RFC 3339 timestamp 字串
    conditions.push(`modifiedTime > '${since.toISOString()}'`);
  }
  const q = conditions.join(' and ');

  const results: DriveFileEntry[] = [];
  let pageToken: string | undefined;

  do {
    const res = await drive.files.list({
      q,
      fields: 'nextPageToken, files(id,name,mimeType,modifiedTime,size,md5Checksum)',
      orderBy: 'modifiedTime asc',
      pageSize: Math.min(limit - results.length, 100),
      pageToken,
      spaces: 'drive',
    });
    const files = res.data.files ?? [];
    for (const f of files) {
      if (!f.id || !f.name || !f.mimeType || !f.modifiedTime) continue;
      results.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        modifiedTime: new Date(f.modifiedTime),
        size: f.size ? Number(f.size) : null,
        md5Checksum: f.md5Checksum ?? null,
      });
      if (results.length >= limit) break;
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken && results.length < limit);

  return results;
}
