import { describe, it, expect, vi } from 'vitest';
import { runDriveOcr } from '../drive-ocr';

type DriveMock = Parameters<typeof runDriveOcr>[0]['drive'];

function makeDrive(opts: {
  copyId?: string;
  copyError?: Error;
  exportText?: string;
  exportError?: Error;
  deleteError?: Error;
}): { drive: DriveMock; copy: ReturnType<typeof vi.fn>; export_: ReturnType<typeof vi.fn>; delete_: ReturnType<typeof vi.fn> } {
  const copy = vi.fn(async () => {
    if (opts.copyError) throw opts.copyError;
    return { data: { id: opts.copyId ?? 'doc-id-1' } };
  });
  const export_ = vi.fn(async () => {
    if (opts.exportError) throw opts.exportError;
    return { data: opts.exportText ?? '純文字' };
  });
  const delete_ = vi.fn(async () => {
    if (opts.deleteError) throw opts.deleteError;
    return {};
  });
  return {
    drive: {
      files: { copy, export: export_, delete: delete_ },
    } as unknown as DriveMock,
    copy,
    export_,
    delete_,
  };
}

describe('runDriveOcr', () => {
  it('happy path：copy → export → delete，回 rawText 與 charCount', async () => {
    const { drive, copy, export_, delete_ } = makeDrive({ exportText: '大成肉品 豬肉 50kg 168\n總計 8400' });

    const out = await runDriveOcr({ drive, sourceFileId: 'src1' });

    expect(out.rawText).toBe('大成肉品 豬肉 50kg 168\n總計 8400');
    expect(out.charCount).toBe(out.rawText.length);

    // copy 帶 zh OCR + Doc mimeType
    const copyCall = copy.mock.calls[0]?.[0] as { fileId: string; ocrLanguage: string; requestBody: { mimeType: string; name: string } };
    expect(copyCall.fileId).toBe('src1');
    expect(copyCall.ocrLanguage).toBe('zh');
    expect(copyCall.requestBody.mimeType).toBe('application/vnd.google-apps.document');
    expect(copyCall.requestBody.name).toMatch(/^tmp-ocr-/);

    expect(export_).toHaveBeenCalled();
    expect(delete_).toHaveBeenCalledWith({ fileId: 'doc-id-1' });
  });

  it('export 失敗仍會 delete 暫時 Doc（try/finally 保證清理）', async () => {
    const { drive, delete_ } = makeDrive({ exportError: new Error('export 5xx') });

    await expect(runDriveOcr({ drive, sourceFileId: 'src1' })).rejects.toThrow('export 5xx');
    expect(delete_).toHaveBeenCalledOnce();
    expect(delete_.mock.calls[0]?.[0]).toEqual({ fileId: 'doc-id-1' });
  });

  it('copy 沒回 id 拋錯', async () => {
    // 直接 mock 一個 copy 回 {data: {id: null}} 的 drive
    const drive = {
      files: {
        copy: vi.fn(async () => ({ data: { id: null } })),
        export: vi.fn(),
        delete: vi.fn(),
      },
    } as unknown as DriveMock;
    await expect(runDriveOcr({ drive, sourceFileId: 'src1' })).rejects.toThrow(/id/);
  });

  it('delete 失敗不影響整體成功（清理錯誤吞掉）', async () => {
    const { drive } = makeDrive({
      exportText: 'ok',
      deleteError: new Error('delete 404'),
    });

    const out = await runDriveOcr({ drive, sourceFileId: 'src1' });
    expect(out.rawText).toBe('ok');
  });

  it('rawText 自動 trim 前後空白', async () => {
    const { drive } = makeDrive({ exportText: '  \n hello \n  ' });
    const out = await runDriveOcr({ drive, sourceFileId: 'src1' });
    expect(out.rawText).toBe('hello');
  });
});
