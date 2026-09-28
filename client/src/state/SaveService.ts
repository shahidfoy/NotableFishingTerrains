// Persistence behind one interface. Phase 1: localStorage + Telegram CloudStorage (per-user,
// synced across the player's devices). Phase 2 adds ApiSaveService talking to Spring Boot.

import { cloudGet, cloudSet, cloudStorageAvailable } from '../telegram';
import { SaveData } from './Store';

export interface SaveService {
  load(): Promise<SaveData | null>;
  save(data: SaveData): Promise<void>;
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
    } catch {
      /* storage may be unavailable (private mode) */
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
    for (let i = 0; i < n; i++) await cloudSet(`save2_${i}`, json.slice(i * CHUNK, (i + 1) * CHUNK));
    await cloudSet('save2_n', String(n));
  }
}

/** Writes to every backend, loads from whichever copy is newest. */
class MultiSave implements SaveService {
  constructor(private backends: SaveService[]) {}
  async load() {
    const all = await Promise.all(this.backends.map((b) => b.load().catch(() => null)));
    return all.reduce<SaveData | null>((best, d) => (d && (!best || d.seen > best.seen) ? d : best), null);
  }
  async save(data: SaveData) {
    await Promise.all(this.backends.map((b) => b.save(data).catch((e) => console.warn('save failed', e))));
  }
}

export function createSaveService(): SaveService {
  const backends: SaveService[] = [new LocalSave()];
  if (cloudStorageAvailable() && !SLOT) backends.push(new TelegramCloudSave());
  return new MultiSave(backends);
}
