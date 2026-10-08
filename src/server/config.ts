// Configuration file handling (data/config.json by default).
import crypto from 'node:crypto';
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
  /** Empty turns phone alerts off. Anyone who knows the topic can read the alerts. */
  ntfyTopic: string;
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
  ntfyTopic: '',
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

export function normaliseAccount(raw: unknown, index: number): AccountConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const mobile = asString(r['mobile'], '').trim();
  if (!mobile) return null;
  const id = asString(r['id'], '').trim() || `acc${index + 1}`;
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
    label: asString(r['label'], '') || id,
    mobile,
    password: asString(r['password'], ''),
    bkashWallet: asString(r['bkashWallet'], ''),
    passengers,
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
    ntfyTopic: asString(raw['ntfyTopic'], ''),
    ntfyToken: asString(raw['ntfyToken'], ''),
    ntfyPaymentLink: asBool(raw['ntfyPaymentLink'], false),
    accounts,
  };
  // First run with this option: pick a hard-to-guess topic. Set "" in the file to turn alerts off.
  if (raw['ntfyTopic'] === undefined) {
    cfg.ntfyTopic = `trainbot-${crypto.randomBytes(12).toString('hex')}`;
    saveConfig(cfg);
  }
  return cfg;
}

export function saveConfig(cfg: AppConfig): void {
  const p = configPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, p);
}
