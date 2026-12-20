/** audit log 用的請求來源資訊 */
export function requestAuditMetadata(req: Request): { ip: string; userAgent: string } {
  return {
    ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '',
    userAgent: req.headers.get('user-agent') ?? '',
  };
}
