import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { env } from '@/lib/env';
import { LoginClient } from './login-client';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  // Bookmarked /login with a valid session goes straight back to the ledger.
  const session = await auth();
  if (session?.user?.id) redirect('/payables');
  const hasGoogle = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  return (
    <LoginClient
      hasGoogle={hasGoogle}
      demoEnabled={Boolean(env.DEMO_AUTH_ENABLED)}
      demoEmail={env.DEMO_USER_EMAIL ?? 'demo@example.com'}
    />
  );
}
