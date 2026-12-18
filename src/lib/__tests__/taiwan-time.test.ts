import { describe, it, expect } from 'vitest';
import {
  getTaiwanDateParts,
  getTaiwanDateIso,
  getTaiwanDayStartUtc,
  getTaiwanMonthDateIso,
  getTaiwanDateIsoShifted,
} from '../taiwan-time';

describe('taiwan-time (Asia/Taipei UTC+8)', () => {
  it('handles Taiwan early morning (UTC previous day) accurately', () => {
    // 2026-12-31T16:30:00Z = 2027-01-01 00:30:00 Asia/Taipei
    const utcDate = new Date('2026-12-31T16:30:00Z');
    expect(getTaiwanDateParts(utcDate)).toEqual({ year: 2027, month: 1, day: 1 });
    expect(getTaiwanDateIso(utcDate)).toBe('2027-01-01');
    expect(getTaiwanDayStartUtc(utcDate).toISOString()).toBe('2026-12-31T16:00:00.000Z');
    expect(getTaiwanMonthDateIso(utcDate, 0)).toBe('2027-01-01');
    expect(getTaiwanMonthDateIso(utcDate, -1)).toBe('2026-12-01');
    expect(getTaiwanDateIsoShifted(utcDate, 7)).toBe('2027-01-08');
  });

  it('handles Taiwan afternoon (same UTC day)', () => {
    // 2026-05-10T06:00:00Z = 2026-05-10 14:00:00 Asia/Taipei
    const utcDate = new Date('2026-05-10T06:00:00Z');
    expect(getTaiwanDateIso(utcDate)).toBe('2026-05-10');
    expect(getTaiwanDayStartUtc(utcDate).toISOString()).toBe('2026-05-09T16:00:00.000Z');
    expect(getTaiwanMonthDateIso(utcDate, -5)).toBe('2025-12-01');
  });
});
