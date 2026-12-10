import { UserRole as PrismaUserRole } from '.prisma/auth-client';
import type { UserRole } from '@kabiru/contracts';

const TO_CONTRACT_ROLE: Record<PrismaUserRole, UserRole> = {
  [PrismaUserRole.STUDENT]: 'student',
  [PrismaUserRole.TEACHER]: 'teacher',
  [PrismaUserRole.ADMIN]: 'admin',
  [PrismaUserRole.DEVELOPER]: 'developer',
};

const TO_PRISMA_ROLE: Record<UserRole, PrismaUserRole> = {
  student: PrismaUserRole.STUDENT,
  teacher: PrismaUserRole.TEACHER,
  admin: PrismaUserRole.ADMIN,
  developer: PrismaUserRole.DEVELOPER,
};

export function toContractRole(role: PrismaUserRole): UserRole {
  return TO_CONTRACT_ROLE[role];
}

export function toPrismaRole(role: UserRole): PrismaUserRole {
  return TO_PRISMA_ROLE[role];
}

export function isDashboardRole(role: PrismaUserRole): boolean {
  return role !== PrismaUserRole.STUDENT;
}
