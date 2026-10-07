// Launches one plain Chromium per account with the bridge extension loaded.
// Branded Google Chrome ignores --load-extension since v137, so a Chromium
// build is required (npm run install-browser downloads one).
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountConfig, AppConfig } from './config.js';
import { logger } from './log.js';

const log = logger('browser');

export type BrowserStatus = 'down' | 'starting' | 'up';

interface Instance {
  proc: ChildProcess;
  status: BrowserStatus;
  wantedUp: boolean;
  restarts: number;
}

function globLatest(dir: string, prefix: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const hits = fs.readdirSync(dir).filter((n) => n.startsWith(prefix)).sort();
  return hits.length ? path.join(dir, hits[hits.length - 1] ?? '') : null;
}

export function findChromium(configured: string): string | null {
  if (configured && fs.existsSync(configured)) return configured;
  const home = os.homedir();
  const candidates: string[] = [];
  const pw = process.platform === 'win32'
    ? path.join(process.env['LOCALAPPDATA'] ?? '', 'ms-playwright')
    : process.platform === 'darwin' ? path.join(home, 'Library/Caches/ms-playwright') : path.join(home, '.cache/ms-playwright');
  const pwDir = globLatest(pw, 'chromium-');
  if (pwDir) {
    candidates.push(
      path.join(pwDir, 'chrome-linux64/chrome'), path.join(pwDir, 'chrome-linux/chrome'),
      path.join(pwDir, 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'), path.join(pwDir, 'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium'),
      path.join(pwDir, 'chrome-win/chrome.exe'), path.join(pwDir, 'chrome-win64/chrome.exe'),
    );
  }
  candidates.push('/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/lib/chromium/chromium', '/Applications/Chromium.app/Contents/MacOS/Chromium');
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

export class BrowserManager {
  private readonly instances = new Map<string, Instance>();
  private readonly extSource: string;

  constructor(private readonly cfg: AppConfig, private readonly profilesDir: string, extSource?: string) {
    this.extSource = extSource ?? path.resolve('ext');
    fs.mkdirSync(profilesDir, { recursive: true });
  }

  status(accountId: string): BrowserStatus {
    return this.instances.get(accountId)?.status ?? 'down';
  }

  /** Copies the built extension into the profile dir and writes its per-account config. */
  prepareExtension(account: AccountConfig): string {
    const dir = path.join(this.profilesDir, account.id, 'ext');
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ['manifest.json', 'rules.json', 'background.js', 'bridge.js', 'page.js']) {
      const src = path.join(this.extSource, f);
      if (!fs.existsSync(src)) throw new Error(`extension file missing: ${src} (run npm run build)`);
      fs.copyFileSync(src, path.join(dir, f));
    }
    const hubUrl = `ws://${this.cfg.hubHost}:${this.cfg.hubPort}`;
    fs.writeFileSync(path.join(dir, 'config.js'), `const TB_CONFIG = ${JSON.stringify({ accountId: account.id, hubUrl, dev: this.cfg.devTools })};\n`);
    return dir;
  }

  launch(account: AccountConfig, startUrl = 'https://eticket.railway.gov.bd/'): void {
    const existing = this.instances.get(account.id);
    if (existing && existing.status !== 'down') return;
    const bin = findChromium(this.cfg.chromePath);
    if (!bin) throw new Error('Chromium not found. Run "npm run install-browser" or set chromePath in config.');
    const profile = path.join(this.profilesDir, account.id, 'profile');
    fs.mkdirSync(profile, { recursive: true });
    const extDir = this.prepareExtension(account);
    const args = [
      `--user-data-dir=${profile}`,
      `--load-extension=${extDir}`,
      `--disable-extensions-except=${extDir}`,
      '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-features=TranslateUI',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--disable-session-crashed-bubble', '--hide-crash-restore-bubble',
      `--window-size=${this.cfg.windowSize}`,
    ];
    if (this.cfg.headless) args.push('--headless=new');
    if (this.cfg.noSandbox || process.getuid?.() === 0) args.push('--no-sandbox', '--disable-dev-shm-usage');
    args.push(startUrl);
    const env = { ...process.env };
    if (this.cfg.display) env['DISPLAY'] = this.cfg.display;
    log.info(`launching ${bin} for ${account.id}`, { headless: this.cfg.headless, display: env['DISPLAY'] ?? '' });
    const proc = spawn(bin, args, { env, stdio: ['ignore', 'ignore', 'pipe'], detached: false });
    const inst: Instance = { proc, status: 'starting', wantedUp: true, restarts: existing?.restarts ?? 0 };
    this.instances.set(account.id, inst);
    proc.stderr?.on('data', (d: Buffer) => { const s = d.toString().trim(); if (/error|fatal/i.test(s) && !/dbus|gpu|vaapi|sandbox|xkb/i.test(s)) log.debug(`[${account.id}] ${s.slice(0, 300)}`); });
    proc.on('exit', (code, signal) => {
      log.warn(`chromium for ${account.id} exited`, { code, signal });
      inst.status = 'down';
      if (inst.wantedUp && inst.restarts < 5) {
        inst.restarts++;
        setTimeout(() => { try { this.launch(account, startUrl); } catch (e) { log.error('relaunch failed', String(e)); } }, 3000);
      }
    });
  }

  markUp(accountId: string): void {
    const inst = this.instances.get(accountId);
    if (inst) { inst.status = 'up'; inst.restarts = 0; }
  }

  stop(accountId: string): void {
    const inst = this.instances.get(accountId);
    if (!inst) return;
    inst.wantedUp = false;
    inst.proc.kill('SIGTERM');
    setTimeout(() => { if (inst.status !== 'down') inst.proc.kill('SIGKILL'); }, 5000);
  }

  stopAll(): void {
    for (const id of this.instances.keys()) this.stop(id);
  }
}
