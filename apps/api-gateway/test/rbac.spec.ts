import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ADMIN_ROLES } from '@kabiru/contracts';
import { requireRoles } from '../src/rbac.util';

describe('API gateway RBAC', () => {
  it('menolak siswa mengakses daftar pengguna dashboard', () => {
    assert.throws(
      () =>
        requireRoles(
          { userId: 'student-1', role: 'student' },
          ADMIN_ROLES,
          'request-1',
        ),
      (error: unknown) => {
        assert.ok(error instanceof HttpException);
        assert.equal(error.getStatus(), HttpStatus.FORBIDDEN);
        assert.match(JSON.stringify(error.getResponse()), /FORBIDDEN/);
        return true;
      },
    );
  });

  it('mengizinkan admin mengakses daftar pengguna dashboard', async () => {
    const actor = requireRoles(
      { userId: 'admin-1', role: 'admin' },
      ADMIN_ROLES,
      'request-2',
    );

    assert.equal(actor.userId, 'admin-1');
  });
});
