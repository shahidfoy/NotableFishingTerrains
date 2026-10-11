/**
 * A minimal Telegram Bot API client: one method, `call`, over fetch. No library, so there is
 * nothing between this server and https://core.telegram.org/bots/api.
 *
 * `call` never throws for an API refusal: it returns Telegram's own answer, { ok, result } or
 * { ok: false, error_code, description, parameters }, because what to do about a 403 (user blocked
 * the bot) or a 429 (slow down) depends on the caller. Network failures do throw.
 */
export class TelegramApi {
  constructor(token, { fetch = globalThis.fetch, apiBaseUrl = 'https://api.telegram.org' } = {}) {
    this.token = token;
    this.fetch = fetch;
    this.apiBaseUrl = apiBaseUrl;
  }

  async call(method, params = {}) {
    const response = await this.fetch(`${this.apiBaseUrl}/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    try {
      return await response.json();
    } catch {
      return { ok: false, error_code: response.status, description: `HTTP ${response.status}` };
    }
  }

  /**
   * `call`, waiting out a 429 (Telegram says how long in retry_after) up to `retries` times.
   * Used for messages; setup calls go through plain `call`.
   */
  async send(method, params, { retries = 3, sleep = defaultSleep } = {}) {
    for (let attempt = 0; ; attempt++) {
      const answer = await this.call(method, params);
      const wait = answer.parameters?.retry_after;
      if (answer.ok || answer.error_code !== 429 || attempt >= retries || !wait) return answer;
      await sleep(Math.min(wait, 60) * 1000);
    }
  }
}

/** Telegram refused because this user cannot be messaged (blocked the bot, deleted, never started). */
export const unreachable = (answer) => !answer.ok && (answer.error_code === 403
  || (answer.error_code === 400 && /chat not found|user not found|PEER_ID_INVALID/i.test(answer.description ?? '')));

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
