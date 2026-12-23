/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Next.js standalone tracer 漏抓的 server-only 大型 packages —
  // googleapis 含 dynamic require、@google/generative-ai 也是。
  // serverExternalPackages 強制把這些 require 路徑保留在 runtime 解析（跟著 node_modules 一起 copy 進 standalone）。
  serverExternalPackages: [
    'googleapis',
    '@google/generative-ai',
    'sharp',
    'file-type',
  ],
  // outputFileTracingIncludes：明確列出 API route 需要的整個 package 樹，
  // 確保 standalone build 把 googleapis 等深層相依帶進去。
  outputFileTracingIncludes: {
    '/api/drive/**/*': [
      './node_modules/googleapis/**/*',
      './node_modules/google-auth-library/**/*',
      './node_modules/gaxios/**/*',
      './node_modules/gtoken/**/*',
    ],
    '/api/cron/drive-sync': [
      './node_modules/googleapis/**/*',
      './node_modules/google-auth-library/**/*',
      './node_modules/@google/generative-ai/**/*',
      './node_modules/sharp/**/*',
      './node_modules/file-type/**/*',
      './node_modules/p-limit/**/*',
      // HEIC 解碼在獨立執行緒跑，追蹤器看不到它載入了什麼
      './src/lib/image/heic-worker.mjs',
      './node_modules/heic-decode/**/*',
      './node_modules/libheif-js/**/*',
    ],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '20mb',
    },
  },
};

export default nextConfig;
