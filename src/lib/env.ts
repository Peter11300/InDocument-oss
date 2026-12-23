/**
 * 集中管理環境變數，啟動時驗證必填項。
 *
 * 支援兩種啟動模式：
 *   1. 正式自架模式：設定 GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET
 *   2. 本機／Quickstart 體驗模式：設定 DEMO_AUTH_ENABLED=true（免 Google OAuth、免 MinIO）
 */

import { z } from 'zod';

const isProduction = process.env.NODE_ENV === 'production';
const isBuildPhase =
  process.env.NEXT_PHASE === 'phase-production-build' ||
  process.env.NEXT_PHASE === 'phase-export';

const strictBooleanFlag = (name: string, defaultVal: 'true' | 'false' = 'false') =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() || undefined : v),
    z
      .enum(['true', 'false'], {
        errorMap: () => ({ message: `${name} 只能是 true 或 false` }),
      })
      .default(defaultVal)
      .transform((v) => v === 'true'),
  );

const optionalNonEmpty = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().min(1).optional(),
);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL 必填'),

  AUTH_SECRET: z.string().min(16, 'AUTH_SECRET 必須至少 16 字元'),

  // Google OAuth（未啟用 DEMO_AUTH_ENABLED 時必填）
  GOOGLE_CLIENT_ID: optionalNonEmpty,
  GOOGLE_CLIENT_SECRET: optionalNonEmpty,

  // 免 OAuth 示範登入模式（供本機試用 / Docker Quickstart；正式公開部署請維持 false）
  DEMO_AUTH_ENABLED: strictBooleanFlag('DEMO_AUTH_ENABLED', 'false'),
  DEMO_USER_EMAIL: z.string().email().default('demo@example.com'),
  DEMO_USER_NAME: z.string().min(1).default('示範管理員'),

  // MinIO / S3（選用：純手動建單或 Quickstart 試用時可省略，啟用附件儲存／OCR 上傳時必填）
  MINIO_ENDPOINT: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().url('MINIO_ENDPOINT 必須為合法 URL').optional(),
  ),
  MINIO_ACCESS_KEY: optionalNonEmpty,
  MINIO_SECRET_KEY: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(8, 'MINIO_SECRET_KEY 至少 8 字元').optional(),
  ),
  MINIO_BUCKET: z.string().min(1).default('receipts'),

  // AI 收據辨識與 Google Drive 自動同步（選用，預設關閉）
  GEMINI_API_KEY: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(20, 'GEMINI_API_KEY 至少 20 字元').optional(),
  ),
  CRON_SECRET: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(24, 'CRON_SECRET 至少 24 字元').optional(),
  ),
  // 2.5／2.0／1.5-flash 都已被 Google 停用；既有 .env 可能還寫著舊名，換成新模型，不讓升級後啟動失敗。
  EXTRACTOR_MODEL: z
    .enum([
      'gemini-3.5-flash-lite',
      'gemini-flash-latest',
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemini-1.5-flash',
    ])
    .default('gemini-3.5-flash-lite')
    .transform((m) => (m === 'gemini-flash-latest' ? m : 'gemini-3.5-flash-lite')),
  DRIVE_SYNC_ENABLED: strictBooleanFlag('DRIVE_SYNC_ENABLED', 'false'),
  DRIVE_SYNC_INTERVAL_MIN: z.coerce.number().int().min(1).max(60).default(5),
  DRIVE_SYNC_OVERLAP_SEC: z.coerce.number().int().min(0).max(300).default(30),

  // ── Gemini API 7 層免費額度熔斷保護（預設鎖在 Google AI Studio Free Tier 內）──
  GEMINI_BUDGET_ENABLED: strictBooleanFlag('GEMINI_BUDGET_ENABLED', 'true'),
  OCR_DAILY_LIMIT_PER_USER: z.coerce.number().int().min(1).max(1000).default(20),
  GEMINI_GLOBAL_DAILY_LIMIT: z.coerce.number().int().min(1).max(100000).default(200),
  GEMINI_GLOBAL_MONTHLY_LIMIT: z.coerce.number().int().min(1).max(1000000).default(3000),
  GEMINI_GLOBAL_RPM_LIMIT: z.coerce.number().int().min(1).max(1000).default(8),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnvCrossFields(e: Env): string[] {
  const errors: string[] = [];
  const hasGoogle = Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);

  if (!hasGoogle && !e.DEMO_AUTH_ENABLED) {
    errors.push(
      '至少需設定一種登入方式：填寫 GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET，或設定 DEMO_AUTH_ENABLED=true',
    );
  }
  if (Boolean(e.GOOGLE_CLIENT_ID) !== Boolean(e.GOOGLE_CLIENT_SECRET)) {
    errors.push('GOOGLE_CLIENT_ID 與 GOOGLE_CLIENT_SECRET 必須同時設定');
  }
  if (e.DRIVE_SYNC_ENABLED) {
    if (!e.GEMINI_API_KEY || !e.CRON_SECRET) {
      errors.push('DRIVE_SYNC_ENABLED=true 時必須設 GEMINI_API_KEY + CRON_SECRET');
    }
    if (!hasGoogle) {
      errors.push('DRIVE_SYNC_ENABLED=true 時必須設 GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET');
    }
    if (!e.MINIO_ENDPOINT || !e.MINIO_ACCESS_KEY || !e.MINIO_SECRET_KEY) {
      errors.push(
        'DRIVE_SYNC_ENABLED=true 時必須設 MINIO_ENDPOINT + MINIO_ACCESS_KEY + MINIO_SECRET_KEY',
      );
    }
  }
  return errors;
}

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const messages = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    const banner = `\n[env] 啟動環境變數驗證失敗：\n${messages}\n`;
    if (isProduction && !isBuildPhase) {
      throw new Error(banner);
    }
    if (!isBuildPhase) console.warn(banner);
    return envSchema.partial().parse(process.env) as Env;
  }

  const e = parsed.data;
  const crossErrors = validateEnvCrossFields(e);
  if (crossErrors.length > 0) {
    const banner = `\n[env] 啟動環境變數驗證失敗：\n${crossErrors.map((m) => `  - ${m}`).join('\n')}\n`;
    if (isProduction && !isBuildPhase) throw new Error(banner);
    if (!isBuildPhase) console.warn(banner);
  }
  return e;
}

export const env = loadEnv();
