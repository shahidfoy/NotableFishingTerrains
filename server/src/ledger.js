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
 *   restore(entitlement)      -> true when it recorded a purchase the webhook had not
 *   grantsFor(playerId)       -> [{ paymentId, item, grantedAt }] oldest first
 *   owns(playerId, item)      -> boolean
 *   latestPayment(playerId, item)       -> { paymentId, idempotencyKey, expiresAt } | null
 *   rememberPayment({ playerId, item, paymentId, idempotencyKey, expiresAt })
 *                                        the payment the next retry of this purchase should reuse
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

/** The purchase an un-revoked Tamamo entitlement describes. */
export const purchaseFromEntitlement = (entitlement) => ({
  paymentId: entitlement.paymentId,
  playerId: entitlement.playerId,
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
  async restore(entitlement) {
    if (entitlement.revokedAt) return false;
    if (this.grant(purchaseFromEntitlement(entitlement)) !== 'granted') return false;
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
