import { describe, it, expect, vi } from 'vitest';
import { listNewFiles } from '../list-new-files';

function makeDriveMock(filesPages: unknown[][]) {
  let call = 0;
  return {
    files: {
      list: vi.fn(async () => {
        const files = filesPages[call] ?? [];
        const next = call + 1 < filesPages.length ? `tok-${call + 1}` : undefined;
        call += 1;
        return { data: { files, nextPageToken: next } };
      }),
    },
  } as unknown as Parameters<typeof listNewFiles>[0]['drive'];
}

describe('listNewFiles', () => {
  it('帶 lastSyncAt 時 query 用 overlap (lastSyncAt - overlapSec)', async () => {
    const drive = makeDriveMock([[]]);
    await listNewFiles({
      drive,
      folderId: 'fld1',
      lastSyncAt: new Date('2026-05-06T12:00:00.000Z'),
      overlapSec: 30,
    });

    const callArgs = (drive as unknown as { files: { list: { mock: { calls: unknown[][] } } } }).files.list.mock.calls[0]?.[0];
    expect(callArgs).toBeTruthy();
    const q = (callArgs as { q: string }).q;
    expect(q).toContain("'fld1' in parents");
    expect(q).toContain('trashed = false');
    expect(q).toContain("mimeType contains 'image/'");
    // 11:59:30 = 12:00:00 - 30s
    expect(q).toContain("modifiedTime > '2026-05-06T11:59:30.000Z'");
  });

  it('lastSyncAt=null 表示首次同步，query 不帶 modifiedTime 條件', async () => {
    const drive = makeDriveMock([[]]);
    await listNewFiles({ drive, folderId: 'fld1', lastSyncAt: null });

    const callArgs = (drive as unknown as { files: { list: { mock: { calls: unknown[][] } } } }).files.list.mock.calls[0]?.[0];
    const q = (callArgs as { q: string }).q;
    expect(q).not.toContain('modifiedTime');
  });

  it('回傳檔案結構正確映射，缺欄位的略過', async () => {
    const drive = makeDriveMock([[
      {
        id: 'f1',
        name: 'a.jpg',
        mimeType: 'image/jpeg',
        modifiedTime: '2026-05-06T10:00:00.000Z',
        size: '1234',
        md5Checksum: 'abc',
      },
      // 缺 id 的應略過
      { name: 'broken.jpg', mimeType: 'image/jpeg', modifiedTime: '2026-05-06T10:00:00.000Z' },
    ]]);

    const out = await listNewFiles({ drive, folderId: 'fld1', lastSyncAt: null });
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      id: 'f1',
      name: 'a.jpg',
      mimeType: 'image/jpeg',
      modifiedTime: new Date('2026-05-06T10:00:00.000Z'),
      size: 1234,
      md5Checksum: 'abc',
    });
  });

  it('pagination：兩頁合併，limit 限制總筆數', async () => {
    const page1 = Array.from({ length: 3 }).map((_, i) => ({
      id: `p1-${i}`, name: `${i}.jpg`, mimeType: 'image/jpeg', modifiedTime: '2026-05-06T10:00:00.000Z',
    }));
    const page2 = Array.from({ length: 3 }).map((_, i) => ({
      id: `p2-${i}`, name: `${i}.jpg`, mimeType: 'image/jpeg', modifiedTime: '2026-05-06T10:00:00.000Z',
    }));
    const drive = makeDriveMock([page1, page2]);

    const out = await listNewFiles({ drive, folderId: 'fld1', lastSyncAt: null, limit: 5 });
    expect(out).toHaveLength(5);
  });
});
