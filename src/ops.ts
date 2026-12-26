/**
 * Graph operations on encrypted blocks. Every write goes through `vault.encrypt`, which
 * decrypts its own output before returning — a block is never overwritten with an
 * envelope that does not open again.
 */
import { ENVELOPE, parseKeyRecord } from "./crypto";
import type { Graph, Order, TreeNode } from "./core/graph";
import { hasEnvelope, type Vault } from "./vault";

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
   * Encrypts a block (and optionally every descendant). Empty and already-encrypted blocks are
   * skipped, and so is the graph's key: encrypted with itself it could never be opened again.
   */
  async encryptBlock(uid: string, withChildren: boolean): Promise<{ encrypted: number; skipped: number }> {
    const tree = this.graph.tree(uid);
    if (!tree) throw new Error("This block no longer exists.");
    const nodes: TreeNode[] = [];
    const walk = (node: TreeNode) => {
      nodes.push(node);
      if (withChildren) node.children.forEach(walk);
    };
    walk(tree);
    let encrypted = 0;
    let skipped = 0;
    for (const node of nodes) {
      if (!node.string.trim() || hasEnvelope(node.string) || parseKeyRecord(node.string)) {
        skipped++;
        continue;
      }
      await this.graph.updateBlock(node.uid, { string: await this.vault.encrypt(node.string) });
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
