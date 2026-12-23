/** Drive 同步用哪個 Google 帳號、要哪些權限。auth.config.ts（Edge）也會用到，不要 import 伺服器套件 */

export const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
];

/**
 * 同意畫面可以只勾一部分，而少了 drive.readonly 時 Google 不報錯、只會少列照片。
 * 沒有回傳 scope 代表照申請的全給（RFC 6749 §5.1）。
 */
export function hasDriveScopes(granted: string | null | undefined): boolean {
  if (!granted) return true;
  const scopes = granted.split(' ');
  return DRIVE_SCOPES.every((s) => scopes.includes(s));
}

/** 同一位使用者可能連了兩個 Google 帳號；資料夾建在最早連的那個，固定用它（cuid 依建立時間遞增） */
export const driveAccountOf = (userId: string) =>
  ({ where: { userId, provider: 'google' }, orderBy: { id: 'asc' } }) as const;
