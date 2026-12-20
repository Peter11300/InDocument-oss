/**
 * Google Drive OAuth client 工廠。
 *
 * 從 DB Account.refresh_token 撈 user 的 OAuth credentials，
 * 用 googleapis SDK 自動 refresh access_token，回傳 drive v3 client。
 *
 * 偵測 invalid_grant（refresh_token 失效）→ 標 User.driveAuthInvalid=true，
 * 上層用此 flag 顯示「重新連結 Drive」UI。
 */

// 只載 Drive 子模組：從 'googleapis' 根目錄 import 會載入全部 Google API 的型別，
// 型別檢查吃到約 1.7GB，next build 會撞上 Node 2GB 的 heap 上限。
import { auth, drive, type drive_v3 } from 'googleapis/build/src/apis/drive';
import { env } from '../env';
import { prisma } from '../prisma';

export class DriveAuthInvalidError extends Error {
  readonly code = 'DRIVE_AUTH_INVALID';
  constructor(public userId: string, message = 'refresh_token invalid or revoked') {
    super(message);
    this.name = 'DriveAuthInvalidError';
  }
}

export class DriveNotConnectedError extends Error {
  readonly code = 'DRIVE_NOT_CONNECTED';
  constructor(public userId: string) {
    super('User has no Google account connected');
    this.name = 'DriveNotConnectedError';
  }
}

/**
 * 取得 user 的 Drive client。
 * 若 refresh_token 失效 → 設 driveAuthInvalid=true 並拋 DriveAuthInvalidError。
 */
export async function getDriveClient(userId: string): Promise<drive_v3.Drive> {
  const account = await prisma.account.findFirst({
    where: { userId, provider: 'google' },
    select: { refresh_token: true, access_token: true, expires_at: true },
  });

  if (!account?.refresh_token) {
    throw new DriveNotConnectedError(userId);
  }

  const oauth2 = new auth.OAuth2(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
  );

  oauth2.setCredentials({
    refresh_token: account.refresh_token,
    access_token: account.access_token ?? undefined,
    expiry_date: account.expires_at ? account.expires_at * 1000 : undefined,
  });

  // googleapis SDK 自動 refresh；訂 'tokens' event 將新 token 寫回 DB
  oauth2.on('tokens', (tokens) => {
    if (!tokens.access_token) return;
    void prisma.account.updateMany({
      where: { userId, provider: 'google' },
      data: {
        access_token: tokens.access_token,
        expires_at: tokens.expiry_date ? Math.floor(tokens.expiry_date / 1000) : undefined,
        // refresh_token 通常不會在 refresh 時換，但若有則更新
        ...(tokens.refresh_token ? { refresh_token: tokens.refresh_token } : {}),
      },
    });
  });

  return drive({ version: 'v3', auth: oauth2 });
}

/**
 * 包裝 Drive API call，把 invalid_grant 統一轉成 DriveAuthInvalidError 並標 user flag。
 */
export async function withDriveAuth<T>(
  userId: string,
  fn: (drive: drive_v3.Drive) => Promise<T>,
): Promise<T> {
  const drive = await getDriveClient(userId);
  try {
    return await fn(drive);
  } catch (err: unknown) {
    if (isInvalidGrant(err)) {
      await prisma.user.update({
        where: { id: userId },
        data: { driveAuthInvalid: true, driveSyncEnabled: false },
      });
      throw new DriveAuthInvalidError(userId);
    }
    throw err;
  }
}

function isInvalidGrant(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { message?: string; response?: { data?: { error?: string } } };
  return (
    e.response?.data?.error === 'invalid_grant' ||
    (typeof e.message === 'string' && e.message.includes('invalid_grant'))
  );
}
