/**
 * Envelope format v1 (fixed parameters, readable forever):
 *   `cipher:v1:<salt>:<iv>:<ciphertext>`   — inline code, base64url fields
 *   key = PBKDF2-SHA256(passphrase, salt, 600,000 iterations) → AES-256-GCM
 * The salt travels with every envelope, so the passphrase alone decrypts it — nothing
 * depends on extension settings. Inline code keeps Roam from parsing [[links]] or #tags
 * out of the ciphertext (no stray pages).
 */
export const ITERATIONS_V1 = 600_000;
export const ENVELOPE_PREFIX = "cipher:v1:";
export const ENVELOPE = /`cipher:v1:([A-Za-z0-9_-]{16,}):([A-Za-z0-9_-]{16}):([A-Za-z0-9_-]+)`/;
export const ENVELOPES = new RegExp(ENVELOPE.source, "g");

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export interface Envelope {
  salt: string;
  iv: string;
  ciphertext: string;
}

export function parseEnvelope(text: string): Envelope | null {
  const match = ENVELOPE.exec(text);
  return match ? { salt: match[1], iv: match[2], ciphertext: match[3] } : null;
}

export function formatEnvelope(envelope: Envelope): string {
  return `\`${ENVELOPE_PREFIX}${envelope.salt}:${envelope.iv}:${envelope.ciphertext}\``;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(bytes);
  return bytes;
}

export async function deriveKey(passphrase: string, salt: string, iterations = ITERATIONS_V1): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: fromBase64Url(salt), iterations }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encryptWith(key: CryptoKey, salt: string, plaintext: string): Promise<string> {
  const iv = randomBytes(12);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext)));
  return formatEnvelope({ salt, iv: toBase64Url(iv), ciphertext: toBase64Url(ciphertext) });
}

export class IntegrityError extends Error {
  constructor() {
    super("Integrity check failed: the encrypted text was changed or the passphrase is wrong.");
  }
}

export async function decryptWith(key: CryptoKey, envelope: Envelope): Promise<string> {
  try {
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64Url(envelope.iv) }, key, fromBase64Url(envelope.ciphertext));
    return decoder.decode(plaintext);
  } catch {
    throw new IntegrityError();
  }
}
