import type {
  LeaderboardEntryDto,
  PublicUserProfileDto,
} from '@kabiru/contracts';

export interface UserProfileSummaryLike {
  userId: string;
  fullName?: string | null;
  avatarUrl?: string | null;
}

function normalizeText(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Menggabungkan entri leaderboard dari progress-service dengan profil pengguna.
 * Prioritas: user-service (jika ada update profil terbaru) -> fallback ke auth-service (PostgreSQL persisten).
 */
export function enrichLeaderboardEntries(
  items: LeaderboardEntryDto[],
  userProfiles: ReadonlyArray<UserProfileSummaryLike> | null | undefined,
  authProfiles: ReadonlyArray<PublicUserProfileDto> | null | undefined,
): LeaderboardEntryDto[] {
  const userMap = new Map(
    (userProfiles ?? []).map((profile) => [profile.userId, profile]),
  );
  const authMap = new Map(
    (authProfiles ?? []).map((profile) => [profile.userId, profile]),
  );

  return items.map((item) => {
    const userProf = userMap.get(item.userId);
    const authProf = authMap.get(item.userId);

    return {
      ...item,
      fullName:
        normalizeText(userProf?.fullName) ??
        normalizeText(authProf?.fullName) ??
        null,
      avatarUrl:
        normalizeText(userProf?.avatarUrl) ??
        normalizeText(authProf?.avatarUrl) ??
        null,
    };
  });
}

/**
 * Menyelaraskan profil tampilan siswa pada /students/me/profile agar tetap tersedia
 * dari PostgreSQL auth-service meskipun user-service in-memory habis di-restart.
 */
export function resolveStudentDisplayProfile(
  userProfile: { fullName?: string | null; avatarUrl?: string | null } | null | undefined,
  authProfile: PublicUserProfileDto | null | undefined,
): { fullName: string; avatarUrl: string | null } {
  return {
    fullName:
      normalizeText(userProfile?.fullName) ??
      normalizeText(authProfile?.fullName) ??
      normalizeText(authProfile?.username) ??
      'Siswa Kabiru',
    avatarUrl:
      normalizeText(userProfile?.avatarUrl) ??
      normalizeText(authProfile?.avatarUrl) ??
      null,
  };
}
