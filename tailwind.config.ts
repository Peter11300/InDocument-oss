import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        // Design tokens — 對應 globals.css 的 CSS 變數，亮/暗自動切換
        bg: 'var(--bg)',
        rail: 'var(--rail)',
        surface: 'var(--surface)',
        'surface-2': 'var(--surface-2)',
        'surface-elev': 'var(--surface-elev)',
        border: 'var(--border)',
        'border-strong': 'var(--border-strong)',
        divider: 'var(--divider)',

        text: 'var(--text)',
        'text-2': 'var(--text-2)',
        'text-3': 'var(--text-3)',
        'text-muted': 'var(--text-muted)',

        brand: {
          DEFAULT: 'var(--brand)',
          hover: 'var(--brand-hover)',
          fg: 'var(--brand-fg)',
          soft: 'var(--brand-soft)',
          'soft-text': 'var(--brand-soft-text)',
        },
        accent: 'var(--accent)',

        danger: 'var(--danger)',
        'danger-soft': 'var(--danger-soft)',
        'danger-border': 'var(--danger-border)',
        warning: 'var(--warning)',
        'warning-soft': 'var(--warning-soft)',
        'warning-border': 'var(--warning-border)',
        success: 'var(--success)',
        'success-soft': 'var(--success-soft)',
        'success-border': 'var(--success-border)',
        info: 'var(--info)',
        'info-soft': 'var(--info-soft)',
        'info-border': 'var(--info-border)',
      },
      fontFamily: {
        sans: 'var(--font-base)',
        serif: 'var(--font-serif)',
        mono: 'var(--font-mono)',
      },
      fontSize: {
        xs: 'var(--fs-xs)',
        sm: 'var(--fs-sm)',
        base: 'var(--fs-md)',
        md: 'var(--fs-md)',
        lg: 'var(--fs-lg)',
        xl: 'var(--fs-xl)',
        '2xl': 'var(--fs-2xl)',
      },
      borderRadius: {
        sm: 'var(--r-sm)',
        DEFAULT: 'var(--r-md)',
        md: 'var(--r-md)',
        lg: 'var(--r-lg)',
        xl: 'var(--r-xl)',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        DEFAULT: 'var(--shadow-md)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
      },
      ringColor: {
        brand: 'var(--brand-ring)',
      },
    },
  },
  plugins: [],
};

export default config;
