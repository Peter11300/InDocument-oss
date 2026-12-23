/**
 * Google Drive OAuth client 工廠。
 *
 * 從 DB Account.refresh_token 撈 user 的 OAuth credentials，
 * 用 googleapis SDK 自動 refresh access_token，回傳 drive v3 client。
 *
 * 偵測授權失效（過期、被撤銷、同意畫面沒勾 Drive）→ 標 User.driveAuthInvalid=true，
 * 每一頁上方會提示重新連結；重新登入後 auth.ts 清掉標記，同步自動接續。
 */

// 只載 Drive 子模組：從 'googleapis' 根目錄 import 會載入全部 Google API 的型別，
// 型別檢查吃到約 1.7GB，next build 會撞上 Node 2GB 的 heap 上限。
import { auth, drive, type drive_v3 } from 'googleapis/build/src/apis/drive';
import type { Account } from '@prisma/client';
import { driveAccountOf, hasDriveScopes } from './drive-account';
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

/** Google 沒回應時最多等多久。沒有上限的話，一條掛住的連線會占住同步鎖，所有人的同步都停到重啟為止 */
const TIMEOUT_MS = 60_000;

type DriveAccount = Pick<Account, 'id' | 'refresh_token' | 'access_token' | 'expires_at' | 'scope'>;

/** 不 export：直接拿 client 去用，授權失效時沒有人標記，同步會一直失敗又沒人知道。一律走 withDriveAuth */
function driveClientFor(userId: string, account: DriveAccount | null): drive_v3.Drive {
  if (!account?.refresh_token) {
    throw new DriveNotConnectedError(userId);
  }
  if (!hasDriveScopes(account.scope)) throw new DriveAuthInvalidError(userId);

  const oauth2 = new auth.OAuth2({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    transporterOptions: { timeout: TIMEOUT_MS },
  });

  oauth2.setCredentials({
    refresh_token: account.refresh_token,
    access_token: account.access_token ?? undefined,
    expiry_date: account.expires_at ? account.expires_at * 1000 : undefined,
  });

  // googleapis SDK 自動 refresh；訂 'tokens' event 將新 token 寫回 DB
  oauth2.on('tokens', (tokens) => {
    if (!tokens.access_token) return;
    prisma.account.updateMany({
      where: { id: account.id },
      data: {
        access_token: tokens.access_token,
        expires_at: tokens.expiry_date ? Math.floor(tokens.expiry_date / 1000) : undefined,
        // refresh_token 通常不會在 refresh 時換，但若有則更新
        ...(tokens.refresh_token ? { refresh_token: tokens.refresh_token } : {}),
      },
      // Prisma 的查詢要 then/catch 才會真的送出，只寫 void 等於沒存
    }).catch((e) => console.error('[drive] 新權杖沒存成功', userId, (e as Error).message));
  });

  return drive({ version: 'v3', auth: oauth2, timeout: TIMEOUT_MS });
}

/**
 * 包裝 Drive API call，把授權失效統一轉成 DriveAuthInvalidError 並標 user flag。
 * driveSyncEnabled 不動：使用者沒有要停用，重新登入後要能自動接續。
 */
export async function withDriveAuth<T>(
  userId: string,
  fn: (drive: drive_v3.Drive) => Promise<T>,
): Promise<T> {
  const account = await prisma.account.findFirst({
    ...driveAccountOf(userId),
    select: { id: true, refresh_token: true, access_token: true, expires_at: true, scope: true },
  });
  try {
    return await fn(driveClientFor(userId, account));
  } catch (err: unknown) {
    if (needsReauth(err)) {
      await markAuthInvalid(userId, account);
      throw err instanceof DriveNotConnectedError ? err : new DriveAuthInvalidError(userId);
    }
    throw err;
  }
}

/**
 * 只有「失敗的那把權杖還是現在這把」才標記。同步要跑好幾分鐘，途中使用者可能已經重新登入，
 * 拿舊權杖的失敗去標，剛修好的授權又變成失效。先鎖住帳號那一列：登入（auth.ts）要改同一列，
 * 所以不是在我們之前改完（這裡比對不符、不標），就是等我們標完才改，再把標記清掉。
 */
async function markAuthInvalid(userId: string, used: DriveAccount | null): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (used) {
      const current = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM "accounts"
        WHERE id = ${used.id} AND "refresh_token" IS NOT DISTINCT FROM ${used.refresh_token}
        FOR UPDATE
      `;
      if (current.length === 0) return;
    }
    await tx.user.update({ where: { id: userId }, data: { driveAuthInvalid: true } });
  });
}

type GoogleError = { message?: string; response?: { data?: { error?: string | { errors?: { reason?: string }[] } } } };

export function needsReauth(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof DriveAuthInvalidError || err instanceof DriveNotConnectedError) return true;
  const { message, response } = err as GoogleError;
  const error = response?.data?.error;
  if (error === 'invalid_grant' || message?.includes('invalid_grant')) return true;
  // 同意畫面沒勾 Drive 權限
  return typeof error === 'object' && !!error?.errors?.some((e) => e.reason === 'insufficientPermissions');
}
