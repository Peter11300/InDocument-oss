/**
 * folder-bootstrap unit test：mock prisma + withDriveAuth 而非真打 googleapis。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const findUnique = vi.fn();
const update = vi.fn();
const filesGet = vi.fn();
const filesCreate = vi.fn();

vi.mock('../../prisma', () => ({
  prisma: {
    user: {
      findUnique: (...args: unknown[]) => findUnique(...args),
      update: (...args: unknown[]) => update(...args),
    },
  },
}));

vi.mock('../oauth-client', () => ({
  withDriveAuth: async (_userId: string, fn: (drive: unknown) => Promise<unknown>) => {
    return fn({
      files: {
        get: (...args: unknown[]) => filesGet(...args),
        create: (...args: unknown[]) => filesCreate(...args),
      },
    });
  },
}));

const { ensureInDocumentFolder, FOLDER_NAME } = await import('../folder-bootstrap');

describe('ensureInDocumentFolder', () => {
  beforeEach(() => {
    findUnique.mockReset();
    update.mockReset();
    filesGet.mockReset();
    filesCreate.mockReset();
  });

  it('新 user：呼叫 files.create 建 folder + 寫 driveFolderId 到 DB', async () => {
    findUnique.mockResolvedValueOnce({ driveFolderId: null, driveFolderName: null });
    filesCreate.mockResolvedValueOnce({
      data: { id: 'fld-new', name: FOLDER_NAME, webViewLink: 'https://drive.example/fld-new' },
    });

    const out = await ensureInDocumentFolder('user-1');

    expect(out.folderId).toBe('fld-new');
    expect(out.folderName).toBe(FOLDER_NAME);

    expect(filesCreate).toHaveBeenCalledOnce();
    const createArgs = filesCreate.mock.calls[0][0] as { requestBody: { name: string; mimeType: string } };
    expect(createArgs.requestBody.name).toBe(FOLDER_NAME);
    expect(createArgs.requestBody.mimeType).toBe('application/vnd.google-apps.folder');

    expect(update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { driveFolderId: 'fld-new', driveFolderName: FOLDER_NAME },
    });
  });

  it('已連結且 folder 仍存在：直接回現有 ID，不重建', async () => {
    findUnique.mockResolvedValueOnce({ driveFolderId: 'fld-existing', driveFolderName: FOLDER_NAME });
    filesGet.mockResolvedValueOnce({
      data: { id: 'fld-existing', name: FOLDER_NAME, trashed: false, webViewLink: 'https://drive.example/fld-existing' },
    });

    const out = await ensureInDocumentFolder('user-1');

    expect(out.folderId).toBe('fld-existing');
    expect(filesCreate).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('已連結但 folder 被丟到垃圾桶：重建', async () => {
    findUnique.mockResolvedValueOnce({ driveFolderId: 'fld-old', driveFolderName: FOLDER_NAME });
    filesGet.mockResolvedValueOnce({
      data: { id: 'fld-old', name: FOLDER_NAME, trashed: true, webViewLink: null },
    });
    filesCreate.mockResolvedValueOnce({
      data: { id: 'fld-new', name: FOLDER_NAME, webViewLink: null },
    });

    const out = await ensureInDocumentFolder('user-1');
    expect(out.folderId).toBe('fld-new');
    expect(filesCreate).toHaveBeenCalled();
  });

  it('已連結但 folder 找不到（404）：重建', async () => {
    findUnique.mockResolvedValueOnce({ driveFolderId: 'fld-404', driveFolderName: FOLDER_NAME });
    filesGet.mockRejectedValueOnce(new Error('File not found'));
    filesCreate.mockResolvedValueOnce({
      data: { id: 'fld-new', name: FOLDER_NAME, webViewLink: null },
    });

    const out = await ensureInDocumentFolder('user-1');
    expect(out.folderId).toBe('fld-new');
  });

  it('files.create 沒回 id 拋錯', async () => {
    findUnique.mockResolvedValueOnce({ driveFolderId: null, driveFolderName: null });
    filesCreate.mockResolvedValueOnce({ data: { id: null } });

    await expect(ensureInDocumentFolder('user-1')).rejects.toThrow(/id/);
  });
});
