/**
 * MinIO（S3 相容）儲存層。
 *
 * T5 採納：縮圖走 stream proxy（/api/attachments/[id]/download?type=thumb），
 *         原圖走 presigned URL（300 秒過期）。
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';
import { env } from './env';

const endpoint = env.MINIO_ENDPOINT;
const accessKeyId = env.MINIO_ACCESS_KEY;
const secretAccessKey = env.MINIO_SECRET_KEY;
const bucket = env.MINIO_BUCKET;

let _client: S3Client | null = null;

function getClient(): S3Client {
  if (!_client) {
    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error(
        '物件儲存（MinIO / S3）尚未設定：請設定 MINIO_ENDPOINT、MINIO_ACCESS_KEY 與 MINIO_SECRET_KEY',
      );
    }
    _client = new S3Client({
      endpoint,
      region: 'us-east-1', // MinIO 不在意，固定值
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true, // MinIO 必須
      // SDK 預設無限等：MinIO 掛住時會占住同步鎖，所有人的 Drive 同步都停擺
      requestHandler: { connectionTimeout: 5_000, requestTimeout: 60_000, throwOnRequestTimeout: true },
    });
  }
  return _client;
}

export type UploadInput = {
  userId: string;
  buffer: Buffer;
  fileName: string;
  mimeType: string;
};

export type UploadResult = {
  storageKey: string;
  fileSize: number;
  fileHash: string;
};

/**
 * 上傳檔案到 MinIO。
 * Key 格式：{userId}/{hash[0:2]}/{hash}.{ext}
 */
export async function uploadFile(input: UploadInput): Promise<UploadResult> {
  const fileHash = crypto.createHash('sha256').update(input.buffer).digest('hex');
  const ext = input.fileName.split('.').pop() ?? 'bin';
  const storageKey = `${input.userId}/${fileHash.slice(0, 2)}/${fileHash}.${ext}`;

  await getClient().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: storageKey,
      Body: input.buffer,
      ContentType: input.mimeType,
    }),
  );

  return {
    storageKey,
    fileSize: input.buffer.length,
    fileHash,
  };
}

/**
 * 產生 presigned 下載 URL（原圖用）。
 * 預設 300 秒過期（T5 採納）。
 */
export async function presignDownloadUrl(
  storageKey: string,
  expiresIn = 300,
): Promise<string> {
  return getSignedUrl(
    getClient(),
    new GetObjectCommand({ Bucket: bucket, Key: storageKey }),
    { expiresIn },
  );
}

/**
 * 直接 stream 檔案（縮圖 / 敏感場景用）。
 */
export async function streamFile(storageKey: string): Promise<{
  body: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength: number | undefined;
}> {
  const res = await getClient().send(
    new GetObjectCommand({ Bucket: bucket, Key: storageKey }),
  );

  if (!res.Body) {
    throw new Error(`Object not found: ${storageKey}`);
  }

  // AWS SDK v3 在 Node 18+ 直接給 Web ReadableStream
  return {
    body: res.Body.transformToWebStream(),
    contentType: res.ContentType ?? 'application/octet-stream',
    contentLength: res.ContentLength,
  };
}

/**
 * 確認檔案存在（不下載）。
 */
export async function fileExists(storageKey: string): Promise<boolean> {
  try {
    await getClient().send(
      new HeadObjectCommand({ Bucket: bucket, Key: storageKey }),
    );
    return true;
  } catch {
    return false;
  }
}
