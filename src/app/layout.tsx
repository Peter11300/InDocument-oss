import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ThemeScript } from '@/components/theme-script';

export const viewport: Viewport = {
  themeColor: '#152f48',
  // PWA：手機 viewport 縮放控制 + iOS 安全區
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'InDocument | 進貨與應付帳款管理',
  description: '進貨單據、供應商對帳、應付帳款與台灣電子發票 OCR 辨識平台',
  manifest: '/brand/site.webmanifest?v=2',
  // iOS PWA — 加到主畫面後以全螢幕模式打開
  appleWebApp: {
    capable: true,
    title: 'InDocument',
    statusBarStyle: 'black-translucent',
  },
  formatDetection: {
    telephone: false, // 避免 iOS 把訂單號當電話號碼藍色化
  },
  icons: {
    icon: [
      { url: '/brand/logo-mark.svg?v=2', type: 'image/svg+xml' },
      { url: '/brand/favicon-32.png?v=2', sizes: '32x32', type: 'image/png' },
      { url: '/brand/favicon-16.png?v=2', sizes: '16x16', type: 'image/png' },
    ],
    apple: [{ url: '/brand/apple-touch-icon.png?v=2', sizes: '180x180' }],
  },
  openGraph: {
    title: 'InDocument | 進貨與應付帳款管理',
    description: '進貨單據、供應商對帳、應付帳款與台灣電子發票 OCR 辨識平台',
    images: ['/brand/og-image.png?v=2'],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'InDocument | 進貨與應付帳款管理',
    description: '進貨單據、供應商對帳、應付帳款與台灣電子發票 OCR 辨識平台',
    images: ['/brand/og-image.png?v=2'],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-TW" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* 規則是給 pages 目錄用的；放在最外層的 layout 本來就每頁都會載入 */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Inter:wght@400;500;600;700&family=Noto+Sans+TC:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
        <ThemeScript />
      </head>
      <body className="min-h-screen bg-bg text-text antialiased">{children}</body>
    </html>
  );
}
