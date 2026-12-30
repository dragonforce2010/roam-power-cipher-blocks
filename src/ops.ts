/**
 * Graph operations on encrypted blocks. Every write goes through `vault.encrypt`, which
 * decrypts its own output before returning — a block is never overwritten with an
 * envelope that does not open again.
 */
import { ENVELOPE, parseKeyRecord } from "./crypto";
import type { Graph, Order } from "./core/graph";
import { hasEnvelope, readableText, type Vault } from "./vault";

export interface FoundBlock {
  uid: string;
  string: string;
}

export class CipherOps {
  constructor(
    private readonly graph: Graph,
    private readonly vault: Vault,
  ) {}

  /**
   * Replaces a block's text with `make(text)`; `null` leaves it alone. `make` is asynchronous, so
   * the text is read again right before the write: if it changed meanwhile, `make` runs on the new text.
   */
  private async replaceText(uid: string, make: (text: string) => Promise<string | null>): Promise<boolean> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const text = this.graph.block(uid)?.string;
      if (text === undefined) return false;
      const next = await make(text);
      if (next === null) return false;
      if (this.graph.block(uid)?.string !== text) continue;
      await this.graph.updateBlock(uid, { string: next });
      return true;
    }
    throw new Error("This block keeps changing. Try again in a moment.");
  }

  /**
   * Encrypts a block (and optionally every descendant). Text next to an existing envelope is
   * encrypted together with it. Empty and fully encrypted blocks are skipped, and so is the
   * graph's key: encrypted with itself it could never be opened again. `left` counts the skipped
   * blocks that still hold readable text.
   */
  async encryptBlock(uid: string, withChildren: boolean): Promise<{ encrypted: number; skipped: number; left: number }> {
    if (!this.graph.block(uid)) throw new Error("This block no longer exists.");
    const result = { encrypted: 0, skipped: 0, left: 0 };
    const seen = new Set<string>();
    const walk = async (id: string): Promise<void> => {
      if (seen.has(id) || !this.graph.block(id)) return;
      seen.add(id);
      let left = false;
      const written = await this.replaceText(id, async (text) => {
        left = false;
        const rest = readableText(text);
        if (!rest) return null;
        let plain = text;
        if (parseKeyRecord(text)) left = true;
        else if (hasEnvelope(text)) {
          try {
            plain = await this.vault.decryptAll(text);
          } catch (error) {
            if (!this.vault.unlocked) throw error;
            left = true; // an envelope that does not open must stay as it is
          }
        }
        return left ? null : this.vault.encrypt(plain);
      });
      if (written) result.encrypted++;
      else result.skipped++;
      if (left) result.left++;
      // Children are read now, not up front: some may have been added, moved or deleted meanwhile.
      if (withChildren) for (const child of this.graph.block(id)?.childUids ?? []) await walk(child);
    };
    await walk(uid);
    return result;
  }

  async decryptPermanently(uid: string): Promise<boolean> {
    return this.replaceText(uid, async (text) => (hasEnvelope(text) ? this.vault.decryptAll(text) : null));
  }

  /** The block's first envelope: what "Edit" in the block menu opens. */
  firstEnvelope(uid: string): string {
    const match = ENVELOPE.exec(this.graph.block(uid)?.string ?? "");
    if (!match) throw new Error("Not an encrypted block");
    return match[0];
  }

  /** Replaces exactly `envelope` with a new one for `plaintext`; the rest of the block stays. */
  async rewrite(uid: string, envelope: string, plaintext: string): Promise<void> {
    const fresh = await this.vault.encrypt(plaintext);
    const block = this.graph.block(uid);
    if (!block?.string.includes(envelope)) throw new Error("This block changed while you were editing.");
    await this.graph.updateBlock(uid, { string: block.string.replace(envelope, () => fresh) });
  }

  /** Creates a block whose plaintext never touches the graph. */
  async createEncrypted(parentUid: string, order: Order, plaintext: string): Promise<string> {
    return this.graph.createBlock(parentUid, order, { string: await this.vault.encrypt(plaintext) });
  }
}
