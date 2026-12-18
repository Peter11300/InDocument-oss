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
