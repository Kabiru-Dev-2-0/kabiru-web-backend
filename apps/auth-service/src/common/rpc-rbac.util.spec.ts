import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { requireAdmin } from './rpc-rbac.util';

describe('auth RPC RBAC', () => {
  it('menolak actor siswa pada operasi administratif', () => {
    assert.throws(
      () =>
        requireAdmin({
          data: {},
          meta: {
            requestId: 'request-1',
            actor: { userId: 'student-1', role: 'student' },
          },
        }),
      (error: unknown) => JSON.stringify(error).includes('FORBIDDEN'),
    );
  });

  it('mengizinkan actor admin pada operasi administratif', () => {
    const actor = requireAdmin({
      data: {},
      meta: {
        requestId: 'request-2',
        actor: { userId: 'admin-1', role: 'admin' },
      },
    });

    assert.equal(actor.userId, 'admin-1');
  });
});
