/**
 * 從 Drive 下載檔案 raw bytes。
 *
 * `alt=media` 直接拿原始檔案內容，搭 responseType arraybuffer 取 Buffer。
 */

import type { drive_v3 } from 'googleapis/build/src/apis/drive';

export async function downloadFile(
  drive: drive_v3.Drive,
  fileId: string,
): Promise<Buffer> {
  const res = await drive.files.get(
    { fileId, alt: 'media' },
    { responseType: 'arraybuffer' },
  );
  // googleapis 在 arraybuffer mode 回 ArrayBuffer
  const data = res.data as unknown as ArrayBuffer;
  return Buffer.from(data);
}
