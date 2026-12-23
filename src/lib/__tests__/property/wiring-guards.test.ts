/**
 * 守門：掃原始碼。函式寫對、測試也綠，但正式流程沒有用它，等於沒寫
 * （2026-12-20：maskPII 有完整測試，兩條辨識路徑卻都沒呼叫）。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../../..');
const code = (f: string) => readFileSync(path.join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

describe('接線守門', () => {
  it('兩條辨識路徑的輸出都經過 sanitizeGeminiResult（個資遮罩 + 日期）', () => {
    for (const f of ['lib/extract/gemini-extractor.ts', 'lib/drive/vision-pipeline.ts']) {
      expect(code(f), f).toMatch(/(result|geminiResult): sanitizeGeminiResult\(/);
    }
  });

  it('對外連線都有逾時：Drive 或 MinIO 掛住時不可占住同步鎖', () => {
    expect(code('lib/drive/oauth-client.ts')).toMatch(/drive\(\{[^}]*timeout: TIMEOUT_MS/);
    expect(code('lib/drive/oauth-client.ts')).toMatch(/transporterOptions: \{ timeout: TIMEOUT_MS/);
    expect(code('lib/storage-minio.ts')).toMatch(/requestTimeout: [\d_]+, throwOnRequestTimeout: true/);
  });

  it('不可用 UTC 日期當「今天」：一律 getTaiwanDateIso()', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/__tests__|\.test\./.test(f));
    expect(files.length).toBeGreaterThan(100);
    const bad = files.filter((f) => /new Date\(\)\.toISOString\(\)\s*\.slice\(0, 10\)|isoDate\(new Date\(\)\)/.test(code(f)));
    expect(bad).toEqual([]);
  });
});
