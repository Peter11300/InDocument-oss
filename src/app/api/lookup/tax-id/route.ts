/**
 * GET /api/lookup/tax-id?taxId=XXXXXXXX
 *
 * 統一編號公司資料查詢，給供應商表單「自動回填」用。
 *
 * - 接經濟部商工登記公示資料 API（公司 → 商業）
 * - server-side 1 小時 in-memory cache
 * - 需登入（withAuth），避免被當開放代理使用
 */

import { withAuth } from '@/lib/api/with-auth';
import { ok, err } from '@/lib/api/response';
import { isValidTaiwanTaxId } from '@/lib/extract/validators';
import { lookupTaxId } from '@/lib/external/tax-id-lookup';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export const GET = withAuth(async (req, { user }) => {
  const rl = checkRateLimit(`tax-id-lookup:${user.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '統編查詢過於頻繁，請稍候再試');
  }
  const url = new URL(req.url);
  const taxId = url.searchParams.get('taxId')?.trim() ?? '';

  if (!isValidTaiwanTaxId(taxId)) {
    return err(
      'INVALID_TAX_ID',
      '統一編號格式錯誤（需為 8 位數字且通過 checksum）',
      400,
    );
  }

  const result = await lookupTaxId(taxId);
  if (!result) {
    return ok({ found: false, taxId });
  }
  return ok({ found: true, ...result });
});
