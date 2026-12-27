// AES-256-GCM for secrets the server must be able to read back. Reuse the project's own helper if it has one.
// Stored as base64( iv[12] | authTag[16] | ciphertext ).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** ENCRYPTION_KEY is 32 bytes, as 64 hex characters or base64. Throws if it's missing or the wrong size. */
const getKey = (): Buffer => {
  const raw = process.env.ENCRYPTION_KEY ?? '';
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 bytes, as 64 hex characters or base64');
  }
  return key;
};

export const isEncryptionConfigured = (): boolean => {
  try {
    getKey();
    return true;
  } catch {
    return false;
  }
};

export const encryptSecret = (plaintext: string): string => {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, getKey(), iv, { authTagLength: TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
};

/** Throws when the key has changed or the value was altered. */
export const decryptSecret = (payload: string): string => {
  const data = Buffer.from(payload, 'base64');
  const decipher = createDecipheriv(ALGORITHM, getKey(), data.subarray(0, IV_LENGTH), { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(data.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH));
  return Buffer.concat([decipher.update(data.subarray(IV_LENGTH + TAG_LENGTH)), decipher.final()]).toString('utf8');
};
