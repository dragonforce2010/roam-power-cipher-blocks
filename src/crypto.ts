/**
 * Two text formats, both inline code with base64url fields (inline code keeps Roam from
 * parsing [[links]] or #tags out of them, so no stray pages):
 *
 *   Envelope    `cipher:v2:<keyId>:<iv>:<ciphertext>`
 *               one encrypted text, AES-256-GCM with the graph's random data key.
 *   Key record  `cipher-key:v1:<keyId>:<revision>:<salt>:<iv>:<wrapped>`
 *               the data key, wrapped by PBKDF2-SHA256(passphrase, salt, 600,000) → AES-256-GCM.
 *
 * Everything before the iv is authenticated (GCM additional data), so a record or envelope
 * cannot be relabelled. A new passphrase re-wraps the data key; envelopes never change.
 */
export const ITERATIONS_V1 = 600_000;
export const ENVELOPE_PREFIX = "cipher:v2:";
export const ENVELOPE = /`cipher:v2:([A-Za-z0-9_-]{16}):([A-Za-z0-9_-]{16}):([A-Za-z0-9_-]+)`/;
export const ENVELOPES = new RegExp(ENVELOPE.source, "g");
export const KEY_RECORD_PREFIX = "cipher-key:v1:";
/** 32 key bytes + 16 tag bytes = 64 base64url characters. */
export const KEY_RECORD = /`cipher-key:v1:([A-Za-z0-9_-]{16}):(\d{1,9}):([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]{16}):([A-Za-z0-9_-]{64})`/;

export const KEY_RECORDS = new RegExp(KEY_RECORD.source, "g");

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const AES = { name: "AES-GCM", length: 256 } as const;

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

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(bytes);
  return bytes;
}

export interface Envelope {
  keyId: string;
  iv: string;
  ciphertext: string;
}

export function parseEnvelope(text: string): Envelope | null {
  const match = ENVELOPE.exec(text);
  return match ? { keyId: match[1], iv: match[2], ciphertext: match[3] } : null;
}

export interface DataKey {
  id: string;
  key: CryptoKey;
}

const envelopeHeader = (keyId: string) => `${ENVELOPE_PREFIX}${keyId}`;

export async function encryptWith({ id, key }: DataKey, plaintext: string): Promise<string> {
  const iv = randomBytes(12);
  const header = envelopeHeader(id);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(header) }, key, encoder.encode(plaintext));
  return `\`${header}:${toBase64Url(iv)}:${toBase64Url(new Uint8Array(ciphertext))}\``;
}

export class IntegrityError extends Error {
  constructor() {
    super("Integrity check failed: the encrypted text was changed.");
  }
}

export async function decryptWith(key: CryptoKey, envelope: Envelope): Promise<string> {
  try {
    const params = { name: "AES-GCM", iv: fromBase64Url(envelope.iv), additionalData: encoder.encode(envelopeHeader(envelope.keyId)) };
    return decoder.decode(await crypto.subtle.decrypt(params, key, fromBase64Url(envelope.ciphertext)));
  } catch {
    throw new IntegrityError();
  }
}

export interface KeyRecord {
  keyId: string;
  /** Goes up by one with every passphrase change, so an outdated copy can be recognised. */
  revision: number;
  salt: string;
  iv: string;
  wrapped: string;
  text: string;
}

const toRecord = (match: RegExpMatchArray): KeyRecord => ({ keyId: match[1], revision: Number(match[2]), salt: match[3], iv: match[4], wrapped: match[5], text: match[0] });

export function parseKeyRecord(text: string): KeyRecord | null {
  const match = KEY_RECORD.exec(text);
  return match && toRecord(match);
}

export const parseKeyRecords = (text: string): KeyRecord[] => [...text.matchAll(KEY_RECORDS)].map(toRecord);

async function wrappingKey(passphrase: string, salt: string, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: fromBase64Url(salt), iterations }, material, AES, false, ["wrapKey", "unwrapKey"]);
}

const recordHeader = (keyId: string, revision: number, salt: string) => `${KEY_RECORD_PREFIX}${keyId}:${revision}:${salt}`;

async function unwrap(record: KeyRecord, passphrase: string, iterations: number, extractable: boolean): Promise<CryptoKey | null> {
  const wrapping = await wrappingKey(passphrase, record.salt, iterations);
  const params = { name: "AES-GCM", iv: fromBase64Url(record.iv), additionalData: encoder.encode(recordHeader(record.keyId, record.revision, record.salt)) };
  try {
    return await crypto.subtle.unwrapKey("raw", fromBase64Url(record.wrapped), wrapping, params, AES, extractable, ["encrypt", "decrypt"]);
  } catch {
    return null;
  }
}

/** Wraps a data key and opens the result again; returns the record only when it opens. */
async function wrap(keyId: string, key: CryptoKey, passphrase: string, revision: number, iterations: number): Promise<{ record: KeyRecord; dataKey: DataKey }> {
  const salt = toBase64Url(randomBytes(16));
  const iv = randomBytes(12);
  const header = recordHeader(keyId, revision, salt);
  const wrapped = await crypto.subtle.wrapKey("raw", key, await wrappingKey(passphrase, salt, iterations), { name: "AES-GCM", iv, additionalData: encoder.encode(header) });
  const record = parseKeyRecord(`\`${header}:${toBase64Url(iv)}:${toBase64Url(new Uint8Array(wrapped))}\``);
  const reopened = record && (await unwrap(record, passphrase, iterations, false));
  if (!record || !reopened) throw new Error("Self-check failed: the key was not saved.");
  return { record, dataKey: { id: keyId, key: reopened } };
}

/** A new random data key, wrapped with the passphrase. */
export async function createDataKey(passphrase: string, iterations = ITERATIONS_V1): Promise<{ record: KeyRecord; dataKey: DataKey }> {
  const key = await crypto.subtle.generateKey(AES, true, ["encrypt", "decrypt"]);
  return wrap(toBase64Url(randomBytes(12)), key, passphrase, 1, iterations);
}

/** The data key inside a record (non-extractable), or null when the passphrase does not open it. */
export async function openKeyRecord(record: KeyRecord, passphrase: string, iterations = ITERATIONS_V1): Promise<DataKey | null> {
  const key = await unwrap(record, passphrase, iterations, false);
  return key && { id: record.keyId, key };
}

/** The same data key under a new passphrase, or null when the current passphrase is wrong. */
export async function rewrapKeyRecord(record: KeyRecord, passphrase: string, next: string, iterations = ITERATIONS_V1): Promise<{ record: KeyRecord; dataKey: DataKey } | null> {
  const key = await unwrap(record, passphrase, iterations, true);
  return key && wrap(record.keyId, key, next, record.revision + 1, iterations);
}
