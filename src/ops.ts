/**
 * Graph operations on encrypted blocks. Every write goes through `vault.encrypt`, which
 * decrypts its own output before returning — a block is never overwritten with an
 * envelope that does not open again.
 */
import { ENVELOPES } from "./crypto";
import type { Graph, Order, TreeNode } from "./core/graph";
import { hasEnvelope, type Vault } from "./vault";

export interface EnvelopeBlock {
  uid: string;
  string: string;
}

export class CipherOps {
  constructor(
    private readonly graph: Graph,
    private readonly vault: Vault,
    private readonly salt: () => string,
    /** All blocks whose text contains an envelope (Datalog in Roam, a scan in tests). */
    readonly findEnvelopeBlocks: () => EnvelopeBlock[],
  ) {}

  /** Encrypts a block (and optionally every descendant). Empty and already-encrypted blocks are skipped. */
  async encryptBlock(uid: string, withChildren: boolean): Promise<{ encrypted: number; skipped: number }> {
    const tree = this.graph.tree(uid);
    if (!tree) throw new Error("This block no longer exists.");
    const nodes: TreeNode[] = [];
    const walk = (node: TreeNode, include: boolean) => {
      if (include) nodes.push(node);
      if (withChildren) node.children.forEach((child) => walk(child, true));
    };
    walk(tree, true);
    let encrypted = 0;
    let skipped = 0;
    for (const node of nodes) {
      if (!node.string.trim() || hasEnvelope(node.string)) {
        skipped++;
        continue;
      }
      const envelope = await this.vault.encrypt(node.string, this.salt());
      await this.graph.updateBlock(node.uid, { string: envelope });
      encrypted++;
    }
    return { encrypted, skipped };
  }

  async decryptPermanently(uid: string): Promise<boolean> {
    const block = this.graph.block(uid);
    if (!block || !hasEnvelope(block.string)) return false;
    await this.graph.updateBlock(uid, { string: await this.vault.decryptAll(block.string) });
    return true;
  }

  /** Plaintext of the first envelope in the block (for the editor). */
  async plaintextOf(uid: string): Promise<string> {
    const block = this.graph.block(uid);
    if (!block || !hasEnvelope(block.string)) throw new Error("Not an encrypted block");
    return this.vault.decrypt(block.string.match(ENVELOPES)![0]);
  }

  /** Replaces the block's first envelope with a new one for `plaintext`; other text stays. */
  async rewrite(uid: string, plaintext: string): Promise<void> {
    const block = this.graph.block(uid);
    if (!block || !hasEnvelope(block.string)) throw new Error("Not an encrypted block");
    const envelope = await this.vault.encrypt(plaintext, this.salt());
    const first = block.string.match(ENVELOPES)![0];
    await this.graph.updateBlock(uid, { string: block.string.replace(first, () => envelope) });
  }

  /** Creates a block whose plaintext never touches the graph. */
  async createEncrypted(parentUid: string, order: Order, plaintext: string): Promise<string> {
    const envelope = await this.vault.encrypt(plaintext, this.salt());
    return this.graph.createBlock(parentUid, order, { string: envelope });
  }

  /**
   * Re-encrypts every envelope with `next` (a vault unlocked with the new passphrase).
   * Blocks that fail stay exactly as they were and are reported.
   */
  async reencryptAll(next: Vault, nextSalt: string, onProgress?: (done: number, total: number) => void): Promise<{ done: number; failed: string[] }> {
    const blocks = this.findEnvelopeBlocks();
    const failed: string[] = [];
    let done = 0;
    for (const block of blocks) {
      try {
        let out = "";
        let last = 0;
        for (const match of block.string.matchAll(ENVELOPES)) {
          const plain = await this.vault.decrypt(match[0]);
          out += block.string.slice(last, match.index) + (await next.encrypt(plain, nextSalt));
          last = (match.index ?? 0) + match[0].length;
        }
        out += block.string.slice(last);
        await this.graph.updateBlock(block.uid, { string: out });
        done++;
      } catch {
        failed.push(block.uid);
      }
      onProgress?.(done + failed.length, blocks.length);
    }
    return { done, failed };
  }
}
