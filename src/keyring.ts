/**
 * Where the wrapped data key lives: in the extension settings and in a block on a page of the
 * graph. Uninstalling wipes the settings, so the graph copy is what survives a reinstall.
 *
 * Writes go to the graph first. If that write fails nothing has changed; if the settings write
 * is lost afterwards, the graph copy has the higher revision and the next unlock restores it.
 */
import type { FoundBlock } from "./ops";
import { createDataKey, type DataKey, type KeyRecord, ITERATIONS_V1, openKeyRecord, parseKeyRecord, parseKeyRecords, rewrapKeyRecord } from "./crypto";
import { type Graph, waitForGraph } from "./core/graph";
import type { SettingsStore } from "./core/settings-store";
import type { Settings } from "./settings";

export const KEY_PAGE = "Cipher Blocks Key";

export interface Unlocked {
  keys: DataKey[];
  /** True when the passphrase opened only a copy that a later passphrase change replaced. */
  outdated: boolean;
  /** Set when a missing or outdated copy could not be repaired. */
  repairError: unknown;
}

export class Keyring {
  constructor(
    private readonly graph: Graph,
    private readonly store: SettingsStore<Settings>,
    /** Every block that holds a key record. Must throw, not return [], when the graph cannot be read. */
    private readonly findKeyBlocks: () => FoundBlock[],
    private readonly note: () => string,
    private readonly iterations = ITERATIONS_V1,
  ) {}

  private graphCopies(): { uid: string; record: KeyRecord }[] {
    return this.findKeyBlocks().flatMap(({ uid, string }) => parseKeyRecords(string).map((record) => ({ uid, record })));
  }

  private stored(): KeyRecord | null {
    return parseKeyRecord(this.store.get("wrappedKey"));
  }

  /** Every distinct copy: the settings' key first, and newer revisions of a key before older ones. */
  records(): KeyRecord[] {
    const stored = this.stored();
    const all = new Map<string, KeyRecord>();
    for (const record of [...(stored ? [stored] : []), ...this.graphCopies().map((c) => c.record)]) all.set(record.text, record);
    const rank = (r: KeyRecord) => (r.keyId === stored?.keyId ? 0 : 1);
    return [...all.values()].sort((a, b) => rank(a) - rank(b) || (a.keyId === b.keyId ? b.revision - a.revision : a.keyId < b.keyId ? -1 : 1));
  }

  /** True when this device's settings hold the key (false on a new device or after a reinstall). */
  get inSettings(): boolean {
    return this.stored() !== null;
  }

  /**
   * Writes the record and reads it back; throws unless the graph really holds it. In a block that
   * also has other text, such as the user's own notes, only the record is replaced.
   */
  private async writeToGraph(record: KeyRecord): Promise<void> {
    const saved = async (uid: string) => {
      if (!(await waitForGraph(() => this.graph.block(uid)?.string.includes(record.text)))) throw new Error("The key could not be saved in the graph.");
    };
    const copies = this.graphCopies().filter((c) => c.record.keyId === record.keyId);
    for (const copy of copies) {
      if (copy.record.text === record.text) continue;
      const text = this.graph.block(copy.uid)?.string ?? "";
      if (text.includes(copy.record.text)) await this.graph.updateBlock(copy.uid, { string: text.split(copy.record.text).join(record.text) });
      await saved(copy.uid);
    }
    if (copies.length) return;
    const page = await this.graph.createPage(KEY_PAGE);
    if (!this.graph.children(page).length) await this.graph.createBlock(page, 0, { string: this.note() });
    await saved(await this.graph.createBlock(page, "last", { string: record.text }));
  }

  /**
   * The settings hold one key. Before `next` takes the place of another key there, that key must be
   * in the graph, or replacing it would erase its last copy. Throws when it cannot be saved.
   */
  private async keepReplaced(next: KeyRecord): Promise<void> {
    const stored = this.stored();
    if (!stored || stored.keyId === next.keyId) return;
    if (this.graphCopies().some((c) => c.record.keyId === stored.keyId && c.record.revision >= stored.revision)) return;
    await this.writeToGraph(stored);
  }

  async create(passphrase: string): Promise<DataKey[]> {
    const { record, dataKey } = await createDataKey(passphrase, this.iterations);
    await this.writeToGraph(record);
    this.store.set("wrappedKey", record.text);
    return [dataKey];
  }

  /** Opens every key this passphrase opens and repairs missing or outdated copies; null = wrong passphrase. */
  async unlock(passphrase: string): Promise<Unlocked | null> {
    const records = this.records();
    const opened: { record: KeyRecord; dataKey: DataKey }[] = [];
    for (const record of records) {
      if (opened.some((o) => o.record.keyId === record.keyId)) continue;
      const dataKey = await openKeyRecord(record, passphrase, this.iterations);
      if (dataKey) opened.push({ record, dataKey });
    }
    if (!opened.length) return null;
    const newest = (record: KeyRecord) => records.every((r) => r.keyId !== record.keyId || r.revision <= record.revision);
    const [primary] = opened;
    let repairError: unknown = null;
    if (newest(primary.record)) {
      try {
        await this.keepReplaced(primary.record);
        if (this.stored()?.text !== primary.record.text) this.store.set("wrappedKey", primary.record.text);
        await this.writeToGraph(primary.record);
      } catch (error) {
        repairError = error;
      }
    }
    return { keys: opened.map((o) => o.dataKey), outdated: !newest(primary.record), repairError };
  }

  /**
   * Re-wraps the data key with a new passphrase: one block write, no encrypted block is touched.
   * Only the newest copy of a key counts, so an old passphrase cannot undo a later change.
   */
  async changePassphrase(current: string, next: string): Promise<DataKey[] | null> {
    const records = this.records();
    const rewrapped: { record: KeyRecord; dataKey: DataKey }[] = [];
    const seen = new Set<string>();
    for (const record of records) {
      if (seen.has(record.keyId)) continue;
      seen.add(record.keyId);
      const result = await rewrapKeyRecord(record, current, next, this.iterations);
      if (result) rewrapped.push(result);
      else if (seen.size === 1) return null; // the key in use must open
    }
    if (!rewrapped.length) return null;
    for (const { record } of rewrapped) await this.writeToGraph(record);
    this.store.set("wrappedKey", rewrapped[0].record.text);
    return rewrapped.map((r) => r.dataKey);
  }
}
