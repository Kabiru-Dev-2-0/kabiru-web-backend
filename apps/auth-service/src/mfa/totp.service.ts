import { Injectable } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const DEFAULT_WINDOW = 1; // toleransi ±30 detik

@Injectable()
export class TotpService {
  /** Menghasilkan secret Base32 160-bit (20 bytes, standar RFC 6238). */
  generateSecret(byteLength = 20): string {
    return this.base32Encode(randomBytes(byteLength));
  }

  /** Membangun URI otpauth:// standar untuk dirender jadi QR Code di frontend. */
  buildOtpAuthUrl(params: {
    issuer: string;
    accountName: string;
    secret: string;
  }): string {
    const issuer = encodeURIComponent(params.issuer);
    const label = `${issuer}:${encodeURIComponent(params.accountName)}`;
    return `otpauth://totp/${label}?secret=${params.secret}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
  }

  /** Menghasilkan kode TOTP 6-digit untuk timestamp tertentu (dipakai juga di unit test). */
  generateCode(secret: string, timestampMs = Date.now()): string {
    const counter = Math.floor(timestampMs / 1000 / TOTP_STEP_SECONDS);
    return this.hotp(secret, counter);
  }

  /** Memverifikasi kode 6-digit dengan constant-time compare & toleransi ±1 window. */
  verifyCode(
    secret: string,
    code: string,
    options?: { timestampMs?: number; window?: number },
  ): boolean {
    const normalized = code.trim();
    if (!/^\d{6}$/.test(normalized)) {
      return false;
    }

    const timestampMs = options?.timestampMs ?? Date.now();
    const window = options?.window ?? DEFAULT_WINDOW;
    const baseCounter = Math.floor(timestampMs / 1000 / TOTP_STEP_SECONDS);
    const providedBuf = Buffer.from(normalized, 'utf8');

    for (let offset = -window; offset <= window; offset++) {
      const expected = this.hotp(secret, baseCounter + offset);
      const expectedBuf = Buffer.from(expected, 'utf8');
      if (
        expectedBuf.length === providedBuf.length &&
        timingSafeEqual(expectedBuf, providedBuf)
      ) {
        return true;
      }
    }

    return false;
  }

  private hotp(secret: string, counter: number): string {
    const key = this.base32Decode(secret);
    const counterBuf = Buffer.alloc(8);
    counterBuf.writeBigUInt64BE(BigInt(counter), 0);

    const hmac = createHmac('sha1', key).update(counterBuf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);

    const otp = binary % 10 ** TOTP_DIGITS;
    return otp.toString().padStart(TOTP_DIGITS, '0');
  }

  private base32Encode(buffer: Buffer): string {
    let bits = 0;
    let value = 0;
    let output = '';

    for (const byte of buffer) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }

    if (bits > 0) {
      output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }

    return output;
  }

  private base32Decode(input: string): Buffer {
    const cleaned = input.toUpperCase().replace(/=+$/g, '').replace(/\s+/g, '');
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];

    for (const char of cleaned) {
      const idx = BASE32_ALPHABET.indexOf(char);
      if (idx === -1) {
        throw new Error(`Karakter Base32 tidak valid: '${char}'`);
      }
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        bytes.push((value >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }

    return Buffer.from(bytes);
  }
}