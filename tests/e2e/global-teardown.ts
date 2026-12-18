import { type ChildProcess } from 'child_process';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';

declare global {
  // eslint-disable-next-line no-var
  var __e2eContainer: StartedPostgreSqlContainer | undefined;
  // eslint-disable-next-line no-var
  var __e2eDevServer: ChildProcess | undefined;
}

export default async function globalTeardown() {
  if (globalThis.__e2eDevServer) {
    console.log('[e2e] 停 dev server');
    globalThis.__e2eDevServer.kill('SIGINT');
    // 等待 SIGINT 處理；Windows 可能需要 SIGTERM
    await new Promise((r) => setTimeout(r, 2000));
    if (!globalThis.__e2eDevServer.killed) {
      globalThis.__e2eDevServer.kill('SIGKILL');
    }
  }
  if (globalThis.__e2eContainer) {
    await globalThis.__e2eContainer.stop();
    console.log('[e2e] testcontainer stopped');
  }
}
