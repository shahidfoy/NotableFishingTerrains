// Tells the server which achievements this Telegram player has, so the bot can message them about
// new ones (server: POST /api/achievements). Telegram only: the bot can only reach a Telegram
// account, and the server knows who the player is from the Mini App's signed initData.
//
// The whole earned list is sent every time and the server keeps what is new, so a report that
// fails is simply covered by the next one, and a second device never repeats a message.

import { tg } from '../telegram';

/** The game's server, on the same origin (production: "/api"). */
const API = ((import.meta.env.VITE_API ?? import.meta.env.VITE_GRAM_SHOP_API) as string | undefined)?.replace(/\/$/, '');

export class AchievementSync {
  static readonly available = !!API && !!tg?.initData;

  private timer = 0;
  private sending = false;
  private again = false;
  /** The player granted write access during this session (initData still says what it said at launch). */
  private granted = false;

  constructor(private earned: () => string[]) {}

  /** Report soon: unlocks that land together (a catch can bring three) go in one request. */
  report(delayMs = 1500) {
    if (!AchievementSync.available) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.send(), delayMs);
  }

  /** Whether the bot may message this player, as far as the game knows. */
  get canMessage() {
    return this.granted || tg?.initDataUnsafe?.user?.allows_write_to_pm === true;
  }

  /**
   * Ask once (the caller remembers it in the save) for permission to message: players who opened the
   * game from a link without ever starting the bot have not given it. Resolves whether it was granted.
   */
  askToMessage(): Promise<boolean> {
    if (!tg?.isVersionAtLeast?.('6.9') || !tg.requestWriteAccess) return Promise.resolve(false);
    return new Promise((resolve) => {
      try {
        tg.requestWriteAccess((ok: boolean) => {
          this.granted ||= ok;
          resolve(ok);
        });
      } catch {
        resolve(false);
      }
    });
  }

  private retryLater() {
    this.again = false;
    this.report(60_000);
  }

  private async send() {
    if (this.sending) {
      this.again = true;
      return;
    }
    this.sending = true;
    try {
      const res = await fetch(`${API}/achievements`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': tg.initData },
        body: JSON.stringify({ earned: this.earned(), writeAccess: this.granted || undefined }),
      });
      // a server hiccup: try again in a minute (4xx means it will not take this, and 503 means the
      // server has no bot configured: the next launch or unlock asks again either way)
      if (res.status >= 500 && res.status !== 503) this.retryLater();
    } catch {
      this.retryLater(); // offline
    } finally {
      this.sending = false;
      if (this.again) {
        this.again = false;
        this.report(0);
      }
    }
  }
}
