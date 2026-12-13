/**
 * "Restore from Tamamogram": a player who bought an item on the game's Tamamogram page proves they
 * control the wallet that paid (TON Connect ton_proof), and the game delivers what that wallet bought.
 *
 * Tamamo does the cryptography: it issues a single-use challenge, checks the wallet's signature over
 * it, the domain and the time, and reads the wallet's public key from the chain. This server only
 * says which domains the game is served from, so a proof made for another site is refused.
 *
 * A thin client over Tamamo's /api/v1/wallet-proofs and /api/v1/entitlements?wallet= with the
 * secret key, rather than @tamamo/sdk, so the game does not wait on an SDK release to use them
 * (the same reason src/rewards.js exists).
 */
export class WalletProofsClient {
  constructor({ apiBaseUrl, secretKey, fetch = globalThis.fetch }) {
    this.base = `${apiBaseUrl.replace(/\/$/, '')}/api/v1`;
    this.secretKey = secretKey;
    this.fetch = fetch;
  }

  /** A single-use payload for TON Connect's tonProof request, valid ten minutes: { payload, expiresAt }. */
  challenge() {
    return this.call('POST', '/wallet-proofs/challenges');
  }

  /**
   * The wallet's address once Tamamo has checked its proof: { address, addressRaw, verified }.
   * Throws WALLET_PROOF_INVALID (with the reason) or CHAIN_UNAVAILABLE. The challenge is used up
   * either way.
   */
  verify({ address, proof, domains }) {
    return this.call('POST', '/wallet-proofs/verify', { address, proof, domains });
  }

  /** Every entitlement this wallet paid for, in the key's mode. */
  async entitlements(wallet) {
    return (await this.call('GET', `/entitlements?wallet=${encodeURIComponent(wallet)}`)).data ?? [];
  }

  async call(method, path, body) {
    const response = await this.fetch(this.base + path, {
      method,
      headers: { Authorization: `Bearer ${this.secretKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!response.ok) {
      const error = new Error(json?.error?.message ?? `Tamamo answered HTTP ${response.status}`);
      error.code = json?.error?.code ?? 'INTERNAL_ERROR';
      error.status = response.status;
      throw error;
    }
    return json;
  }
}

/**
 * The hostnames a wallet proof may name: TAMAMOGRAM_PROOF_DOMAINS (comma-separated), else the host
 * of PUBLIC_URL, which is also the url in the TON Connect manifest that wallets sign for. Null when
 * neither is set: the server then refuses to restore rather than accept a proof for any domain.
 */
export function proofDomains(env) {
  const host = (value) => {
    const v = value.trim().toLowerCase();
    if (!v.includes('://')) return v.replace(/\/.*$/, '');
    try {
      return new URL(v).host;
    } catch {
      return '';
    }
  };
  const listed = String(env.TAMAMOGRAM_PROOF_DOMAINS ?? '').split(',').map(host).filter(Boolean);
  if (listed.length) return [...new Set(listed)];
  const fromPublicUrl = env.PUBLIC_URL ? host(env.PUBLIC_URL) : '';
  return fromPublicUrl ? [fromPublicUrl] : null;
}

/** A ton_proof as TON Connect returns it (wallet.connectItems.tonProof.proof), checked for shape only. */
export function isProof(proof) {
  return !!proof && typeof proof === 'object'
    && Number.isSafeInteger(proof.timestamp)
    && typeof proof.domain === 'object' && proof.domain !== null
    && Number.isSafeInteger(proof.domain.lengthBytes) && typeof proof.domain.value === 'string'
    && typeof proof.payload === 'string' && typeof proof.signature === 'string';
}
