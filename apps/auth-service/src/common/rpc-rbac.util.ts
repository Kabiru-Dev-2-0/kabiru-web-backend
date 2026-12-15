import { RpcException } from '@nestjs/microservices';
import {
  ADMIN_ROLES,
  createServiceError,
  type ActorContext,
  type InternalRequest,
} from '@kabiru/contracts';

export function requireAdmin(rawPayload: unknown): ActorContext {
  const request =
    typeof rawPayload === 'object' && rawPayload !== null
      ? (rawPayload as InternalRequest<unknown>)
      : null;
  const actor = request?.meta?.actor;

  if (!actor || !ADMIN_ROLES.includes(actor.role)) {
    throw new RpcException(
      createServiceError({
        code: 'FORBIDDEN',
        httpStatus: 403,
        message: 'Akses ditolak. Hanya Admin yang dapat melakukan operasi ini.',
      }),
    );
  }

  return actor;
}
