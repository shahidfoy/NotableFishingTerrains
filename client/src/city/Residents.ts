// The residents out and about: one Figure for everyone living on the base except whoever you are
// playing as. Each potters through a day of small errands: minding their own building, strolling
// the deck and dock (through the open arcades), fishing off an edge for a while, or wandering over
// to chat with a neighbour. All routes come from the base's own pathfinding.

import * as THREE from 'three';
import { DECK_Y, DOCK_Y, TILE, parseKey } from '../data/grid';
import { RESIDENT_BY_ID, ResidentDef } from '../data/residents';
import { Figure } from '../player/Figure';
import { Store } from '../state/Store';
import { Base } from './Base';

type Doing = 'idle' | 'walking' | 'work' | 'fish' | 'chat';
interface Npc { def: ResidentDef; fig: Figure; doing: Doing; timer: number }

export class Residents {
  group = new THREE.Group();
  private npcs = new Map<string, Npc>();
  private syncT = 0;

  constructor(private store: Store, private base: Base) {}

  /** Keep one figure for each resident who lives here and isn't the one you're playing. */
  sync() {
    const active = this.store.active;
    const want = new Set(this.store.residents.filter((r) => r !== active).map((r) => r.id));
    for (const [id, n] of this.npcs) if (!want.has(id)) this.remove(id, n);
    for (const id of want) if (!this.npcs.has(id)) this.add(RESIDENT_BY_ID[id], this.spawnSpot(RESIDENT_BY_ID[id]));
  }

  private add(def: ResidentDef, at: THREE.Vector3 | null) {
    const fig = new Figure(def.look);
    fig.pace = 1.5 + Math.random() * 0.6;
    fig.position.copy(at ?? new THREE.Vector3(0, DECK_Y, 0));
    fig.group.userData.residentId = def.id;
    this.group.add(fig.group);
    this.npcs.set(def.id, { def, fig, doing: 'idle', timer: 0.5 + Math.random() * 3 });
  }

  private remove(id: string, n: Npc) {
    this.group.remove(n.fig.group);
    n.fig.dispose();
    this.npcs.delete(id);
  }

  /** Swap places with the player: resident `id` leaves the crowd (you become them, where they
   *  stood), and `previous` (who you were) steps out at `at`. Returns where `id` was standing. */
  swap(id: string, previous: ResidentDef, at: THREE.Vector3): THREE.Vector3 | null {
    const n = this.npcs.get(id);
    const where = n ? n.fig.position.clone() : null;
    if (n) this.remove(id, n);
    if (!this.npcs.has(previous.id)) this.add(previous, at.clone());
    return where;
  }

  /** Which resident a tapped object belongs to, if any. */
  idFromObject(o: THREE.Object3D | null): string | undefined {
    for (let c = o; c; c = c.parent) if (c.userData.residentId) return c.userData.residentId;
    return undefined;
  }

  get pickables() {
    return [...this.npcs.values()].map((n) => n.fig.group);
  }

  private spawnSpot(def: ResidentDef) {
    const home = def.building && this.store.data.structs.find((s) => s.type === def.building);
    if (home) {
      const c = this.base.centerOf(home);
      const spot = this.base.nearestFree(c.clone().add(new THREE.Vector3(TILE * 1.5, 0, TILE * 1.5)));
      if (spot) return spot;
    }
    return this.randomSpot();
  }

  /** Somewhere free to stand on the deck or the dock. */
  private randomSpot(): THREE.Vector3 | null {
    const d = this.store.data;
    const pool = [...d.tiles.map((k) => ['deck', k] as const), ...d.dock.map((k) => ['dock', k] as const)];
    for (let tries = 0; tries < 20; tries++) {
      const [layer, k] = pool[Math.floor(Math.random() * pool.length)];
      const [i, j] = parseKey(k);
      if (!this.base.walkableCell(layer, i, j)) continue;
      return new THREE.Vector3(i * TILE + (Math.random() - 0.5) * 0.8, layer === 'deck' ? DECK_Y : DOCK_Y, j * TILE + (Math.random() - 0.5) * 0.8);
    }
    return null;
  }

  update(dt: number) {
    this.syncT -= dt;
    if (this.syncT <= 0) {
      this.syncT = 1;
      this.sync();
    }
    for (const n of this.npcs.values()) {
      n.fig.update(dt, this.base.heightAt);
      if (n.doing === 'walking') continue; // the route's arrival callback moves them on
      n.timer -= dt;
      if (n.timer <= 0) this.next(n);
    }
  }

  /** Pick the next little errand. */
  private next(n: Npc) {
    n.fig.fishing = false;
    const r = Math.random();
    const home = n.def.building && this.store.data.structs.find((s) => s.type === n.def.building);
    if (home && r < 0.4) return this.go(n, this.base.approach(home, n.fig.position)?.path ?? null, 'work', 5 + Math.random() * 6, this.base.centerOf(home));
    if (r < 0.62) {
      // fish off an open edge for a while
      const a = Math.random() * Math.PI * 2, R = this.base.extent + 6;
      const water = new THREE.Vector3(Math.cos(a) * R, 0, Math.sin(a) * R);
      return this.go(n, this.base.edgeSpotToward(n.fig.position, water), 'fish', 10 + Math.random() * 12, water);
    }
    if (r < 0.75) {
      const friend = [...this.npcs.values()].find((o) => o !== n && o.doing !== 'walking' && o.doing !== 'chat' && Math.random() < 0.5);
      if (friend) {
        const p = friend.fig.position, q = n.fig.position;
        const dir = new THREE.Vector3(q.x - p.x, 0, q.z - p.z).setLength(0.9);
        const spot = this.base.nearestFree(p.clone().add(dir)) ?? p.clone().add(dir);
        const path = this.base.findPath(q, spot);
        if (path) {
          friend.doing = 'chat';
          friend.timer = 30; // waits for them; the chat sets the real time once they arrive
          friend.fig.stop();
          return this.go(n, path, 'chat', 4 + Math.random() * 3, p, () => {
            friend.timer = n.timer;
            friend.fig.lookAt(n.fig.position.x, n.fig.position.z);
          });
        }
      }
    }
    const spot = this.randomSpot();
    this.go(n, spot ? this.base.findPath(n.fig.position, spot) : null, 'idle', 2 + Math.random() * 4);
  }

  /** Walk a route, then settle into `then` for `stay` seconds facing `face`. */
  private go(n: Npc, path: THREE.Vector3[] | null, then: Doing, stay: number, face?: THREE.Vector3, arrived?: () => void) {
    if (!path) {
      n.doing = 'idle';
      n.timer = 1 + Math.random() * 2;
      return;
    }
    n.doing = 'walking';
    n.fig.walk(path, () => {
      n.doing = then;
      n.timer = stay;
      if (face) n.fig.lookAt(face.x, face.z);
      if (then === 'fish') n.fig.fishing = true;
      arrived?.();
    });
  }
}
