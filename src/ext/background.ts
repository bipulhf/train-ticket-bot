// Service worker: keeps a WebSocket to the coordinator hub, routes commands to
// the eticket tab, reports API taps and the blocked payment URL.
import type { ExtToHub, HubCommand, HubToExt } from '../shared/protocol.js';

declare const TB_CONFIG: { accountId: string; hubUrl: string; dev?: boolean } | undefined;
declare function importScripts(...urls: string[]): void;

importScripts('config.js');
const cfg = typeof TB_CONFIG !== 'undefined' ? TB_CONFIG : { accountId: 'default', hubUrl: 'ws://127.0.0.1:8766' };
const VERSION = chrome.runtime.getManifest().version;
const ETICKET = '*://eticket.railway.gov.bd/*';

let ws: WebSocket | null = null;
let queue: string[] = [];

function post(msg: ExtToHub): void {
  const s = JSON.stringify(msg);
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(s);
  else { queue.push(s); if (queue.length > 500) queue.shift(); }
}

function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  try { ws = new WebSocket(cfg.hubUrl); } catch { setTimeout(connect, 2000); return; }
  ws.onopen = () => {
    post({ type: 'hello', accountId: cfg.accountId, version: VERSION });
    for (const m of queue) ws?.send(m);
    queue = [];
  };
  ws.onclose = () => { ws = null; setTimeout(connect, 1500); };
  ws.onerror = () => { /* onclose follows */ };
  ws.onmessage = (ev) => { void handle(JSON.parse(String(ev.data)) as HubToExt); };
}

async function findTab(match?: string): Promise<chrome.tabs.Tab | undefined> {
  const tabs = await chrome.tabs.query({ url: match ?? ETICKET });
  return tabs.find((t) => t.active) ?? tabs[0];
}

async function handle(msg: HubToExt): Promise<void> {
  if (msg.type === 'ping') { post({ type: 'pong' }); return; }
  if (msg.type !== 'cmd') return;
  const cmd = msg;
  try {
    if (cmd.target === 'bg') { post({ type: 'result', id: cmd.id, ok: true, result: await bgAction(cmd) }); return; }
    if (cmd.action === 'devEval' && !cfg.dev) { post({ type: 'result', id: cmd.id, ok: false, error: 'devTools disabled' }); return; }
    const tab = await findTab(cmd.match);
    if (!tab?.id) { post({ type: 'result', id: cmd.id, ok: false, error: 'no matching tab' }); return; }
    await chrome.tabs.sendMessage(tab.id, cmd);
  } catch (e) {
    post({ type: 'result', id: cmd.id, ok: false, error: String(e) });
  }
}

async function bgAction(cmd: HubCommand): Promise<unknown> {
  const args = (cmd.args ?? {}) as Record<string, unknown>;
  switch (cmd.action) {
    case 'tabs': {
      const tabs = await chrome.tabs.query({});
      return tabs.map((t) => ({ id: t.id, url: t.url, title: t.title, active: t.active }));
    }
    case 'navigate': {
      const url = String(args['url']);
      const tab = await findTab(cmd.match);
      if (tab?.id) await chrome.tabs.update(tab.id, { url, active: true });
      else await chrome.tabs.create({ url, active: true });
      return 'navigated';
    }
    case 'screenshot': {
      const tab = await findTab(cmd.match);
      if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
      if (tab?.id) await chrome.tabs.update(tab.id, { active: true }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 300));
      return await chrome.tabs.captureVisibleTab(tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT, { format: 'jpeg', quality: 60 });
    }
    case 'reloadExt':
      setTimeout(() => chrome.runtime.reload(), 200);
      return 'reloading';
    default:
      throw new Error('unknown bg action ' + cmd.action);
  }
}

// Content scripts -> hub
chrome.runtime.onMessage.addListener((msg: ExtToHub & { href?: string }) => {
  if (msg && typeof msg === 'object' && 'type' in msg) post(msg);
});

// The payment page is blocked by rules.json; capture the URL Angular tried to open.
chrome.webNavigation.onErrorOccurred.addListener((d) => {
  if (d.frameId === 0 && /train-pay\.shohoz\.com/.test(d.url)) post({ type: 'event', name: 'paymentUrl', data: { url: d.url, tabId: d.tabId } });
});
chrome.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId === 0 && /train-pay\.shohoz\.com/.test(d.url)) post({ type: 'event', name: 'paymentUrl', data: { url: d.url, tabId: d.tabId } });
});

chrome.alarms.create('keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => { if (!ws) connect(); else post({ type: 'pong' }); });
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
connect();
