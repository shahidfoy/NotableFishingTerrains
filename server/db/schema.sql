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
  source         text not null check (source in ('webhook', 'entitlement')),  -- widened below
  event_id       text,                          -- the webhook event that delivered it
  entitlement_id text,                          -- or the Tamamo entitlement it was restored from
  amount         numeric(40, 0),                -- price paid in nanograms (1 GRAM = 1e9), when known
  mode           text check (mode in ('test', 'live')),
  granted_at     timestamptz not null default now()
);

create index if not exists purchases_by_player on {{schema}}.purchases (player_id, granted_at);

-- The latest payment created for each player and item, so a retried purchase pays THAT payment
-- instead of opening another one. Each open payment is a request the player's wallet may still be
-- holding; two of them for one item is how a player ends up charged twice. No secret is kept: the
-- idempotency key makes Tamamo hand the same payment and client secret back.
create table if not exists {{schema}}.open_payments (
  player_id        text not null,
  item             text not null,
  payment_id       text not null,
  idempotency_key  text not null,
  expires_at       timestamptz not null,
  created_at       timestamptz not null default now(),
  primary key (player_id, item)
);

-- ---- The Telegram bot (src/bot/) ----------------------------------------------------------------
-- bot_users        everyone the bot may message: they pressed /start, or the Mini App said they allow it.
-- achievements     one row per player per achievement: reported again and again, notified once.
-- bot_broadcasts   one row per announcement (announcements.json) sent to everyone after a deploy;
--                  the lease and cursor let a broadcast resume where a restarted instance left off,
--                  and stop two instances sending it twice.

create table if not exists {{schema}}.bot_users (
  user_id            bigint primary key,           -- Telegram user id (= their private chat id)
  first_name         text not null default '',
  language_code      text,
  started            boolean not null default false, -- pressed /start in the bot chat
  can_write          boolean not null default false, -- allows_write_to_pm from the Mini App
  news               boolean not null default true,  -- wants game update announcements
  achievement_alerts boolean not null default true,  -- wants a message per achievement
  blocked_at         timestamptz,                    -- the bot got 403: stop until they come back
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table if not exists {{schema}}.achievements (
  player_id      text not null,                    -- 'tg_<telegram user id>', as in purchases
  achievement_id text not null,
  earned_at      timestamptz not null default now(),
  primary key (player_id, achievement_id)
);

create table if not exists {{schema}}.bot_broadcasts (
  announcement_id text primary key,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  last_user_id    bigint not null default 0,         -- last user_id handled (users go in id order)
  sent            integer not null default 0,
  failed          integer not null default 0,
  lease_until     timestamptz
);

-- Web sign-in with Telegram (src/auth.js): a browser asks to sign in, the player confirms in the bot.
-- Only the nonce's hash is kept: until claimed, the nonce itself is a bearer secret.
create table if not exists {{schema}}.web_logins (
  nonce_hash  text primary key,
  code        text not null,                     -- shown in the browser and in the bot, to compare
  web_player  text not null,                     -- the browser's anonymous id that started it
  telegram_id bigint,                            -- who confirmed it in the bot
  expires_at  timestamptz not null,
  approved_at timestamptz,
  claimed_at  timestamptz,                       -- the browser collected its session: once only
  created_at  timestamptz not null default now()
);

-- A browser's anonymous id (p_...) that signed in with Telegram, so what it bought before follows
-- the player's tg_<id>. One owner per alias, first sign-in wins.
create table if not exists {{schema}}.player_links (
  alias     text primary key,
  player_id text not null,
  linked_at timestamptz not null default now()
);
create index if not exists player_links_player on {{schema}}.player_links (player_id);

-- Items paid for with earned $TONFISH (Tamamo Rewards) are purchases too, source 'reward', keyed
-- 'reward:<reference>'. So are the contents of an NFT of the game's Tamamogram collection (coins,
-- materials), source 'nft', keyed 'nft:<raw NFT address>': handed out once per NFT, ever, to whoever
-- first restores it, so an NFT sold on cannot hand them out again. Widen the check once; skipped
-- when it already allows 'nft' (an older database allows 'reward' only, or neither).
do $$
begin
  if not exists (
    select 1 from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where n.nspname = '{{schema}}' and c.conname = 'purchases_source_check'
      and pg_get_constraintdef(c.oid) like '%''nft''%') then
    alter table {{schema}}.purchases drop constraint if exists purchases_source_check;
    alter table {{schema}}.purchases add constraint purchases_source_check
      check (source in ('webhook', 'entitlement', 'reward', 'nft'));
  end if;
end $$;

-- Lasting items (a hat, a rod finish) held as NFTs of the game's Tamamogram collection
-- (TAMAMOGRAM_NFT_COLLECTION, src/tamamogram-nfts.js): the player has the item while the wallet
-- they proved holds the NFT, not for good, so these are not purchases. One row per NFT: one NFT
-- backs one player at a time, and a player who proves the wallet holding it now takes the row over.
-- The row goes when that wallet no longer holds the NFT (sold, listed, sent on); a purchase of the
-- same item is untouched by that. Rows are only ever read by player, and re-checked on the chain.
create table if not exists {{schema}}.nft_holdings (
  nft_address text primary key,                  -- raw '0:<hex>'
  player_id   text not null,
  item        text not null,                     -- the game's item id, as in purchases
  wallet      text not null,                     -- raw address of the proved wallet that held it
  held_since  timestamptz not null default now()
);
create index if not exists nft_holdings_player on {{schema}}.nft_holdings (player_id);

-- A payment made in the game for a product that mints as an NFT: Tamamo mints it to the wallet that
-- paid, so it is not a purchase (the NFT is the item, see nft_holdings), but the player who bought it
-- should not have to prove that wallet again. Once the NFT shows in the buyer's wallet, it is linked
-- here to its payment, once: the buyer then holds it like a restored NFT (lasting items) or gets its
-- contents (an 'nft:' purchase). Both keys are unique so a payment links one NFT and an NFT one
-- payment; a link is never undone, so a later move of the NFT goes by nft_holdings alone.
create table if not exists {{schema}}.nft_mints (
  payment_id  text primary key,                  -- the Tamamo payment that minted it
  nft_address text not null unique,              -- raw '0:<hex>'
  player_id   text not null,
  item        text not null,
  linked_at   timestamptz not null default now()
);
create index if not exists nft_mints_player on {{schema}}.nft_mints (player_id);

-- Daily check-ins for Tamamo Rewards: one per player per UTC day, with the streak it continued.
-- The Tamamo credit's reference is 'checkin:<player>:<day>', so a retry never pays twice.
create table if not exists {{schema}}.reward_checkins (
  player_id  text not null,                      -- 'tg_<telegram user id>': only Telegram players earn
  day        date not null,
  streak     integer not null,
  amount     numeric(40, 0) not null,            -- base units credited
  created_at timestamptz not null default now(),
  primary key (player_id, day)
);

-- Catch badges (src/catch-badges.js): the Tamamogram badges Tamamo has awarded each player, one row
-- per player, badge and key mode, so a species the game reports again is not sent to Tamamo again.
-- Tamamo's own record is the truth (an award is idempotent there too); this only saves the calls.
create table if not exists {{schema}}.catch_badges (
  player_id  text not null,                      -- 'tg_<telegram user id>': badges belong to Telegram accounts
  badge      text not null,                      -- the Tamamo badge key, 'catch-<species id>'
  mode       text not null check (mode in ('test', 'live')),
  awarded_at timestamptz not null default now(),
  primary key (player_id, badge, mode)
);
