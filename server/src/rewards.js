/**
 * Tamamo Rewards, from the game server: the pool of $TONFISH players earn from (daily check-ins
 * and streaks), spend in the shop, or withdraw to their wallet. Tamamo keeps the ledger and checks
 * every credit against the pool's daily caps and what its wallet holds; the developer's wallet holds
 * the tokens. See Tamamo's docs/payments/rewards.md.
 *
 * A thin client over Tamamo's /api/v1/rewards with the secret key, rather than @tamamo/sdk's
 * `rewards` (1.5.0), so the game does not wait on an SDK release to use it. Amounts are the
 * token's base units as strings; arithmetic is BigInt, never Number.
 */
export class RewardsClient {
  constructor({ apiBaseUrl, secretKey, fetch = globalThis.fetch }) {
    this.base = `${apiBaseUrl.replace(/\/$/, '')}/api/v1/rewards`;
    this.secretKey = secretKey;
    this.fetch = fetch;
  }

  player(playerId) {
    return this.call('GET', `/players/${encodeURIComponent(playerId)}`);
  }

  credit({ playerId, amount, reference, reason }) {
    return this.call('POST', '/credits', { playerId, amount, reference, reason });
  }

  spend({ playerId, productId, reference, reason }) {
    return this.call('POST', '/spends', { playerId, productId, reference, reason });
  }

  withdraw({ playerId, address, reference }) {
    return this.call('POST', '/withdrawals', { playerId, address, reference });
  }

  /** The transfer for the player's wallet to sign: tokens straight into the pool, credited from the chain. */
  topup({ playerId, wallet, amount, reference }) {
    return this.call('POST', '/topups', { playerId, wallet, amount, reference });
  }

  topupStatus(id) {
    return this.call('GET', `/topups/${encodeURIComponent(id)}`);
  }

  async call(method, path, body) {
    const response = await this.fetch(this.base + path, {
      method,
      headers: { Authorization: `Bearer ${this.secretKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!response.ok) {
      const error = new Error(json?.error?.message ?? `Tamamo answered HTTP ${response.status}`);
      error.code = json?.error?.code ?? 'INTERNAL_ERROR';
      error.status = response.status;
      throw error;
    }
    return json;
  }
}

/**
 * Tokens for each day of a check-in streak, from REWARD_DAILY: decimal amounts separated by commas,
 * the last repeating ("10,10,15,15,20,20,30": a week that tops out at 30 a day).
 */
export function parseSchedule(value) {
  const days = String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!days.length || days.some((d) => !/^\d+(\.\d+)?$/.test(d))) return null;
  return days;
}

/** The decimal amount for streak day `streak` (1-based). */
export function dailyAmount(schedule, streak) {
  return schedule[Math.min(Math.max(streak, 1), schedule.length) - 1];
}

/** Base units for a decimal amount of a token with `decimals` places; null when it has more places. */
export function toUnits(decimal, decimals) {
  const [whole, fraction = ''] = String(decimal).split('.');
  if (fraction.length > decimals) return null;
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0')).toString();
}

/** The UTC day of `ms`, as YYYY-MM-DD. */
export const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
