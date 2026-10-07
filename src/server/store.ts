// JSON-file persistence: jobs, per-account chat history, downloaded tickets.
import fs from 'node:fs';
import path from 'node:path';
import type { ChatMessage, JobView } from '../shared/protocol.js';

export class Store {
  private readonly jobsFile: string;
  private readonly chatDir: string;
  readonly ticketsDir: string;
  readonly logsDir: string;
  private jobs = new Map<string, JobView>();
  private chats = new Map<string, ChatMessage[]>();

  constructor(private readonly dir: string) {
    this.jobsFile = path.join(dir, 'jobs.json');
    this.chatDir = path.join(dir, 'chat');
    this.ticketsDir = path.join(dir, 'tickets');
    this.logsDir = path.join(dir, 'logs');
    for (const d of [dir, this.chatDir, this.ticketsDir, this.logsDir]) fs.mkdirSync(d, { recursive: true });
    if (fs.existsSync(this.jobsFile)) {
      const arr = JSON.parse(fs.readFileSync(this.jobsFile, 'utf8')) as JobView[];
      for (const j of arr) this.jobs.set(j.id, j);
    }
  }

  get rootDir(): string { return this.dir; }

  listJobs(): JobView[] {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  getJob(id: string): JobView | undefined { return this.jobs.get(id); }

  saveJob(job: JobView): void {
    this.jobs.set(job.id, job);
    this.flushJobs();
  }

  private flushJobs(): void {
    const tmp = this.jobsFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify([...this.jobs.values()], null, 1));
    fs.renameSync(tmp, this.jobsFile);
  }

  private chatList(accountId: string): ChatMessage[] {
    let list = this.chats.get(accountId);
    if (!list) {
      list = [];
      const f = path.join(this.chatDir, `${accountId}.jsonl`);
      if (fs.existsSync(f)) {
        for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
          if (!line.trim()) continue;
          try { list.push(JSON.parse(line) as ChatMessage); } catch { /* skip */ }
        }
      }
      this.chats.set(accountId, list);
    }
    return list;
  }

  chatHistory(accountId: string, limit = 300): ChatMessage[] {
    return this.chatList(accountId).slice(-limit);
  }

  appendChat(msg: ChatMessage): void {
    const list = this.chatList(msg.accountId);
    list.push(msg);
    if (list.length > 2000) list.splice(0, list.length - 2000);
    const stored: ChatMessage = msg.image ? { ...msg, image: '(screenshot)' } : msg;
    fs.appendFileSync(path.join(this.chatDir, `${msg.accountId}.jsonl`), JSON.stringify(stored) + '\n');
  }

  ticketPath(name: string): string {
    return path.join(this.ticketsDir, path.basename(name));
  }
}
