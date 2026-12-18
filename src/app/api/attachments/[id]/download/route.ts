import { withAuth } from '@/lib/api/with-auth';
import { notFound } from '@/lib/api/response';
import { NextResponse } from 'next/server';
import { streamFile } from '@/lib/storage-minio';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export const GET = withAuth<{ id: string }>(async (req, { db, user, params }) => {
  const rl = checkRateLimit(`attachment-download:${user.id}`, { limit: 60, windowMs: 60_000 });
  if (!rl.allowed) {
    return rateLimitResponse(rl, '下載過於頻繁，請稍候再試');
  }
  const url = new URL(req.url);
  const type = url.searchParams.get('type') ?? 'original'; // 'thumb' | 'original'

  const attachment = await db.attachment.findFirst({
    where: { id: params.id },
  });
  if (!attachment) return notFound('找不到附件');

  // 全部走 server-side stream proxy。
  // 原本 'original' 走 presigned URL + 302，但 production 的 MINIO_ENDPOINT 是 docker 內部網址
  // (http://minio:9000)，browser DNS 解析不到 → 圖片 broken。
  // 直接 server proxy 雖耗 bandwidth，但對單機規模綽綽有餘。
  // 之後若要 offload，可加 MINIO_PUBLIC_URL env + 用 caddy 反代 MinIO 對外公開。
  const key = type === 'thumb' && attachment.thumbnailKey
    ? attachment.thumbnailKey
    : attachment.storageKey;
  const file = await streamFile(key);
  return new NextResponse(file.body, {
    headers: {
      'Content-Type': file.contentType,
      ...(file.contentLength && { 'Content-Length': String(file.contentLength) }),
      'Cache-Control': 'private, max-age=300',
    },
  });
});
