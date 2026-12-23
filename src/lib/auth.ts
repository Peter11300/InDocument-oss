/**
 * Auth.js 主設定（Node runtime 用，含 PrismaAdapter 與選用的 Demo Credentials provider）。
 * middleware 不應 import 此檔，請改用 auth.config.ts。
 */

import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { driveAccountOf, hasDriveScopes } from './drive/drive-account';
import { prisma } from './prisma';
import { authConfig } from './auth.config';
import { env } from './env';
import { writeAuditLog } from './audit-log';
import { ensureDemoSeed } from './demo-seed';

const providers = [...authConfig.providers];

if (env.DEMO_AUTH_ENABLED) {
  providers.push(
    Credentials({
      id: 'demo',
      name: 'Demo',
      credentials: {},
      async authorize() {
        if (!env.DEMO_AUTH_ENABLED) return null;
        const user = await prisma.user.upsert({
          where: { email: env.DEMO_USER_EMAIL },
          update: {},
          create: {
            email: env.DEMO_USER_EMAIL,
            name: env.DEMO_USER_NAME,
            shopName: '示範企業工作區',
          },
        });
        await ensureDemoSeed(prisma, user.id).catch(() => {});
        return {
          id: user.id,
          email: user.email,
          name: user.name,
        };
      },
    }),
  );
}

export const { auth, handlers, signIn, signOut } = NextAuth({
  ...authConfig,
  providers,
  adapter: PrismaAdapter(prisma),
  events: {
    async signIn({ user, account, profile, isNewUser }) {
      if (!user?.id) return;

      if (account?.provider === 'google' && account?.providerAccountId) {
        try {
          const signedIn = await prisma.account.update({
            where: {
              provider_providerAccountId: {
                provider: account.provider,
                providerAccountId: account.providerAccountId,
              },
            },
            data: {
              ...(account.refresh_token ? { refresh_token: account.refresh_token } : {}),
              ...(account.access_token ? { access_token: account.access_token } : {}),
              ...(account.expires_at ? { expires_at: account.expires_at } : {}),
              ...(account.scope ? { scope: account.scope } : {}),
              ...(account.token_type ? { token_type: account.token_type } : {}),
              ...(account.id_token ? { id_token: account.id_token } : {}),
            },
          });
          // 同步用的那個帳號拿到新的 refresh_token、權限也勾齊，才算重新授權；清掉標記後同步自動接續
          const driveAccount = await prisma.account.findFirst(driveAccountOf(user.id));
          if (account.refresh_token && hasDriveScopes(account.scope) && driveAccount?.id === signedIn.id) {
            await prisma.user.update({
              where: { id: user.id },
              data: { driveAuthInvalid: false },
            });
          }
        } catch {
          // 第一次登入時 Account 尚不存在，交由 PrismaAdapter linkAccount 處理
        }
      }

      try {
        await writeAuditLog(prisma, {
          userId: user.id,
          action: 'USER_LOGIN',
          entityType: 'User',
          entityId: user.id,
          diff: {
            after: {
              provider: account?.provider ?? 'unknown',
              email: user.email ?? profile?.email ?? null,
              isNewUser: !!isNewUser,
            },
          },
        });
      } catch {
        // 不讓 audit log 寫入異常阻斷登入
      }
    },
  },
});
