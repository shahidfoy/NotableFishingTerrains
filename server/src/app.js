import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { TamamoServer, TamamoError, constructWebhookEvent } from '@tamamo/sdk/server';
import { CATALOG, isItem, isLasting } from './catalog.js';
import { FileLedger } from './ledger.js';
import { PgLedger, pgOptions } from './pg-ledger.js';
import { telegramUser, telegramUserId } from './telegram.js';
import { NONCE, hashNonce, newLogin, sessionTelegramId, signSession } from './auth.js';
import { RewardsClient, dailyAmount, parseSchedule, toUnits, utcDay } from './rewards.js';
import { WalletProofsClient, isProof, proofDomains } from './wallet-proofs.js';
import { NFT_RECHECK_MS, NftReader, TonCenterClient, rawAddress, toncenterBaseUrl } from './tamamogram-nfts.js';
import { isAchievement } from './bot/achievements.js';
import { CatchBadgeAwarder, keyMode } from './catch-badges.js';
import { loadAnnouncements } from './bot/announcements.js';
import { TelegramApi } from './bot/api.js';
import { Bot } from './bot/bot.js';
import { FileBotStore, PgBotStore } from './bot/store.js';

/**
 * The GRAM shop backend. Plain node:http, so there is nothing to read but the payment flow:
 *
 *   GET  /api/shop/config                    what the browser may know (publishable key, manifest URL)
 *   GET  /api/shop/tonconnect-manifest.json  the TON Connect manifest wallets fetch
 *   GET  /api/shop/inventory                 what this player has paid for - the game delivers from this
 *   POST /api/shop/buy                       create a Tamamo payment for this player (secret key), or
 *                                            hand back the one a retried purchase is still paying;
 *                                            in GRAM, or in the game's token ($TONFISH) with
 *                                            {currency: "JETTON"} when TOKEN_PAYMENTS=true. With
 *                                            {wallet}: for an item Tamamo mints as an NFT, the wallet
 *                                            that pays and receives it
 *   POST /api/shop/report                    the game says why a purchase failed in the player's browser
 *   POST /api/shop/tamamogram/challenge      a ton_proof payload, to restore what a wallet bought on
 *                                            the game's Tamamogram page
 *   POST /api/shop/tamamogram/restore        {address, proof}: once Tamamo has checked the proof, give
 *                                            this player whatever that wallet bought and no one has had,
 *                                            and, with TAMAMOGRAM_NFT_COLLECTION, the items it holds as
 *                                            NFTs of the game's collection (src/tamamogram-nfts.js)
 *   POST /api/tamamo/webhook                 verify the signature, record the purchase exactly once
 *
 * and the Telegram bot (src/bot/), when TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET are set:
 *
 *   POST /api/telegram/webhook               updates from Telegram (checked against the secret token)
 *   POST /api/achievements                   the game reports what this Telegram player has earned;
 *                                            new ones are recorded and the bot messages the player
 *   GET  /api/health                         for the host's health check
 *
 * and Tamamogram catch badges (src/catch-badges.js), for Telegram players, when CATCH_BADGES=true:
 *
 *   POST /api/badges/catches                 {caught: [species ids]}: the game's journal; awards the
 *                                            badge of every species not awarded yet
 *
 * and sign-in with Telegram for players outside the Mini App (src/auth.js), with the bot:
 *
 *   POST /api/auth/telegram/start            a t.me link to the bot and a code to show
 *   POST /api/auth/telegram/poll             {nonce}: pending, or a session token once confirmed
 *
 * and earning $TONFISH (Tamamo Rewards), for Telegram players, when REWARDS=true:
 *
 *   GET  /api/rewards                        balance, streak, today's check-in and what it pays
 *   POST /api/rewards/checkin                the daily check-in: credits the streak day's reward
 *   POST /api/rewards/spend                  {productId}: pay for a shop item with earned tokens
 *   POST /api/rewards/withdraw               {address}: ask for the whole balance on chain
 *   POST /api/rewards/topup                  {amount, wallet}: add tokens from the player's wallet
 *                                            (REWARD_TOPUPS): the transfer for their wallet to sign
 *   GET  /api/rewards/topup?id=rtu_...       whether that top-up's tokens have arrived
 *
 * Everything sits under /api so the game's static host can route that prefix here and serve the
 * game itself, keeping one origin (and so a plain first-party cookie) for both.
 */
/** A web player's id: the cookie's value, or the X-Player-Id header the game sends back. */
const PLAYER_ID = /^p_[A-Za-z0-9_-]{22}$/;
/** How long past expiresAt Tamamo still looks for its transfer (TAMAMO_PAYMENTS_EXPIRY_GRACE). */
const PAYMENT_GRACE_MS = 2 * 60 * 1000;
/** Too little time left to open a wallet and approve: start a new payment instead of reusing it. */
const REUSE_MIN_LEFT_MS = 45 * 1000;
/**
 * While a minted NFT is looked for in the wallet that paid, how old that wallet's last read may be:
 * the game polls its inventory every couple of seconds after a purchase confirms.
 */
const MINT_LOOKUP_MS = 5 * 1000;

/** NFT indexes as toncenter gives them (decimal strings, uint256): a before b < 0. */
function compareIndex(a, b) {
  try {
    const x = BigInt(a ?? -1);
    const y = BigInt(b ?? -1);
    return x < y ? -1 : x > y ? 1 : 0;
  } catch {
    return 0;
  }
}

export function createApp(env = process.env, options = {}) {
  const config = {
    secretKey: env.TAMAMO_SECRET_KEY ?? '',
    webhookSecret: env.TAMAMO_WEBHOOK_SECRET ?? '',
    publishableKey: env.TAMAMO_PUBLISHABLE_KEY ?? '',
    projectId: env.TAMAMO_PROJECT_ID ?? '',
    apiBaseUrl: env.TAMAMO_API_URL || 'https://tamamogram.com',
    publicUrl: (env.PUBLIC_URL || 'http://localhost:5173').replace(/\/$/, ''),
    iconUrl: env.TONCONNECT_ICON_URL || 'https://tamamogram.com/tamamo-icon-512.png',
    // Selling inside the Telegram Mini App: off unless TELEGRAM_PURCHASES=true, and it needs the bot
    // token, which is how the server checks who a Telegram player is.
    botToken: env.TELEGRAM_BOT_TOKEN ?? '',
    telegramPurchases: env.TELEGRAM_PURCHASES === 'true',
    // The bot also needs a secret Telegram sends back with every update (so nobody else can post
    // fake ones) and an https game URL (Telegram only opens Mini Apps over https).
    telegramWebhookSecret: env.TELEGRAM_WEBHOOK_SECRET ?? '',
    // Paying in the game's own token ($TONFISH, Tamamo 4.0 jetton payments): off unless
    // TOKEN_PAYMENTS=true, and Tamamo must accept the token for the key's mode too (Payments >
    // Settings > Your token). TOKEN_URL is where the shop sends players who have none.
    tokenPayments: env.TOKEN_PAYMENTS === 'true',
    tokenUrl: env.TOKEN_URL || 'https://tamamogram.com/token/EQApVvzjiMRYo0hCV39kB6q5zwPFFZqv8MWsj6omRgmGNVyB',
    // The bot's @username, for sign-in links (t.me/<username>?start=login_...).
    botUsername: (env.TELEGRAM_BOT_USERNAME || 'NotableFishingTerrainsBot').replace(/^@/, ''),
    // Earning $TONFISH from the game's Tamamo rewards pool: off unless REWARDS=true. REWARD_DAILY is
    // what each day of a check-in streak pays, in tokens (the last repeats). Tamamo's pool caps
    // still apply on top: set them in the dashboard (Payments > Rewards).
    rewards: env.REWARDS === 'true',
    rewardSchedule: parseSchedule(env.REWARD_DAILY || '10,10,15,15,20,20,30'),
    // Adding $TONFISH from the player's own wallet (Tamamo Rewards top-ups): the amounts offered,
    // 1,000 / 5,000 / 25,000 unless REWARD_TOPUPS says otherwise ("off" turns them off). The tokens go
    // straight into the rewards pool. Each top-up is one wallet transaction with its network fee, so
    // keep the amounts well above the price of one supply pack. Shown only when Tamamo allows top-ups.
    topupAmounts: env.REWARD_TOPUPS === 'off' ? null : parseSchedule(env.REWARD_TOPUPS || '1000,5000,25000'),
    // "Restore from Tamamogram": the hostnames a wallet's ton_proof may be made for. Without
    // TAMAMOGRAM_PROOF_DOMAINS, PUBLIC_URL's host (the url wallets sign for, from the TON Connect
    // manifest); without either, restoring is refused rather than taking a proof made for any site.
    proofDomains: proofDomains(env),
    // Items held as NFTs of the game's own Tamamogram collection: its address, or empty to leave
    // NFTs alone. Read through toncenter v3 (TONCENTER_URL, default the public one for the key's
    // network; TONCENTER_API_KEY lifts its rate limit).
    nftCollection: String(env.TAMAMOGRAM_NFT_COLLECTION ?? '').trim(),
    toncenterUrl: toncenterBaseUrl(env),
    toncenterApiKey: env.TONCENTER_API_KEY ?? '',
    // Tamamogram catch badges, one per species (src/catch-badges.js, docs/BADGES.md): off unless
    // CATCH_BADGES=true. Needs the secret key (it awards) and the bot token (it is how a player's
    // Telegram account is checked), and Tamamo with badges on (TAMAMO_BADGES_ENABLED, 4.25.0+).
    catchBadges: env.CATCH_BADGES === 'true',
  };
  const secure = config.publicUrl.startsWith('https://');
  // Postgres when DATABASE_URL is set (production); otherwise a JSON file, for local development.
  const ledger = options.ledger
    ?? (env.DATABASE_URL ? new PgLedger(pgOptions(env)) : new FileLedger(env.DATA_FILE || 'data/shop.json'));
  const tamamo = config.secretKey
    ? new TamamoServer({ secretKey: config.secretKey, apiBaseUrl: config.apiBaseUrl, fetch: options.fetch })
    : null;
  const log = options.log ?? console;
  const walletProofs = tamamo
    ? new WalletProofsClient({ apiBaseUrl: config.apiBaseUrl, secretKey: config.secretKey, fetch: options.fetch })
    : null;
  const nfts = createNftReader(config, tamamo, options, log);
  const rewards = config.rewards && config.secretKey && config.rewardSchedule
    ? new RewardsClient({ apiBaseUrl: config.apiBaseUrl, secretKey: config.secretKey, fetch: options.fetch })
    : null;
  if (config.rewards && !config.rewardSchedule) log.warn('REWARDS=true but REWARD_DAILY is not a list of amounts like "10,10,15": rewards stay off.');
  // What the bot remembers lives next to the purchases: Postgres in production, a JSON file locally.
  // Achievements are recorded whenever the bot token is set (it is how a player is verified);
  // messaging them also needs the webhook secret and an https URL (createBot).
  const botStore = !config.botToken ? null : options.botStore
    ?? (ledger instanceof PgLedger ? new PgBotStore(ledger) : new FileBotStore(env.BOT_DATA_FILE || 'data/bot.json'));
  const bot = botStore ? createBot(env, config, botStore, options, log) : null;
  const catchBadges = createCatchBadges(config, tamamo, ledger, log);

  /**
   * Who is buying, or null when the request claims an identity it cannot prove (answer 401).
   *
   * Tamamo only needs a stable id it can hand back in the webhook. Inside Telegram that is the
   * player's Telegram account, proven by the Mini App's signed initData, so purchases follow them
   * to every device. On the web the game has no accounts yet, so a player is an anonymous id in an
   * HttpOnly cookie, issued on first contact. A game with real sign-in passes its own user id here
   * instead, and gets restore-on-any-device for free from the entitlements call below.
   */
  function player(req, res) {
    const initData = req.headers['x-telegram-init-data'];
    if (initData) {
      const id = telegramUserId(String(initData), config.botToken);
      return id === null ? null : `tg_${id}`;
    }
    // Signed in with Telegram in a browser: the same tg_ id as in the Mini App. A token that no
    // longer checks out (expired, or the bot token was rotated) is a 401, so the game drops it.
    const session = req.headers['x-player-session'];
    if (session) {
      const id = sessionTelegramId(String(session), config.botToken);
      return id === null ? null : `tg_${id}`;
    }
    // The game keeps the id beside its save and sends it back: inside the Tamamo iframe the cookie
    // below never comes back (a cross-site frame), so it alone made every request a new player.
    // The id is the same unguessable bearer value as the cookie, and a cross-site page cannot send a
    // custom header without a CORS preflight this server never answers.
    const sent = req.headers['x-player-id'];
    if (typeof sent === 'string' && PLAYER_ID.test(sent)) return sent;
    const existing = cookie(req, 'nft_player');
    if (existing && PLAYER_ID.test(existing)) return existing;
    const id = `p_${randomBytes(16).toString('base64url')}`;
    res.setHeader('Set-Cookie',
      `nft_player=${id}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
    return id;
  }

  /**
   * The webhook is the delivery path; Tamamo's entitlements are the backstop. Merging them here
   * means a purchase is never lost to a webhook that is misconfigured, still retrying, or that
   * landed on a disk the host has since wiped. Best effort: if Tamamo is unreachable the ledger
   * alone answers.
   */
  async function inventory(playerId) {
    const ids = await playerIds(playerId);
    if (tamamo) {
      try {
        for (const id of ids) {
          for (const entitlement of await tamamo.entitlements.list({ playerId: id })) {
            // the NFT is the item: this player's own purchase is linked to it once it is in the
            // wallet that paid (deliverMint); anyone else gets it by restoring that wallet
            if (heldAsNft(entitlement)) {
              await deliverMint(entitlement, id).catch((error) =>
                log.warn(`Could not look for the NFT ${entitlement.paymentId} minted: ${error.code ?? ''} ${error.message}`));
              continue;
            }
            if (await ledger.restore(entitlement)) {
              log.info(`Delivered ${entitlement.paymentId} (${entitlement.externalProductId}) from Tamamo's entitlements; the webhook has not arrived yet`);
              await warnIfPaidTwice(id, entitlement.externalProductId);
            }
          }
        }
      } catch (error) {
        log.warn(`Could not read entitlements, answering from the ledger: ${error.message}`);
      }
    }
    if (nfts) await recheckNfts(ids);
    const purchases = (await Promise.all(ids.map((id) => ledger.grantsFor(id)))).flat();
    if (!nfts) return purchases;
    // A lasting item held as an NFT is listed while it is held, flagged so the game can take it back
    // once it is not. Its paymentId is the NFT's, so holding it again later delivers it again.
    const held = (await Promise.all(ids.map((id) => ledger.nftHoldings(id)))).flat();
    // mintedBy: the payment, made in the game, that minted this NFT - how the game knows that a
    // purchase it just watched confirm has arrived, although it arrives under the NFT's id
    const minted = new Map((await Promise.all(ids.map((id) => ledger.mintsFor(id)))).flat().map((m) => [`nft:${m.nft}`, m.paymentId]));
    const withMint = (grant) => (minted.has(grant.paymentId) ? { ...grant, mintedBy: minted.get(grant.paymentId) } : grant);
    return [
      ...purchases.map(withMint),
      ...held.map((h) => withMint({ paymentId: `nft:${h.nft}`, item: h.item, grantedAt: h.heldSince, heldAsNft: true })),
    ];
  }

  /**
   * A payment made for this player that minted an NFT of the game's collection (an in-game purchase,
   * or one on Tamamogram under the player's own id). Only the buyer's wallet can send the mint, so the
   * NFT is theirs from the start: once it shows in that wallet it is linked to the payment, once, and
   * the player has it as if they had restored the wallet - a lasting item while the wallet holds it
   * (taken back by recheckNfts like any other), contents once per NFT. Returns the link, or null
   * while the NFT is not in the wallet yet (the indexer is a few seconds behind; inventory asks
   * again). Of several NFTs of the item in the wallet, the newest not linked to another payment is
   * this one's. An NFT sold on before it was ever linked goes to whoever restores the new wallet.
   */
  async function deliverMint(paid, playerId = paid.playerId) {
    if (!nfts || !playerId || paid.revokedAt || !isItem(paid.externalProductId)) return null;
    const linked = await ledger.mintOf(paid.paymentId);
    if (linked) return linked;
    const buyer = rawAddress(paid.nft?.buyer) ?? rawAddress(paid.wallet);
    if (!buyer) return null;
    // one wallet at a time: two payments from it must not pick the same NFT
    const release = await buyLock(`mint|${buyer}`);
    try {
      const raced = await ledger.mintOf(paid.paymentId);
      if (raced) return raced;
      const item = paid.externalProductId;
      const candidates = (await nfts.held(buyer, { maxAgeMs: MINT_LOOKUP_MS }))
        .filter((n) => n.item === item)
        .sort((a, b) => compareIndex(b.index, a.index));
      for (const nft of candidates) {
        if (await ledger.mintOfNft(nft.address)) continue; // another payment's
        if (isLasting(item)) await ledger.holdNft({ nft: nft.address, playerId, item, wallet: buyer });
        else await ledger.claimNft({ nft: nft.address, playerId, item });
        // after the delivery, so a failure in between leaves the payment to be linked next time
        // (holdNft and claimNft give nothing twice)
        if (!await ledger.linkMint({ paymentId: paid.paymentId, nft: nft.address, playerId, item })) continue;
        log.info(`Payment ${paid.paymentId} minted NFT ${nft.address} (${item}) to ${buyer}: ${playerId} has it`
          + (isLasting(item) ? ' while that wallet holds it' : ''));
        return { paymentId: paid.paymentId, nft: nft.address, playerId, item };
      }
      return null;
    } finally {
      release();
    }
  }

  /**
   * A payment that minted an NFT of the game's collection (Tamamo marks it `nft`): the NFT, not the
   * payment, is what the player owns, so the payment is not delivered as a purchase that would stay
   * with them after they sell the NFT. Only with TAMAMOGRAM_NFT_COLLECTION set: without it the game
   * cannot see the NFT, and the payment is delivered like any other so the buyer still gets the item.
   */
  function heldAsNft(paid) {
    if (!nfts || !paid?.nft || typeof paid.nft !== 'object') return false;
    const collection = rawAddress(paid.nft.collection);
    return !collection || collection === nfts.collection;
  }

  /**
   * Takes back lasting items a player held as NFTs that the wallet no longer holds (sold, listed for
   * sale, sent on). Each wallet is read at most once a minute (NFT_RECHECK_MS). Before an item goes,
   * the NFT itself is looked up, so an indexer that answers a wallet's list incompletely does not take
   * anything: the NFT must be shown with another owner, or be unknown. When the chain cannot be read,
   * everything stays as it is.
   */
  async function recheckNfts(ids) {
    for (const id of ids) {
      let holdings;
      try {
        holdings = await ledger.nftHoldings(id);
      } catch (error) {
        log.warn(`Could not read ${id}'s NFT-held items: ${error.message}`);
        continue;
      }
      for (const wallet of new Set(holdings.map((h) => h.wallet))) {
        try {
          const still = new Set((await nfts.held(wallet, { maxAgeMs: NFT_RECHECK_MS })).map((n) => n.address));
          for (const h of holdings.filter((x) => x.wallet === wallet && !still.has(x.nft))) await releaseIfGone(id, h);
        } catch (error) {
          log.warn(`Could not re-check the NFTs of ${wallet} (${id}): ${error.message}; keeping what they hold`);
        }
      }
    }
  }

  async function releaseIfGone(playerId, holding) {
    const owner = await nfts.ownerOf(holding.nft);
    if (owner === holding.wallet) return;
    if (await ledger.releaseNft({ nft: holding.nft, playerId })) {
      log.info(`NFT ${holding.nft} (${holding.item}) left ${holding.wallet}${owner ? ` for ${owner}` : ''}: ${playerId} no longer has it through the NFT`);
    }
  }

  /**
   * The items `wallet` (proved by this player just now) holds as NFTs of the game's collection, read
   * fresh. A lasting item becomes this player's while the wallet holds it, taken over from anyone who
   * had it through the same NFT before. Contents (materials) are handed out once per NFT, ever: the
   * first player to restore it gets them, and an NFT sold on arrives empty, so reselling cannot mint
   * materials. NFTs this player held through this wallet that it no longer holds are taken back.
   */
  async function restoreNfts(playerId, wallet) {
    const out = { found: 0, restored: [], claimedBefore: [] };
    const walletRaw = rawAddress(wallet);
    if (!walletRaw) {
      log.warn(`Tamamo proved ${wallet}, which is not a TON address this server can read NFTs for`);
      return { ...out, unavailable: true };
    }
    // the same lock as deliverMint: a purchase being linked to an NFT in this wallet finishes first
    const release = await buyLock(`mint|${walletRaw}`);
    try {
      return await readHeldNfts(playerId, walletRaw, wallet, out);
    } finally {
      release();
    }
  }

  async function readHeldNfts(playerId, walletRaw, wallet, out) {
    const held = await nfts.held(walletRaw);
    for (const nft of held) {
      if (!nft.item) continue;
      out.found++;
      const paymentId = `nft:${nft.address}`;
      if (isLasting(nft.item)) {
        const outcome = await ledger.holdNft({ nft: nft.address, playerId, item: nft.item, wallet: walletRaw });
        if (outcome === 'kept') continue;
        log.info(`NFT ${nft.address} (${nft.item}) in ${wallet}: ${playerId} has it while the wallet holds it${outcome === 'moved' ? ' (taken over from its previous holder)' : ''}`);
        out.restored.push({ paymentId, item: nft.item, nft: nft.friendly ?? nft.address });
      } else {
        const outcome = await ledger.claimNft({ nft: nft.address, playerId, item: nft.item });
        if (outcome === 'granted') {
          log.info(`NFT ${nft.address} (${nft.item}) in ${wallet}: its contents went to ${playerId}, once for this NFT`);
          out.restored.push({ paymentId, item: nft.item, nft: nft.friendly ?? nft.address });
        } else if (!(await ledger.grantsFor(playerId)).some((g) => g.paymentId === paymentId)) {
          out.claimedBefore.push({ item: nft.item, nft: nft.friendly ?? nft.address });
        }
      }
    }
    const still = new Set(held.map((n) => n.address));
    for (const h of (await ledger.nftHoldings(playerId)).filter((x) => x.wallet === walletRaw && !still.has(x.nft))) {
      await releaseIfGone(playerId, h).catch((error) => log.warn(`Could not look up NFT ${h.nft}: ${error.message}`));
    }
    return out;
  }

  /**
   * The player and every browser id that signed in as them (src/auth.js), whose purchases are
   * theirs too. Purchases stay recorded under the id that paid - Tamamo's entitlements say so, and
   * rewriting them would break the backstop - and are merged when read.
   */
  async function playerIds(playerId) {
    if (!botStore || !playerId.startsWith('tg_')) return [playerId];
    try {
      return [playerId, ...await botStore.aliasesOf(playerId)];
    } catch (error) {
      log.warn(`Could not read linked ids for ${playerId}: ${error.message}`);
      return [playerId];
    }
  }

  /** Bought, or held right now as an NFT of the game's collection. */
  async function ownsAny(playerId, item) {
    for (const id of await playerIds(playerId)) {
      if (await ledger.owns(id, item)) return true;
      if (nfts && (await ledger.nftHoldings(id)).some((h) => h.item === item)) return true;
    }
    return false;
  }

  /**
   * A one-of-a-kind item paid for twice: two payments, each with the player's approval, both
   * confirmed. Every payment is recorded (the money was paid), but only one can be delivered, so the
   * other is owed back. Tamamo never holds the money; whoever owns the game wallet refunds it.
   */
  async function warnIfPaidTwice(playerId, item) {
    if (!CATALOG[item]?.once) return;
    const paid = (await ledger.grantsFor(playerId)).filter((g) => g.item === item);
    if (paid.length > 1) {
      log.error(`REFUND NEEDED: ${playerId} paid ${paid.length} times for ${item}, which they can own once: `
        + `${paid.map((g) => g.paymentId).join(', ')}. Keep the first, refund the rest from the game wallet.`);
    }
  }

  /**
   * "Restore from Tamamogram": after Tamamo has checked that this player controls `wallet`, deliver
   * what it paid for. A purchase made on the game's Tamamogram page goes to this player. One made in
   * the game (source "api") already belongs to the player who bought it, so it is delivered to them,
   * not to whoever holds the wallet now. Either way the ledger keys on the payment id: a payment
   * recorded for anyone, by the webhook, the entitlement backstop or an earlier restore, is never
   * delivered again.
   */
  async function restoreWallet(playerId, wallet, walletRaw) {
    const restored = [];
    let found = 0;
    for (const entitlement of await walletProofs.entitlements(wallet)) {
      if (entitlement.revokedAt || !isItem(entitlement.externalProductId)) continue;
      if (heldAsNft(entitlement)) continue; // the NFT is the item: counted below, where it is read
      found++;
      const owner = entitlement.source !== 'tamamogram' && entitlement.playerId ? entitlement.playerId : playerId;
      if (!await ledger.restore(entitlement, owner)) continue;
      log.info(`Restored ${entitlement.paymentId} (${entitlement.externalProductId}) from wallet ${wallet} to ${owner}`
        + (owner === playerId ? '' : ` (bought in the game by them; ${playerId} restored it)`));
      if (owner === playerId) restored.push({ paymentId: entitlement.paymentId, item: entitlement.externalProductId });
      await warnIfPaidTwice(owner, entitlement.externalProductId);
    }
    if (!nfts) return { found, restored, claimedBefore: [], nftUnavailable: false };
    // Entitlements first: a chain that cannot be read does not hold up what was paid for.
    try {
      const fromNfts = await restoreNfts(playerId, walletRaw ?? wallet);
      return {
        found: found + fromNfts.found, restored: [...restored, ...fromNfts.restored],
        claimedBefore: fromNfts.claimedBefore, nftUnavailable: Boolean(fromNfts.unavailable),
      };
    } catch (error) {
      log.warn(`Could not read the NFTs ${wallet} holds: ${error.code ?? ''} ${error.message}`);
      return { found, restored, claimedBefore: [], nftUnavailable: true };
    }
  }

  /**
   * Waits for any buy already running for this key, then holds it; call the result to let the next
   * one in. In-process: enough for one shop instance, which is how it is deployed.
   */
  const buyLocks = new Map();
  async function buyLock(key) {
    const before = buyLocks.get(key) ?? Promise.resolve();
    let release;
    const mine = new Promise((resolve) => { release = resolve; });
    const chained = before.then(() => mine);
    buyLocks.set(key, chained);
    await before;
    return () => {
      release();
      if (buyLocks.get(key) === chained) buyLocks.delete(key);
    };
  }

  /**
   * A payment Tamamo mints as an NFT (`nft` on the payment) has no transfer to sign until the wallet
   * that pays, and will own the NFT, is fixed on it: the mint voucher is signed for that wallet, and
   * the collection mints only for a message from it. Fixes `wallet` as the buyer (asking again with
   * the same wallet is harmless; Tamamo refuses another one), after which the payment carries its
   * transactionRequest like any GRAM payment and the client pays it as usual. Null when that is done
   * or there is nothing to do; otherwise the answer to send, with the payment cancelled so nothing
   * is left open that no wallet could pay.
   */
  async function mintTo(payment, wallet) {
    if (!payment.nft) return null;
    // already fixed for this wallet (a retry): its request may be in that wallet now, so leave it be
    if (payment.nft.buyer && rawAddress(payment.nft.buyer) === rawAddress(wallet)) return null;
    let refusal;
    if (!wallet) {
      refusal = { status: 409, body: { error: 'WALLET_REQUIRED', message: 'This item is minted as an NFT to the wallet that pays: connect a wallet first' } };
    } else {
      try {
        await tamamo.payments.transaction(payment.id, wallet);
        return null;
      } catch (error) {
        const code = error instanceof TamamoError ? error.code : 'INTERNAL_ERROR';
        log.warn(`Could not fix ${wallet} as the buyer of ${payment.id}: ${code} ${error.message}`);
        // NFT_DISABLED: this Tamamo has turned minting off since the payment was created
        refusal = { status: code === 'NFT_DISABLED' ? 409 : 502, body: { error: code, message: error.message } };
      }
    }
    await tamamo.payments.cancel(payment.id).catch((error) => log.warn(`Could not cancel ${payment.id}: ${error.message}`));
    return refusal;
  }

  // ---- rewards ---------------------------------------------------------------------------------

  /** Where a player's check-ins stand: today's done or not, the streak, and what the next one pays. */
  function streakState(last, now = Date.now()) {
    const today = utcDay(now);
    const yesterday = utcDay(now - 86_400_000);
    const checkedInToday = last?.day === today;
    const alive = checkedInToday || last?.day === yesterday;
    const streak = alive ? last.streak : 0;
    // the streak day the next check-in counts as: tomorrow's if today is done, else today's
    return { today, checkedInToday, streak, nextStreak: streak + 1 };
  }

  async function rewardStatus(playerId) {
    const [summary, last] = await Promise.all([rewards.player(playerId), ledger.lastCheckin(playerId)]);
    const state = streakState(last);
    return {
      enabled: true,
      eligible: true,
      token: summary.token,
      balance: summary.balance,
      earnedToday: summary.earnedToday,
      dailyCap: summary.dailyCap,
      minWithdrawal: summary.minWithdrawal,
      withdrawalDelaySeconds: summary.withdrawalDelaySeconds,
      withdrawals: summary.withdrawals.filter((w) => w.status === 'requested' || w.status === 'sent').slice(0, 5),
      streak: state.streak,
      checkedInToday: state.checkedInToday,
      nextReward: dailyAmount(config.rewardSchedule, state.nextStreak),
      schedule: config.rewardSchedule,
      // the top-up amounts on offer, when both this server and Tamamo allow them
      topups: config.topupAmounts && summary.topups ? config.topupAmounts : [],
    };
  }

  /**
   * The daily check-in. One per UTC day: the Tamamo credit's reference is the player and the day,
   * so a double tap, a retry or two tabs credit once, and the day is recorded after Tamamo agreed -
   * a refused credit (pool empty, cap reached) leaves the check-in open to try again.
   */
  async function checkin(res, playerId) {
    const state = streakState(await ledger.lastCheckin(playerId));
    if (state.checkedInToday) {
      return send(res, 409, { error: 'ALREADY_CHECKED_IN', message: 'You already checked in today. Come back tomorrow!' });
    }
    const streak = state.nextStreak;
    const summary = await rewards.player(playerId);
    const amount = toUnits(dailyAmount(config.rewardSchedule, streak), summary.token.decimals);
    if (!amount) throw Object.assign(new Error('REWARD_DAILY has more decimal places than the token'), { code: 'CONFIGURATION_ERROR' });
    const change = await rewards.credit({ playerId, amount, reference: `checkin:${playerId}:${state.today}`, reason: `check-in day ${streak}` });
    await ledger.recordCheckin({ playerId, day: state.today, streak, amount })
      .catch((error) => log.warn(`Credited ${playerId}'s check-in but could not record the day: ${error.message}`));
    log.info(`Rewards: ${playerId} checked in, day ${streak} of a streak, +${change.entry.amount.display} ${summary.token.symbol}`);
    return send(res, 200, { streak, credited: change.entry.amount, balance: change.balance, token: summary.token });
  }

  /**
   * Pays for a shop item with earned tokens, then delivers it like a purchase. A one-of-a-kind item
   * uses one reference per player and item, so however the request is retried it is paid once; a
   * repeatable one uses the client's attempt key. If delivery fails after Tamamo took the tokens,
   * the same request again finds the spend already made (replayed) and delivers.
   */
  async function spendReward(res, playerId, productId, attempt) {
    if (!isItem(productId)) return send(res, 400, { error: 'INVALID_PRODUCT', message: 'Unknown item' });
    const once = CATALOG[productId].once;
    if (once && await ownsAny(playerId, productId)) return send(res, 409, { error: 'ALREADY_OWNED', message: 'You already own this item' });
    const reference = once ? `spend:${playerId}:${productId}` : `spend:${playerId}:${productId}:${attempt}`;
    const change = await rewards.spend({ playerId, productId, reference, reason: 'shop' });
    const outcome = await ledger.grantReward({ playerId, item: productId, reference, amount: change.entry.amount.units.replace(/^-/, '') });
    log.info(`Rewards: ${playerId} paid ${change.entry.amount.display.replace(/^-/, '')} earned tokens for ${productId} -> ${outcome}`);
    return send(res, 200, { balance: change.balance, items: await inventory(playerId) });
  }

  /**
   * Adding tokens from the player's own wallet: only the amounts this server offers, so a modified
   * client cannot ask for dust. Tamamo builds the transfer into the pool and credits what arrives.
   */
  async function topup(res, playerId, body, attempt) {
    const amount = String(body.amount ?? '');
    if (!config.topupAmounts?.includes(amount)) {
      return send(res, 400, { error: 'INVALID_REQUEST', message: `amount is one of ${config.topupAmounts?.join(', ') ?? 'nothing (top-ups are off)'}` });
    }
    const summary = await rewards.player(playerId);
    const units = toUnits(amount, summary.token.decimals);
    if (!units) throw Object.assign(new Error('REWARD_TOPUPS has more decimal places than the token'), { code: 'CONFIGURATION_ERROR' });
    const result = await rewards.topup({ playerId, wallet: String(body.wallet ?? ''), amount: units, reference: `topup:${playerId}:${attempt}` });
    log.info(`Rewards: ${playerId} asked to top up ${amount} ${summary.token.symbol} (${result.topup.id})`);
    return send(res, 200, { id: result.topup.id, status: result.topup.status, amount: result.topup.amount, transactionRequest: result.transactionRequest });
  }

  /** A top-up's status, for its own player only. */
  async function topupStatus(res, playerId, id) {
    const t = await rewards.topupStatus(id);
    if (t.playerId !== playerId) return send(res, 404, { error: 'TOPUP_NOT_FOUND', message: 'No such top-up' });
    const balance = t.status === 'credited' ? (await rewards.player(playerId)).balance : null;
    return send(res, 200, { id: t.id, status: t.status, credited: t.credited, balance });
  }

  /** Tamamo's refusals, passed on with a status the game can act on. */
  function rewardError(res, error) {
    const code = error.code ?? 'INTERNAL_ERROR';
    const client = ['REWARD_CAP_REACHED', 'REWARD_POOL_EMPTY', 'REWARD_BALANCE_TOO_LOW', 'WITHDRAWAL_TOO_SMALL',
      'CURRENCY_UNAVAILABLE', 'INVALID_REQUEST', 'INVALID_PRODUCT', 'IDEMPOTENCY_KEY_REUSED', 'INSUFFICIENT_BALANCE',
      'TOPUP_NOT_FOUND', 'PRICE_UNAVAILABLE'];
    if (!client.includes(code)) log.warn(`Rewards call failed: ${code} ${error.message}`);
    // PRICE_UNAVAILABLE: an item priced as a discount off GRAM, with no pool price to convert it at
    // right now. Nothing was spent and a retry may work: 503.
    const status = client.includes(code) ? (code === 'INVALID_REQUEST' || code === 'INVALID_PRODUCT' ? 400 : code === 'TOPUP_NOT_FOUND' ? 404
      : code === 'PRICE_UNAVAILABLE' ? 503 : 409)
      : code === 'REWARD_POOL_NOT_FOUND' || code === 'REWARDS_DISABLED' || code === 'REWARD_TOPUPS_DISABLED' ? 503 : 502;
    return send(res, status, { error: code, message: error.message });
  }

  /** At most 10 sign-in links per browser per 10 minutes: each writes a row and invites a bot message. */
  const logins = new Map();
  function loginAllowed(webPlayer) {
    const now = Date.now();
    const recent = (logins.get(webPlayer) ?? []).filter((t) => now - t < 10 * 60_000);
    if (recent.length >= 10) return false;
    recent.push(now);
    logins.set(webPlayer, recent);
    if (logins.size > 10_000) logins.delete(logins.keys().next().value);
    return true;
  }

  /** At most 20 failure reports per player per 10 minutes, so a looping client cannot flood the log. */
  const reports = new Map();
  function reportAllowed(playerId) {
    const now = Date.now();
    const recent = (reports.get(playerId) ?? []).filter((t) => now - t < 10 * 60_000);
    if (recent.length >= 20) return false;
    recent.push(now);
    reports.set(playerId, recent);
    if (reports.size > 10_000) reports.delete(reports.keys().next().value); // forget the oldest player
    return true;
  }

  /**
   * At most 20 restore calls per player per 10 minutes (a restore is two: challenge, then restore).
   * Each one is a Tamamo call, and a verify reads the chain.
   */
  const restores = new Map();
  function restoreAllowed(playerId) {
    const now = Date.now();
    const recent = (restores.get(playerId) ?? []).filter((t) => now - t < 10 * 60_000);
    if (recent.length >= 20) return false;
    recent.push(now);
    restores.set(playerId, recent);
    if (restores.size > 10_000) restores.delete(restores.keys().next().value);
    return true;
  }

  /** At most 20 badge reports per player per 10 minutes: each can be a Tamamo call per new species. */
  const badgeReports = new Map();
  function badgeReportAllowed(playerId) {
    const now = Date.now();
    const recent = (badgeReports.get(playerId) ?? []).filter((t) => now - t < 10 * 60_000);
    if (recent.length >= 20) return false;
    recent.push(now);
    badgeReports.set(playerId, recent);
    if (badgeReports.size > 10_000) badgeReports.delete(badgeReports.keys().next().value);
    return true;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    try {
      // ---- Tamamo webhook: raw body, verify, record once ------------------------------------
      if (req.method === 'POST' && url.pathname === '/api/tamamo/webhook') {
        const raw = await readBody(req); // the RAW body: re-serialised JSON would not match the signature
        let event;
        try {
          event = constructWebhookEvent(raw, req.headers['tamamo-signature'], config.webhookSecret);
        } catch (error) {
          log.warn(`Rejected webhook: ${error.message}`);
          return send(res, 400, { error: 'invalid signature' });
        }
        // If the ledger throws (database down), the 500 below makes Tamamo retry the delivery later.
        const outcome = await ledger.applyEvent(event, { heldAsNft: heldAsNft(event) });
        // duplicate_payment: this payment is already recorded (usually from Tamamo's entitlements, a
        // moment before its webhook). One payment, one charge - not a second purchase.
        log.info(`Webhook ${event.id} ${event.event} ${event.paymentId ?? ''} -> ${outcome}`
          + (outcome === 'duplicate_payment' ? ' (already delivered; not a second charge)' : '')
          + (outcome === 'held_as_nft' ? ' (minted an NFT: the player has the item while a wallet they prove holds it)' : ''));
        if (outcome === 'granted') await warnIfPaidTwice(event.playerId, event.externalProductId);
        // In the background: the NFT may take a few seconds to show in the wallet, and the webhook
        // must answer well within Tamamo's timeout. The inventory call looks again if this misses.
        if (outcome === 'held_as_nft') {
          deliverMint(event).catch((error) => log.warn(`Could not look for the NFT ${event.paymentId} minted: ${error.code ?? ''} ${error.message}`));
        }
        if (outcome === 'unknown_product' || outcome === 'no_player') {
          // Paid, but not deliverable by this build. Still answer 200 (a retry cannot fix it), and
          // shout: someone created a product the game does not know, or a payment without a player.
          log.error(`Payment ${event.paymentId} for "${event.externalProductId}" was confirmed but not delivered (${outcome})`);
        }
        return send(res, 200, { received: true, outcome });
      }

      // ---- Telegram bot: updates from Telegram ------------------------------------------------
      if (req.method === 'POST' && url.pathname === '/api/telegram/webhook') {
        if (!bot) return send(res, 404, { error: 'NOT_FOUND' });
        if (!sameSecret(req.headers['x-telegram-bot-api-secret-token'], config.telegramWebhookSecret)) {
          log.warn('Rejected a Telegram update without the right secret token');
          return send(res, 401, { error: 'invalid secret' });
        }
        let update;
        try {
          update = JSON.parse(await readBody(req));
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST' });
        }
        // 200 once it is genuine, even if handling failed: Telegram would redeliver it forever.
        try {
          await bot.handleUpdate(update);
        } catch (error) {
          log.error(`Telegram update ${update?.update_id} failed: ${error.message}`);
        }
        return send(res, 200, { ok: true });
      }

      // ---- Achievements: the game says what this Telegram player has earned --------------------
      if (req.method === 'POST' && url.pathname === '/api/achievements') {
        if (!botStore) return send(res, 503, { error: 'BOT_NOT_CONFIGURED', message: 'TELEGRAM_BOT_TOKEN is not set on the server' });
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        // Telegram players only: the bot can only ever message a Telegram account.
        const user = telegramUser(String(req.headers['x-telegram-init-data'] ?? ''), config.botToken);
        if (!user) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        let body;
        try {
          body = JSON.parse((await readBody(req)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        // Only ids the bot has words for; the rules live in the game (Phase 1 trusts the client's save).
        const earned = Array.isArray(body.earned) ? body.earned.filter(isAchievement).slice(0, 100) : [];
        // initData says whether they allowed messages when the game opened; `writeAccess` is the game
        // saying they have just granted it (requestWriteAccess). Either way it only reaches their own chat.
        await botStore.upsertUser({
          id: user.id, firstName: user.firstName, languageCode: user.languageCode,
          canWrite: user.allowsWriteToPm || body.writeAccess === true || undefined,
        });
        const fresh = await botStore.recordAchievements(`tg_${user.id}`, earned);
        let notified = false;
        if (fresh.length && bot) {
          try {
            notified = await bot.notifyAchievements(user.id, fresh);
          } catch (error) {
            log.warn(`Could not message ${user.id} about ${fresh.join(', ')}: ${error.message}`);
          }
        }
        return send(res, 200, { recorded: fresh, notified });
      }

      // ---- Catch badges: the game's journal, for the Tamamogram badge of each species -----------
      if (req.method === 'POST' && url.pathname === '/api/badges/catches') {
        if (!catchBadges) return send(res, 404, { error: 'CATCH_BADGES_OFF', message: 'Catch badges are not switched on' });
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        const playerId = player(req, res);
        if (playerId === null) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        // A badge goes on a Telegram account (Tamamo shows it on that person's profile), and an
        // anonymous browser id is not one: web players earn them once they sign in with Telegram.
        if (!playerId.startsWith('tg_')) return send(res, 403, { error: 'SIGN_IN_REQUIRED', message: 'Sign in with Telegram to earn badges' });
        if (!badgeReportAllowed(playerId)) return send(res, 429, { error: 'RATE_LIMITED', message: 'Too many badge reports, try again later' });
        let body;
        try {
          body = JSON.parse((await readBody(req, 8192)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        const caught = Array.isArray(body.caught) ? body.caught.slice(0, 200) : [];
        const result = await catchBadges.report(playerId.slice(3), caught);
        return send(res, 200, { awarded: result.awarded, pending: result.pending, retry: Boolean(result.stopped) });
      }

      if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true });

      if (req.method === 'GET' && url.pathname === '/api/shop/config') {
        // Only values that are safe in a browser. Never the secret key or the webhook secret.
        return send(res, 200, {
          // all three keys, or a purchase could be paid and then wait on the entitlement backstop
          enabled: Boolean(tamamo && config.publishableKey && config.webhookSecret),
          publishableKey: config.publishableKey,
          projectId: config.projectId,
          apiBaseUrl: config.apiBaseUrl,
          manifestUrl: `${config.publicUrl}/api/shop/tonconnect-manifest.json`,
          // whether this server sells to Telegram players; without it the Mini App keeps the shop closed
          telegram: config.telegramPurchases && Boolean(config.botToken),
          items: Object.keys(CATALOG),
          // whether to offer the token price at all; which token and what it costs come from Tamamo
          token: config.tokenPayments ? { url: config.tokenUrl } : null,
          // sign-in with Telegram for browser players: needs the bot running to receive the /start
          telegramLogin: Boolean(bot),
          // items minted as NFTs are had while the wallet holds them (TAMAMOGRAM_NFT_COLLECTION);
          // without it they are delivered like any purchase
          nfts: Boolean(nfts),
        });
      }

      // ---- Rewards: earn $TONFISH ------------------------------------------------------------
      if (url.pathname.startsWith('/api/rewards')) {
        if (!rewards) return send(res, 200, { enabled: false });
        const playerId = player(req, res);
        if (!playerId) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        // Only Telegram players earn: an anonymous browser id costs nothing to make, so anyone could
        // farm check-ins with a thousand of them. A Telegram account is the one identity we can check.
        const eligible = playerId.startsWith('tg_');
        if (req.method === 'GET' && url.pathname === '/api/rewards') {
          if (!eligible) return send(res, 200, { enabled: true, eligible: false, signIn: Boolean(bot) });
          return send(res, 200, await rewardStatus(playerId));
        }
        if (req.method === 'GET' && url.pathname === '/api/rewards/topup') {
          if (!eligible) return send(res, 403, { error: 'SIGN_IN_REQUIRED', message: 'Sign in with Telegram to earn rewards' });
          try {
            return await topupStatus(res, playerId, String(url.searchParams.get('id') ?? ''));
          } catch (error) {
            return rewardError(res, error);
          }
        }
        if (req.method !== 'POST') return send(res, 404, { error: 'NOT_FOUND' });
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        if (!eligible) return send(res, 403, { error: 'SIGN_IN_REQUIRED', message: 'Sign in with Telegram to earn rewards' });
        let body;
        try {
          body = JSON.parse((await readBody(req, 4096)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        const attempt = String(req.headers['idempotency-key'] ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)
          || randomBytes(12).toString('hex');
        try {
          if (url.pathname === '/api/rewards/checkin') return await checkin(res, playerId);
          if (url.pathname === '/api/rewards/spend') return await spendReward(res, playerId, body.productId, attempt);
          if (url.pathname === '/api/rewards/topup') return await topup(res, playerId, body, attempt);
          if (url.pathname === '/api/rewards/withdraw') {
            const result = await rewards.withdraw({ playerId, address: String(body.address ?? ''), reference: `withdraw:${playerId}:${attempt}` });
            log.info(`Rewards: ${playerId} asked to withdraw ${result.withdrawal.amount.display} (${result.withdrawal.id})`);
            return send(res, 200, { withdrawal: result.withdrawal, balance: result.balance });
          }
        } catch (error) {
          return rewardError(res, error);
        }
        return send(res, 404, { error: 'NOT_FOUND' });
      }

      // ---- Sign in with Telegram, for players outside the Mini App -------------------------------
      if (req.method === 'POST' && url.pathname === '/api/auth/telegram/start') {
        if (!bot) return send(res, 404, { error: 'NOT_FOUND' });
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        const webPlayer = player(req, res);
        if (!webPlayer || webPlayer.startsWith('tg_')) {
          return send(res, 409, { error: 'ALREADY_SIGNED_IN', message: 'You are already signed in with Telegram' });
        }
        if (!loginAllowed(webPlayer)) return send(res, 429, { error: 'RATE_LIMITED', message: 'Too many sign-in attempts. Wait a few minutes.' });
        const login = newLogin();
        await botStore.createLogin({ nonceHash: login.nonceHash, code: login.code, webPlayer, expiresAt: login.expiresAt });
        return send(res, 200, {
          nonce: login.nonce,
          code: login.code,
          url: `https://t.me/${config.botUsername}?start=login_${login.nonce}`,
          expiresAt: login.expiresAt,
          playerId: webPlayer,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/auth/telegram/poll') {
        if (!bot) return send(res, 404, { error: 'NOT_FOUND' });
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        let body;
        try {
          body = JSON.parse((await readBody(req, 1024)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        if (!NONCE.test(String(body.nonce ?? ''))) return send(res, 400, { error: 'INVALID_REQUEST', message: 'nonce is required' });
        const webPlayer = player(req, res);
        const nonceHash = hashNonce(body.nonce);
        const login = await botStore.getLogin(nonceHash);
        // Only the browser that started the sign-in may collect it.
        if (!login || login.webPlayer !== webPlayer || login.claimedAt || Date.parse(login.expiresAt) < Date.now()) {
          return send(res, 200, { status: 'expired' });
        }
        if (login.telegramId === null) return send(res, 200, { status: 'pending' });
        const telegramId = await botStore.claimLogin(nonceHash, webPlayer);
        if (telegramId === null) return send(res, 200, { status: 'expired' });
        const playerId = `tg_${telegramId}`;
        await botStore.linkPlayer(webPlayer, playerId);
        const user = await botStore.getUser(telegramId).catch(() => null);
        log.info(`Web sign-in: ${webPlayer} is now ${playerId}`);
        return send(res, 200, {
          status: 'signed_in',
          session: signSession(telegramId, config.botToken),
          playerId,
          firstName: user?.firstName ?? '',
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/shop/tonconnect-manifest.json') {
        return send(res, 200, { url: config.publicUrl, name: 'Notable Fishing Terrains', iconUrl: config.iconUrl });
      }

      if (req.method === 'GET' && url.pathname === '/api/shop/inventory') {
        const playerId = player(req, res);
        if (!playerId) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        return send(res, 200, { playerId, items: await inventory(playerId) });
      }

      // ---- Create a payment for this player --------------------------------------------------
      if (req.method === 'POST' && url.pathname === '/api/shop/buy') {
        if (!tamamo) return send(res, 503, { error: 'SHOP_NOT_CONFIGURED', message: 'TAMAMO_SECRET_KEY is not set on the server' });
        // JSON only: a cross-site form cannot send it without a CORS preflight this server never answers.
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        const playerId = player(req, res);
        if (!playerId) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        // Inventory stays open to Telegram players either way, so turning sales off never strands a purchase.
        // The rule is about selling inside the Mini App (Telegram's terms), so it follows initData: a
        // player signed in with Telegram in a browser is a tg_ id buying on the web.
        if (req.headers['x-telegram-init-data'] && !config.telegramPurchases) {
          return send(res, 403, { error: 'TELEGRAM_PURCHASES_DISABLED', message: 'GRAM purchases are not enabled inside Telegram' });
        }
        let body;
        try {
          body = JSON.parse((await readBody(req)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        const productId = body.productId;
        if (!isItem(productId)) return send(res, 400, { error: 'INVALID_PRODUCT', message: 'Unknown item' });
        // supply packs are paid from the earned balance only (POST /api/rewards/spend), never from a wallet
        if (CATALOG[productId].earnedOnly) {
          return send(res, 409, { error: 'EARNED_ONLY', message: 'This pack is bought with earned tokens only' });
        }
        const currency = body.currency ?? 'GRAM';
        if (currency !== 'GRAM' && currency !== 'JETTON') {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'currency is GRAM or JETTON' });
        }
        if (currency === 'JETTON' && !config.tokenPayments) {
          return send(res, 409, { error: 'CURRENCY_UNAVAILABLE', message: 'This shop does not take its token yet' });
        }
        // The connected wallet, for a product Tamamo mints as an NFT: the mint is signed for the wallet
        // that pays and will own it, so Tamamo builds that payment's transfer only once it knows it.
        // Not part of the payment Tamamo creates, so a retry with another wallet keeps the same key.
        const wallet = body.wallet === undefined || body.wallet === null || body.wallet === '' ? null : String(body.wallet);
        if (wallet !== null && !rawAddress(wallet)) {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'wallet is not a TON address' });
        }
        // A GRAM payment is created exactly as before the token existed, so its idempotency key still
        // matches the same request (Tamamo refuses a key replayed with a different body).
        const request = currency === 'JETTON' ? { productId, playerId, currency } : { productId, playerId };
        if (CATALOG[productId].once && await ownsAny(playerId, productId)) {
          return send(res, 409, { error: 'ALREADY_OWNED', message: 'You already own this item' });
        }
        // One at a time per player and item: two taps (or two tabs) at once would otherwise both find
        // no open payment and create two - two wallet requests for one purchase.
        const release = await buyLock(`${playerId}|${productId}`);
        try {
          // A retry of a purchase still waiting for the wallet pays that same payment. The player
          // tapping "buy" again because the wallet seemed silent is common on phones and in the Mini
          // App (the page often reloads on the way back from the wallet app), and every new payment
          // is one more request the wallet may still hold: approving two would charge twice.
          const latest = await ledger.latestPayment(playerId, productId);
          if (latest && Date.parse(latest.expiresAt) + PAYMENT_GRACE_MS > Date.now()) {
            // re-read, which also checks the chain; one Tamamo no longer has (keys switched between
            // test and live) is simply not reused
            const current = await tamamo.payments.retrieve(latest.paymentId).catch((error) => {
              if (error instanceof TamamoError && error.code === 'PAYMENT_NOT_FOUND') return { status: 'gone' };
              throw error;
            });
            const sameCurrency = (current.currency ?? 'GRAM') === currency;
            // a minting payment whose mint is already signed for one wallet can be paid from that one only
            const buyer = current.nft?.buyer ? rawAddress(current.nft.buyer) : null;
            const sameBuyer = !buyer || buyer === rawAddress(wallet);
            if (current.status === 'awaiting_wallet' && sameCurrency && sameBuyer && Date.parse(current.expiresAt) - Date.now() > REUSE_MIN_LEFT_MS) {
              // same key, same request: Tamamo returns the same payment with its client secret
              const same = await tamamo.payments.create(request, { idempotencyKey: latest.idempotencyKey });
              const refused = await mintTo(same, wallet);
              if (refused) return send(res, refused.status, refused.body);
              log.info(`Buy ${productId} for ${playerId}: reusing ${same.id}, still waiting for the wallet`);
              return send(res, 200, { id: same.id, clientSecret: same.clientSecret, ...(same.nft ? { mintsNft: true } : {}) });
            }
            if (current.status === 'awaiting_wallet' && (!sameCurrency || !sameBuyer)) {
              // The player switched between GRAM and the token, or to another wallet for an item minted
              // to the one that pays. Two open payments for one item would let a wallet still holding
              // the first request charge them twice, so the old one is cancelled first; if it cannot be
              // (it was just signed), it is in progress, not replaced.
              const cancelled = await tamamo.payments.cancel(latest.paymentId).then(() => true, () => false);
              if (!cancelled) {
                return send(res, 409, { error: 'PAYMENT_IN_PROGRESS', message: 'Your last payment for this item is being confirmed' });
              }
              log.info(`Buy ${productId} for ${playerId}: cancelled ${latest.paymentId} to pay `
                + (sameCurrency ? 'from another wallet' : `in ${currency}`) + ' instead');
            }
            if (current.status === 'submitted' || current.status === 'confirming') {
              // signed and on its way: asking the wallet again could only charge them twice
              log.info(`Buy ${productId} for ${playerId}: ${latest.paymentId} is ${current.status}, not asking again`);
              return send(res, 409, { error: 'PAYMENT_IN_PROGRESS', message: 'Your last payment for this item is being confirmed' });
            }
            if (current.status === 'confirmed' && CATALOG[productId].once) {
              return send(res, 409, { error: 'ALREADY_OWNED', message: 'You already own this item' });
            }
            // confirmed (a repeatable item), cancelled, expired or failed - or about to expire, too
            // late to approve: a new purchase
          }
          // The client sends a fresh id per purchase attempt; scoping it to the player means a retried
          // request returns the same payment instead of creating a second one.
          const attempt = String(req.headers['idempotency-key'] ?? '').slice(0, 64) || randomBytes(12).toString('hex');
          const idempotencyKey = `${playerId}:${attempt}`;
          const payment = await tamamo.payments.create(request, { idempotencyKey });
          await ledger.rememberPayment({ playerId, item: productId, paymentId: payment.id, idempotencyKey, expiresAt: payment.expiresAt })
            .catch((error) => log.warn(`Could not remember ${payment.id} for retries: ${error.message}`));
          const refused = await mintTo(payment, wallet);
          if (refused) return send(res, refused.status, refused.body);
          log.info(`Buy ${productId} for ${playerId}: created ${payment.id}${currency === 'GRAM' ? '' : ` in ${currency}`}`
            + (payment.nft ? `, minted as an NFT to ${wallet}` : ''));
          // The client gets exactly what it needs to pay this one payment, and nothing else. mintsNft:
          // the item arrives as an NFT in the wallet that pays (the client then pays from that one).
          return send(res, 200, { id: payment.id, clientSecret: payment.clientSecret, ...(payment.nft ? { mintsNft: true } : {}) });
        } catch (error) {
          const code = error instanceof TamamoError ? error.code : 'INTERNAL_ERROR';
          log.warn(`Could not create a payment for ${productId}: ${code} ${error.message}`);
          // PRICE_UNAVAILABLE: a USD-priced item with no fresh GRAM rate, or a token price set as a
          // discount off GRAM with no usable pool price. Nothing was created; the player can try
          // again (or pay with GRAM), so say so with a 503 rather than blaming Tamamo.
          // CURRENCY_UNAVAILABLE / JETTONS_DISABLED: Tamamo does not (yet) take the token for this item
          // or mode. The GRAM price still works, so the shop says so instead of failing.
          const status = code === 'PRICE_UNAVAILABLE' ? 503 : code === 'CURRENCY_UNAVAILABLE' || code === 'JETTONS_DISABLED' ? 409 : 502;
          return send(res, status, { error: code, message: error.message });
        } finally {
          release();
        }
      }

      // ---- Restore from Tamamogram: what a wallet the player proves bought on the game's page -------
      if (req.method === 'POST' && url.pathname.startsWith('/api/shop/tamamogram/')) {
        // the same conditions as buying: a configured shop, and inside Telegram only when it sells there
        if (!walletProofs) return send(res, 503, { error: 'SHOP_NOT_CONFIGURED', message: 'TAMAMO_SECRET_KEY is not set on the server' });
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        const playerId = player(req, res);
        if (!playerId) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        if (req.headers['x-telegram-init-data'] && !config.telegramPurchases) {
          return send(res, 403, { error: 'TELEGRAM_PURCHASES_DISABLED', message: 'GRAM purchases are not enabled inside Telegram' });
        }
        // A proof is only worth checking against the domains the game is served from. Without them
        // any site could ask a wallet for a proof and replay it here.
        if (!config.proofDomains) {
          log.warn('Restore from Tamamogram refused: set TAMAMOGRAM_PROOF_DOMAINS (or PUBLIC_URL) to the game\'s hostname');
          return send(res, 503, { error: 'RESTORE_NOT_CONFIGURED', message: 'Restoring from Tamamogram is not set up on this server' });
        }
        if (!restoreAllowed(playerId)) return send(res, 429, { error: 'RATE_LIMITED', message: 'Too many tries. Wait a few minutes.' });

        if (url.pathname === '/api/shop/tamamogram/challenge') {
          try {
            const challenge = await walletProofs.challenge();
            return send(res, 200, { payload: challenge.payload, expiresAt: challenge.expiresAt });
          } catch (error) {
            log.warn(`Could not get a wallet-proof challenge: ${error.code} ${error.message}`);
            return send(res, 502, { error: error.code ?? 'INTERNAL_ERROR', message: error.message });
          }
        }

        if (url.pathname === '/api/shop/tamamogram/restore') {
          let body;
          try {
            body = JSON.parse((await readBody(req, 4096)) || '{}');
          } catch {
            return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
          }
          const address = typeof body.address === 'string' ? body.address.trim().slice(0, 100) : '';
          if (!address || !isProof(body.proof)) {
            return send(res, 400, { error: 'INVALID_REQUEST', message: 'address and proof (TON Connect ton_proof) are required' });
          }
          let wallet;
          let walletRaw;
          try {
            // Tamamo checks the signature, the challenge (single use), the domain and the time, and
            // answers with the address it proved; only that address is ever looked up.
            const proved = await walletProofs.verify({ address, proof: body.proof, domains: config.proofDomains });
            wallet = proved.address;
            walletRaw = rawAddress(proved.addressRaw) ?? rawAddress(proved.address);
          } catch (error) {
            const code = error.code ?? 'INTERNAL_ERROR';
            if (code !== 'WALLET_PROOF_INVALID') log.warn(`Wallet proof could not be checked: ${code} ${error.message}`);
            const status = code === 'WALLET_PROOF_INVALID' ? 400 : code === 'CHAIN_UNAVAILABLE' ? 503 : 502;
            return send(res, status, { error: code, message: error.message });
          }
          if (!wallet) return send(res, 502, { error: 'INTERNAL_ERROR', message: 'Tamamo did not return the proven address' });
          let outcome;
          try {
            outcome = await restoreWallet(playerId, wallet, walletRaw);
          } catch (error) {
            log.warn(`Could not read what ${wallet} bought: ${error.code ?? ''} ${error.message}`);
            return send(res, 502, { error: error.code ?? 'INTERNAL_ERROR', message: 'Could not read what this wallet bought. Try again.' });
          }
          log.info(`Restore from Tamamogram: ${playerId} proved ${wallet}, ${outcome.found} purchase(s) found, ${outcome.restored.length} new`);
          // the same shape as /api/shop/inventory, plus what this restore added. claimedBefore: NFTs
          // whose contents an earlier holder already had; nftUnavailable: the chain could not be read.
          return send(res, 200, {
            playerId, restored: outcome.restored, found: outcome.found, items: await inventory(playerId),
            claimedBefore: outcome.claimedBefore, nftUnavailable: outcome.nftUnavailable,
          });
        }
        return send(res, 404, { error: 'NOT_FOUND' });
      }

      // ---- A purchase failed in the player's browser: put it in the log ----------------------------
      if (req.method === 'POST' && url.pathname === '/api/shop/report') {
        if (!String(req.headers['content-type']).startsWith('application/json')) {
          return send(res, 415, { error: 'INVALID_REQUEST', message: 'Send JSON' });
        }
        const playerId = player(req, res);
        if (!playerId) return send(res, 401, { error: 'AUTHENTICATION_REQUIRED', message: 'Telegram sign-in could not be verified' });
        if (!reportAllowed(playerId)) return send(res, 429, { error: 'RATE_LIMITED' });
        let body;
        try {
          body = JSON.parse((await readBody(req, 4096)) || '{}');
        } catch {
          return send(res, 400, { error: 'INVALID_REQUEST', message: 'Body is not JSON' });
        }
        // Anyone can post here, so every field is clipped to one plain line: nothing can forge log lines.
        const f = (key, max = 120) => String(body[key] ?? '-').replace(/[^\x20-\x7e]/g, ' ').slice(0, max);
        log.warn(`Purchase failed in the browser: ${playerId} ${f('item', 40)}${body.currency === 'JETTON' ? ' in JETTON' : ''} at ${f('stage', 40)} -> ${f('code', 40)}: ${f('message', 300)}`
          + ` | payment ${f('paymentId', 40)} | wallet ${f('wallet', 60)} | ton-connect ${f('walletEvent', 300)}`
          + ` | ${f('platform', 40)}${body.switched ? ' | after Switch wallet' : ''}`);
        return send(res, 204);
      }

      send(res, 404, { error: 'NOT_FOUND' });
    } catch (error) {
      log.error(error);
      send(res, 500, { error: 'INTERNAL_ERROR' });
    }
  });
  server.bot = bot; // src/index.js registers the webhook and runs the post-deploy broadcast
  return server;
}

/**
 * Reads the items players hold as NFTs of the game's collection, or null when
 * TAMAMOGRAM_NFT_COLLECTION is empty (or not an address: then it says so and stays off). Needs the
 * secret key too: an NFT is only ever looked up for a wallet Tamamo has proved.
 */
function createNftReader(config, tamamo, options, log) {
  if (!config.nftCollection) return null;
  if (!tamamo) {
    log.warn('TAMAMOGRAM_NFT_COLLECTION is set but TAMAMO_SECRET_KEY is not: NFT-held items stay off.');
    return null;
  }
  if (!rawAddress(config.nftCollection)) {
    log.warn(`TAMAMOGRAM_NFT_COLLECTION "${config.nftCollection}" is not a TON address: NFT-held items stay off.`);
    return null;
  }
  let metadataHost = '';
  try {
    metadataHost = new URL(config.apiBaseUrl).host;
  } catch {
    metadataHost = '';
  }
  return new NftReader({
    toncenter: new TonCenterClient({ baseUrl: config.toncenterUrl, apiKey: config.toncenterApiKey, fetch: options.fetch }),
    collection: config.nftCollection,
    products: () => tamamo.products.list({ includeArchived: true }),
    metadataHost,
    fetch: options.fetch,
    log,
  });
}

/** The catch badge awarder, or null (with a line in the log) when CATCH_BADGES is off or cannot work. */
function createCatchBadges(config, tamamo, ledger, log) {
  if (!config.catchBadges) return null;
  if (!tamamo) return log.warn('CATCH_BADGES=true but TAMAMO_SECRET_KEY is not set: catch badges stay off.'), null;
  if (!config.botToken) return log.warn('CATCH_BADGES=true but TELEGRAM_BOT_TOKEN is not set (it verifies players): catch badges stay off.'), null;
  if (!tamamo.badges) return log.warn('CATCH_BADGES=true but @tamamo/sdk is older than 1.9.0 (no badges): run npm install. Catch badges stay off.'), null;
  return new CatchBadgeAwarder({ badges: tamamo.badges, store: ledger, mode: keyMode(config.secretKey), log });
}

/** The bot, or null without a webhook secret or an https URL. */
function createBot(env, config, store, options, log) {
  if (!config.telegramWebhookSecret) return null;
  if (!config.publicUrl.startsWith('https://')) {
    log.warn('TELEGRAM_WEBHOOK_SECRET is set but PUBLIC_URL is not https: the bot stays off (Telegram needs https for the webhook and the Mini App).');
    return null;
  }
  return new Bot({
    api: new TelegramApi(config.botToken, { fetch: options.telegramFetch, apiBaseUrl: env.TELEGRAM_API_URL || undefined }),
    store,
    announcements: options.announcements ?? loadAnnouncements(),
    log,
    ...(options.sleep ? { sleep: options.sleep } : {}),
    config: {
      gameUrl: gameUrl(env.TELEGRAM_GAME_URL, config.publicUrl, log),
      webhookUrl: `${config.publicUrl}/api/telegram/webhook`,
      webhookSecret: config.telegramWebhookSecret,
      welcomeImage: env.TELEGRAM_WELCOME_IMAGE || `${config.publicUrl}/bot/welcome.jpg`,
      communityUrl: env.TELEGRAM_COMMUNITY_URL || '',
      xUrl: env.X_URL || '',
    },
  });
}

/**
 * What the Play buttons open: the game's own https page. A web_app button cannot open a t.me link
 * (Telegram answers BUTTON_URL_INVALID), so a TELEGRAM_GAME_URL like that is ignored, loudly.
 */
function gameUrl(configured, publicUrl, log) {
  if (!configured) return publicUrl;
  let url;
  try {
    url = new URL(configured.trim());
  } catch {
    url = null;
  }
  if (url?.protocol === 'https:' && !/^(t\.me|telegram\.me|telegram\.dog)$/i.test(url.hostname)) return url.toString();
  log.warn(`TELEGRAM_GAME_URL "${configured}" cannot open a Mini App (it must be the game's own https address, not a t.me link): using ${publicUrl}. Clear it to silence this.`);
  return publicUrl;
}

/** Constant-time compare of the secret Telegram sends back on every webhook call. */
function sameSecret(given, expected) {
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function cookie(req, name) {
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? '');
  return match ? decodeURIComponent(match[1]) : null;
}
