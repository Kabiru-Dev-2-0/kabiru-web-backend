import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { TokenCryptoService } from './token-crypto.service';

describe('TokenCryptoService', () => {
  const validKeyHex = randomBytes(32).toString('hex');

  it('berhasil melakukan enkripsi dan dekripsi AES-256-GCM kembali ke plaintext asli', () => {
    const crypto = new TokenCryptoService(validKeyHex);
    const secretGoogleToken = 'ya29.a0AfB_byC-example-google-access-token';

    const encrypted = crypto.encrypt(secretGoogleToken);
    assert.ok(encrypted.startsWith('v1:'));
    assert.notEqual(encrypted, secretGoogleToken);

    const decrypted = crypto.decrypt(encrypted);
    assert.equal(decrypted, secretGoogleToken);
  });

  it('menghasilkan ciphertext berbeda untuk plaintext yang sama karena IV acak', () => {
    const crypto = new TokenCryptoService(validKeyHex);
    const token = '1//0gExampleGoogleRefreshToken';

    const first = crypto.encrypt(token);
    const second = crypto.encrypt(token);

    assert.notEqual(first, second);
    assert.equal(crypto.decrypt(first), token);
    assert.equal(crypto.decrypt(second), token);
  });

  it('gagal dekripsi jika ciphertext atau authTag dimodifikasi (tamper detection)', () => {
    const crypto = new TokenCryptoService(validKeyHex);
    const encrypted = crypto.encrypt('sensitive-oauth-token');
    const parts = encrypted.split(':');

    // Rusak bagian ciphertext
    const tampered = [parts[0], parts[1], parts[2], 'AAAA' + parts[3].slice(4)].join(':');

    assert.throws(() => crypto.decrypt(tampered));
  });

  it('menolak TOKEN_ENCRYPTION_KEY yang tidak 64 karakter hex', () => {
    const crypto = new TokenCryptoService('pendek-bukan-hex');
    assert.throws(() => crypto.encrypt('test'), /64 karakter hexadecimal/);
  });

  it('menghasilkan hash SHA-256 deterministik sepanjang 64 karakter hex', () => {
    const crypto = new TokenCryptoService(validKeyHex);
    const h1 = crypto.sha256('sample-refresh-jwt');
    const h2 = crypto.sha256('sample-refresh-jwt');

    assert.equal(h1.length, 64);
    assert.equal(h1, h2);
  });
});
