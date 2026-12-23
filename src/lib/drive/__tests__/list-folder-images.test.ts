import { describe, it, expect, vi } from 'vitest';
import type { drive_v3 } from 'googleapis/build/src/apis/drive';
import { listFolderImages } from '../list-folder-images';

const file = (id: string, over: object = {}) => ({ id, name: `${id}.jpg`, mimeType: 'image/jpeg', modifiedTime: '2026-05-06T12:00:00Z', ...over });
function fakeDrive(pages: object[][]) {
  const list = vi.fn(async ({ pageToken }: { q: string; pageToken?: string }) => {
    const i = Number(pageToken ?? 0);
    return { data: { files: pages[i] ?? [], nextPageToken: i + 1 < pages.length ? String(i + 1) : undefined } };
  });
  return { list, drive: { files: { list } } as unknown as drive_v3.Drive };
}

describe('listFolderImages', () => {
  it('只列這個資料夾、沒丟垃圾桶的圖檔；不可用修改時間過濾（會漏掉之後才放進來的舊照片）', async () => {
    const { list, drive } = fakeDrive([[]]);
    expect(await listFolderImages(drive, 'fld1')).toEqual([]);
    const { q } = list.mock.calls[0][0];
    expect(q).toContain("'fld1' in parents");
    expect(q).toContain('trashed = false');
    expect(q).toContain("mimeType contains 'image/'");
    expect(q).not.toContain('modifiedTime');
  });

  it('翻到最後一頁為止，全部都回傳', async () => {
    const { drive } = fakeDrive([[file('a'), file('b')], [], [file('c')]]);
    expect((await listFolderImages(drive, 'x')).map((f) => f.id)).toEqual(['a', 'b', 'c']);
  });

  it('欄位轉型；缺必要欄位的略過', async () => {
    const { drive } = fakeDrive([[file('a', { size: '123', md5Checksum: 'm' }), file('b', { modifiedTime: null })]]);
    expect(await listFolderImages(drive, 'x')).toEqual([
      { id: 'a', name: 'a.jpg', mimeType: 'image/jpeg', modifiedTime: new Date('2026-05-06T12:00:00Z'), size: 123, md5Checksum: 'm' },
    ]);
  });
});
