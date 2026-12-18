import { cn } from '@/lib/utils';

const ICON_PATHS = {
  dashboard: (
    <>
      <rect x="2.5" y="3" width="19" height="18" rx="2.5" />
      <path d="M7 16.5v-3M12 16.5v-9M17 16.5v-6" />
    </>
  ),
  wallet: (
    <>
      <path d="M19 8V4a1 1 0 0 0-1.2-1L5 5.5a3 3 0 0 0-2.5 3v9.75A2.75 2.75 0 0 0 5.25 21H19a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H3" />
      <path d="M21 12h-5a2.5 2.5 0 0 0 0 5h5" />
    </>
  ),
  package: <path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 9l3-6h12l3 6M12 3v6M8 13h4" />,
  building: (
    <>
      <path d="M4 11v10h16V11M2 9l2-6h16l2 6a3.3 3.3 0 0 1-6.6 0 3.4 3.4 0 0 1-6.8 0A3.3 3.3 0 0 1 2 9Z" />
      <path d="M9 21v-6h6v6" />
    </>
  ),
  camera: (
    <>
      <path d="M3 6.5h4L9 3h6l2 3.5h4a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1Z" />
      <circle cx="12" cy="13" r="4" />
    </>
  ),
  sync: <path d="M3 4v5h5M21 20v-5h-5M3 9a9.4 9.4 0 0 1 17-2M21 15a9.4 9.4 0 0 1-17 2" />,
  folder: <path d="M2 6a2 2 0 0 1 2-2h6l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20" />,
  external: <path d="M14 3h7v7M21 3 10 14M10 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-5" />,
  history: <path d="M3 4v5h5M3 9a9.3 9.3 0 1 1 .5 7M12 7v5l3 2" />,
  plus: (
    <>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  bell: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </>
  ),
  filter: <path d="M3 4h18l-7 8v6l-4 2v-8L3 4z" />,
  check: <path d="M20 6 9 17l-5-5" />,
  x: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
  chevronRight: <path d="m9 18 6-6-6-6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronLeft: <path d="m15 18-6-6 6-6" />,
  arrowRight: (
    <>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </>
  ),
  edit: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  alert: (
    <>
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
      <path d="M10.3 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </>
  ),
  receipt: (
    <>
      <path d="M4 21V3h16v18l-4-2-4 2-4-2zM8 7h8M8 11h5" />
      <path d="M8 15h2" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </>
  ),
  settings: (
    <>
      <path d="M3 7h4m6 0h8M3 17h8m6 0h4" />
      <circle cx="10" cy="7" r="3" />
      <circle cx="14" cy="17" r="3" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </>
  ),
  moon: <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />,
  more: (
    <>
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </>
  ),
  upload: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m17 8-5-5-5 5" />
      <path d="M12 3v12" />
    </>
  ),
  google: (
    <path
      d="M21.35 11.1H12v3.85h5.35c-.5 2.4-2.5 3.6-5.35 3.6-3.2 0-5.85-2.65-5.85-5.85S8.8 6.85 12 6.85c1.4 0 2.65.5 3.65 1.35l2.85-2.85C16.85 3.85 14.6 3 12 3 6.85 3 2.7 7.15 2.7 12.3S6.85 21.6 12 21.6c5.5 0 9.45-3.85 9.45-9.45 0-.65-.05-1.05-.1-1.05Z"
      fill="currentColor"
      stroke="none"
    />
  ),
  fileText: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" />
    </>
  ),
  command: <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3Z" />,
} as const;

export type IconName = keyof typeof ICON_PATHS;
export type IconSize = 'sm' | 'md' | 'lg';

const SIZE_CLASS: Record<IconSize, string> = {
  sm: 'h-[18px] w-[18px]',
  md: 'h-[22px] w-[22px]',
  lg: 'h-6 w-6',
};

interface IconProps {
  name: IconName;
  size?: IconSize;
  className?: string;
  'aria-hidden'?: boolean;
}

export function Icon({ name, size = 'md', className, ...rest }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn('flex-none stroke-current fill-none', SIZE_CLASS[size], className)}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={rest['aria-hidden'] ?? true}
    >
      {ICON_PATHS[name]}
    </svg>
  );
}
