import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  enrichLeaderboardEntries,
  resolveStudentDisplayProfile,
} from './leaderboard-profile.util';

describe('leaderboard-profile.util', () => {
  it('fallback ke auth-service (PostgreSQL) saat user-service in-memory kosong pasca restart VPS', () => {
    const entries = [
      {
        userId: '11111111-1111-4111-8111-111111111111',
        position: 1,
        totalExp: '320',
      },
      {
        userId: '22222222-2222-4222-8222-222222222222',
        position: 2,
        totalExp: '150',
      },
    ];

    const result = enrichLeaderboardEntries(entries, [], [
      {
        userId: '11111111-1111-4111-8111-111111111111',
        fullName: 'Harmoni Natanael',
        username: 'harmoni',
        avatarUrl: 'https://lh3.googleusercontent.com/a/harmoni',
      },
      {
        userId: '22222222-2222-4222-8222-222222222222',
        fullName: 'Marwa Aulia',
        username: 'marwa',
        avatarUrl: null,
      },
    ]);

    assert.deepEqual(result, [
      {
        userId: '11111111-1111-4111-8111-111111111111',
        position: 1,
        totalExp: '320',
        fullName: 'Harmoni Natanael',
        avatarUrl: 'https://lh3.googleusercontent.com/a/harmoni',
      },
      {
        userId: '22222222-2222-4222-8222-222222222222',
        position: 2,
        totalExp: '150',
        fullName: 'Marwa Aulia',
        avatarUrl: null,
      },
    ]);
  });

  it('memprioritaskan profil terbaru user-service namun tetap mengambil avatarUrl dari auth-service jika kosong di user-service', () => {
    const result = enrichLeaderboardEntries(
      [
        {
          userId: '11111111-1111-4111-8111-111111111111',
          position: 1,
          totalExp: '500',
        },
      ],
      [
        {
          userId: '11111111-1111-4111-8111-111111111111',
          fullName: 'Harmoni Updated',
          avatarUrl: null,
        },
      ],
      [
        {
          userId: '11111111-1111-4111-8111-111111111111',
          fullName: 'Harmoni Lama',
          username: 'harmoni',
          avatarUrl: 'https://lh3.googleusercontent.com/a/harmoni',
        },
      ],
    );

    assert.equal(result[0]?.fullName, 'Harmoni Updated');
    assert.equal(
      result[0]?.avatarUrl,
      'https://lh3.googleusercontent.com/a/harmoni',
    );
  });

  it('mengembalikan null dengan aman untuk userId orphan yang tidak ditemukan di kedua service', () => {
    const result = enrichLeaderboardEntries(
      [
        {
          userId: '99999999-9999-4999-8999-999999999999',
          position: 1,
          totalExp: '90',
        },
      ],
      [],
      [],
    );

    assert.equal(result[0]?.fullName, null);
    assert.equal(result[0]?.avatarUrl, null);
  });

  it('resolveStudentDisplayProfile fallback ke auth-service dan default nama aman jika user-service kosong', () => {
    assert.deepEqual(
      resolveStudentDisplayProfile(null, {
        userId: '11111111-1111-4111-8111-111111111111',
        fullName: 'Rika A',
        username: 'rika',
        avatarUrl: 'https://cdn.kabiru.id/rika.png',
      }),
      {
        fullName: 'Rika A',
        avatarUrl: 'https://cdn.kabiru.id/rika.png',
      },
    );

    assert.deepEqual(resolveStudentDisplayProfile(null, null), {
      fullName: 'Siswa Kabiru',
      avatarUrl: null,
    });
  });
});
