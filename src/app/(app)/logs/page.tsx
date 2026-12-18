/**
 * 操作紀錄（Activity Log）— 系統管理員與使用者皆可檢視，方便確認問題。
 * 直接讀取 AuditLog（已有 model），目前 scope 為當前登入使用者自己的紀錄。
 */
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { unsafePrisma } from '@/lib/scoped-prisma';
import { TopBar } from '@/components/ui/topbar';
import { LogsView, type LogRow } from '@/components/logs-view';

export const dynamic = 'force-dynamic';

export default async function LogsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const logs = await unsafePrisma.auditLog.findMany({
    where: {
      userId: session.user.id,
      createdAt: { gte: since },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { user: { select: { id: true, name: true, email: true } } },
  });

  const rows: LogRow[] = logs.map((l) => ({
    id: l.id,
    createdAt: l.createdAt.toISOString(),
    userId: l.userId,
    userName: l.user.name ?? l.user.email ?? '使用者',
    userInitial: (l.user.name?.[0] ?? l.user.email?.[0] ?? 'U').toUpperCase(),
    action: l.action,
    entityType: l.entityType,
    entityId: l.entityId,
    diff: l.diff as Record<string, unknown> | null,
    metadata: l.metadata as Record<string, unknown> | null,
  }));

  return (
    <>
      <TopBar title="操作紀錄" sub="所有使用者活動 · 近 7 日" />
      <div className="mx-auto max-w-[1320px] px-4 py-5 sm:px-6 sm:py-6">
        <LogsView rows={rows} />
      </div>
    </>
  );
}
