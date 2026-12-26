/**
 * Sharp 影像處理全域設定：能解哪些格式、並發上限與快取。
 *
 * 為什麼需要：
 *   單機 4 vCPU / 8 GB VPS 上若同時有 10–20 人上傳 5–10MB 手機原圖，
 *   libvips 預設每個任務開多執行緒會瞬間吃滿 CPU 與原生記憶體，
 *   拖慢所有網頁請求甚至觸發 OOM。限制同時最多 2 個影像處理任務 + 降低 libvips
 *   每任務執行緒數與快取上限，可在高並發下保持穩定延遲與可控記憶體。
 */

import pLimit from 'p-limit';
import sharp from 'sharp';

// 只留會收的三種格式（HEIC 另有解碼程式，見 heic.ts）。GIF、TIFF、SVG、AVIF 的解碼函式庫陸續有漏洞
// （GHSA-f88m-g3jw-g9cj、GHSA-rgj7-g3m4-5g8c、GHSA-wq5f-xc86-pv6w），換過標記的 AVIF 過得了檔案檢查。
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({ operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadWebp'] });

sharp.concurrency(1);
sharp.cache({ memory: 64, files: 10, items: 50 });

export const sharpLimit = pLimit(2);
