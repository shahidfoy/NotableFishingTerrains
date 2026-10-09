import { readFileSync } from 'node:fs';
import pg from 'pg';
import { cannotGrant, purchaseFromEntitlement, purchaseFromEvent } from './ledger.js';

const SCHEMA = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');

/**
 * The purchase ledger in Postgres (db/schema.sql). Same interface and rules as FileLedger, but safe
 * for any number of server instances and for hosts that wipe their disk: the unique keys do the
 * deduplication, so two deliveries of one webhook racing each other still record it once.
 */
export class PgLedger {
  /** `options` is passed to pg.Pool: { connectionString, ssl, ... }. */
  constructor(options) {
    this.pool = new pg.Pool({ max: 5, ...options });
    // Create the tables on first use; every statement in schema.sql is idempotent.
    this.ready = this.pool.query(SCHEMA);
    this.ready.catch(() => {}); // surfaced by the first call that awaits it
  }

  /** Apply a VERIFIED Tamamo webhook event. Never call this with an unchecked body. */
  async applyEvent(event) {
    return this.transaction(async (db) => {
      // Claim the event id first. A concurrent delivery of the same event waits on this row's lock
      // and then finds it taken.
      const claimed = await db.query(
        `insert into tamamo_events (event_id, event_type, payment_id, outcome)
         values ($1, $2, $3, 'pending') on conflict (event_id) do nothing returning event_id`,
        [event.id, event.event, event.paymentId ?? null]);
      if (claimed.rowCount === 0) return 'duplicate_event';
      const outcome = event.event === 'payment.confirmed'
        ? await this.grant(db, purchaseFromEvent(event))
        : 'ignored'; // payment.failed, payment.expired, webhook.test: nothing to deliver
      await db.query('update tamamo_events set outcome = $2 where event_id = $1', [event.id, outcome]);
      return outcome;
    });
  }

  /** Record a purchase found in Tamamo's entitlements that the webhook has not delivered (yet). */
  async restore(entitlement) {
    if (entitlement.revokedAt) return false;
    await this.ready;
    return (await this.grant(this.pool, purchaseFromEntitlement(entitlement))) === 'granted';
  }

  async grantsFor(playerId) {
    await this.ready;
    const { rows } = await this.pool.query(
      `select payment_id, item, granted_at from purchases where player_id = $1 order by granted_at, payment_id`,
      [playerId]);
    return rows.map((r) => ({ paymentId: r.payment_id, item: r.item, grantedAt: r.granted_at.toISOString() }));
  }

  async owns(playerId, item) {
    await this.ready;
    const { rowCount } = await this.pool.query(
      'select 1 from purchases where player_id = $1 and item = $2 limit 1', [playerId, item]);
    return rowCount > 0;
  }

  close() {
    return this.pool.end();
  }

  async grant(db, purchase) {
    const refused = cannotGrant(purchase);
    if (refused) return refused;
    const inserted = await db.query(
      `insert into purchases (payment_id, player_id, item, source, event_id, entitlement_id, amount, mode)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (payment_id) do nothing returning payment_id`,
      [purchase.paymentId, purchase.playerId, purchase.item, purchase.source, purchase.eventId ?? null,
        purchase.entitlementId ?? null, purchase.amount ?? null, purchase.mode ?? null]);
    return inserted.rowCount ? 'granted' : 'duplicate_payment';
  }

  async transaction(fn) {
    await this.ready;
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      const result = await fn(db);
      await db.query('commit');
      return result;
    } catch (error) {
      await db.query('rollback').catch(() => {});
      throw error;
    } finally {
      db.release();
    }
  }
}

/** Pool options from the environment. DATABASE_CA_CERT is the PEM a managed database gives you. */
export function pgOptions(env) {
  const options = { connectionString: env.DATABASE_URL };
  if (env.DATABASE_CA_CERT) options.ssl = { ca: env.DATABASE_CA_CERT.replace(/\\n/g, '\n'), rejectUnauthorized: true };
  return options;
}
