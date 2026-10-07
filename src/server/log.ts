// Minimal leveled logger writing to stdout and an optional file.
import fs from 'node:fs';
import path from 'node:path';

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let minLevel: Level = (process.env['LOG_LEVEL'] as Level | undefined) ?? 'info';
let fileStream: fs.WriteStream | null = null;

export function initLogFile(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fileStream = fs.createWriteStream(path.join(dir, 'server.log'), { flags: 'a' });
}

export function setLogLevel(level: Level): void { minLevel = level; }

function emit(level: Level, scope: string, msg: string, extra?: unknown): void {
  if (ORDER[level] < ORDER[minLevel]) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}${extra === undefined ? '' : ' ' + safe(extra)}`;
  (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
  fileStream?.write(line + '\n');
}

function safe(v: unknown): string {
  try { return typeof v === 'string' ? v : JSON.stringify(v); } catch { return String(v); }
}

export interface Logger {
  debug(msg: string, extra?: unknown): void;
  info(msg: string, extra?: unknown): void;
  warn(msg: string, extra?: unknown): void;
  error(msg: string, extra?: unknown): void;
}

export function logger(scope: string): Logger {
  return {
    debug: (m, e) => emit('debug', scope, m, e),
    info: (m, e) => emit('info', scope, m, e),
    warn: (m, e) => emit('warn', scope, m, e),
    error: (m, e) => emit('error', scope, m, e),
  };
}
