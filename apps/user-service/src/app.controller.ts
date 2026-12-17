import { Controller, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import {
  USER_PATTERNS,
  USER_ROLES,
  createServiceError,
  type InternalRequest,
  type ListUsersQueryDto,
  type UserRole,
} from '@kabiru/contracts';

export type SmaGrade = '10' | '11' | '12';
export type OnboardingStep = 1 | 2 | 3 | 4;

export type UserProfile = {
  id: string;
  userId: string;
  fullName: string;
  username?: string | null;
  phone?: string | null;
  avatarUrl?: string | null;
  schoolName?: string | null;
  educationLevel?: string | null;
  grade?: SmaGrade | null;
  onboardingStep: OnboardingStep;
  onboardingCompleted: boolean;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
};

const USERS = new Map<string, UserProfile>();
const logger = new Logger('UserService');

// Set untuk melacak username yang sudah dipakai (lowercase)
const TAKEN_USERNAMES = new Set<string>();

// Seed dev profiles — selaras dengan auth-service
const DEV_SEED_PROFILES: UserProfile[] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    userId: '00000000-0000-4000-8000-000000000001',
    fullName: 'Guru Penguji',
    username: 'guru_penguji',
    schoolName: 'SMA Negeri 1 Kabiru',
    educationLevel: 'SMA',
    grade: null,
    onboardingStep: 4,
    onboardingCompleted: true,
    role: 'teacher',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    userId: '00000000-0000-4000-8000-000000000002',
    fullName: 'Admin Kabiru',
    username: 'admin_kabiru',
    schoolName: 'LMS Pusat',
    educationLevel: 'SMA',
    grade: null,
    onboardingStep: 4,
    onboardingCompleted: true,
    role: 'admin',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    userId: '00000000-0000-4000-8000-000000000003',
    fullName: 'Developer Modul',
    username: 'dev_kabiru',
    schoolName: 'Lab Game Kabiru',
    educationLevel: 'SMA',
    grade: null,
    onboardingStep: 4,
    onboardingCompleted: true,
    role: 'developer',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: '00000000-0000-4000-8000-000000000004',
    userId: '00000000-0000-4000-8000-000000000004',
    fullName: 'Siswa Uji Coba',
    username: 'siswa_kabiru',
    schoolName: 'SMA Negeri 1 Kabiru',
    educationLevel: 'SMA',
    grade: '10',
    onboardingStep: 4,
    onboardingCompleted: true,
    role: 'student',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

for (const profile of DEV_SEED_PROFILES) {
  USERS.set(profile.userId, profile);
  if (profile.username) TAKEN_USERNAMES.add(profile.username.toLowerCase());
}

function unwrapPayload<T>(payload: unknown): Partial<T> {
  if (typeof payload === 'object' && payload !== null && 'data' in payload) {
    const inner = (payload as InternalRequest<T>).data;
    return (typeof inner === 'object' && inner !== null ? inner : {}) as Partial<T>;
  }
  return (typeof payload === 'object' && payload !== null ? payload : {}) as Partial<T>;
}

function validateUsername(username: string): { valid: boolean; reason?: string } {
  if (!username) return { valid: false, reason: 'Username wajib diisi.' };
  if (/[A-Z]/.test(username)) return { valid: false, reason: 'Username tidak boleh mengandung huruf besar.' };
  if (/\s/.test(username)) return { valid: false, reason: 'Username tidak boleh mengandung spasi.' };
  if (!/^[a-z0-9_]+$/.test(username)) {
    return { valid: false, reason: 'Username hanya boleh berisi huruf kecil, angka, dan garis bawah (_).' };
  }
  if (username.length < 4 || username.length > 10) {
    return { valid: false, reason: 'Gunakan 4-10 karakter tanpa spasi.' };
  }
  return { valid: true };
}

@Controller()
export class AppController {
  @MessagePattern(USER_PATTERNS.PROFILE_CREATE)
  createProfile(@Payload() rawPayload: unknown) {
    const payload = unwrapPayload<{
      userId: string;
      fullName: string;
      role: UserRole;
      phone?: string | null;
      avatarUrl?: string | null;
      schoolName?: string | null;
      educationLevel?: string | null;
    }>(rawPayload);

    const userId = payload?.userId?.trim();
    const fullName = payload?.fullName?.trim();
    const role = payload?.role;

    if (!userId || !fullName || !role || !USER_ROLES.includes(role)) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Data profil tidak valid. userId, fullName, dan role wajib diisi.',
        }),
      );
    }

    const existing = USERS.get(userId);
    if (existing) return existing;

    const now = new Date().toISOString();
    const profile: UserProfile = {
      id: userId,
      userId,
      fullName,
      username: null,
      phone: payload.phone ?? null,
      avatarUrl: payload.avatarUrl ?? null,
      schoolName: payload.schoolName ?? null,
      educationLevel: payload.educationLevel ?? null,
      grade: null,
      onboardingStep: 1,
      onboardingCompleted: false,
      role,
      createdAt: now,
      updatedAt: now,
    };

    USERS.set(userId, profile);
    logger.debug(`createProfile userId=${userId} role=${profile.role}`);
    return profile;
  }

  @MessagePattern(USER_PATTERNS.PROFILE_GET)
  getProfile(@Payload() rawPayload: unknown) {
    const payload = unwrapPayload<{ userId: string }>(rawPayload);
    const userId = payload?.userId?.trim();

    if (!userId) {
      throw new RpcException(
        createServiceError({ code: 'VALIDATION_ERROR', httpStatus: 400, message: 'userId wajib diisi.' }),
      );
    }

    const profile = USERS.get(userId);
    if (!profile) {
      throw new RpcException(
        createServiceError({ code: 'USER_PROFILE_NOT_FOUND', httpStatus: 404, message: 'Profil user tidak ditemukan.' }),
      );
    }

    return profile;
  }

  @MessagePattern(USER_PATTERNS.PROFILE_UPDATE)
  updateProfile(@Payload() rawPayload: unknown) {
    const payload = unwrapPayload<{
      userId: string;
      fullName?: string;
      phone?: string | null;
      avatarUrl?: string | null;
      schoolName?: string | null;
      educationLevel?: string | null;
      role?: UserRole;
    }>(rawPayload);

    const userId = payload?.userId?.trim();
    if (!userId) {
      throw new RpcException(
        createServiceError({ code: 'VALIDATION_ERROR', httpStatus: 400, message: 'userId wajib diisi.' }),
      );
    }

    const profile = USERS.get(userId);
    if (!profile) {
      throw new RpcException(
        createServiceError({ code: 'USER_PROFILE_NOT_FOUND', httpStatus: 404, message: 'Profil user tidak ditemukan.' }),
      );
    }

    if (payload.role && !USER_ROLES.includes(payload.role)) {
      throw new RpcException(
        createServiceError({ code: 'VALIDATION_ERROR', httpStatus: 400, message: 'Role tidak valid.' }),
      );
    }

    const updated: UserProfile = {
      ...profile,
      fullName: payload.fullName?.trim() || profile.fullName,
      phone: payload.phone !== undefined ? payload.phone : profile.phone,
      avatarUrl: payload.avatarUrl !== undefined ? payload.avatarUrl : profile.avatarUrl,
      schoolName: payload.schoolName !== undefined ? payload.schoolName : profile.schoolName,
      educationLevel: payload.educationLevel !== undefined ? payload.educationLevel : profile.educationLevel,
      role: payload.role ?? profile.role,
      updatedAt: new Date().toISOString(),
    };

    USERS.set(userId, updated);
    logger.debug(`updateProfile userId=${userId}`);
    return updated;
  }

  @MessagePattern(USER_PATTERNS.PROFILE_LIST)
  listProfiles(@Payload() rawPayload: unknown) {
    const payload = unwrapPayload<ListUsersQueryDto>(rawPayload);
    const filterRole = payload.role;
    const filterSearch = payload.search?.trim().toLowerCase();
    const filterUserIds = payload.userIds;

    let list = Array.from(USERS.values());

    if (filterUserIds?.length) {
      const userIdSet = new Set(filterUserIds);
      list = list.filter((p) => userIdSet.has(p.userId));
    }

    if (filterRole && USER_ROLES.includes(filterRole)) {
      list = list.filter((p) => p.role === filterRole);
    }

    if (filterSearch) {
      list = list.filter(
        (p) =>
          p.fullName.toLowerCase().includes(filterSearch) ||
          (p.schoolName && p.schoolName.toLowerCase().includes(filterSearch)),
      );
    }

    return list;
  }

  /**
   * PATCH user.onboarding.update
   * Menyimpan progress onboarding langkah demi langkah.
   * step 1 = schoolName, step 2 = grade, step 3 = username, step 4 = avatar + complete
   */
  @MessagePattern(USER_PATTERNS.ONBOARDING_UPDATE)
  updateOnboarding(@Payload() rawPayload: unknown) {
    const payload = unwrapPayload<{
      userId: string;
      step?: number;
      activeStep?: number;
      schoolName?: string;
      grade?: SmaGrade;
      username?: string;
      avatarUrl?: string;
      complete?: boolean;
    }>(rawPayload);

    const userId = payload?.userId?.trim();
    if (!userId) {
      throw new RpcException(
        createServiceError({ code: 'VALIDATION_ERROR', httpStatus: 400, message: 'userId wajib diisi.' }),
      );
    }

    const profile = USERS.get(userId);
    if (!profile) {
      throw new RpcException(
        createServiceError({ code: 'USER_PROFILE_NOT_FOUND', httpStatus: 404, message: 'Profil user tidak ditemukan.' }),
      );
    }

    const updated: UserProfile = { ...profile, updatedAt: new Date().toISOString() };

    // activeStep: navigasi stepper tanpa simpan data
    if (payload.activeStep !== undefined) {
      const s = Number(payload.activeStep);
      if (s >= 1 && s <= 4) updated.onboardingStep = s as OnboardingStep;
      USERS.set(userId, updated);
      return updated;
    }

    const step = Number(payload.step);

    if (step === 1) {
      const school = payload.schoolName?.trim();
      if (!school || school.length < 3) {
        throw new RpcException(
          createServiceError({ code: 'VALIDATION_ERROR', httpStatus: 400, message: 'Asal sekolah wajib diisi minimal 3 karakter.' }),
        );
      }
      updated.schoolName = school;
      updated.onboardingStep = 2;
    } else if (step === 2) {
      const grade = payload.grade;
      if (!grade || !['10', '11', '12'].includes(grade)) {
        throw new RpcException(
          createServiceError({ code: 'VALIDATION_ERROR', httpStatus: 400, message: 'Jenjang kelas tidak valid.' }),
        );
      }
      updated.grade = grade;
      updated.onboardingStep = 3;
    } else if (step === 3) {
      const username = payload.username?.trim().toLowerCase();
      const fmt = validateUsername(username ?? '');
      if (!fmt.valid) {
        throw new RpcException(
          createServiceError({ code: 'VALIDATION_ERROR', httpStatus: 400, message: fmt.reason ?? 'Username tidak valid.' }),
        );
      }
      // Cek ketersediaan (kecuali username milik user itu sendiri)
      if (TAKEN_USERNAMES.has(username!) && profile.username?.toLowerCase() !== username) {
        throw new RpcException(
          createServiceError({ code: 'CONFLICT', httpStatus: 409, message: 'Username sudah dipakai orang lain.' }),
        );
      }
      // Lepas username lama dari set jika ada
      if (profile.username) TAKEN_USERNAMES.delete(profile.username.toLowerCase());
      TAKEN_USERNAMES.add(username!);
      updated.username = username;
      updated.onboardingStep = 4;
    } else if (step === 4 || payload.complete) {
      if (payload.avatarUrl) updated.avatarUrl = payload.avatarUrl;
      if (payload.complete) {
        updated.onboardingCompleted = true;
        updated.onboardingStep = 4;
      }
    } else {
      throw new RpcException(
        createServiceError({ code: 'VALIDATION_ERROR', httpStatus: 400, message: 'step tidak valid.' }),
      );
    }

    USERS.set(userId, updated);
    logger.debug(`updateOnboarding userId=${userId} step=${step} complete=${updated.onboardingCompleted}`);
    return updated;
  }

  /**
   * user.username.check
   * Mengecek apakah username tersedia.
   */
  @MessagePattern(USER_PATTERNS.USERNAME_CHECK)
  checkUsername(@Payload() rawPayload: unknown) {
    const payload = unwrapPayload<{ userId: string; username: string }>(rawPayload);
    const username = payload?.username?.trim().toLowerCase();
    const userId = payload?.userId?.trim();

    const fmt = validateUsername(username ?? '');
    if (!fmt.valid) {
      return { username: username ?? '', valid: false, available: false, reason: fmt.reason };
    }

    // Cek apakah username dipakai orang lain (bukan user itu sendiri)
    const owner = userId ? USERS.get(userId) : null;
    const isSelf = owner?.username?.toLowerCase() === username;
    const taken = TAKEN_USERNAMES.has(username!) && !isSelf;

    return {
      username,
      valid: true,
      available: !taken,
      reason: taken ? 'Oops, username ini sudah dipakai orang lain. Silakan pilih username lain.' : undefined,
    };
  }
}
