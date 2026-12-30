/**
 * The unlocked session: the graph's data key as a non-extractable CryptoKey, kept only in
 * memory. The passphrase itself is never kept. Locking drops the key.
 *
 * Normally there is one key. Two devices that both set up the extension before they synced
 * can leave two; every key the passphrase opens is held so all blocks stay readable, and the
 * first one encrypts.
 */
import { type DataKey, decryptWith, encryptWith, ENVELOPES, KEY_RECORDS, parseEnvelope } from "./crypto";

export class Vault {
  private keys: DataKey[] = [];
  private readonly listeners = new Set<() => void>();

  get unlocked(): boolean {
    return this.keys.length > 0;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  open(keys: DataKey[]): void {
    this.keys = [...keys];
    this.emit();
  }

  lock(): void {
    if (!this.unlocked) return;
    this.keys = [];
    this.emit();
  }

  /** Encrypts and immediately decrypts again; returns the envelope only when both agree. */
  async encrypt(plaintext: string): Promise<string> {
    if (!this.unlocked) throw new Error("Locked");
    const [primary] = this.keys;
    const envelope = await encryptWith(primary, plaintext);
    const back = await decryptWith(primary.key, parseEnvelope(envelope)!);
    if (back !== plaintext) throw new Error("Self-check failed: nothing was written.");
    return envelope;
  }

  async decrypt(envelopeText: string): Promise<string> {
    const envelope = parseEnvelope(envelopeText);
    if (!envelope) throw new Error("Not an encrypted block");
    if (!this.unlocked) throw new Error("Locked");
    const found = this.keys.find((k) => k.id === envelope.keyId);
    if (!found) throw new Error("This text was encrypted with a different key.");
    return decryptWith(found.key, envelope);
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

/** What anyone can read in a block string: the text without its envelopes and key records. */
export const readableText = (text: string) => text.replace(ENVELOPES, "").replace(KEY_RECORDS, "").trim();

export const hasEnvelope = (text: string) => parseEnvelope(text) !== null;
