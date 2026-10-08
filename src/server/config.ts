// Configuration file handling (data/config.json by default).
import fs from 'node:fs';
import path from 'node:path';
import type { Passenger } from '../shared/protocol.js';

export interface AccountConfig {
  id: string;
  label: string;
  mobile: string;
  password: string;
  bkashWallet: string;
  passengers: Passenger[];
  /** ntfy topic this account's owner subscribes to; empty turns alerts off. Anyone who knows it can read the alerts. */
  ntfyTopic: string;
}

export interface AppConfig {
  uiHost: string;
  uiPort: number;
  uiPassword: string;
  hubHost: string;
  hubPort: number;
  chromePath: string;
  headless: boolean;
  noSandbox: boolean;
  display: string;
  windowSize: string;
  logApi: boolean;
  devTools: boolean;
  pollIntervalMs: number;
  prepareBeforeMs: number;
  watchIntervalMs: number;
  ntfyServer: string;
  ntfyToken: string;
  /** Put the one-time bKash link in the push; only safe on a private ntfy server. */
  ntfyPaymentLink: boolean;
  accounts: AccountConfig[];
}

export const DEFAULT_CONFIG: AppConfig = {
  uiHost: '127.0.0.1',
  uiPort: 3000,
  uiPassword: '',
  hubHost: '127.0.0.1',
  hubPort: 8766,
  chromePath: '',
  headless: false,
  noSandbox: false,
  display: '',
  windowSize: '1366,900',
  logApi: false,
  devTools: false,
  pollIntervalMs: 500,
  prepareBeforeMs: 5 * 60 * 1000,
  watchIntervalMs: 5 * 60 * 1000,
  ntfyServer: 'https://ntfy.sh',
  ntfyToken: '',
  ntfyPaymentLink: false,
  accounts: [],
};

export function dataDir(): string {
  return path.resolve(process.env['TRAIN_BOT_DATA'] ?? 'data');
}

export function configPath(): string {
  return process.env['TRAIN_BOT_CONFIG'] ?? path.join(dataDir(), 'config.json');
}

function asString(v: unknown, d: string): string { return typeof v === 'string' ? v : d; }
function asNumber(v: unknown, d: number): number { return typeof v === 'number' && Number.isFinite(v) ? v : d; }
function asBool(v: unknown, d: boolean): boolean { return typeof v === 'boolean' ? v : d; }

/** ntfy topic named after the account, e.g. "trainbot_bipul"; falls back to the id for names with no Latin letters. */
export function ntfyTopicFor(label: string, id: string): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return `trainbot_${slug(label) || slug(id)}`.slice(0, 64);
}

/** Give accounts that share a name distinct topics by adding the account id. */
export function dedupeTopics(accounts: AccountConfig[]): void {
  const seen = new Set<string>();
  for (const a of accounts) {
    if (a.ntfyTopic && seen.has(a.ntfyTopic)) a.ntfyTopic = `${a.ntfyTopic}_${a.id}`.slice(0, 64);
    if (a.ntfyTopic) seen.add(a.ntfyTopic);
  }
}

export function normaliseAccount(raw: unknown, index: number): AccountConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const mobile = asString(r['mobile'], '').trim();
  if (!mobile) return null;
  const id = asString(r['id'], '').trim() || `acc${index + 1}`;
  const label = asString(r['label'], '') || id;
  const passengers: Passenger[] = Array.isArray(r['passengers'])
    ? (r['passengers'] as unknown[]).flatMap((p) => {
        if (!p || typeof p !== 'object') return [];
        const pp = p as Record<string, unknown>;
        const name = asString(pp['name'], '').trim();
        if (!name) return [];
        return [{ name, type: pp['type'] === 'child' ? 'child' : 'adult' }];
      })
    : [];
  return {
    id,
    label,
    mobile,
    password: asString(r['password'], ''),
    bkashWallet: asString(r['bkashWallet'], ''),
    passengers,
    ntfyTopic: typeof r['ntfyTopic'] === 'string' ? r['ntfyTopic'] : ntfyTopicFor(label, id),
  };
}

export function loadConfig(): AppConfig {
  const p = configPath();
  let raw: Record<string, unknown> = {};
  if (fs.existsSync(p)) {
    raw = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, unknown>;
  } else {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ ...DEFAULT_CONFIG, accounts: [] }, null, 2));
  }
  const rawAccounts = Array.isArray(raw['accounts']) ? (raw['accounts'] as unknown[]).filter((a): a is Record<string, unknown> => !!a && typeof a === 'object') : [];
  // Alerts go to one ntfy topic per account; an older shared topic moves to the first account.
  const first = rawAccounts[0];
  if (typeof raw['ntfyTopic'] === 'string' && first && first['ntfyTopic'] === undefined) first['ntfyTopic'] = raw['ntfyTopic'];
  const needsSave = 'ntfyTopic' in raw || rawAccounts.some((a) => a['ntfyTopic'] === undefined);
  const accounts = Array.isArray(raw['accounts']) ? (raw['accounts'] as unknown[]).map(normaliseAccount).filter((a): a is AccountConfig => a !== null) : [];
  const env = process.env;
  const cfg: AppConfig = {
    uiHost: env['UI_HOST'] ?? asString(raw['uiHost'], DEFAULT_CONFIG.uiHost),
    uiPort: Number(env['UI_PORT'] ?? asNumber(raw['uiPort'], DEFAULT_CONFIG.uiPort)),
    uiPassword: env['UI_PASSWORD'] ?? asString(raw['uiPassword'], ''),
    hubHost: asString(raw['hubHost'], DEFAULT_CONFIG.hubHost),
    hubPort: asNumber(raw['hubPort'], DEFAULT_CONFIG.hubPort),
    chromePath: env['CHROME_PATH'] ?? asString(raw['chromePath'], ''),
    headless: env['HEADLESS'] ? env['HEADLESS'] === '1' : asBool(raw['headless'], false),
    noSandbox: env['NO_SANDBOX'] ? env['NO_SANDBOX'] === '1' : asBool(raw['noSandbox'], false),
    display: env['DISPLAY'] ?? asString(raw['display'], ''),
    windowSize: asString(raw['windowSize'], DEFAULT_CONFIG.windowSize),
    logApi: asBool(raw['logApi'], false),
    devTools: asBool(raw['devTools'], false),
    pollIntervalMs: asNumber(raw['pollIntervalMs'], DEFAULT_CONFIG.pollIntervalMs),
    prepareBeforeMs: asNumber(raw['prepareBeforeMs'], DEFAULT_CONFIG.prepareBeforeMs),
    watchIntervalMs: Math.max(60_000, asNumber(raw['watchIntervalMs'], DEFAULT_CONFIG.watchIntervalMs)),
    ntfyServer: asString(raw['ntfyServer'], DEFAULT_CONFIG.ntfyServer),
    ntfyToken: asString(raw['ntfyToken'], ''),
    ntfyPaymentLink: asBool(raw['ntfyPaymentLink'], false),
    accounts,
  };
  dedupeTopics(cfg.accounts);
  if (needsSave) saveConfig(cfg);
  return cfg;
}

export function saveConfig(cfg: AppConfig): void {
  const p = configPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, p);
}
