import { describe, it, expect } from 'vitest';
import { cn } from '../utils';

describe('cn', () => {
  it('合併多個字串', () => {
    expect(cn('a', 'b', 'c')).toBe('a b c');
  });
  it('空字串 / undefined / false 跳過', () => {
    expect(cn('a', undefined, false, '', 'b')).toBe('a b');
  });
  it('條件式 className（陣列 / 物件）', () => {
    expect(cn('a', { b: true, c: false })).toBe('a b');
  });
  it('tailwind-merge：後者覆寫前者衝突 class', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4');
    expect(cn('text-sm', 'text-lg')).toBe('text-lg');
  });
  it('保留不衝突的 class', () => {
    expect(cn('flex p-2', 'gap-2 p-4')).toBe('flex gap-2 p-4');
  });
  it('完全沒輸入 → 空字串', () => {
    expect(cn()).toBe('');
  });
});
