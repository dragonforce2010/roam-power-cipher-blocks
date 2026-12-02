import { describe, expect, it } from "vitest";
import { deriveKey, ENVELOPE, ITERATIONS_V1, parseEnvelope } from "../src/crypto";
import { parseRefs } from "../src/core/roam-syntax";
import { Vault } from "../src/vault";

const FAST = 1000; // production uses ITERATIONS_V1; tests derive faster keys

describe("envelopes", () => {
  it("v1 uses PBKDF2-SHA256 with 600,000 iterations", () => {
    expect(ITERATIONS_V1).toBe(600_000);
  });

  it("round-trips text, including CJK, emoji and Roam markup (AC-1)", async () => {
    const vault = new Vault(FAST);
    const { salt } = await vault.create("correct horse battery staple");
    const plain = "体检报告 🩺 BP 120/80 — see [[Dr. Lee]] #health ((abc123def))";
    const envelope = await vault.encrypt(plain, salt);
    expect(envelope).toMatch(ENVELOPE);
    expect(envelope).not.toContain("health");
    expect(envelope).not.toContain("Lee");
    expect(parseRefs(envelope)).toEqual({ pages: [], blocks: [] }); // no stray pages (AC-6)
    expect(await vault.decrypt(envelope)).toBe(plain);
  });

  it("uses a fresh IV every time", async () => {
    const vault = new Vault(FAST);
    const { salt } = await vault.create("pw");
    const a = await vault.encrypt("same", salt);
    const b = await vault.encrypt("same", salt);
    expect(a).not.toBe(b);
    expect(parseEnvelope(a)!.salt).toBe(parseEnvelope(b)!.salt);
  });

  it("decrypts with the passphrase alone, without the settings salt (AC-4)", async () => {
    const writer = new Vault(FAST);
    const { salt } = await writer.create("s3cret");
    const envelope = await writer.encrypt("hello", salt);
    const reader = new Vault(FAST);
    expect(await reader.unlock("s3cret", envelope)).toBe("ok");
    expect(await reader.decrypt(envelope)).toBe("hello");
  });

  it("rejects a wrong passphrase and stays locked (AC-2)", async () => {
    const writer = new Vault(FAST);
    const { verifier } = await writer.create("right");
    const other = new Vault(FAST);
    expect(await other.unlock("wrong", verifier)).toBe("wrong-passphrase");
    expect(other.unlocked).toBe(false);
    expect(await other.unlock("right", verifier)).toBe("ok");
    expect(other.unlocked).toBe(true);
  });

  it("detects tampering of any character (AC-9)", async () => {
    const vault = new Vault(FAST);
    const { salt } = await vault.create("pw");
    const envelope = await vault.encrypt("transfer $100 to Ann", salt);
    const env = parseEnvelope(envelope)!;
    const flipped = env.ciphertext[5] === "A" ? "B" : "A";
    const tampered = envelope.replace(env.ciphertext, env.ciphertext.slice(0, 5) + flipped + env.ciphertext.slice(6));
    await expect(vault.decrypt(tampered)).rejects.toThrow("Integrity check failed");
  });

  it("decryptAll replaces every envelope in a block string", async () => {
    const vault = new Vault(FAST);
    const { salt } = await vault.create("pw");
    const text = `PIN: ${await vault.encrypt("1234", salt)} and code ${await vault.encrypt("9876", salt)}.`;
    expect(await vault.decryptAll(text)).toBe("PIN: 1234 and code 9876.");
  });

  it("locking forgets keys; encrypting while locked fails", async () => {
    const vault = new Vault(FAST);
    const { salt } = await vault.create("pw");
    vault.lock();
    expect(vault.unlocked).toBe(false);
    await expect(vault.encrypt("x", salt)).rejects.toThrow("Locked");
  });

  it("derives non-extractable keys", async () => {
    const key = await deriveKey("pw", "AAAAAAAAAAAAAAAAAAAAAA", FAST);
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
  });
});
