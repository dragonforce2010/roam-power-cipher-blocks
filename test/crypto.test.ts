import { beforeEach, describe, expect, it } from "vitest";
import { parseRefs } from "../src/core/roam-syntax";
import { createDataKey, ENVELOPE, ITERATIONS_V1, KEY_RECORD, openKeyRecord, parseEnvelope, parseKeyRecord, rewrapKeyRecord } from "../src/crypto";
import { Vault } from "../src/vault";

const FAST = 1000; // production uses ITERATIONS_V1; tests derive faster keys

describe("envelopes", () => {
  let vault: Vault;
  beforeEach(async () => {
    vault = new Vault();
    vault.open([(await createDataKey("pw", FAST)).dataKey]);
  });

  it("round-trips text, including CJK, emoji and Roam markup (AC-1)", async () => {
    const plain = "体检报告 🩺 BP 120/80 — see [[Dr. Lee]] #health ((abc123def))";
    const envelope = await vault.encrypt(plain);
    expect(envelope).toMatch(ENVELOPE);
    expect(envelope).not.toMatch(/health|Lee/);
    expect(parseRefs(envelope)).toEqual({ pages: [], blocks: [] }); // no stray pages (AC-6)
    expect(await vault.decrypt(envelope)).toBe(plain);
  });

  it("uses a fresh IV every time", async () => {
    const [a, b] = [await vault.encrypt("same"), await vault.encrypt("same")];
    expect(a).not.toBe(b);
    expect(parseEnvelope(a)!.keyId).toBe(parseEnvelope(b)!.keyId);
  });

  it("detects tampering of any character (AC-9)", async () => {
    const envelope = await vault.encrypt("transfer $100 to Ann");
    const { ciphertext } = parseEnvelope(envelope)!;
    const flipped = ciphertext[5] === "A" ? "B" : "A";
    await expect(vault.decrypt(envelope.replace(ciphertext, ciphertext.slice(0, 5) + flipped + ciphertext.slice(6)))).rejects.toThrow("Integrity check failed");
  });

  it("decryptAll replaces every envelope in a block string", async () => {
    const text = `PIN: ${await vault.encrypt("1234")} and code ${await vault.encrypt("9876")}.`;
    expect(await vault.decryptAll(text)).toBe("PIN: 1234 and code 9876.");
  });

  it("locking forgets the key; encrypting and decrypting while locked fail", async () => {
    const envelope = await vault.encrypt("x");
    vault.lock();
    expect(vault.unlocked).toBe(false);
    await expect(vault.encrypt("x")).rejects.toThrow("Locked");
    await expect(vault.decrypt(envelope)).rejects.toThrow("Locked");
  });

  it("says so when a text belongs to another key", async () => {
    const other = new Vault();
    other.open([(await createDataKey("pw", FAST)).dataKey]);
    await expect(vault.decrypt(await other.encrypt("x"))).rejects.toThrow("different key");
  });
});

describe("wrapped data key (Depot #1578)", () => {
  it("uses PBKDF2-SHA256 with 600,000 iterations", () => {
    expect(ITERATIONS_V1).toBe(600_000);
  });

  it("opens only with its passphrase and never exposes the raw key", async () => {
    const { record, dataKey } = await createDataKey("right", FAST);
    expect(record.text).toMatch(KEY_RECORD);
    expect(parseRefs(record.text)).toEqual({ pages: [], blocks: [] });
    expect(await openKeyRecord(record, "wrong", FAST)).toBeNull();
    const opened = (await openKeyRecord(record, "right", FAST))!;
    expect(opened.key.extractable).toBe(false);
    expect(dataKey.key.extractable).toBe(false);
    expect(opened.key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
  });

  it("two graphs with the same passphrase get different data keys", async () => {
    const [a, b] = [await createDataKey("same", FAST), await createDataKey("same", FAST)];
    const [va, vb] = [new Vault(), new Vault()];
    va.open([a.dataKey]);
    vb.open([{ id: a.dataKey.id, key: b.dataKey.key }]);
    await expect(vb.decrypt(await va.encrypt("x"))).rejects.toThrow("Integrity check failed");
  });

  it("re-wrapping keeps the data key: old envelopes open with the new passphrase", async () => {
    const { record, dataKey } = await createDataKey("old", FAST);
    const vault = new Vault();
    vault.open([dataKey]);
    const envelope = await vault.encrypt("still here");
    expect(await rewrapKeyRecord(record, "wrong", "new", FAST)).toBeNull();
    const next = (await rewrapKeyRecord(record, "old", "new", FAST))!;
    expect(next.record).toMatchObject({ keyId: record.keyId, revision: 2 });
    expect(next.record.salt).not.toBe(record.salt);
    expect(await openKeyRecord(next.record, "old", FAST)).toBeNull();
    vault.open([(await openKeyRecord(next.record, "new", FAST))!]);
    expect(await vault.decrypt(envelope)).toBe("still here");
  });

  it("authenticates the key id and revision, so a record cannot be relabelled", async () => {
    const { record } = await createDataKey("pw", FAST);
    const relabelled = parseKeyRecord(record.text.replace(`:${record.revision}:`, ":9:"))!;
    expect(relabelled.revision).toBe(9);
    expect(await openKeyRecord(relabelled, "pw", FAST)).toBeNull();
  });
});
