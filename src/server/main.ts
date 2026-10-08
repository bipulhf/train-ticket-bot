// Entry point: config, store, engine (hub + browsers + jobs), UI server.
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureServerOffset } from './clock.js';
import { dataDir, loadConfig } from './config.js';
import { Engine } from './engine.js';
import { initLogFile, logger } from './log.js';
import { Store } from './store.js';
import { UiServer } from './ui-server.js';

const log = logger('main');

// Node gives each address 250 ms before trying the next. On links without IPv6
// and with slow IPv4 handshakes (ntfy.sh takes ~300-700 ms from Bangladesh),
// every attempt then fails with ETIMEDOUT/ENETUNREACH.
net.setDefaultAutoSelectFamilyAttemptTimeout(2500);

async function main(): Promise<void> {
  const cfg = loadConfig();
  const store = new Store(dataDir());
  initLogFile(store.logsDir);
  log.info(`data dir ${store.rootDir}, ${cfg.accounts.length} account(s)`);
  await measureServerOffset();
  setInterval(() => { void measureServerOffset(); }, 10 * 60_000).unref();

  const engine = new Engine(cfg, store);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const ui = new UiServer(engine, path.join(root, 'ui'), cfg.uiHost, cfg.uiPort, cfg.uiPassword);
  ui.listen();
  engine.start();

  const shutdown = (): void => {
    log.info('shutting down');
    engine.stop();
    ui.close();
    setTimeout(() => process.exit(0), 1500);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('unhandledRejection', (e) => log.error('unhandled rejection', String(e)));
}

main().catch((e: unknown) => { log.error('fatal', String(e)); process.exit(1); });
