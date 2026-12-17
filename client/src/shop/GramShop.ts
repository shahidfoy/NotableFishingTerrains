// The GRAM shop: sells a few items for GRAM with Tamamo Payments.
//
// Who is trusted for what:
//   1. The shop server (server/) creates the payment for this player with its secret key and
//      hands back only { id, clientSecret }. Prices come from Tamamo, never from this file.
//   2. @tamamo/sdk walks the player through it: connect a TON wallet, approve one transfer.
//   3. Tamamo verifies the transfer on chain and sends the server a signed webhook.
//   4. The server records the purchase. The game asks it what this player owns and delivers that
//      (Store.deliverGram). `purchase()` resolving only means "go and ask the server".
//
// Off unless VITE_GRAM_SHOP_API is set at build time. Inside the Telegram Mini App it also needs
// VITE_GRAM_SHOP_IN_TELEGRAM=true here and TELEGRAM_PURCHASES=true on the server: Telegram's terms
// ask for Stars for digital goods sold in Mini Apps, so selling for GRAM there is an explicit
// choice (docs/GRAM_SHOP.md). In Telegram the player is their Telegram account: every request
// carries the Mini App's signed initData, which the server verifies.
// The SDK and TON Connect are loaded on first use, so the game's own bundle never includes them.
//
// Paying in $TONFISH: when the server says the shop takes its token (TOKEN_PAYMENTS) and Tamamo
// returns a token price for an item, the shop offers both prices, the token's being the lower one.
// The server asks Tamamo for a JETTON payment and the SDK (1.4.0 and up) builds the transfer once
// the wallet is connected, after checking the wallet holds enough. Delivery is exactly the same.
//
// Items Tamamo mints as NFTs ("Mint as NFT" on the product, `mintAsNft`): the mint is signed for the
// wallet that pays, and only that wallet can send it. So the shop connects the wallet first and sends
// its address with the buy; the server fixes it on the payment (Tamamo then builds the transfer to the
// game's NFT collection), and the SDK pays it like any GRAM payment. The NFT lands in that wallet;
// the server gives the player the item once it shows there (GramGrant.mintedBy names the payment).
// Only GRAM mints: Tamamo refuses the token for such an item, and earned tokens buy the plain item.
//
// Restore from Tamamogram: items bought on the game's Tamamogram page, with a wallet, reach a player
// whose id Tamamogram did not know. The player connects that wallet with a TON Connect ton_proof
// for a challenge the server got from Tamamo; Tamamo checks the proof and the server delivers what
// the wallet bought that no one has received yet.

import type { Product, PurchaseStage, Tamamo, TamamoError as TamamoErrorType } from '@tamamo/sdk';
import type { ConnectedWallet, TonConnectUI } from '@tonconnect/ui';
import type { GramGrant } from '../data/gram';
import { copyText, openExternal, tg } from '../telegram';

/** Where the shop server is mounted, e.g. "/api" (same origin, so its cookie just works). */
const API = (import.meta.env.VITE_GRAM_SHOP_API as string | undefined)?.replace(/\/$/, '');
/** Sell inside the Telegram Mini App too (off by default; the server must agree, see open()). */
const IN_TELEGRAM = import.meta.env.VITE_GRAM_SHOP_IN_TELEGRAM === 'true';
/** The Mini App's t.me link, so a wallet app sends the player back into Telegram after approving. */
const TELEGRAM_APP_URL = import.meta.env.VITE_TELEGRAM_APP_URL as `${string}://${string}` | undefined;

/**
 * The web player's id, kept beside the save. The server's cookie is not enough: on Tamamo the game
 * runs in an iframe on another site, and browsers do not send a first-party cookie from there, so
 * every request was a new anonymous player - a purchase landed on one id and the inventory was
 * asked for another. localStorage works in that iframe (it is where the save lives), so the id
 * lives there too and goes in a header. The server hands it out on the first inventory call.
 */
const PLAYER_KEY = 'nft_shop_player';
const storedPlayer = (): string | null => {
  try {
    return localStorage.getItem(PLAYER_KEY);
  } catch {
    return null; // storage blocked: fall back to the cookie
  }
};
const rememberPlayer = (id: unknown) => {
  if (typeof id !== 'string' || !/^p_[A-Za-z0-9_-]{22}$/.test(id) || storedPlayer() === id) return;
  try {
    localStorage.setItem(PLAYER_KEY, id);
  } catch {
    /* storage blocked: the cookie is all there is */
  }
};

/**
 * Signed in with Telegram outside the Mini App (server/src/auth.js): the session token the server
 * issued, and the name to greet them by. Beside the save, like the player id, for the same reason.
 */
const SESSION_KEY = 'nft_session';
const NAME_KEY = 'nft_session_name';
const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const storeValue = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage blocked: signed in for this page only */
  }
};

/** The browser's own anonymous id, for starting and collecting a sign-in. */
const webIdentity = (): Record<string, string> => {
  const id = storedPlayer();
  return id ? { 'X-Player-Id': id } : {};
};

/**
 * Who the player is, for the shop server: Telegram's signed initData inside the Mini App, else the
 * Telegram session they signed in with, else the stored id (or the cookie).
 */
export const identity = (): Record<string, string> => {
  if (tg?.initData) return { 'X-Telegram-Init-Data': tg.initData };
  const session = stored(SESSION_KEY);
  return session ? { 'X-Player-Session': session } : webIdentity();
};

/** How a purchase is paid: in GRAM, or in the game's token. */
export type Currency = 'GRAM' | 'JETTON';

/**
 * A product as Tamamo returns it. `jetton` is the token price (Tamamo 4.0, @tamamo/sdk 1.4.0),
 * declared here too so this build compiles against an SDK from before it.
 */
export type ShopProduct = Product & { jetton?: { symbol: string; priceDisplay: string } | null; mintAsNft?: boolean };

/** The SDK's stages, then ours: waiting for the server to list it, it arrived, still on its way, or it failed. */
export type ShopStage = PurchaseStage | 'delivering' | 'delivered' | 'pending' | 'error';

/** Everything the HUD needs to draw the shop. The HUD only reads it. */
export interface ShopView {
  status: 'idle' | 'loading' | 'ready' | 'closed';
  /** Why the shop is closed, for the player. */
  note: string;
  mode: 'test' | 'live' | null;
  /** Products from Tamamo that this build knows how to deliver. */
  products: ShopProduct[];
  /** The game's token, when the shop takes it: its symbol and where to get some. Null: GRAM only. */
  token: { symbol: string; url: string } | null;
  /** "Get TONFISH" could not open a tab here (Tamamo's player allows none): show the link instead. */
  tokenLinkShown: boolean;
  /** Item ids the server says this player has paid for. */
  owned: Set<string>;
  /** Items bought as NFTs are had only while the wallet holds the NFT (the server reads the collection). */
  nftsHeld: boolean;
  /** The connected wallet's name, or null while none is connected. */
  wallet: string | null;
  /** The purchase in progress (or just finished), one at a time. */
  busy: { item: string; currency: Currency; stage: ShopStage; text: string; done: boolean } | null;
  /** Sign-in with Telegram, for browser players (never shown inside the Mini App). */
  account: AccountView;
  /** Earning the game's token from its rewards pool. Null: the server does not offer it. */
  rewards: RewardsView | null;
  /** Restoring what a wallet bought on Tamamogram: under way, and the last answer for the player. */
  restore: { busy: boolean; note: { text: string; good: boolean } | null };
}

/** An amount as Tamamo gives it: base units for sums, and how to show it. */
export interface RewardAmount { units: string; display: string }

export interface RewardsView {
  /** Only Telegram players earn: anyone else is asked to sign in (`signIn`: the server can do that here). */
  eligible: boolean;
  signIn: boolean;
  token: { symbol: string; decimals: number } | null;
  balance: RewardAmount | null;
  streak: number;
  checkedInToday: boolean;
  /** What the next check-in pays, in tokens (today's, or tomorrow's once today is done). */
  nextReward: string;
  minWithdrawal: RewardAmount | null;
  withdrawalDelaySeconds: number;
  /** Withdrawals asked for and not yet paid, or just paid. */
  withdrawals: { id: string; status: string; amount: RewardAmount; availableAt?: string }[];
  /** Amounts the player can add from their own wallet (tokens, decimal); empty when top-ups are off. */
  topups: string[];
  /** A request is under way: which one, so its button can say so. */
  busy: 'checkin' | 'withdraw' | `spend:${string}` | `topup:${string}` | null;
  /** The last answer, for the player. */
  note: { text: string; good: boolean } | null;
}

export interface AccountView {
  /** The server offers it (its bot is running) and this is not the Mini App. */
  available: boolean;
  /** Signed in: the Telegram first name (may be empty). Null: not signed in. */
  name: string | null;
  /** A sign-in under way: the code to compare in Telegram and the link that opens the bot. */
  pending: { code: string; url: string; linkShown: boolean } | null;
  /** Why the last sign-in did not finish, for the player. */
  note: string;
}

interface ShopConfig {
  enabled: boolean;
  publishableKey: string;
  projectId: string;
  apiBaseUrl: string;
  manifestUrl: string;
  items: string[];
  /** The server sells to Telegram players (TELEGRAM_PURCHASES and a bot token). */
  telegram: boolean;
  /** The server takes the game's token (TOKEN_PAYMENTS), and where players get it. Absent on older servers. */
  token?: { url: string } | null;
  /** The server can sign browser players in with Telegram. Absent on older servers. */
  telegramLogin?: boolean;
  /** The server reads the game's NFT collection (TAMAMOGRAM_NFT_COLLECTION): NFT items are had while held. */
  nfts?: boolean;
}

const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

/** The server's rewards refusals, in the player's words. */
function rewardMessage(code: string | undefined, fallback: string | undefined): string {
  switch (code) {
    case 'ALREADY_CHECKED_IN': return 'You already checked in today. Come back tomorrow!';
    case 'REWARD_POOL_EMPTY': return 'The rewards pool is empty right now. Try again later.';
    case 'REWARD_CAP_REACHED': return "Today's rewards are all handed out. Come back tomorrow!";
    case 'REWARD_BALANCE_TOO_LOW': return "You haven't earned enough for that yet.";
    case 'WITHDRAWAL_TOO_SMALL': return 'Earn a little more before withdrawing.';
    case 'ALREADY_OWNED': return 'You already own this item.';
    case 'SIGN_IN_REQUIRED': return 'Sign in with Telegram to earn rewards.';
    case 'REWARDS_DISABLED': case 'REWARD_POOL_NOT_FOUND': return 'Rewards are paused right now.';
    case 'INSUFFICIENT_BALANCE': return "Your wallet doesn't hold that much yet. Nothing was sent.";
    case 'REWARD_TOPUPS_DISABLED': return 'Adding tokens from a wallet is paused right now.';
    case 'PRICE_UNAVAILABLE': return "There's no token price for this right now. Try again in a moment — nothing was spent.";
    default: return fallback && code === 'INVALID_REQUEST' ? fallback : 'Something went wrong. Try again in a moment.';
  }
}

/** Why restoring from Tamamogram did not work, in the player's words. */
function restoreMessage(code: string | undefined): string {
  switch (code) {
    case 'WALLET_PROOF_INVALID': return "We couldn't confirm that wallet. Try again — nothing was changed.";
    case 'CHAIN_UNAVAILABLE': return "We couldn't check your wallet just now. Try again in a moment.";
    case 'RATE_LIMITED': return 'Too many tries. Wait a few minutes, then try again.';
    case 'AUTHENTICATION_REQUIRED': return 'We could not confirm your Telegram account. Reopen the game and try again.';
    case 'RESTORE_NOT_CONFIGURED': case 'SHOP_NOT_CONFIGURED': case 'TELEGRAM_PURCHASES_DISABLED':
      return "Restoring isn't available right now.";
    default: return 'Something went wrong. Try again in a moment.';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const groupThousands = (n: string) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export class GramShop {
  /** Built with a shop server, and (inside Telegram) built to sell there too. */
  static readonly available = !!API && (!tg || IN_TELEGRAM);

  readonly view: ShopView = {
    status: 'idle', note: '', mode: null, products: [], token: null, tokenLinkShown: false, owned: new Set(), nftsHeld: false, wallet: null, busy: null,
    account: { available: false, name: stored(SESSION_KEY) ? stored(NAME_KEY) ?? '' : null, pending: null, note: '' },
    rewards: null,
    restore: { busy: false, note: null },
  };
  /** The view changed: redraw. */
  onChange: () => void = () => {};
  /** The server listed purchases: deliver whichever this save has not had yet. */
  onGrants: (grants: GramGrant[]) => void = () => {};
  /** A browser player just signed in with Telegram (catch badges can now reach their account). */
  onSignedIn: () => void = () => {};

  private config: ShopConfig | null = null;
  private sdk: Promise<{ tamamo: Tamamo; TamamoError: typeof TamamoErrorType; stageLabel: (s: PurchaseStage) => string }> | null = null;
  private syncing: Promise<GramGrant[]> | null = null;
  private ton: TonConnectUI | null = null;
  /** A purchase is under way, from the tap - before anything is on screen. */
  private buying = false;
  /** The player dropped the wallet mid-purchase, so the purchase's failure is expected, not an error. */
  private switched = false;
  /** What TON Connect last said went wrong (it reports more than it throws), for the failure report. */
  private walletEvent: string | null = null;

  /**
   * Ask the server what this player has paid for and hand it to the game. Cheap and idempotent:
   * called on launch, when the tab comes back (the player may have paid on their phone), and
   * after every purchase. Returns the grants, or [] when the server is unreachable.
   */
  sync(): Promise<GramGrant[]> {
    if (!GramShop.available) return Promise.resolve([]);
    this.syncing ??= (async () => {
      try {
        const res = await fetch(`${API}/shop/inventory`, { credentials: 'same-origin', headers: identity() });
        if (res.status === 401 && !tg?.initData && stored(SESSION_KEY)) {
          // the session no longer checks out (expired, or the server's bot token changed): sign out
          // and carry on as the browser's own player, whose purchases are still theirs
          this.forgetSession('Your Telegram sign-in expired. Sign in again to see everything you own.');
          this.syncing = null;
          return this.sync();
        }
        if (!res.ok) return [];
        const { items, playerId } = (await res.json()) as { items: GramGrant[]; playerId?: string };
        if (!tg?.initData) rememberPlayer(playerId);
        this.view.owned = new Set(items.map((g) => g.item));
        this.onGrants(items);
        this.onChange();
        return items;
      } catch {
        return []; // offline, or no shop server deployed: try again next time
      } finally {
        this.syncing = null;
      }
    })();
    return this.syncing;
  }

  /** Load the catalogue the first time the shop is opened. */
  async open() {
    if (this.view.status === 'loading' || this.view.status === 'ready') return;
    this.set({ status: 'loading', note: '' });
    try {
      const res = await fetch(`${API}/shop/config`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`shop config: HTTP ${res.status}`);
      this.config = (await res.json()) as ShopConfig;
      if (!this.config.enabled || (tg && !this.config.telegram)) {
        return this.set({ status: 'closed', note: 'The GRAM shop is not open yet. Check back soon!' });
      }
      const { tamamo } = await this.loadSdk();
      const known = new Set(this.config.items);
      const products = ((await tamamo.getProducts()) as ShopProduct[]).filter((p) => known.has(p.externalProductId));
      // The token is offered only when the server takes it, Tamamo prices something in it, and this
      // SDK can pay it (getTransaction arrived with jetton payments in 1.4.0).
      const priced = products.find((p) => p.jetton);
      const canPay = typeof (tamamo as { getTransaction?: unknown }).getTransaction === 'function';
      const token = this.config.token && priced?.jetton && canPay ? { symbol: priced.jetton.symbol, url: this.config.token.url } : null;
      this.set({ status: 'ready', mode: tamamo.mode, products, token, nftsHeld: !!this.config.nfts,
        account: { ...this.view.account, available: !tg && !!this.config.telegramLogin } });
      this.sync();
      this.loadRewards();
    } catch (err) {
      console.warn('GRAM shop unavailable', err);
      this.set({ status: 'closed', note: "Couldn't reach the shop. Check your connection and try again." });
    }
  }

  /** Let the shop try loading again after a failure. */
  retry() {
    if (this.view.status === 'closed') this.view.status = 'idle';
    return this.open();
  }

  /** Buy one item, in GRAM or the token: the whole flow, reported through `view.busy`. Never throws. */
  async buy(item: string, currency: Currency = 'GRAM') {
    // Claimed before the first await: loading the SDK and waiting for the wallet session take a few
    // seconds, and a second tap in that gap started a second purchase - two requests in the wallet,
    // two confirmations, and two charges if both were approved.
    if (this.buying || (this.view.busy && !this.view.busy.done)) return;
    this.buying = true;
    try {
      await this.purchase(item, currency === 'JETTON' && this.view.token ? 'JETTON' : 'GRAM');
    } finally {
      this.buying = false;
    }
  }

  private async purchase(item: string, currency: Currency) {
    // the panel (and the disabled price buttons) appear at once, not after the waits below
    this.set({ busy: { item, currency, stage: 'creating_payment', text: 'Getting ready…', done: false } });
    let sdk;
    try {
      sdk = await this.loadSdk();
    } catch (err) {
      console.warn('GRAM shop SDK failed to load', err);
      return this.set({ busy: { item, currency, stage: 'error', text: "Couldn't load the shop. Check your connection and try again.", done: true } });
    }
    const { tamamo, TamamoError, stageLabel } = sdk;
    // a purchase must go to the player whose inventory the game reads: get an id first if there is none
    if (!tg?.initData && !storedPlayer()) await this.sync();
    this.switched = false;
    this.walletEvent = null;
    // TON Connect restores the last wallet session from storage after the page loads, which takes a
    // moment - and on a phone the page has often just reloaded on the way back from a wallet app.
    // Buying before it finishes looks like "no wallet", so the player is asked to connect again (and
    // approves twice: once to connect, once to pay). Wait for it, briefly.
    await Promise.race([this.ton?.connectionRestored, sleep(4000)]).catch(() => undefined);
    let reached: ShopStage = 'creating_payment';
    let paymentId: string | null = null;
    const stage = (s: ShopStage, text: string, done = false) => {
      if (s !== 'error' && s !== 'cancelled' && s !== 'failed') reached = s;
      this.set({ busy: { item, currency, stage: s, text, done } });
    };
    // An item minted as an NFT goes to the wallet that pays, so that wallet is connected first and
    // named in the buy (the server fixes it on the payment). Only GRAM mints.
    const mints = currency === 'GRAM' && !!this.view.products.find((p) => p.externalProductId === item)?.mintAsNft;
    let buyer: string | null = null;
    if (mints) {
      const ton = this.ton;
      if (!ton) return stage('error', "Couldn't open your wallet. Check your connection and try again.", true);
      if (!ton.account) {
        stage('connecting_wallet', 'Connect the wallet to pay with: the NFT is minted to it.');
        await this.waitForWallet(ton, Date.now() + 5 * 60_000);
      }
      if (!ton.account) return stage('error', 'No wallet connected. Nothing was charged.', true);
      buyer = ton.account.address;
    }
    stage('creating_payment', stageLabel('creating_payment'));
    // one id per attempt: if the request is retried, the server returns the same payment
    // (getRandomValues, not randomUUID, which is missing on plain-http LAN dev servers)
    const attempt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    try {
      const result = await tamamo.purchase({
        createPayment: async () => {
          const res = await fetch(`${API}/shop/buy`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { ...identity(), 'Content-Type': 'application/json', 'Idempotency-Key': attempt },
            body: JSON.stringify(currency === 'JETTON' ? { productId: item, currency } : buyer ? { productId: item, wallet: buyer } : { productId: item }),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) throw new TamamoError(body.error ?? 'INTERNAL_ERROR', body.message ?? `HTTP ${res.status}`, res.status);
          paymentId = body.id;
          return body as { id: string; clientSecret: string };
        },
        onStage: (s) => {
          // The mint only works from the wallet it was signed for: if another one was connected in
          // the meantime, stop here, before the request reaches it (the next tap makes a new payment).
          if (s === 'awaiting_wallet_confirmation' && buyer && this.ton?.account?.address !== buyer) {
            throw new TamamoError('NFT_WALLET_CHANGED', 'The wallet changed after the NFT was set up for another one.');
          }
          stage(s, stageLabel(s));
        },
      });
      // Paid. The item itself comes from the server, which hears from Tamamo within seconds. A minted
      // item arrives under its NFT's id, once the NFT shows in the wallet, marked with this payment.
      stage('delivering', mints ? 'Payment confirmed ✓ Minting your NFT…' : 'Payment confirmed ✓ Bringing it aboard…');
      for (let i = 0; i < (mints ? 20 : 12); i++) {
        const grants = await this.sync();
        if (grants.some((g) => g.paymentId === result.paymentId || g.mintedBy === result.paymentId)) {
          return stage('delivered', mints ? 'Delivered! The NFT is in your wallet ✨' : 'Delivered! Enjoy ✨', true);
        }
        await sleep(1500);
      }
      stage('pending', 'Payment confirmed ✓ Your item will arrive in a moment — no need to buy again.', true);
    } catch (err) {
      const code = err instanceof TamamoError ? err.code : '';
      if (code === 'PAYMENT_IN_PROGRESS') {
        // The server will not open a second payment while the last one is signed and landing:
        // that is how a player would pay twice. It arrives on its own; keep checking.
        stage('pending', 'Your last payment for this is still being confirmed. It will arrive in a moment — no need to pay again.', true);
        const before = (await this.sync()).length;
        for (let i = 0; i < 12 && (await this.sync()).length === before; i++) await sleep(2500);
        return;
      }
      const symbol = this.view.token?.symbol ?? 'tokens';
      const text = this.switched ? 'Wallet disconnected. Tap the price to pay with another wallet.'
        // checked before the wallet is asked (@tamamo/sdk 1.4.0), so no gas was spent and nothing charged
        : code === 'INSUFFICIENT_BALANCE' ? `Not enough ${symbol} in this wallet. Tap "Get ${symbol}", or pay with GRAM. Nothing was charged.`
        : code === 'CURRENCY_UNAVAILABLE' || code === 'JETTONS_DISABLED' ? `This one can't be paid in ${symbol} right now. Pay with GRAM instead — nothing was charged.`
        // its token price follows GRAM at the pool price, and there is no usable pool price this moment
        : code === 'PRICE_UNAVAILABLE' && currency === 'JETTON' ? `There's no ${symbol} price right now. Try again in a moment, or pay with GRAM — nothing was charged.`
        : code === 'ALREADY_OWNED' ? 'You already own this one.'
        : code === 'WALLET_REQUIRED' ? 'This one is minted as an NFT to your wallet: connect a wallet, then tap the price again. Nothing was charged.'
        : code === 'NFT_WALLET_CHANGED' ? 'Your wallet changed. Tap the price again to pay from this one. Nothing was charged.'
        : code === 'NFT_DISABLED' ? "NFTs can't be minted right now. Try again later. Nothing was charged."
        : code === 'SHOP_NOT_CONFIGURED' || code === 'TELEGRAM_PURCHASES_DISABLED' ? 'The shop is closed right now. Nothing was charged.'
        : code === 'AUTHENTICATION_REQUIRED' ? 'We could not confirm your Telegram account. Reopen the game and try again.'
        // no answer from the wallet (@tamamo/sdk 1.2.0 gives up and disconnects it), or it errored
        : code === 'WALLET_NO_RESPONSE' ? "Your wallet didn't answer, so we disconnected it. Tap the price to connect again. If you did approve it, your item will still arrive."
        // the request reached the wallet and may yet be approved (@tamamo/sdk 1.3.0 watched for it for 2 minutes)
        : code === 'WALLET_PENDING' ? "We haven't seen your payment yet. If you approved it in your wallet, it will still arrive — please don't pay again."
        // only when the request never reached the wallet (1.3.0 waits for it otherwise)
        : code === 'WALLET_ERROR' ? "The payment didn't go through. Try again, or switch wallet."
        : err instanceof TamamoError ? err.playerMessage
        : 'Something went wrong. Nothing was charged — please try again.';
      if (!(err instanceof TamamoError) && !this.switched) console.error(err);
      if (code !== 'ALREADY_OWNED' && code !== 'INSUFFICIENT_BALANCE') {
        this.report({ item, currency, stage: reached, paymentId, code: code || 'UNEXPECTED', message: String((err as Error)?.message ?? err),
          switched: this.switched });
      }
      stage('error', text, true);
      if (code === 'ALREADY_OWNED') this.sync();
    }
  }

  /**
   * Forget the connected wallet, so the next purchase opens the wallet picker. The way out when a
   * wallet has dropped its TON Connect session but this page still remembers it: requests go to
   * the bridge and nothing answers. Disconnecting also abandons a request still waiting, which
   * ends that purchase; its payment stays open, so if the old wallet does approve it, it arrives.
   */
  async switchWallet() {
    if (!this.ton) return;
    this.switched = !!this.view.busy && !this.view.busy.done;
    try {
      await this.ton.disconnect();
    } catch (err) {
      console.warn('Could not disconnect the wallet', err); // already gone: nothing to undo
    }
    this.set({ wallet: null });
  }

  /**
   * Tell the shop server why a purchase failed here, in the player's browser, where neither server can
   * see: which step, what the SDK or the wallet said, which wallet and where. Only what is needed to
   * debug it - never a client secret or an address. Best effort.
   */
  private report(failure: { item: string; currency: Currency; stage: ShopStage; paymentId: string | null; code: string; message: string; switched: boolean }) {
    const ua = navigator.userAgent;
    const device = /android/i.test(ua) ? 'android' : /iphone|ipad/i.test(ua) ? 'ios' : /mobile/i.test(ua) ? 'mobile' : 'desktop';
    void fetch(`${API}/shop/report`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { ...identity(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...failure, wallet: this.view.wallet, walletEvent: this.walletEvent,
        platform: tg ? `telegram-${tg.platform ?? 'unknown'}` : `browser-${device}` }),
    }).catch(() => undefined);
  }

  // ---- sign in with Telegram (browser players) ---------------------------------------------------

  private signInRun = 0;

  /**
   * Starts a sign-in: the server gives a link to the game's bot and a code. The player confirms in
   * Telegram; meanwhile this polls until the server hands over a session. Where no tab can be
   * opened (Tamamo's sandboxed player) the link is shown to copy or scan instead.
   */
  async signIn() {
    if (tg || this.view.account.name !== null || this.view.account.pending) return;
    if (!storedPlayer()) await this.sync(); // the sign-in belongs to this browser's player id
    const run = ++this.signInRun;
    try {
      const res = await fetch(`${API}/auth/telegram/start`, {
        method: 'POST', credentials: 'same-origin', headers: { ...webIdentity(), 'Content-Type': 'application/json' }, body: '{}',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const login = (await res.json()) as { nonce: string; code: string; url: string; expiresAt: string };
      const opened = openExternal(login.url);
      this.setAccount({ pending: { code: login.code, url: login.url, linkShown: !opened }, note: '' });
      const until = Date.parse(login.expiresAt);
      while (run === this.signInRun && Date.now() < until) {
        await sleep(2500);
        if (run !== this.signInRun) return;
        const poll = await fetch(`${API}/auth/telegram/poll`, {
          method: 'POST', credentials: 'same-origin', headers: { ...webIdentity(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ nonce: login.nonce }),
        }).then((r) => (r.ok ? r.json() : { status: 'pending' }), () => ({ status: 'pending' })) as
          { status: 'pending' | 'expired' | 'signed_in'; session?: string; firstName?: string };
        if (poll.status === 'signed_in' && poll.session) {
          storeValue(SESSION_KEY, poll.session);
          storeValue(NAME_KEY, poll.firstName ?? '');
          this.setAccount({ name: poll.firstName ?? '', pending: null, note: '' });
          this.sync();
          this.loadRewards();
          this.onSignedIn();
          return;
        }
        if (poll.status === 'expired') break;
      }
      if (run === this.signInRun) this.setAccount({ pending: null, note: 'That sign-in expired. Try again.' });
    } catch (err) {
      console.warn('Telegram sign-in failed', err);
      if (run === this.signInRun) this.setAccount({ pending: null, note: "Couldn't start the sign-in. Check your connection and try again." });
    }
  }

  /** Open the bot again (the first tab may have been closed). */
  openSignInLink() {
    const pending = this.view.account.pending;
    if (pending && !openExternal(pending.url)) this.setAccount({ pending: { ...pending, linkShown: true } });
  }

  copySignInLink() {
    const pending = this.view.account.pending;
    return pending ? copyText(pending.url) : Promise.resolve(false);
  }

  cancelSignIn() {
    this.signInRun++;
    this.setAccount({ pending: null, note: '' });
  }

  /** Back to this browser's own player. What it bought before signing in is still its own. */
  signOut() {
    this.forgetSession('');
    this.sync();
    this.loadRewards();
  }

  private forgetSession(note: string) {
    storeValue(SESSION_KEY, null);
    storeValue(NAME_KEY, null);
    this.setAccount({ name: null, pending: null, note });
  }

  private setAccount(patch: Partial<AccountView>) {
    this.set({ account: { ...this.view.account, ...patch } });
  }

  // ---- rewards: earn the game's token ------------------------------------------------------

  /** Read the player's rewards: balance, streak and today's check-in. Quietly leaves them hidden when off. */
  async loadRewards() {
    try {
      const res = await fetch(`${API}/rewards`, { credentials: 'same-origin', headers: identity() });
      if (!res.ok) return;
      const r = (await res.json()) as Partial<RewardsView> & { enabled: boolean };
      if (!r.enabled) return this.set({ rewards: null });
      const keep = this.view.rewards;
      this.set({ rewards: {
        eligible: !!r.eligible, signIn: !!r.signIn, token: r.token ?? null, balance: r.balance ?? null,
        streak: r.streak ?? 0, checkedInToday: !!r.checkedInToday, nextReward: r.nextReward ?? '',
        minWithdrawal: r.minWithdrawal ?? null, withdrawalDelaySeconds: r.withdrawalDelaySeconds ?? 0,
        withdrawals: r.withdrawals ?? [], topups: r.topups ?? [], busy: keep?.busy ?? null, note: keep?.note ?? null,
      } });
    } catch {
      // offline, or an older server: no rewards panel
    }
  }

  /** The daily check-in: pays the streak day's reward, once per day (UTC). */
  checkIn() {
    return this.rewardCall('checkin', '/rewards/checkin', {}, (out: { streak: number; credited: RewardAmount; balance: RewardAmount }) =>
      `+${out.credited.display} ${this.rewardSymbol()}! Day ${out.streak} of your streak.`);
  }

  /** Pay for a shop item with earned tokens; it arrives like a purchase. */
  spendEarned(item: string) {
    const name = this.view.products.find((p) => p.externalProductId === item)?.name ?? item;
    return this.rewardCall(`spend:${item}`, '/rewards/spend', { productId: item }, (out: { items: GramGrant[] }) => {
      this.view.owned = new Set(out.items.map((g) => g.item));
      this.onGrants(out.items);
      return `${name} is yours!`;
    });
  }

  /**
   * Ask for the whole earned balance on chain, to the connected wallet: no address to type, so none
   * to get wrong. Connects one first if needed.
   */
  async withdraw() {
    const ton = (await this.loadSdk().catch(() => null)) && this.ton;
    if (!ton) return this.rewardNote("Couldn't open your wallet. Try again.", false);
    if (!ton.account) {
      await ton.openModal().catch(() => {});
      return this.rewardNote('Connect the wallet to send your tokens to, then tap Withdraw again.', true);
    }
    const { toUserFriendlyAddress } = await import('@tonconnect/ui');
    const address = toUserFriendlyAddress(ton.account.address, ton.account.chain === '-3');
    const delay = this.view.rewards?.withdrawalDelaySeconds ?? 0;
    return this.rewardCall('withdraw', '/rewards/withdraw', { address }, (out: { withdrawal: { amount: RewardAmount } }) =>
      `${out.withdrawal.amount.display} ${this.rewardSymbol()} is on its way to your wallet`
        + (delay >= 3600 ? `, within about ${Math.round(delay / 3600)} hour${delay >= 7200 ? 's' : ''}.` : '.'));
  }

  /**
   * Add tokens from the player's own wallet to their balance. The game server asks Tamamo for the
   * transfer (straight into the rewards pool), the wallet signs it, then we wait for Tamamo to read
   * it arriving on chain - the balance only ever grows from what the chain shows. Connects a wallet
   * first if needed.
   */
  async topUp(amount: string) {
    const r = this.view.rewards;
    if (!r || r.busy || !r.topups.includes(amount)) return;
    const ton = (await this.loadSdk().catch(() => null)) && this.ton;
    if (!ton) return this.rewardNote("Couldn't open your wallet. Try again.", false);
    if (!ton.account) {
      await ton.openModal().catch(() => {});
      return this.rewardNote('Connect the wallet to add from, then tap the amount again.', true);
    }
    const { toUserFriendlyAddress } = await import('@tonconnect/ui');
    const wallet = toUserFriendlyAddress(ton.account.address, ton.account.chain === '-3');
    const sym = this.rewardSymbol();
    const step = (text: string) => { if (this.view.rewards) this.set({ rewards: { ...this.view.rewards, busy: `topup:${amount}`, note: { text, good: true } } }); };
    const finish = (text: string, good: boolean) => { if (this.view.rewards) this.set({ rewards: { ...this.view.rewards, busy: null, note: { text, good } } }); };
    step('Getting your transfer ready…');
    try {
      const res = await fetch(`${API}/rewards/topup`, {
        method: 'POST', credentials: 'same-origin',
        headers: { ...identity(), 'Content-Type': 'application/json', 'Idempotency-Key': randomKey() },
        body: JSON.stringify({ amount, wallet }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) return finish(rewardMessage(out.error, out.message), false);
      if (out.transactionRequest) {
        step(`Approve sending ${groupThousands(amount)} ${sym} in your wallet.`);
        try {
          await ton.sendTransaction(out.transactionRequest);
        } catch {
          return finish('Cancelled in your wallet. Nothing was sent.', false);
        }
      }
      step(`Sent! Waiting for your ${sym} to arrive…`);
      // a token transfer settles in a few seconds to a minute; keep watching for five
      for (let i = 0; i < 60; i++) {
        await sleep(5000);
        const poll = await fetch(`${API}/rewards/topup?id=${encodeURIComponent(out.id)}`, { credentials: 'same-origin', headers: identity() }).catch(() => null);
        const t = poll?.ok ? await poll.json().catch(() => null) : null;
        if (t?.status === 'credited') {
          finish(`+${t.credited.display} ${sym} added to your balance!`, true);
          return this.loadRewards();
        }
      }
      finish(`Still on its way. Your ${sym} will show up as soon as it arrives.`, true);
    } catch {
      finish("Couldn't reach the game server. Check your connection and try again.", false);
    }
  }

  private rewardSymbol() {
    return this.view.rewards?.token?.symbol ?? 'tokens';
  }

  private rewardNote(text: string, good: boolean) {
    if (this.view.rewards) this.set({ rewards: { ...this.view.rewards, note: { text, good } } });
  }

  /**
   * One rewards request at a time. Each tap is its own attempt; the server still makes a day's
   * check-in and a one-of-a-kind item count once, whatever arrives twice.
   */
  private async rewardCall<T>(busy: NonNullable<RewardsView['busy']>, path: string, body: object, done: (out: T) => string) {
    const r = this.view.rewards;
    if (!r || r.busy) return;
    this.set({ rewards: { ...r, busy, note: null } });
    let note: RewardsView['note'];
    try {
      const res = await fetch(`${API}${path}`, {
        method: 'POST', credentials: 'same-origin',
        headers: { ...identity(), 'Content-Type': 'application/json', 'Idempotency-Key': randomKey() },
        body: JSON.stringify(body),
      });
      const out = await res.json().catch(() => ({}));
      note = res.ok ? { text: done(out as T), good: true } : { text: rewardMessage(out.error, out.message), good: false };
    } catch {
      note = { text: "Couldn't reach the game server. Check your connection and try again.", good: false };
    }
    if (this.view.rewards) this.set({ rewards: { ...this.view.rewards, busy: null, note } });
    await this.loadRewards();
  }

  /** "Get TONFISH": open the token's page, or, where no tab can be opened, show its link to copy. */
  getToken() {
    if (!this.view.token) return;
    if (!openExternal(this.view.token.url)) this.set({ tokenLinkShown: true });
  }

  /** Copy the token page's link. Resolves whether it worked, for the toast. */
  copyTokenLink() {
    return this.view.token ? copyText(this.view.token.url) : Promise.resolve(false);
  }

  // ---- restore from Tamamogram ---------------------------------------------------------------

  /**
   * Deliver what the player bought on Tamamogram with a wallet: the server gets a challenge from
   * Tamamo, the player connects that wallet with a ton_proof over it, and the server has Tamamo check
   * the proof before giving this player whatever the wallet paid for and no one has received. A proof
   * only comes with a fresh connection, so a wallet already connected is disconnected first.
   */
  async restoreFromTamamogram() {
    if (this.view.restore.busy || this.buying || (this.view.busy && !this.view.busy.done)) return;
    const step = (text: string) => this.set({ restore: { busy: true, note: { text, good: true } } });
    const finish = (text: string, good: boolean) => this.set({ restore: { busy: false, note: { text, good } } });
    step('Getting ready…');
    const ton = (await this.loadSdk().catch(() => null)) && this.ton;
    if (!ton) return finish("Couldn't open your wallet. Check your connection and try again.", false);
    try {
      // the items go to the player whose inventory the game reads: get an id first if there is none
      if (!tg?.initData && !storedPlayer()) await this.sync();
      const res = await fetch(`${API}/shop/tamamogram/challenge`, {
        method: 'POST', credentials: 'same-origin', headers: { ...identity(), 'Content-Type': 'application/json' }, body: '{}',
      });
      const challenge = await res.json().catch(() => ({}));
      if (!res.ok) return finish(restoreMessage(challenge.error), false);
      await Promise.race([ton.connectionRestored, sleep(4000)]).catch(() => undefined);
      if (ton.connected) await ton.disconnect().catch(() => undefined);
      step('Connect the wallet you paid with on Tamamogram, or the one holding your NFTs.');
      ton.setConnectRequestParameters({ state: 'ready', value: { tonProof: challenge.payload } });
      let wallet: ConnectedWallet | null;
      try {
        wallet = await this.waitForWallet(ton, Date.parse(challenge.expiresAt) || Date.now() + 10 * 60_000);
      } finally {
        ton.setConnectRequestParameters(null); // purchases connect without a proof, as before
      }
      if (!wallet) return finish('No wallet connected. Nothing was changed.', false);
      const reply = wallet.connectItems?.tonProof;
      if (!reply || !('proof' in reply)) {
        return finish("Your wallet didn't confirm it's yours. Try again, or use another wallet.", false);
      }
      step('Checking what this wallet bought…');
      const out = await fetch(`${API}/shop/tamamogram/restore`, {
        method: 'POST', credentials: 'same-origin', headers: { ...identity(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: wallet.account.address, proof: reply.proof }),
      });
      const body = await out.json().catch(() => ({}));
      if (!out.ok) return finish(restoreMessage(body.error), false);
      const { items, restored, found, claimedBefore = [], nftUnavailable = false } = body as {
        items: GramGrant[]; restored: { item: string }[]; found: number; claimedBefore?: { item: string }[]; nftUnavailable?: boolean;
      };
      this.view.owned = new Set(items.map((g) => g.item));
      this.onGrants(items);
      const name = (item: string) => this.view.products.find((p) => p.externalProductId === item)?.name ?? item;
      // items held as NFTs stay while this wallet holds them; contents of an NFT come out once, ever
      const held = items.some((g) => g.heldAsNft) ? ' Items held as NFTs stay while this wallet holds them.' : '';
      const opened = claimedBefore.length ? ` Already opened by an earlier owner: ${claimedBefore.map((c) => name(c.item)).join(', ')}.` : '';
      const chain = nftUnavailable ? " We couldn't check this wallet's NFTs just now: try again in a moment." : '';
      finish((restored.length ? `Restored: ${restored.map((r) => name(r.item)).join(', ')}. Enjoy ✨${held}`
        : found ? `Everything this wallet holds or bought on Tamamogram has already been delivered.${held}`
        : "This wallet hasn't bought or doesn't hold anything for this game on Tamamogram.") + opened + chain,
        restored.length > 0 || (found > 0 && !nftUnavailable));
    } catch (err) {
      console.warn('Restore from Tamamogram failed', err);
      finish("Couldn't reach the game server. Check your connection and try again.", false);
    }
  }

  /**
   * Opens the wallet picker and waits for a connection: the wallet, or null when the player closes
   * the picker, the wallet refuses, or `until` passes (a proof's challenge running out).
   */
  private waitForWallet(ton: TonConnectUI, until: number): Promise<ConnectedWallet | null> {
    return new Promise((resolve) => {
      let settled = false;
      const offs: (() => void)[] = [];
      const timer = setTimeout(() => finish(null), Math.max(until - Date.now(), 0));
      function finish(wallet: ConnectedWallet | null) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        offs.forEach((off) => off());
        resolve(wallet);
      }
      offs.push(ton.onStatusChange((w) => { if (w) finish(w); }, () => finish(null)));
      // 'wallet-selected' also closes the picker: then the wallet answers through onStatusChange
      offs.push(ton.onModalStateChange((state) => {
        if (state.status === 'closed' && state.closeReason === 'action-cancelled') finish(null);
      }));
      ton.openModal().catch(() => finish(null));
    });
  }

  /** Close the finished purchase panel. */
  dismiss() {
    if (this.view.busy?.done) this.set({ busy: null });
  }

  private loadSdk() {
    const config = this.config!;
    this.sdk ??= Promise.all([import('@tamamo/sdk'), import('@tonconnect/ui')]).then(([sdk, ton]) => {
      // TON Connect draws its own wallet picker above the canvas; the SDK opens it when needed.
      const tonConnectUI = new ton.TonConnectUI({
        manifestUrl: config.manifestUrl,
        // On Android TON Connect closes its "confirm in your wallet" sheet on any back navigation,
        // and closing it abandons the purchase on this page, while the wallet keeps the request.
        // Coming back from the wallet app in Telegram for Android triggers exactly that: the player
        // approved, the shop said it failed, and they paid again. The sheet's own close button
        // still works.
        enableAndroidBackHandler: false,
        ...(tg && TELEGRAM_APP_URL ? { actionsConfiguration: { twaReturnUrl: TELEGRAM_APP_URL } } : {}),
      });
      this.ton = tonConnectUI;
      // TON Connect announces its own failures as window events; keep the last for the failure report
      for (const type of ['connection-error', 'transaction-signing-failed']) {
        window.addEventListener(`ton-connect-ui-${type}`, (e) => {
          const d = (e as CustomEvent<{ error_message?: string; error_code?: number | null }>).detail ?? {};
          this.walletEvent = `${type}: ${d.error_message ?? '?'}${d.error_code != null ? ` (code ${d.error_code})` : ''}`;
        });
      }
      // TON Connect restores the last session from storage on its own; show which wallet it is
      tonConnectUI.onStatusChange((w) => this.set({ wallet: w ? ('name' in w && w.name) || w.device.appName : null }));
      const tamamo = new sdk.Tamamo({
        publishableKey: config.publishableKey,
        projectId: config.projectId || undefined,
        apiBaseUrl: config.apiBaseUrl,
        tonConnectUI,
        // The SDK refuses inside a Mini App unless told otherwise. We only get here when both the
        // build (VITE_GRAM_SHOP_IN_TELEGRAM) and the server (TELEGRAM_PURCHASES) opted in.
        allowInsideTelegramMiniApp: !!tg,
      });
      return { tamamo, TamamoError: sdk.TamamoError, stageLabel: sdk.stageLabel };
    });
    this.sdk.catch(() => (this.sdk = null)); // a failed download can be retried
    return this.sdk;
  }

  private set(patch: Partial<ShopView>) {
    Object.assign(this.view, patch);
    this.onChange();
  }
}
