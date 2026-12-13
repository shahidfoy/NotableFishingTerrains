import { CATALOG, isItem } from './catalog.js';

/**
 * Game items as NFTs of the game's own Tamamogram collection (TAMAMOGRAM_NFT_COLLECTION).
 *
 * The creator can have a product mint as an NFT when it is bought on Tamamogram. Holding that NFT
 * is then what owning the item means, and the NFT can be resold. The chain is read through
 * toncenter's v3 indexer: GET /api/v3/nft/items?owner_address=&collection_address= lists what a
 * wallet holds in the collection. Only a wallet the player proved with a ton_proof (checked by
 * Tamamo, see wallet-proofs.js) is ever looked up.
 *
 * Which item an NFT is: Tamamo mints each with the individual content "<productId>.json" under the
 * collection's metadata URL, so the file name is the product: the game's own item id, or Tamamo's
 * prod_ id, mapped to the item id through Tamamo's product list. Failing that, the metadata JSON
 * (toncenter's copy, or fetched from Tamamo's own host) is matched on an externalProductId, its
 * attributes, then its name. An NFT that matches none of them is reported and ignored.
 */

/** How long a wallet's NFTs are trusted before inventory reads them again. */
export const NFT_RECHECK_MS = 60_000;
/** toncenter returns at most this many per page; past MAX_PAGES a wallet is not read further. */
const PAGE = 100;
const MAX_PAGES = 10;
/** Tamamo's product list: refreshed this often, and at most this often for an unknown prod_ id. */
const PRODUCTS_TTL_MS = 10 * 60_000;
const PRODUCTS_RETRY_MS = 60_000;
/** A metadata JSON larger than this is not read. */
const METADATA_LIMIT = 64 * 1024;
const TIMEOUT_MS = 8_000;

/** The public toncenter for the key's network: testnet for tm_test_ keys, mainnet for tm_live_ keys. */
export function toncenterBaseUrl(env) {
  const configured = String(env.TONCENTER_URL ?? '').trim().replace(/\/+$/, '').replace(/\/api\/v3$/, '');
  if (configured) return configured;
  return String(env.TAMAMO_SECRET_KEY ?? '').startsWith('tm_live_') ? 'https://toncenter.com' : 'https://testnet.toncenter.com';
}

/**
 * An address in raw form, "0:<64 hex>" lowercase, from raw or user-friendly (EQ.../UQ.../kQ.../0Q...)
 * form; null when it is neither, or a friendly address's checksum is wrong.
 */
export function rawAddress(address) {
  const value = String(address ?? '').trim();
  const raw = /^(-?\d+):([0-9a-fA-F]{64})$/.exec(value);
  if (raw) return `${Number(raw[1])}:${raw[2].toLowerCase()}`;
  if (!/^[A-Za-z0-9_+/-]{48}$/.test(value)) return null;
  const bytes = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (bytes.length !== 36) return null;
  if (crc16(bytes.subarray(0, 34)) !== bytes.readUInt16BE(34)) return null;
  const workchain = bytes.readInt8(1);
  return `${workchain}:${bytes.subarray(2, 34).toString('hex')}`;
}

/** CRC-16/XMODEM, the checksum of a user-friendly TON address. */
function crc16(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** toncenter v3, with the API key when there is one (without, the public rate limit is 1 request a second). */
export class TonCenterClient {
  constructor({ baseUrl, apiKey = '', fetch = globalThis.fetch }) {
    this.base = `${baseUrl.replace(/\/+$/, '')}/api/v3`;
    this.apiKey = apiKey;
    this.fetch = fetch;
  }

  /** One page of /nft/items: { nft_items, address_book, metadata } as toncenter answers it. */
  async nftItems(params) {
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const response = await this.fetch(`${this.base}/nft/items?${query}`, {
      headers: { Accept: 'application/json', ...(this.apiKey ? { 'X-API-Key': this.apiKey } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const error = new Error(`toncenter answered HTTP ${response.status}`);
      error.code = 'CHAIN_UNAVAILABLE';
      throw error;
    }
    const body = await response.json();
    if (!Array.isArray(body?.nft_items)) {
      throw Object.assign(new Error('toncenter answered without nft_items'), { code: 'CHAIN_UNAVAILABLE' });
    }
    return body;
  }
}

/**
 * Reads which of the game's items a wallet holds as NFTs of the collection.
 *
 *   held(walletRaw, { maxAgeMs }) -> [{ address, friendly, index, item }]   item null when unmapped
 *   ownerOf(nftRaw)               -> owner's raw address, or null when toncenter does not know the NFT
 */
export class NftReader {
  /**
   * @param collection  the collection's address, any form
   * @param products    async () => Tamamo's products [{ id, externalProductId, name }]
   * @param metadataHost  the one host metadata JSON may be fetched from (Tamamo's)
   */
  constructor({ toncenter, collection, products, metadataHost, fetch = globalThis.fetch, log = console }) {
    this.toncenter = toncenter;
    this.collection = rawAddress(collection);
    if (!this.collection) throw new Error(`TAMAMOGRAM_NFT_COLLECTION "${collection}" is not a TON address`);
    this.products = products;
    this.metadataHost = metadataHost;
    this.fetch = fetch;
    this.log = log;
    this.cache = new Map(); // walletRaw -> { at, promise }
    this.productMap = null; // { at, byId: Map(prod_ -> item), byName: Map(lowercase name -> item) }
    this.productsTried = 0;
    this.metadata = new Map(); // uri -> parsed JSON (or null)
  }

  /** What `wallet` holds in the collection; from the last read when it is younger than maxAgeMs. */
  held(wallet, { maxAgeMs = 0 } = {}) {
    const key = rawAddress(wallet);
    if (!key) return Promise.reject(Object.assign(new Error(`not a TON address: ${wallet}`), { code: 'INVALID_ADDRESS' }));
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at <= maxAgeMs) return cached.promise;
    const promise = this.read(key);
    const entry = { at: Date.now(), promise };
    this.cache.set(key, entry);
    // a failed read is not kept: the next call tries again
    promise.catch(() => { if (this.cache.get(key) === entry) this.cache.delete(key); });
    if (this.cache.size > 10_000) this.cache.delete(this.cache.keys().next().value);
    return promise;
  }

  /** Who holds this NFT now, by toncenter, or null when it does not know it. */
  async ownerOf(nft) {
    const body = await this.toncenter.nftItems({ address: nft, limit: 1 });
    const found = body.nft_items.find((n) => rawAddress(n.address) === rawAddress(nft));
    return found ? rawAddress(found.owner_address) : null;
  }

  async read(wallet) {
    const items = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await this.toncenter.nftItems({
        owner_address: wallet, collection_address: this.collection, limit: PAGE, offset: page * PAGE,
      });
      for (const nft of body.nft_items) {
        const address = rawAddress(nft.address);
        // the query asks for exactly this; checked again so an indexer answering loosely gives nothing
        if (!address || nft.init === false) continue;
        if (rawAddress(nft.collection_address) !== this.collection || rawAddress(nft.owner_address) !== wallet) continue;
        const item = await this.itemOf(nft, body.metadata?.[nft.address] ?? body.metadata?.[address]);
        if (!item) this.log.warn(`NFT ${address} (index ${nft.index}) in the game's collection matches no item this build sells`);
        items.push({ address, friendly: body.address_book?.[nft.address]?.user_friendly ?? null, index: nft.index ?? null, item });
      }
      if (body.nft_items.length < PAGE) break;
    }
    return items;
  }

  /** The game's item id an NFT stands for, or null. */
  async itemOf(nft, indexed) {
    const content = nft.content ?? {};
    const uri = typeof content === 'string' ? content : typeof content.uri === 'string' ? content.uri : '';
    // 1. the individual content's file name: "<productId>.json"
    const stem = fileStem(uri);
    if (stem) {
      const item = await this.fromId(stem);
      if (item) return item;
    }
    // 2. metadata: toncenter's indexed copy, the content itself when it is on chain, then the JSON at the uri
    const sources = [
      ...(Array.isArray(indexed?.token_info) ? indexed.token_info.map((t) => ({ ...t.extra, ...t })) : []),
      typeof content === 'object' ? content : null,
    ];
    for (const source of sources) {
      const item = await this.fromMetadata(source);
      if (item) return item;
    }
    return this.fromMetadata(await this.fetchMetadata(uri));
  }

  async fromId(id) {
    if (typeof id !== 'string' || !id) return null;
    if (isItem(id)) return id;
    if (!id.startsWith('prod_')) return null;
    const map = await this.productIndex(id);
    return map?.byId.get(id) ?? null;
  }

  /** externalProductId, then attributes naming an item or product, then the name. */
  async fromMetadata(meta) {
    if (!meta || typeof meta !== 'object') return null;
    for (const key of ['externalProductId', 'productId', 'item']) {
      const item = await this.fromId(meta[key]);
      if (item) return item;
    }
    const attributes = Array.isArray(meta.attributes) ? meta.attributes : [];
    for (const attribute of attributes) {
      const trait = String(attribute?.trait_type ?? attribute?.name ?? '').toLowerCase().replace(/[\s_-]/g, '');
      if (['externalproductid', 'productid', 'item', 'itemid', 'product'].includes(trait)) {
        const item = await this.fromId(String(attribute.value ?? ''));
        if (item) return item;
      }
    }
    if (typeof meta.name === 'string' && meta.name.trim()) {
      const name = meta.name.trim().toLowerCase();
      const byCatalog = Object.entries(CATALOG).filter(([, c]) => c.name.toLowerCase() === name).map(([id]) => id);
      if (byCatalog.length === 1) return byCatalog[0];
      const map = await this.productIndex();
      return map?.byName.get(name) ?? null;
    }
    return null;
  }

  /** Tamamo's products by id and by name, cached; refreshed early for an id not seen yet. */
  async productIndex(wanted) {
    const now = Date.now();
    const stale = !this.productMap || now - this.productMap.at > PRODUCTS_TTL_MS;
    const missing = wanted && this.productMap && !this.productMap.byId.has(wanted) && now - this.productsTried > PRODUCTS_RETRY_MS;
    if ((stale || missing) && now - this.productsTried > (this.productMap ? PRODUCTS_RETRY_MS : 0)) {
      this.productsTried = now;
      try {
        const byId = new Map();
        const names = new Map();
        for (const p of await this.products()) {
          if (!isItem(p.externalProductId)) continue;
          byId.set(p.id, p.externalProductId);
          const name = String(p.name ?? '').trim().toLowerCase();
          if (name) names.set(name, names.has(name) ? null : p.externalProductId); // ambiguous names match nothing
        }
        const byName = new Map([...names].filter(([, item]) => item));
        this.productMap = { at: now, byId, byName };
      } catch (error) {
        this.log.warn(`Could not read Tamamo's products to name NFTs: ${error.message}`);
      }
    }
    return this.productMap;
  }

  /** The metadata JSON at `uri`, only from Tamamo's own host over https; null otherwise. */
  async fetchMetadata(uri) {
    let url;
    try {
      url = new URL(uri);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' || url.host !== this.metadataHost) return null;
    if (this.metadata.has(url.href)) return this.metadata.get(url.href);
    let meta = null;
    try {
      const response = await this.fetch(url.href, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const text = response.ok ? await response.text() : '';
      if (text && text.length <= METADATA_LIMIT) meta = JSON.parse(text);
    } catch (error) {
      this.log.warn(`Could not read NFT metadata ${url.href}: ${error.message}`);
      return null; // not cached: try again next time
    }
    this.metadata.set(url.href, meta);
    if (this.metadata.size > 1000) this.metadata.delete(this.metadata.keys().next().value);
    return meta;
  }
}

/** "https://x/api/nfts/metadata/p/prod_abc.json" or "prod_abc.json" -> "prod_abc"; '' for anything else. */
function fileStem(uri) {
  const last = String(uri).split(/[?#]/)[0].split('/').pop() ?? '';
  let name;
  try {
    name = decodeURIComponent(last);
  } catch {
    return '';
  }
  const match = /^([A-Za-z0-9_-]{1,80})\.json$/.exec(name);
  return match ? match[1] : '';
}
