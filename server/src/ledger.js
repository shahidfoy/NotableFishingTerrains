import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isItem } from './catalog.js';

/**
 * The shop's record of who paid for what. A JSON file, written atomically, so the example runs with
 * nothing to install. The rules are what matter, and they translate one-to-one into SQL:
 *
 *   create table tamamo_events (event_id text primary key, outcome text, at timestamptz);
 *   create table grants (payment_id text primary key, player_id text, item text, source text, at timestamptz);
 *
 *   1. `events` holds every Tamamo event id handled: a redelivered webhook is recognised and ignored.
 *   2. `grants` is keyed by paymentId: one payment can never deliver twice, even if `events` is lost.
 *   3. Both change in the same save, so a crash cannot record one without the other.
 *
 * One process only: two instances writing the same file would lose each other's writes. Anything
 * bigger than a single instance (or any host with an ephemeral disk) wants a real database - and
 * until then, GET /api/shop/inventory heals this file from Tamamo's own entitlement records.
 */
export class Ledger {
  constructor(file) {
    this.file = file;
    try {
      this.state = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      this.state = { events: {}, grants: {} };
    }
  }

  /**
   * Apply a VERIFIED Tamamo webhook event and say what happened (for the log and the tests).
   * Never call this with a body whose signature has not been checked.
   */
  applyEvent(event) {
    if (this.state.events[event.id]) return 'duplicate_event';
    let outcome = 'ignored'; // payment.failed, payment.expired, webhook.test: nothing to deliver
    if (event.event === 'payment.confirmed') {
      outcome = this.grant({
        paymentId: event.paymentId,
        playerId: event.playerId,
        item: event.externalProductId,
        source: 'webhook',
        eventId: event.id,
      });
    }
    this.state.events[event.id] = { event: event.event, outcome, at: new Date().toISOString() };
    this.save();
    return outcome;
  }

  /**
   * Record a purchase found in Tamamo's entitlements that the webhook has not delivered (yet).
   * Returns true when it was new. Entitlements are read server-side with the secret key, so they
   * are as trustworthy as a signed webhook.
   */
  restore(entitlement) {
    if (entitlement.revokedAt) return false;
    const outcome = this.grant({
      paymentId: entitlement.paymentId,
      playerId: entitlement.playerId,
      item: entitlement.externalProductId,
      source: 'entitlement',
      entitlementId: entitlement.id,
    });
    if (outcome !== 'granted') return false;
    this.save();
    return true;
  }

  /** What a player owns: one entry per paid payment, oldest first. */
  grantsFor(playerId) {
    return Object.entries(this.state.grants)
      .filter(([, g]) => g.playerId === playerId)
      .map(([paymentId, g]) => ({ paymentId, item: g.item, grantedAt: g.grantedAt }))
      .sort((a, b) => a.grantedAt.localeCompare(b.grantedAt));
  }

  owns(playerId, item) {
    return Object.values(this.state.grants).some((g) => g.playerId === playerId && g.item === item);
  }

  grant({ paymentId, playerId, item, ...extra }) {
    if (!paymentId || !playerId) return 'no_player';
    if (!isItem(item)) return 'unknown_product'; // paid, but this build cannot deliver it: look at the log
    if (this.state.grants[paymentId]) return 'duplicate_payment';
    this.state.grants[paymentId] = { playerId, item, ...extra, grantedAt: new Date().toISOString() };
    return 'granted';
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.state, null, 2));
    renameSync(temp, this.file); // atomic replace: never a half-written file
  }
}
