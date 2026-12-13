import { readFileSync } from 'node:fs';
import pg from 'pg';
import { cannotGrant, purchaseFromEntitlement, purchaseFromEvent, purchaseFromReward } from './ledger.js';

const SCHEMA_SQL = readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
export const DEFAULT_SCHEMA = 'fishing_terrains';

/**
 * The purchase ledger in Postgres (db/schema.sql). Same interface and rules as FileLedger, but safe
 * for any number of server instances and for hosts that wipe their disk: the unique keys do the
 * deduplication, so two deliveries of one webhook racing each other still record it once.
 */
export class PgLedger {
  /**
   * `options` is passed to pg.Pool: { connectionString, ssl, ... }. `options.schema` (default
   * fishing_terrains) is the Postgres schema holding the tables; it is created if missing, and every
   * query names it, so nothing depends on search_path (poolers in transaction mode drop that).
   */
  constructor({ schema = DEFAULT_SCHEMA, ...options }) {
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error(`DATABASE_SCHEMA "${schema}" must be lowercase letters, digits and underscores`);
    this.schema = schema;
    this.pool = new pg.Pool({ max: 5, ...options });
    // Create the schema and tables on first use; every statement in schema.sql is idempotent.
    this.ready = this.pool.query(SCHEMA_SQL.replaceAll('{{schema}}', schema));
    // Also awaited by every call (which then fails), but log it now so a bad DATABASE_URL, CA cert or
    // missing privilege shows in the deploy logs instead of waiting for the first request.
    this.ready.then(
      () => console.log(`Postgres ready: tables are in schema "${schema}".`),
      (error) => console.error(`Postgres setup FAILED (schema "${schema}"): ${error.message}`));
  }

  /** Apply a VERIFIED Tamamo webhook event. Never call this with an unchecked body. */
  async applyEvent(event) {
    return this.transaction(async (db) => {
      // Claim the event id first. A concurrent delivery of the same event waits on this row's lock
      // and then finds it taken.
      const claimed = await db.query(
        `insert into ${this.schema}.tamamo_events (event_id, event_type, payment_id, outcome)
         values ($1, $2, $3, 'pending') on conflict (event_id) do nothing returning event_id`,
        [event.id, event.event, event.paymentId ?? null]);
      if (claimed.rowCount === 0) return 'duplicate_event';
      const outcome = event.event === 'payment.confirmed'
        ? await this.grant(db, purchaseFromEvent(event))
        : 'ignored'; // payment.failed, payment.expired, webhook.test: nothing to deliver
      await db.query(`update ${this.schema}.tamamo_events set outcome = $2 where event_id = $1`, [event.id, outcome]);
      return outcome;
    });
  }

  /** Record a purchase found in Tamamo's entitlements that the webhook has not delivered (yet). */
  async restore(entitlement, playerId = entitlement.playerId) {
    if (entitlement.revokedAt) return false;
    await this.ready;
    return (await this.grant(this.pool, purchaseFromEntitlement(entitlement, playerId))) === 'granted';
  }

  async grantsFor(playerId) {
    await this.ready;
    const { rows } = await this.pool.query(
      `select payment_id, item, granted_at from ${this.schema}.purchases where player_id = $1 order by granted_at, payment_id`,
      [playerId]);
    return rows.map((r) => ({ paymentId: r.payment_id, item: r.item, grantedAt: r.granted_at.toISOString() }));
  }

  async owns(playerId, item) {
    await this.ready;
    const { rowCount } = await this.pool.query(
      `select 1 from ${this.schema}.purchases where player_id = $1 and item = $2 limit 1`, [playerId, item]);
    return rowCount > 0;
  }

  async latestPayment(playerId, item) {
    await this.ready;
    const { rows } = await this.pool.query(
      `select payment_id, idempotency_key, expires_at from ${this.schema}.open_payments where player_id = $1 and item = $2`,
      [playerId, item]);
    return rows[0]
      ? { paymentId: rows[0].payment_id, idempotencyKey: rows[0].idempotency_key, expiresAt: rows[0].expires_at.toISOString() }
      : null;
  }

  async rememberPayment({ playerId, item, paymentId, idempotencyKey, expiresAt }) {
    await this.ready;
    await this.pool.query(
      `insert into ${this.schema}.open_payments (player_id, item, payment_id, idempotency_key, expires_at)
       values ($1, $2, $3, $4, $5)
       on conflict (player_id, item) do update
         set payment_id = excluded.payment_id, idempotency_key = excluded.idempotency_key,
             expires_at = excluded.expires_at, created_at = now()`,
      [playerId, item, paymentId, idempotencyKey, expiresAt]);
  }

  async grantReward(reward) {
    await this.ready;
    return this.grant(this.pool, purchaseFromReward(reward));
  }

  async lastCheckin(playerId) {
    await this.ready;
    const { rows } = await this.pool.query(
      `select day::text as day, streak from ${this.schema}.reward_checkins where player_id = $1 order by day desc limit 1`, [playerId]);
    return rows[0] ? { day: rows[0].day, streak: rows[0].streak } : null;
  }

  async recordCheckin({ playerId, day, streak, amount }) {
    await this.ready;
    const { rowCount } = await this.pool.query(
      `insert into ${this.schema}.reward_checkins (player_id, day, streak, amount) values ($1, $2, $3, $4)
       on conflict (player_id, day) do nothing`, [playerId, day, streak, amount]);
    return rowCount > 0;
  }

  close() {
    return this.pool.end();
  }

  async grant(db, purchase) {
    const refused = cannotGrant(purchase);
    if (refused) return refused;
    const inserted = await db.query(
      `insert into ${this.schema}.purchases (payment_id, player_id, item, source, event_id, entitlement_id, amount, mode)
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

/**
 * Pool options from the environment. DATABASE_CA_CERT is the PEM a managed database gives you.
 * An `sslmode=` in the URL is dropped: pg lets URL settings override the `ssl` option, which would
 * discard the CA certificate and fail verification against DigitalOcean's own CA.
 */
export function pgOptions(env) {
  let url;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    throw new Error('DATABASE_URL is not a valid connection string (expected postgresql://user:password@host:port/dbname). Check the environment variables of the shop component.');
  }
  const hadSslMode = url.searchParams.has('sslmode');
  url.searchParams.delete('sslmode');
  const options = { connectionString: url.toString(), schema: env.DATABASE_SCHEMA || DEFAULT_SCHEMA };
  // Connections this server may hold at once (default 5). A small managed cluster shared with other
  // apps has few slots to give; past them every query fails with "remaining connection slots...".
  if (Number(env.DATABASE_POOL_MAX) > 0) options.max = Number(env.DATABASE_POOL_MAX);
  if (env.DATABASE_CA_CERT) options.ssl = { ca: env.DATABASE_CA_CERT.replace(/\\n/g, '\n'), rejectUnauthorized: true };
  else if (hadSslMode) options.ssl = true;
  return options;
}
