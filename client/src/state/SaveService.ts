// Persistence behind one interface. Phase 1: localStorage + Telegram CloudStorage (per-user,
// synced across the player's devices). Phase 2 adds ApiSaveService talking to Spring Boot.

import { cloudGet, cloudSet, cloudStorageAvailable } from '../telegram';
import { SaveData } from './Store';

/** Whether the write reached storage. A backend that is not in use (no Telegram) is `null`. */
export interface SaveResult {
  local: boolean | null;
  cloud: boolean | null;
}

export const saveOk = (r: SaveResult) => r.local === true || r.cloud === true;

export interface SaveService {
  load(): Promise<SaveData | null>;
  save(data: SaveData): Promise<boolean>;
}

// ?slot=name (dev only) keeps a separate local save, handy for testing without touching yours.
const SLOT = import.meta.env.DEV ? new URLSearchParams(location.search).get('slot') : null;
const LS_KEY = 'nft.save.v2' + (SLOT ? '.' + SLOT : '');
const CHUNK = 3800; // CloudStorage values max out at 4096 chars

function parse(json: string | null | undefined): SaveData | null {
  if (!json) return null;
  try {
    const d = JSON.parse(json);
    return d && d.v === 2 ? (d as SaveData) : null;
  } catch {
    return null;
  }
}

class LocalSave implements SaveService {
  async load() {
    try {
      return parse(localStorage.getItem(LS_KEY));
    } catch {
      return null;
    }
  }
  async save(data: SaveData) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false; // storage may be unavailable (private mode) or full
    }
  }
}

class TelegramCloudSave implements SaveService {
  async load() {
    const head = await cloudGet(['save2_n']);
    const n = parseInt(head.save2_n ?? '0', 10);
    if (!n) return null;
    const keys = Array.from({ length: n }, (_, i) => `save2_${i}`);
    const parts = await cloudGet(keys);
    return parse(keys.map((k) => parts[k] ?? '').join(''));
  }
  async save(data: SaveData) {
    const json = JSON.stringify(data);
    const n = Math.ceil(json.length / CHUNK);
    try {
      for (let i = 0; i < n; i++) await cloudSet(`save2_${i}`, json.slice(i * CHUNK, (i + 1) * CHUNK));
      await cloudSet('save2_n', String(n));
      return true;
    } catch (e) {
      console.warn('cloud save failed', e);
      return false;
    }
  }
}

/**
 * Writes to every backend, loads from whichever copy is newest.
 *
 * Saves are queued: Telegram CloudStorage writes a save as several chunk keys, so two saves in
 * flight at once would interleave their chunks and leave a corrupt blob. Only the most recent
 * snapshot waits in the queue, so a slow cloud never builds up a backlog of stale writes.
 */
export class MultiSave {
  private running: Promise<unknown> = Promise.resolve();
  private pending: { data: string; local: Promise<boolean>; waiters: ((r: SaveResult) => void)[] } | null = null;
  /** The last write that finished, and whether it reached storage. */
  last: SaveResult = { local: null, cloud: null };

  constructor(private local: SaveService, private cloud: SaveService | null) {}

  async load() {
    const all = await Promise.all([this.local, this.cloud].map((b) => b?.load().catch(() => null) ?? null));
    return all.reduce<SaveData | null>((best, d) => (d && (!best || d.seen > best.seen) ? d : best), null);
  }

  /** Cheap and synchronous to call; the local copy is written before this returns, so it
   *  survives a tab that is torn down straight after (pagehide). Resolves once the queue drains. */
  save(data: SaveData): Promise<SaveResult> {
    const json = JSON.stringify(data);
    // the local write is synchronous inside LocalSave.save, so it lands even if the page dies now
    const local = this.local.save(data);
    return new Promise<SaveResult>((resolve) => {
      if (this.pending) {
        this.pending.data = json;
        this.pending.local = local;
        this.pending.waiters.push(resolve);
      } else {
        this.pending = { data: json, local, waiters: [resolve] };
        this.running = this.running.then(() => this.flush());
      }
    });
  }

  private async flush() {
    const job = this.pending!;
    this.pending = null;
    const snapshot = JSON.parse(job.data) as SaveData;
    const [l, c] = await Promise.all([job.local, this.cloud ? this.cloud.save(snapshot) : Promise.resolve(null)]);
    this.last = { local: l, cloud: c };
    for (const w of job.waiters) w(this.last);
  }
}

export function createSaveService(): MultiSave {
  return new MultiSave(new LocalSave(), cloudStorageAvailable() && !SLOT ? new TelegramCloudSave() : null);
}
