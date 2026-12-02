import { beforeEach, describe, expect, it } from "vitest";
import { ENVELOPE } from "../src/crypto";
import { CipherOps } from "../src/ops";
import { Vault } from "../src/vault";
import { FakeGraph } from "./shared/fake-graph";

const FAST = 1000;
let g: FakeGraph;
let vault: Vault;
let ops: CipherOps;
let salt: string;

const envelopes = () => g.allBlocks().filter((b) => ENVELOPE.test(b.string));

beforeEach(async () => {
  g = new FakeGraph();
  vault = new Vault(FAST);
  salt = (await vault.create("pw")).salt;
  ops = new CipherOps(g, vault, () => salt, () => envelopes().map((b) => ({ uid: b.uid, string: b.string })));
});

describe("block operations", () => {
  it("encrypts a block so the graph holds only the envelope (AC-1)", async () => {
    const p = g.page("Journal", ["Felt anxious before the review [[Ann]]"]);
    const uid = g.children(p)[0].uid;
    expect(await ops.encryptBlock(uid, false)).toEqual({ encrypted: 1, skipped: 0 });
    const text = g.textOf(uid)!;
    expect(text).toMatch(/^`cipher:v1:[^`]+`$/);
    expect(text).not.toMatch(/anxious|Ann|review/);
    expect(await ops.plaintextOf(uid)).toBe("Felt anxious before the review [[Ann]]");
  });

  it("encrypts a block and all descendants, skipping empty and already encrypted ones (AC-11)", async () => {
    const p = g.page("P", ["parent", ["child", ["grandchild"], ""], "sibling"]);
    const parent = g.children(p)[0].uid;
    await ops.encryptBlock(g.children(parent)[0].uid, false);
    const result = await ops.encryptBlock(parent, true);
    expect(result).toEqual({ encrypted: 2, skipped: 2 });
    expect(envelopes()).toHaveLength(3);
    expect(g.childTexts(p)[1]).toBe("sibling");
  });

  it("decrypts permanently, keeping surrounding text", async () => {
    const p = g.page("P", ["PIN"]);
    const uid = g.children(p)[0].uid;
    const envelope = await vault.encrypt("1234", salt);
    g.set(uid, { string: `PIN ${envelope} (bank)` });
    expect(await ops.decryptPermanently(uid)).toBe(true);
    expect(g.textOf(uid)).toBe("PIN 1234 (bank)");
  });

  it("rewrites the envelope after editing and keeps other text", async () => {
    const p = g.page("P", ["x"]);
    const uid = g.children(p)[0].uid;
    g.set(uid, { string: `Note: ${await vault.encrypt("old", salt)}` });
    await ops.rewrite(uid, "new $ text with $& tokens");
    expect(g.textOf(uid)).toMatch(/^Note: `cipher:v1:/);
    expect(await ops.plaintextOf(uid)).toBe("new $ text with $& tokens");
  });

  it("creates an encrypted block without ever writing plaintext", async () => {
    const p = g.page("P");
    const uid = await ops.createEncrypted(p, "last", "brand-new secret");
    expect(g.writes).toEqual([`create ${uid}`]);
    expect(g.textOf(uid)).not.toContain("secret");
    expect(await ops.plaintextOf(uid)).toBe("brand-new secret");
  });

  it("re-encrypts everything with a new passphrase and reports failures", async () => {
    const p = g.page("P", ["a", "b"]);
    const [a, b] = g.children(p).map((x) => x.uid);
    await ops.encryptBlock(a, false);
    g.set(b, { string: "`cipher:v1:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAA:AAAA`" }); // corrupt
    const next = new Vault(FAST);
    const nextSalt = (await next.create("new-pw")).salt;
    const progress: number[] = [];
    const result = await ops.reencryptAll(next, nextSalt, (done) => progress.push(done));
    expect(result).toEqual({ done: 1, failed: [b] });
    expect(progress).toEqual([1, 2]);
    const fresh = new Vault(FAST);
    expect(await fresh.unlock("new-pw", g.textOf(a)!)).toBe("ok");
    expect(await fresh.decrypt(g.textOf(a)!)).toBe("a");
    expect(g.textOf(b)).toContain("AAAA`"); // untouched
  });

  it("refuses to act on missing or plain blocks", async () => {
    const p = g.page("P", ["plain"]);
    const uid = g.children(p)[0].uid;
    await expect(ops.plaintextOf(uid)).rejects.toThrow("Not an encrypted block");
    expect(await ops.decryptPermanently(uid)).toBe(false);
    await expect(ops.encryptBlock("nope", false)).rejects.toThrow("no longer exists");
  });
});
