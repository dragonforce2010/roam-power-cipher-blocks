import { beforeEach, describe, expect, it } from "vitest";
import { createDataKey, ENVELOPE } from "../src/crypto";
import { CipherOps } from "../src/ops";
import { Vault } from "../src/vault";
import { FakeGraph } from "./shared/fake-graph";

let g: FakeGraph;
let vault: Vault;
let ops: CipherOps;
let keyText: string;

const envelopes = () => g.allBlocks().filter((b) => ENVELOPE.test(b.string));
const plaintextOf = (uid: string) => vault.decrypt(ops.firstEnvelope(uid));

beforeEach(async () => {
  g = new FakeGraph();
  vault = new Vault();
  const { record, dataKey } = await createDataKey("pw", 1000);
  keyText = record.text;
  vault.open([dataKey]);
  ops = new CipherOps(g, vault);
});

describe("block operations", () => {
  it("encrypts a block so the graph holds only the envelope (AC-1)", async () => {
    const p = g.page("Journal", ["Felt anxious before the review [[Ann]]"]);
    const uid = g.children(p)[0].uid;
    expect(await ops.encryptBlock(uid, false)).toEqual({ encrypted: 1, skipped: 0 });
    const text = g.textOf(uid)!;
    expect(text).toMatch(/^`cipher:v2:[^`]+`$/);
    expect(text).not.toMatch(/anxious|Ann|review/);
    expect(await plaintextOf(uid)).toBe("Felt anxious before the review [[Ann]]");
  });

  it("encrypts a block and all descendants, skipping empty and already encrypted ones (AC-11)", async () => {
    const p = g.page("P", ["parent", ["child", ["grandchild"], ""], "sibling"]);
    const parent = g.children(p)[0].uid;
    await ops.encryptBlock(g.children(parent)[0].uid, false);
    expect(await ops.encryptBlock(parent, true)).toEqual({ encrypted: 2, skipped: 2 });
    expect(envelopes()).toHaveLength(3);
    expect(g.childTexts(p)[1]).toBe("sibling");
  });

  it("never encrypts the graph's own key", async () => {
    const p = g.page("P", ["parent", [keyText]]);
    const parent = g.children(p)[0].uid;
    expect(await ops.encryptBlock(parent, true)).toEqual({ encrypted: 1, skipped: 1 });
    expect(g.childTexts(parent)).toEqual([keyText]);
  });

  it("decrypts permanently, keeping surrounding text", async () => {
    const p = g.page("P", ["PIN"]);
    const uid = g.children(p)[0].uid;
    g.set(uid, { string: `PIN ${await vault.encrypt("1234")} (bank)` });
    expect(await ops.decryptPermanently(uid)).toBe(true);
    expect(g.textOf(uid)).toBe("PIN 1234 (bank)");
  });

  it("rewrites only the given envelope and keeps the rest (Depot #1578: Edit hit the first one)", async () => {
    const p = g.page("P", ["x"]);
    const uid = g.children(p)[0].uid;
    const [first, second] = [await vault.encrypt("first"), await vault.encrypt("second")];
    g.set(uid, { string: `A ${first} B ${second} C` });
    await ops.rewrite(uid, second, "new $ text with $& tokens");
    expect(g.textOf(uid)).toContain(`A ${first} B \`cipher:v2:`);
    expect(await vault.decryptAll(g.textOf(uid)!)).toBe("A first B new $ text with $& tokens C");
  });

  it("writes nothing when the edited envelope is gone", async () => {
    const p = g.page("P", ["x"]);
    const uid = g.children(p)[0].uid;
    const [old, now] = [await vault.encrypt("old"), await vault.encrypt("now")];
    g.set(uid, { string: now });
    await expect(ops.rewrite(uid, old, "edited")).rejects.toThrow("changed while you were editing");
    expect(g.textOf(uid)).toBe(now);
  });

  it("creates an encrypted block without ever writing plaintext", async () => {
    const p = g.page("P");
    const uid = await ops.createEncrypted(p, "last", "brand-new secret");
    expect(g.writes).toEqual([`create ${uid}`]);
    expect(g.textOf(uid)).not.toContain("secret");
    expect(await plaintextOf(uid)).toBe("brand-new secret");
  });

  it("refuses to act on missing or plain blocks", async () => {
    const p = g.page("P", ["plain"]);
    const uid = g.children(p)[0].uid;
    expect(() => ops.firstEnvelope(uid)).toThrow("Not an encrypted block");
    expect(await ops.decryptPermanently(uid)).toBe(false);
    await expect(ops.encryptBlock("nope", false)).rejects.toThrow("no longer exists");
  });
});
