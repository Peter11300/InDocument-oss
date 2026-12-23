/**
 * 列出 user Drive 資料夾內的全部圖檔，新的在前。
 *
 * 不用「上次同步時間」過濾：modifiedTime 是照片本身的時間，不是放進資料夾的時間。
 * 同步途中才放的、把舊照片移進來的、一次放幾十張同一秒的，用時間當進度都會永遠漏掉。
 * 哪些處理過由 drive_files 的紀錄決定（sync.ts）。
 *
 * ponytail: 每輪列整個資料夾，1,000 張一次請求；單一資料夾上萬張時再改用 Drive 的 changes.list
 */

import type { drive_v3 } from 'googleapis/build/src/apis/drive';

export type DriveFileEntry = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: Date;
  size: number | null;
  md5Checksum: string | null;
};

const PAGE_SIZE = 1000;

export async function listFolderImages(drive: drive_v3.Drive, folderId: string): Promise<DriveFileEntry[]> {
  const results: DriveFileEntry[] = [];
  let pageToken: string | undefined;
  do {
    const res = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false and mimeType contains 'image/'`,
      fields: 'nextPageToken, files(id,name,mimeType,modifiedTime,size,md5Checksum)',
      orderBy: 'modifiedTime desc',
      pageSize: PAGE_SIZE,
      pageToken,
      spaces: 'drive',
    });
    for (const f of res.data.files ?? []) {
      if (!f.id || !f.name || !f.mimeType || !f.modifiedTime) continue;
      results.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        modifiedTime: new Date(f.modifiedTime),
        size: f.size ? Number(f.size) : null,
        md5Checksum: f.md5Checksum ?? null,
      });
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return results;
}
