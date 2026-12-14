import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TotpService } from './totp.service';

describe('TotpService (RFC 6238)', () => {
  const totp = new TotpService();

  it('menghasilkan secret Base32 valid dan memverifikasi kode pada timestamp yang sama', () => {
    const secret = totp.generateSecret();
    const now = 1_700_000_000_000;
    const code = totp.generateCode(secret, now);

    assert.match(code, /^\d{6}$/);
    assert.equal(totp.verifyCode(secret, code, { timestampMs: now }), true);
  });

  it('menerima clock drift ±1 window (30 detik) dan menolak di luar window', () => {
    const secret = totp.generateSecret();
    const base = 1_700_000_010_000;
    const code = totp.generateCode(secret, base);

    assert.equal(totp.verifyCode(secret, code, { timestampMs: base + 30_000 }), true);
    assert.equal(totp.verifyCode(secret, code, { timestampMs: base - 30_000 }), true);
    assert.equal(totp.verifyCode(secret, code, { timestampMs: base + 90_000 }), false);
  });

  it('menolak kode bukan 6 digit atau kode salah', () => {
    const secret = totp.generateSecret();
    assert.equal(totp.verifyCode(secret, '12345'), false);
    assert.equal(totp.verifyCode(secret, 'abcdef'), false);
    assert.equal(totp.verifyCode(secret, '000000', { timestampMs: 1_700_000_000_000 }), false);
  });

  it('membangun otpauth:// URI standar untuk Google Authenticator', () => {
    const url = totp.buildOtpAuthUrl({
      issuer: 'Kabiru Dashboard',
      accountName: 'guru@kabiru.id',
      secret: 'JBSWY3DPEHPK3PXP',
    });

    assert.ok(url.includes('otpauth://totp/Kabiru%20Dashboard:guru%40kabiru.id'));
    assert.ok(url.includes('secret=JBSWY3DPEHPK3PXP'));
    assert.ok(url.includes('digits=6'));
    assert.ok(url.includes('period=30'));
  });
});
