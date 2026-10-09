-- The GRAM shop's purchase ledger. Applied by the server on start (src/pg-ledger.js); every
-- statement is idempotent, so running it again is a no-op. {{schema}} is replaced with the schema
-- named by DATABASE_SCHEMA (default fishing_terrains), so the game never touches the public schema.
--
-- Two tables, two rules:
--   tamamo_events  one row per Tamamo webhook event id: a redelivered event is recognised and ignored.
--   purchases      one row per Tamamo payment id: a payment can never deliver twice, even if the
--                  event table were lost, and whether the webhook or the entitlement backstop got
--                  there first.
-- A player is a text id: 'tg_<telegram user id>' inside the Telegram Mini App (verified from the
-- signed initData), or the anonymous 'p_<random>' cookie id on the web.

create schema if not exists {{schema}};

create table if not exists {{schema}}.tamamo_events (
  event_id     text primary key,
  event_type   text not null,
  payment_id   text,
  outcome      text not null,
  received_at  timestamptz not null default now()
);

create table if not exists {{schema}}.purchases (
  payment_id     text primary key,
  player_id      text not null,
  item           text not null,                 -- the Tamamo externalProductId
  source         text not null check (source in ('webhook', 'entitlement')),
  event_id       text,                          -- the webhook event that delivered it
  entitlement_id text,                          -- or the Tamamo entitlement it was restored from
  amount         numeric(40, 0),                -- price paid in nanograms (1 GRAM = 1e9), when known
  mode           text check (mode in ('test', 'live')),
  granted_at     timestamptz not null default now()
);

create index if not exists purchases_by_player on {{schema}}.purchases (player_id, granted_at);
