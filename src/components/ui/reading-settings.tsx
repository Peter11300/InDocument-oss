'use client';

import { useTheme } from '@/components/theme-provider';
import { cn } from '@/lib/utils';

export function ReadingSettings() {
  const { theme, setTheme, fontScale, setFontScale } = useTheme();
  const option = (active: boolean) => cn(
    'min-h-11 rounded-md border px-2 text-sm font-medium',
    active ? 'border-brand bg-brand text-brand-fg' : 'border-border-strong hover:bg-surface-2',
  );
  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">文字大小</legend>
        <div className="grid grid-cols-3 gap-2">
          {([['標準', 1], ['大字', 1.1], ['特大', 1.2]] as const).map(([label, scale]) => (
            <button type="button" key={label} aria-pressed={fontScale === scale}
              onClick={() => setFontScale(scale)} className={option(fontScale === scale)}>
              {label}
            </button>
          ))}
        </div>
        <label className="mt-2 flex items-center gap-3 text-xs text-text-2">
          微調
          <input type="range" min={0.9} max={1.2} step={0.05} value={fontScale}
            onChange={(e) => setFontScale(Number(e.target.value))}
            className="h-8 min-w-0 flex-1 accent-[color:var(--brand)]" />
          <span className="num">{Math.round(fontScale * 100)}%</span>
        </label>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">外觀主題</legend>
        <div className="grid grid-cols-2 gap-2">
          {(['light', 'dark'] as const).map(mode => (
            <button type="button" key={mode} aria-pressed={theme === mode}
              className={option(theme === mode)} onClick={() => setTheme(mode)}>
              {mode === 'light' ? '亮色' : '暗色'}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
