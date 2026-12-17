// Tamamogram catch badges: tells the server which of the rarest species (legendary and mythic) this
// player has in their journal, and the server awards the badge of each one it has not awarded yet (server: POST /api/badges/catches,
// src/catch-badges.js). Badges go on a Telegram account, so this only runs for Telegram players:
// inside the Mini App, or in a browser signed in with Telegram.
//
// The whole journal is sent every time and the server keeps what is new, so a report that fails is
// covered by the next one, a save from before badges existed earns them all on its first launch, and
// a badge created on Tamamogram later reaches everyone who already caught that species.

import { identity } from '../shop/GramShop';

/** The game's server, on the same origin (production: "/api"). */
const API = ((import.meta.env.VITE_API ?? import.meta.env.VITE_GRAM_SHOP_API) as string | undefined)?.replace(/\/$/, '');

export class BadgeSync {
  static readonly available = !!API;

  private timer = 0;
  private sending = false;
  private again = false;
  /** The server has catch badges off (or this player can't earn them): stop asking this session. */
  private off = false;

  constructor(private caught: () => string[]) {}

  /** Report soon: species that land together (a launch, a busy minute) go in one request. */
  report(delayMs = 2000) {
    if (!BadgeSync.available || this.off) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.send(), delayMs);
  }

  private async send() {
    const who = identity();
    // an anonymous browser player has no Telegram account to put a badge on: wait for a sign-in
    if (!who['X-Telegram-Init-Data'] && !who['X-Player-Session']) return;
    const caught = this.caught();
    if (!caught.length) return; // nothing that earns a badge yet
    if (this.sending) {
      this.again = true;
      return;
    }
    this.sending = true;
    try {
      const res = await fetch(`${API}/badges/catches`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...who },
        body: JSON.stringify({ caught }),
      });
      if (res.status === 404 || res.status === 403) this.off = true; // switched off, or not a Telegram player
      else if (res.status >= 500 || res.status === 429) this.report(120_000);
      else if (res.ok && (await res.json().catch(() => null))?.retry) this.report(60_000); // Tamamo was busy
    } catch {
      this.report(120_000); // offline
    } finally {
      this.sending = false;
      if (this.again) {
        this.again = false;
        this.report(0);
      }
    }
  }
}
