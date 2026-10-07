// Downloads a plain Chromium build (not branded Chrome, which ignores --load-extension) via playwright-core.
import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['--yes', 'playwright-core@1.56.1', 'install', 'chromium'], { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
