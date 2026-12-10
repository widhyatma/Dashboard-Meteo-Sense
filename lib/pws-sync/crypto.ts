import crypto from "node:crypto";

const CIPHER_ALGORITHM = "aes-256-gcm";
const PREFIX = "v1";
const EXPECTED_KEY_BYTES = 32;
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/pws-sync/crypto hanya boleh dijalankan di server.");
  }
}

/**
 * Validasi kunci enkripsi PWS tepat 32 byte (64 karakter hex).
 */
export function parseEncryptionKeyHex(keyHex?: string): Buffer {
  assertServerSide();
  const raw = (keyHex ?? process.env.PWS_ENCRYPTION_KEY ?? "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(
      "PWS_ENCRYPTION_KEY tidak valid atau belum dikonfigurasi (harus tepat 64 karakter hex / 32 byte)."
    );
  }
  const buf = Buffer.from(raw, "hex");
  if (buf.length !== EXPECTED_KEY_BYTES) {
    throw new Error("PWS_ENCRYPTION_KEY harus berukuran tepat 32 byte.");
  }
  return buf;
}

/**
 * Mengenkripsi secret/password stasiun dengan AES-256-GCM dan IV acak 12 byte.
 * Format hasil: v1:<iv_hex>:<authTag_hex>:<cipher_hex>
 */
export function encryptSecret(plaintext: string, keyHex?: string): string {
  assertServerSide();
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new Error("Secret yang akan dienkripsi tidak boleh kosong.");
  }

  const key = parseEncryptionKeyHex(keyHex);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(CIPHER_ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${PREFIX}:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Mendekripsi secret berformat v1:<iv_hex>:<authTag_hex>:<cipher_hex>.
 */
export function decryptSecret(payload: string, keyHex?: string): string {
  assertServerSide();
  if (typeof payload !== "string") {
    throw new Error("Ciphertext tidak valid.");
  }

  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw new Error("Format ciphertext PWS tidak valid.");
  }

  const [, ivHex, authTagHex, cipherHex] = parts;
  if (
    !/^[0-9a-fA-F]{24}$/.test(ivHex) ||
    !/^[0-9a-fA-F]{32}$/.test(authTagHex) ||
    !/^[0-9a-fA-F]+$/.test(cipherHex) ||
    cipherHex.length % 2 !== 0
  ) {
    throw new Error("Komponen ciphertext PWS korup.");
  }

  const key = parseEncryptionKeyHex(keyHex);
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const ciphertext = Buffer.from(cipherHex, "hex");

  const decipher = crypto.createDecipheriv(CIPHER_ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * Membandingkan Bearer token secara constant-time menggunakan crypto.timingSafeEqual.
 */
export function verifyBearerSecretTimingSafe(
  authHeader: string | null | undefined,
  expectedSecret: string | null | undefined
): boolean {
  assertServerSide();
  if (!authHeader || !expectedSecret) return false;
  const trimmedExpected = expectedSecret.trim();
  if (!trimmedExpected) return false;

  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const provided = match[1].trim();
  if (!provided) return false;

  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(trimmedExpected, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
