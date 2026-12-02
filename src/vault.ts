/**
 * The unlocked session. Keys are non-extractable CryptoKeys kept only in memory, one per
 * salt; the passphrase is held (in memory) only while unlocked so envelopes that carry a
 * different salt can still be opened. Locking drops both.
 */
import { decryptWith, deriveKey, encryptWith, ENVELOPES, IntegrityError, ITERATIONS_V1, parseEnvelope, randomBytes, toBase64Url } from "./crypto";

export const VERIFIER_TEXT = "cipher-blocks-verifier-v1";

export interface VaultSettings {
  salt: string | null;
  verifier: string | null;
}

export type UnlockResult = "ok" | "wrong-passphrase";

export class Vault {
  private keys = new Map<string, CryptoKey>();
  private passphrase: string | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly iterations = ITERATIONS_V1) {}

  get unlocked(): boolean {
    return this.passphrase !== null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private async key(salt: string): Promise<CryptoKey> {
    if (this.passphrase === null) throw new Error("Locked");
    let key = this.keys.get(salt);
    if (!key) {
      key = await deriveKey(this.passphrase, salt, this.iterations);
      this.keys.set(salt, key);
    }
    return key;
  }

  /** First-time setup: new salt and a verifier envelope for checking the passphrase later. */
  async create(passphrase: string): Promise<{ salt: string; verifier: string }> {
    const salt = toBase64Url(randomBytes(16));
    this.passphrase = passphrase;
    this.keys.clear();
    const verifier = await encryptWith(await this.key(salt), salt, VERIFIER_TEXT);
    this.emit();
    return { salt, verifier };
  }

  /**
   * Unlocks with the stored verifier, or — on a device without settings — with any envelope
   * already in the graph (so a second passphrase can never be introduced).
   */
  async unlock(passphrase: string, proof: string): Promise<UnlockResult> {
    const envelope = parseEnvelope(proof);
    if (!envelope) throw new Error("No verifier");
    const previous = { passphrase: this.passphrase, keys: this.keys };
    this.passphrase = passphrase;
    this.keys = new Map();
    try {
      await decryptWith(await this.key(envelope.salt), envelope);
    } catch (error) {
      this.passphrase = previous.passphrase;
      this.keys = previous.keys;
      if (error instanceof IntegrityError) return "wrong-passphrase";
      throw error;
    }
    this.emit();
    return "ok";
  }

  lock(): void {
    if (this.passphrase === null && !this.keys.size) return;
    this.passphrase = null;
    this.keys = new Map();
    this.emit();
  }

  /** Encrypts and immediately decrypts again; returns the envelope only when both agree. */
  async encrypt(plaintext: string, salt: string): Promise<string> {
    const envelope = await encryptWith(await this.key(salt), salt, plaintext);
    const back = await this.decrypt(envelope);
    if (back !== plaintext) throw new Error("Self-check failed: nothing was written.");
    return envelope;
  }

  async decrypt(envelopeText: string): Promise<string> {
    const envelope = parseEnvelope(envelopeText);
    if (!envelope) throw new Error("Not an encrypted block");
    return decryptWith(await this.key(envelope.salt), envelope);
  }

  /** Replaces every envelope in a block string with its plaintext. */
  async decryptAll(text: string): Promise<string> {
    let out = "";
    let last = 0;
    for (const match of text.matchAll(ENVELOPES)) {
      out += text.slice(last, match.index) + (await this.decrypt(match[0]));
      last = (match.index ?? 0) + match[0].length;
    }
    return out + text.slice(last);
  }
}

export const hasEnvelope = (text: string) => parseEnvelope(text) !== null;
