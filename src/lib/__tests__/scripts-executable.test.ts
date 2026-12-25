import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// 守門：伺服器的排程（crontab）會直接執行 scripts/*.sh。Windows 上新增的檔案在 git 裡預設沒有執行權限，
// 每日備份就會每天 Permission denied，而且沒有人知道。
// 修法：git update-index --chmod=+x scripts/檔名.sh
describe('維運腳本的執行權限', () => {
  it('scripts/*.sh 在 git 裡都是 100755', () => {
    const files = execFileSync('git', ['ls-files', '-s', 'scripts/*.sh'], { encoding: 'utf8' }).trim().split('\n');
    expect(files.length).toBeGreaterThanOrEqual(6);
    expect(files.filter((line) => !line.startsWith('100755'))).toEqual([]);
  });
});
