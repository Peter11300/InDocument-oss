/**
 * Auth.js Edge-safe 設定 — 用於 middleware（不能載入 PrismaAdapter）。
 *
 * 採 JWT session 策略：middleware 與 server 都能解析，PrismaAdapter 仍負責寫 User/Account。
 */

import type { NextAuthConfig } from 'next-auth';
import Google from 'next-auth/providers/google';
import { env } from './env';

const googleOAuthParams = env.DRIVE_SYNC_ENABLED
  ? {
      // DRIVE_SYNC_ENABLED=true 時才申請 Drive scopes（注意：drive.readonly 屬 Google Restricted Scope，
      // 公開多租戶 > 100 人需通過 CASA Tier 2 審查；若不需要 Drive 自動同步請保持 false，改用內建直傳 OCR）
      scope:
        'openid email profile https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file',
      access_type: 'offline',
      prompt: 'consent',
    }
  : {
      // 僅申請基本登入 scope：免 Google 敏感權限審查、無 100 人上限
      scope: 'openid email profile',
    };

const providers: NextAuthConfig['providers'] = [];

if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
  providers.push(
    Google({
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      authorization: {
        params: googleOAuthParams,
      },
      allowDangerousEmailAccountLinking: true,
    }),
  );
}

export const authConfig = {
  providers,
  pages: {
    signIn: '/login',
  },
  session: {
    strategy: 'jwt',
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user?.id) {
        token.sub = user.id;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
      }
      return session;
    },
    authorized({ auth, request }) {
      const isLoggedIn = !!auth?.user;
      const { pathname } = request.nextUrl;

      if (
        pathname === '/login' ||
        pathname.startsWith('/api/auth') ||
        pathname === '/api/health' ||
        pathname.startsWith('/_next') ||
        pathname.startsWith('/brand/') ||
        pathname === '/favicon.ico'
      ) {
        return true;
      }

      if (pathname.startsWith('/api/')) {
        return true;
      }

      return isLoggedIn;
    },
  },
} satisfies NextAuthConfig;
