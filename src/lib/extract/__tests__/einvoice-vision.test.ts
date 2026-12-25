/**
 * einvoice-vision unit tests — mock Gemini SDK，驗證 schema parse / retry / error 路徑。
 *
 * 真實端到端 Gemini 呼叫見 scripts/poc/qr-decode-gemini-v2.ts。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// 共用 mock：用 module-level 變數讓每個 test 換實作；
// 否則 einvoice-vision 內 `_client` cache 會鎖死第一次的 mock
let mockGenerateContent: ReturnType<typeof vi.fn>;
const mockGetModel = vi.fn();

vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: vi.fn(() => ({
    getGenerativeModel: (params: unknown) => {
      mockGetModel(params);
      return { generateContent: (...args: unknown[]) => mockGenerateContent(...args) };
    },
  })),
  SchemaType: {
    OBJECT: 'object',
    STRING: 'string',
    NUMBER: 'number',
    ARRAY: 'array',
  },
}));

vi.mock('../../env', () => ({
  env: {
    GEMINI_API_KEY: 'test-key',
    EXTRACTOR_MODEL: 'gemini-3.5-flash-lite',
  },
}));

const mockTripCooldown = vi.fn();

vi.mock('../../gemini-budget', () => ({
  GeminiBudgetExceededError: class GeminiBudgetExceededError extends Error {
    constructor(public readonly scope: string, message: string) {
      super(message);
    }
  },
  reserveGeminiBudget: vi.fn().mockResolvedValue(undefined),
  reserveRetryBudget: vi.fn().mockResolvedValue(true),
  recordGeminiTokens: vi.fn().mockResolvedValue(undefined),
  tripGeminiUpstreamCooldown: (...args: unknown[]) => mockTripCooldown(...args),
}));

import { env } from '../../env';
import { reserveRetryBudget } from '../../gemini-budget';
import { extractEinvoiceFromImage } from '../einvoice-vision';
import { extractStructured } from '../gemini-extractor';
import { extractEinvoiceFromImage as extractWithPackage } from '../../../../packages/tw-einvoice-vision/src/einvoice-vision';

const VALID_RESPONSE = {
  documentType: 'EINVOICE_B2C',
  confidence: 'high',
  invoiceNumber: 'AB12345678',
  invoiceDate: '2026-03-03',
  invoicePeriod: '115年03-04月',
  randomCode: '4321',
  sellerTaxId: '00001234',
  sellerName: 'SAMPLE CAFE',
  buyerTaxId: null,
  totalAmount: 350,
  subtotal: null,
  taxAmount: null,
  taxRate: null,
  items: [],
  notes: null,
  fieldsActuallyVisible: ['invoiceNumber', 'sellerTaxId', 'totalAmount'],
  rejectReason: null,
};

function mockReply(payload: object | string, usage = { promptTokenCount: 800, candidatesTokenCount: 150 }) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return { response: { text: () => text, usageMetadata: usage } };
}

describe('extractEinvoiceFromImage', () => {
  beforeEach(() => {
    mockGenerateContent = vi.fn();
    mockTripCooldown.mockClear();
    mockGetModel.mockClear();
    vi.mocked(reserveRetryBudget).mockReset().mockResolvedValue(true);
    (env as { EXTRACTOR_MODEL: string }).EXTRACTOR_MODEL = 'gemini-3.5-flash-lite';
  });

  describe('送給 Google 的模型參數', () => {
    const image = { imageBuffer: Buffer.from([0xff]) };
    const sent = () =>
      mockGetModel.mock.lastCall?.[0] as { model: string; generationConfig: Record<string, unknown> };

    it.each([
      ['照片', () => extractEinvoiceFromImage(image)],
      ['文字', () => extractStructured({ rawText: '總計 350' })],
    ])('%s辨識：3.5-flash-lite 用 thinkingLevel=minimal，不送 thinkingBudget 與 temperature', async (_name, run) => {
      mockGenerateContent.mockResolvedValueOnce(mockReply(VALID_RESPONSE));
      await run();
      expect(sent().model).toBe('gemini-3.5-flash-lite');
      expect(sent().generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
      expect(sent().generationConfig.maxOutputTokens).toBe(2048);
      expect(sent().generationConfig).not.toHaveProperty('temperature');
      expect(sent().generationConfig.responseSchema).toBeTruthy();
    });

    it('gemini-flash-latest 會換成新版 Flash，有的版本收到 minimal 會回錯誤 → 改用 low，輸出上限留空間給思考', async () => {
      (env as { EXTRACTOR_MODEL: string }).EXTRACTOR_MODEL = 'gemini-flash-latest';
      mockGenerateContent.mockResolvedValueOnce(mockReply(VALID_RESPONSE));
      await extractEinvoiceFromImage(image);
      expect(sent().model).toBe('gemini-flash-latest');
      expect(sent().generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
      expect(sent().generationConfig.maxOutputTokens).toBe(8192);
    });

    it.each([undefined, 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.8-flash'])(
      '子套件 model=%s：呼叫端可自訂模型，不送任何一代專用的參數',
      async (model) => {
        mockGenerateContent.mockResolvedValueOnce(mockReply(VALID_RESPONSE));
        const out = await extractWithPackage({ ...image, apiKey: 'test-key', model });
        expect(out.result?.invoiceNumber).toBe('AB12345678');
        expect(sent().model).toBe(model ?? 'gemini-3.5-flash-lite');
        expect(sent().generationConfig).not.toHaveProperty('thinkingConfig');
        expect(sent().generationConfig).not.toHaveProperty('temperature');
      },
    );
  });

  it('valid response → 回 result + token 用量', async () => {
    mockGenerateContent.mockResolvedValueOnce(mockReply(VALID_RESPONSE));

    const out = await extractEinvoiceFromImage({
      imageBuffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    });

    expect(out.error).toBeUndefined();
    expect(out.result?.documentType).toBe('EINVOICE_B2C');
    expect(out.result?.invoiceNumber).toBe('AB12345678');
    expect(out.result?.totalAmount).toBe(350);
    expect(out.tokensIn).toBe(800);
    expect(out.tokensOut).toBe(150);
  });

  it('Gemini 加 markdown wrap 仍能 parse', async () => {
    mockGenerateContent.mockResolvedValueOnce(
      mockReply('```json\n' + JSON.stringify(VALID_RESPONSE) + '\n```'),
    );

    const out = await extractEinvoiceFromImage({ imageBuffer: Buffer.from([0xff]) });
    expect(out.result?.invoiceNumber).toBe('AB12345678');
  });

  it('壞 JSON → JSON_PARSE_FAIL，rawResponse 保留供 debug', async () => {
    mockGenerateContent.mockResolvedValueOnce(mockReply('this is not json {{{ broken'));

    const out = await extractEinvoiceFromImage({ imageBuffer: Buffer.from([0xff]) });
    expect(out.result).toBeNull();
    expect(out.error).toMatch(/JSON_PARSE_FAIL/);
    expect(out.rawResponse).toContain('this is not json');
  });

  it('schema 缺必要欄位 → SCHEMA_FAIL', async () => {
    const incomplete = { documentType: 'EINVOICE_B2C', confidence: 'high' };
    mockGenerateContent.mockResolvedValueOnce(mockReply(incomplete));

    const out = await extractEinvoiceFromImage({ imageBuffer: Buffer.from([0xff]) });
    expect(out.result).toBeNull();
    expect(out.error).toMatch(/SCHEMA_FAIL/);
  });

  it('UNREADABLE 結果 → 仍是 valid result，由上游決定 fallback', async () => {
    const unreadable = {
      documentType: 'UNREADABLE',
      confidence: 'low',
      items: [],
      fieldsActuallyVisible: [],
      rejectReason: '反光太嚴重，看不到任何欄位',
    };
    mockGenerateContent.mockResolvedValueOnce(mockReply(unreadable));

    const out = await extractEinvoiceFromImage({ imageBuffer: Buffer.from([0xff]) });
    expect(out.result?.documentType).toBe('UNREADABLE');
    expect(out.result?.rejectReason).toContain('反光');
  });

  it('503 暫時異常 retry 1 次後成功', async () => {
    const err503 = Object.assign(new Error('[503 Service Unavailable]'), { status: 503 });
    mockGenerateContent
      .mockRejectedValueOnce(err503)
      .mockResolvedValueOnce(mockReply(VALID_RESPONSE));

    const out = await extractEinvoiceFromImage({ imageBuffer: Buffer.from([0xff]) });
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(reserveRetryBudget).toHaveBeenCalledTimes(1); // 真的呼叫幾次就扣幾次全站額度，否則會超過 Google 的免費上限
    expect(out.result?.invoiceNumber).toBe('AB12345678');
  }, 15000);

  it.each([
    ['影像', () => extractEinvoiceFromImage({ imageBuffer: Buffer.from([0xff]) })],
    ['文字', () => extractStructured({ rawText: '高麗菜 2 公斤 100 元' })],
  ])('%s：重試時全站額度扣不到 → 不再呼叫，回報 AI 出錯，不可拋出', async (_name, extract) => {
    mockGenerateContent.mockRejectedValue(Object.assign(new Error('[503]'), { status: 503 }));
    vi.mocked(reserveRetryBudget).mockResolvedValue(false);
    const out = await extract();
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(out.error).toMatch(/^GEMINI_(VISION_)?FAILED/);
  }, 15000);

  describe.each([
    [429, '[429 Too Many Requests] RESOURCE_EXHAUSTED'],
    [402, '[402 Payment Required] Your prepayment credits are depleted.'],
    [403, '[403 Forbidden] PERMISSION_DENIED'],
  ])('%i 是帳號的問題', (status, message) => {
    it.each([
      ['照片', () => extractEinvoiceFromImage({ imageBuffer: Buffer.from([0xff]) })],
      ['文字', () => extractStructured({ rawText: '總計 350' })],
    ])('%s辨識：絕不重試、觸發上游冷卻、拋出熔斷錯誤，Google 給的原因留在紀錄裡', async (_name, run) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockGenerateContent.mockRejectedValue(Object.assign(new Error(message), { status }));

      await expect(run()).rejects.toMatchObject({ scope: 'upstream_quota' });
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
      expect(mockTripCooldown).toHaveBeenCalledTimes(1);
      expect(log.mock.calls.flat().join(' ')).toContain(message);
      log.mockRestore();
    });
  });

  it('400 不可重試 → 立刻 fail（不重試 3 次）', async () => {
    const err400 = Object.assign(new Error('[400 Bad Request] invalid image'), { status: 400 });
    mockGenerateContent.mockRejectedValue(err400);

    const out = await extractEinvoiceFromImage({ imageBuffer: Buffer.from([0xff]) });
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(out.error).toMatch(/GEMINI_VISION_FAILED/);
  });

  it('空 buffer → EMPTY_IMAGE 直接 reject 不送 API', async () => {
    const out = await extractEinvoiceFromImage({ imageBuffer: Buffer.alloc(0) });
    expect(out.error).toBe('EMPTY_IMAGE');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });
});
