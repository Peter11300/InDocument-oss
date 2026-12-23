import { describe, expect, it } from 'vitest';
import { envSchema } from '../env';

// docker-compose.yml passes DRIVE_SYNC_ENABLED as the *string* "false" by default.
// z.coerce.boolean() turned any non-empty string (including "false") into true,
// so the feature flag could never be switched off.
describe('envSchema DRIVE_SYNC_ENABLED', () => {
  const flag = envSchema.shape.DRIVE_SYNC_ENABLED;

  it.each([
    ['false', false],
    ['true', true],
    ['TRUE', true],
    [' false ', false],
    ['', false],
    [undefined, false],
  ])('parses %j as %s', (input, expected) => {
    expect(flag.parse(input)).toBe(expected);
  });

  it.each(['0', '1', 'yes', 'no', 'off'])(
    'rejects ambiguous value %j instead of guessing',
    (input) => {
      expect(flag.safeParse(input).success).toBe(false);
    },
  );
});

describe('envSchema EXTRACTOR_MODEL', () => {
  const model = envSchema.shape.EXTRACTOR_MODEL;

  // 自架的人 .env 可能還寫著舊名；升級後不能啟動失敗，也不能繼續呼叫已停用的模型
  it.each([undefined, 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'])(
    '%j → gemini-3.5-flash-lite',
    (input) => {
      expect(model.parse(input)).toBe('gemini-3.5-flash-lite');
    },
  );

  it('gemini-flash-latest 還能用，照使用者的設定', () => {
    expect(model.parse('gemini-flash-latest')).toBe('gemini-flash-latest');
  });

  it('不認得的模型直接拒絕', () => {
    expect(model.safeParse('gemini-9').success).toBe(false);
  });
});
