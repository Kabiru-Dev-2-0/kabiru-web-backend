import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

export const TOKEN_ENCRYPTION_KEY_TOKEN = 'TOKEN_ENCRYPTION_KEY_OVERRIDE';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12; // Standar NIST untuk GCM (96-bit nonce)
const KEY_LENGTH_BYTES = 32; // 256-bit key
const FORMAT_VERSION = 'v1';

@Injectable()
export class TokenCryptoService {
  private readonly logger = new Logger(TokenCryptoService.name);
  private cachedKey: Buffer | null = null;

  constructor(
    @Optional()
    @Inject(TOKEN_ENCRYPTION_KEY_TOKEN)
    private readonly explicitKeyHex?: string,
  ) {}

  private resolveKey(): Buffer {
    if (this.cachedKey) {
      return this.cachedKey;
    }

    const rawHex = (
      this.explicitKeyHex ??
      process.env.TOKEN_ENCRYPTION_KEY ??
      ''
    ).trim();

    if (!rawHex) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error(
          'TOKEN_ENCRYPTION_KEY wajib dikonfigurasi (64 karakter hex) pada environment production.',
        );
      }

      this.logger.warn(
        'TOKEN_ENCRYPTION_KEY belum diset; menggunakan fallback key khusus development. Wajib set di .env!',
      );
      this.cachedKey = createHash('sha256')
        .update('kabiru-dev-token-encryption-fallback-key')
        .digest();
      return this.cachedKey;
    }

    if (!/^[0-9a-fA-F]{64}$/.test(rawHex)) {
      throw new Error(
        'TOKEN_ENCRYPTION_KEY tidak valid: harus berupa 64 karakter hexadecimal (32 bytes).',
      );
    }

    const key = Buffer.from(rawHex, 'hex');
    if (key.byteLength !== KEY_LENGTH_BYTES) {
      throw new Error('TOKEN_ENCRYPTION_KEY harus tepat 32 bytes.');
    }

    this.cachedKey = key;
    return this.cachedKey;
  }

  /**
   * Enkripsi token sensitif (Google access_token / refresh_token) menggunakan AES-256-GCM
   * agar aman at-rest di PostgreSQL sekaligus mendeteksi modifikasi data (authTag).
   */
  encrypt(plaintext: string): string {
    const key = this.resolveKey();
    const iv = randomBytes(IV_LENGTH_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv);

    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return [
      FORMAT_VERSION,
      iv.toString('base64'),
      authTag.toString('base64'),
      ciphertext.toString('base64'),
    ].join(':');
  }

  /**
   * Dekripsi token dari format `v1:<iv>:<authTag>:<ciphertext>`.
   */
  decrypt(encrypted: string): string {
    const parts = encrypted.split(':');
    if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
      throw new Error('Format token terenkripsi tidak dikenali.');
    }

    const [, ivB64, authTagB64, ciphertextB64] = parts;
    const key = this.resolveKey();
    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(authTagB64, 'base64');
    const ciphertext = Buffer.from(ciphertextB64, 'base64');

    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return plaintext.toString('utf8');
  }

  /**
   * Hash satu arah SHA-256 (64 char hex) untuk menyimpan refresh token Kabiru di DB.
   */
  sha256(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }
}
