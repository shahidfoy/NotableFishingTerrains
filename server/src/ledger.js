import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isItem } from './catalog.js';

/**
 * The shop's record of who paid for what. Two implementations with the same async interface:
 *
 *   PgLedger   (src/pg-ledger.js) - Postgres, used whenever DATABASE_URL is set. Production.
 *   FileLedger (below)           - a JSON file, so the example runs locally with nothing to install.
 *
 * The rules are the same in both:
 *   1. Every Tamamo event id is recorded once: a redelivered webhook is recognised and ignored.
 *   2. A purchase is keyed by its paymentId: one payment can never deliver twice, even if the
 *      event record is lost.
 *   3. Both are written together (one transaction, or one atomic file write).
 *
 * Interface:
 *   applyEvent(event)         -> 'granted' | 'duplicate_event' | 'duplicate_payment' | 'ignored' | 'no_player' | 'unknown_product'
 *   restore(entitlement, playerId = entitlement.playerId)
 *                             -> true when it recorded a purchase the webhook had not. `playerId` is
 *                                who receives it: a wallet restore gives it to the player who proved the
 *                                wallet. Keyed on paymentId all the same, so a payment already recorded
 *                                for anyone is never recorded again.
 *   grantsFor(playerId)       -> [{ paymentId, item, grantedAt }] oldest first
 *   owns(playerId, item)      -> boolean
 *   latestPayment(playerId, item)       -> { paymentId, idempotencyKey, expiresAt } | null
 *   rememberPayment({ playerId, item, paymentId, idempotencyKey, expiresAt })
 *                                        the payment the next retry of this purchase should reuse
 *   grantReward({ playerId, item, reference, amount, mode })
 *                             -> like a purchase, for an item paid with earned $TONFISH (Tamamo Rewards);
 *                                keyed 'reward:<reference>' so a retried spend delivers once
 *   lastCheckin(playerId)     -> { day: 'YYYY-MM-DD', streak } | null
 *   recordCheckin({ playerId, day, streak, amount })  -> false when that day was already recorded
 */

/** Why a confirmed payment cannot be recorded as a purchase, or null when it can. */
export function cannotGrant({ paymentId, playerId, item }) {
  if (!paymentId || !playerId) return 'no_player';
  if (!isItem(item)) return 'unknown_product'; // paid, but this build cannot deliver it: look at the log
  return null;
}

/** The purchase a payment.confirmed event describes. */
export const purchaseFromEvent = (event) => ({
  paymentId: event.paymentId,
  playerId: event.playerId,
  item: event.externalProductId,
  source: 'webhook',
  eventId: event.id,
  amount: event.amount ?? null,
  mode: event.mode ?? null,
});

/** An item paid for with earned tokens: Tamamo moved nothing on chain, so there is no payment. */
export const purchaseFromReward = ({ playerId, item, reference, amount, mode }) => ({
  paymentId: `reward:${reference}`,
  playerId,
  item,
  source: 'reward',
  amount: amount ?? null,
  mode: mode ?? null,
});

/** The purchase an un-revoked Tamamo entitlement describes, delivered to `playerId`. */
export const purchaseFromEntitlement = (entitlement, playerId = entitlement.playerId) => ({
  paymentId: entitlement.paymentId,
  playerId,
  item: entitlement.externalProductId,
  source: 'entitlement',
  entitlementId: entitlement.id,
  mode: entitlement.mode ?? null,
});

/**
 * The JSON-file ledger. One process only: two instances writing the same file would lose each
 * other's writes, and hosts like App Platform wipe the disk on deploy (GET /api/shop/inventory then
 * heals it from Tamamo's entitlements). Set DATABASE_URL to use Postgres instead.
 */
export class FileLedger {
  constructor(file) {
    this.file = file;
    try {
      this.state = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      this.state = { events: {}, grants: {} };
    }
    this.state.open ??= {};
    this.state.checkins ??= {};
  }

  /** Apply a VERIFIED Tamamo webhook event. Never call this with an unchecked body. */
  async applyEvent(event) {
    if (this.state.events[event.id]) return 'duplicate_event';
    let outcome = 'ignored'; // payment.failed, payment.expired, webhook.test: nothing to deliver
    if (event.event === 'payment.confirmed') outcome = this.grant(purchaseFromEvent(event));
    this.state.events[event.id] = { event: event.event, outcome, at: new Date().toISOString() };
    this.save();
    return outcome;
  }

  /** Record a purchase found in Tamamo's entitlements that the webhook has not delivered (yet). */
  async restore(entitlement, playerId = entitlement.playerId) {
    if (entitlement.revokedAt) return false;
    if (this.grant(purchaseFromEntitlement(entitlement, playerId)) !== 'granted') return false;
    this.save();
    return true;
  }

  async grantsFor(playerId) {
    return Object.entries(this.state.grants)
      .filter(([, g]) => g.playerId === playerId)
      .map(([paymentId, g]) => ({ paymentId, item: g.item, grantedAt: g.grantedAt }))
      .sort((a, b) => a.grantedAt.localeCompare(b.grantedAt));
  }

  async owns(playerId, item) {
    return Object.values(this.state.grants).some((g) => g.playerId === playerId && g.item === item);
  }

  async latestPayment(playerId, item) {
    return this.state.open[`${playerId}|${item}`] ?? null;
  }

  async rememberPayment({ playerId, item, paymentId, idempotencyKey, expiresAt }) {
    this.state.open[`${playerId}|${item}`] = { paymentId, idempotencyKey, expiresAt };
    this.save();
  }

  async grantReward(reward) {
    const outcome = this.grant(purchaseFromReward(reward));
    if (outcome === 'granted') this.save();
    return outcome;
  }

  async lastCheckin(playerId) {
    const days = Object.keys(this.state.checkins[playerId] ?? {}).sort();
    const day = days.at(-1);
    return day ? { day, streak: this.state.checkins[playerId][day].streak } : null;
  }

  async recordCheckin({ playerId, day, streak, amount }) {
    const mine = this.state.checkins[playerId] ??= {};
    if (mine[day]) return false;
    mine[day] = { streak, amount, at: new Date().toISOString() };
    this.save();
    return true;
  }

  async close() {}

  grant({ paymentId, ...purchase }) {
    const refused = cannotGrant({ paymentId, ...purchase });
    if (refused) return refused;
    if (this.state.grants[paymentId]) return 'duplicate_payment';
    this.state.grants[paymentId] = { ...purchase, grantedAt: new Date().toISOString() };
    return 'granted';
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.state, null, 2));
    renameSync(temp, this.file); // atomic replace: never a half-written file
  }
}
