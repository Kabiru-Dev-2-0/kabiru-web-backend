import {
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import type { ActorContext, UserRole } from '@kabiru/contracts';

export function requireRoles(
  actor: ActorContext | null,
  allowedRoles: readonly UserRole[],
  requestId: string,
): ActorContext {
  if (!actor) {
    throw new UnauthorizedException({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Autentikasi diperlukan untuk mengakses resource ini.',
      },
      meta: { requestId },
    });
  }

  if (!allowedRoles.includes(actor.role)) {
    throw new HttpException(
      {
        error: {
          code: 'FORBIDDEN',
          message: 'Role tidak diizinkan melakukan operasi ini.',
        },
        meta: { requestId },
      },
      HttpStatus.FORBIDDEN,
    );
  }

  return actor;
}
