/**
 * /settings/drive — Google Drive 自動同步連結與設定。
 *
 * 未連結：顯示個資法 §8 五項告知 + 「同意並連結」按鈕
 * 已連結：folder 名稱、上次同步時間、立即同步、解除連結
 */

import { Icon } from '@/components/ui/icon';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { TopBar } from '@/components/ui/topbar';
import { ConnectButton, DisconnectButton, ReconnectButton } from '@/components/drive/connect-button';
import { SyncNowButton } from '@/components/drive/sync-now-button';
import { env } from '@/lib/env';
import { formatDateTime } from '@/lib/i18n/zh-TW';

export const dynamic = 'force-dynamic';

export default async function DriveSettingsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const user = await unsafePrisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      driveSyncEnabled: true,
      driveFolderId: true,
      driveFolderName: true,
      driveLastSyncAt: true,
      driveAuthInvalid: true,
      ocrConsentAt: true,
    },
  });

  if (!user) redirect('/login');
  const email = session.user.email ?? undefined;

  const folderUrl = user.driveFolderId
    ? `https://drive.google.com/drive/folders/${user.driveFolderId}`
    : null;

  return (
    <>
      <TopBar title="Google Drive 自動建單" sub="把收據存到 Drive 資料夾，系統自動建草稿" />

      <div className="mx-auto max-w-3xl px-4 py-6 sm:px-8">
        {!env.DRIVE_SYNC_ENABLED ? (
          <div className="mb-4 rounded-lg border border-warning/30 border-l-4 border-l-warning bg-warning-soft p-4 text-sm font-medium text-warning">
            Google Drive 自動同步功能目前尚未由管理員啟用，如需使用請聯絡系統管理員。
          </div>
        ) : null}

        {!user.driveSyncEnabled ? (
          <ConsentAndConnect email={email} />
        ) : user.driveAuthInvalid ? (
          <div className="space-y-4 rounded-lg border border-danger/30 border-l-4 border-l-danger bg-danger-soft p-5">
            <div>
              <h2 className="text-lg font-semibold text-danger">Google 授權已失效，同步暫停中</h2>
              <p className="mt-1 text-sm text-text-2">
                {email && `請用 ${email} 登入。`}重新連結後會自動接續，暫停期間放進資料夾的照片也會補建成草稿。如果出現權限選項，Google Drive 的項目都要勾選。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <ReconnectButton email={email} />
              <DisconnectButton />
            </div>
          </div>
        ) : (
          <ConnectedView
            folderName={user.driveFolderName}
            folderUrl={folderUrl}
            lastSyncAt={user.driveLastSyncAt}
          />
        )}
      </div>
    </>
  );
}

function ConsentAndConnect({ email }: { email?: string }) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-surface p-5">
        <h2 className="mb-3 text-lg font-semibold text-text">運作方式</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-text-2">
          <li>連結後系統會在你的 Google Drive 自動建立「<b className="text-text">InDocument 收據</b>」資料夾</li>
          <li>你只要把收據照片存到這個資料夾</li>
          <li>系統每 5 分鐘自動偵測 + OCR + 建立草稿進貨單</li>
          <li>你進「待確認」review 後一鍵轉成正式單據</li>
        </ol>
      </div>

      <div className="rounded-lg border border-border bg-surface p-5">
        <h2 className="mb-3 text-lg font-semibold text-text">隱私告知（個資法 §8）</h2>
        <div className="space-y-3 text-sm text-text-2">
          <p><b className="text-text">蒐集目的：</b>自動辨識進貨單以加快建單作業。</p>
          <p>
            <b className="text-text">處理範圍：</b>
            電子發票影像會傳送至 Google Gemini Vision API（美國）進行結構化辨識；非電子發票會先經 Google Drive OCR 擷取文字後再結構化；
            圖片副本另存於本系統物件儲存（MinIO）。
          </p>
          <p>
            <b className="text-text">保留期限：</b>
            至使用者刪除為止。
            <br />
            <Icon name="alert" size="sm" className="inline-block align-text-bottom" /> Gemini Free Tier 政策：依 Google 公告，免費 API 的請求 <b>可能被用於改善服務</b>，並非 Zero Data Retention。
            敏感資料請勿上傳。後續視需要評估升級到付費 Tier 取得 ZDR。
          </p>
          <p>
            <b className="text-text">你的權利：</b>
            可隨時於本頁解除連結；既有資料可申請刪除；解除後不影響手動建單。
          </p>
          <p>
            <b className="text-text">不提供之影響：</b>
            無此功能，仍可正常使用 InDocument 手動建單。
          </p>
        </div>
      </div>

      <div className="flex flex-col items-start gap-2 rounded-lg border border-border bg-surface p-5">
        <p className="text-sm text-text-2">
          點擊下方按鈕代表你已閱讀並同意上述隱私告知，並授權系統存取你 Google Drive 中指定收據資料夾內的檔案。
        </p>
        <ConnectButton email={email} />
      </div>
    </div>
  );
}

function ConnectedView({
  folderName,
  folderUrl,
  lastSyncAt,
}: {
  folderName: string | null;
  folderUrl: string | null;
  lastSyncAt: Date | null;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-success/30 border-l-4 border-l-success bg-success-soft p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-success">
          <Icon name="check" size="sm" className="inline-block align-text-bottom" /> Google Drive 已連結
        </div>
        <dl className="mt-3 space-y-2 text-sm text-text-2">
          <div className="flex gap-2">
            <dt className="text-text-3">資料夾：</dt>
            <dd className="font-medium text-text">{folderName ?? '（未命名）'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-text-3">上次同步：</dt>
            <dd className="num text-text">{lastSyncAt ? formatDateTime(lastSyncAt) : '尚未同步'}</dd>
          </div>
        </dl>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-5 shadow-sm">
        {folderUrl ? (
          <a
            href={folderUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-md border border-border-strong bg-surface px-3.5 py-2 text-sm font-medium text-text transition-colors hover:bg-surface-2"
          >
            在 Drive 開啟資料夾 <Icon name="external" size="sm" className="inline-block align-text-bottom" />
          </a>
        ) : null}
        <SyncNowButton />
        <div className="flex-1" />
        <DisconnectButton />
      </div>

      <div className="rounded-lg border border-border bg-surface p-5 text-sm text-text-2">
        <p>
          進度提示：上傳到 Drive 後系統需 5 分鐘左右處理；想立即看結果請點「立即同步」。
          結果在「待確認」清單，紅色信心度低的欄位請逐筆核對後再轉正式單。
        </p>
      </div>
    </div>
  );
}
