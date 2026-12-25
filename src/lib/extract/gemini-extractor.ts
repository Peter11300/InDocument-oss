/**
 * Gemini 結構化抽取：把 Drive OCR 純文字 → 進貨單欄位 JSON。
 *
 * 用 responseSchema 強制 structured output（Gemini 1.5+ 支援，免費 tier OK）。
 * timeout 30s + 1 retry，retry 間隔 2s。
 *
 * 不接 vision input（v4 plan 走純文字路線，token 比 image 少 5x，免費 tier 容量足）。
 */

import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import { env } from '../env';
import { SYSTEM_PROMPT, buildUserPrompt, RESPONSE_SCHEMA } from './prompts';
import { GeminiResultSchema, sanitizeGeminiResult, type GeminiResult } from './parse-result';
import {
  generationConfigFor,
  isGeminiQuotaError,
  isRetryable,
  stripJsonWrapper,
  withTimeout,
} from './gemini-utils';
import {
  reserveGeminiBudget,
  reserveRetryBudget,
  recordGeminiTokens,
  tripGeminiUpstreamCooldown,
  GeminiBudgetExceededError,
} from '../gemini-budget';

let _client: GoogleGenerativeAI | null = null;

function getClient(): GoogleGenerativeAI {
  if (!_client) {
    if (!env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY 未設定（DRIVE_SYNC_ENABLED=true 時必填）');
    }
    _client = new GoogleGenerativeAI(env.GEMINI_API_KEY);
  }
  return _client;
}

export type ExtractInput = {
  rawText: string;
  /** 自訂 timeout (ms)，default 30000 */
  timeoutMs?: number;
  /** 呼叫者 userId（用於原子預算預扣與審計） */
  userId?: string;
};

export type ExtractOutput = {
  result: GeminiResult | null;
  rawResponse: string | null;
  error?: string;
  tokensIn?: number;
  tokensOut?: number;
};

/**
 * 把 Drive OCR 純文字 → 結構化進貨單欄位。
 * 失敗回 { result: null, error }，由上游決定要不要 fallback「無結構化」DRAFT。
 */
export async function extractStructured({
  rawText,
  timeoutMs = 30000,
  userId,
}: ExtractInput): Promise<ExtractOutput> {
  if (!rawText.trim()) {
    return { result: null, rawResponse: null, error: 'EMPTY_OCR_TEXT' };
  }

  // 防破產守門：呼叫前原子預扣全站月／日 + 單戶日額度
  await reserveGeminiBudget({ userId });

  const model = getClient().getGenerativeModel({
    model: env.EXTRACTOR_MODEL,
    systemInstruction: SYSTEM_PROMPT,
    // SchemaType import 自 SDK，schema 結構需轉成 SDK 格式
    generationConfig: {
      ...generationConfigFor(env.EXTRACTOR_MODEL),
      responseSchema: toGeminiSchema(RESPONSE_SCHEMA),
    },
  });

  const userPrompt = buildUserPrompt(rawText);
  let lastError: unknown;
  const MAX_ATTEMPTS = 2; // 最多重試 1 次，避免異常時放大 API 呼叫量

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const res = await withTimeout(
        model.generateContent(userPrompt),
        timeoutMs,
        'Gemini text extract',
      );
      const responseText = res.response.text();
      const usage = res.response.usageMetadata;
      await recordGeminiTokens({
        userId,
        tokensIn: usage?.promptTokenCount,
        tokensOut: usage?.candidatesTokenCount,
      });

      // Gemini 即使設 responseMimeType=application/json 仍可能加 markdown wrap，
      // 也偶爾在 JSON 前後加 thinking prefix。剝乾淨後再 parse。
      const cleaned = stripJsonWrapper(responseText);

      let parsed: unknown;
      try {
        parsed = JSON.parse(cleaned);
      } catch (parseErr) {
        return {
          result: null,
          rawResponse: responseText, // 完整原始回應，供 debug
          error: `JSON_PARSE_FAIL: ${(parseErr as Error).message.slice(0, 100)} | snippet="${cleaned.slice(0, 200)}"`,
          tokensIn: usage?.promptTokenCount,
          tokensOut: usage?.candidatesTokenCount,
        };
      }

      const validated = GeminiResultSchema.safeParse(parsed);
      if (!validated.success) {
        return {
          result: null,
          rawResponse: responseText,
          error: `SCHEMA_FAIL: ${validated.error.message.slice(0, 200)}`,
          tokensIn: usage?.promptTokenCount,
          tokensOut: usage?.candidatesTokenCount,
        };
      }

      return {
        result: sanitizeGeminiResult(validated.data),
        rawResponse: responseText,
        tokensIn: usage?.promptTokenCount,
        tokensOut: usage?.candidatesTokenCount,
      };
    } catch (err) {
      if (err instanceof GeminiBudgetExceededError) throw err;
      if (isGeminiQuotaError(err)) {
        // 畫面只說額度用完，真正的原因（餘額用完、專案沒驗證、金鑰停用）要看這行
        console.error('[gemini] Google 拒絕辨識', (err as Error).message);
        tripGeminiUpstreamCooldown(60_000);
        throw new GeminiBudgetExceededError(
          'upstream_quota',
          'Google 免費 AI 辨識額度已達上限或冷卻中，為避免產生費用已暫停辨識，請稍後再試或改手動輸入',
        );
      }
      lastError = err;
      if (attempt < MAX_ATTEMPTS - 1 && isRetryable(err)) {
        // 僅針對暫時性 5xx / timeout 重試 1 次，絕不對 402／403／429 重試
        await new Promise((r) => setTimeout(r, 2000 * Math.pow(2, attempt)));
        if (await reserveRetryBudget()) continue;
      }
      break;
    }
  }

  return {
    result: null,
    rawResponse: null,
    error: `GEMINI_FAILED: ${(lastError as Error)?.message ?? 'unknown'}`,
  };
}

// isRetryable / stripJsonWrapper / withTimeout 已抽出至 './gemini-utils'，供 vision extractor 共用

/**
 * 把 prompts.ts 的 RESPONSE_SCHEMA 轉成 Gemini SDK 的 SchemaType enum。
 * SDK 用大寫 enum，我們的 schema 用小寫 string。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toGeminiSchema(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      out.type = stringTypeToSchemaType(v);
    } else if (k === 'properties' && v && typeof v === 'object') {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v)) props[pk] = toGeminiSchema(pv);
      out.properties = props;
    } else if (k === 'items') {
      out.items = toGeminiSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function stringTypeToSchemaType(t: string): SchemaType {
  switch (t) {
    case 'string': return SchemaType.STRING;
    case 'number': return SchemaType.NUMBER;
    case 'integer': return SchemaType.INTEGER;
    case 'boolean': return SchemaType.BOOLEAN;
    case 'object': return SchemaType.OBJECT;
    case 'array': return SchemaType.ARRAY;
    default: return SchemaType.STRING;
  }
}
