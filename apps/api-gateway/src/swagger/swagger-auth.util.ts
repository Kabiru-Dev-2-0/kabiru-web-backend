import { createHash, timingSafeEqual } from 'node:crypto';

export interface ApiDocsConfig {
  enabled: boolean;
  requireBasicAuth: boolean;
  username: string;
  password: string;
  blockedReason?: string;
}

/**
 * Menentukan kebijakan aktifasi /docs & /docs-json:
 * - Non-production: aktif secara default (bisa dimatikan lewat ENABLE_API_DOCS=false).
 * - Production: nonaktif secara default. Hanya aktif bila ENABLE_API_DOCS=true DAN
 *   API_DOCS_USER + API_DOCS_PASSWORD keduanya terisi (fail-closed, OWASP API9).
 */
export function resolveApiDocsConfig(
  env: Record<string, string | undefined> = process.env,
): ApiDocsConfig {
  const isProd = (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const explicitFlag = (env.ENABLE_API_DOCS ?? '').trim().toLowerCase();
  const username = (env.API_DOCS_USER ?? '').trim();
  const password = (env.API_DOCS_PASSWORD ?? '').trim();
  const hasCredentials = username.length > 0 && password.length > 0;

  if (!isProd) {
    const enabled = explicitFlag !== 'false';
    return {
      enabled,
      requireBasicAuth: enabled && hasCredentials,
      username,
      password,
    };
  }

  if (explicitFlag !== 'true') {
    return {
      enabled: false,
      requireBasicAuth: false,
      username: '',
      password: '',
    };
  }

  if (!hasCredentials) {
    return {
      enabled: false,
      requireBasicAuth: false,
      username: '',
      password: '',
      blockedReason:
        'ENABLE_API_DOCS=true di production ditolak (fail-closed) karena API_DOCS_USER atau API_DOCS_PASSWORD kosong.',
    };
  }

  return {
    enabled: true,
    requireBasicAuth: true,
    username,
    password,
  };
}

function safeEqual(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a, 'utf8').digest();
  const hashB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(hashA, hashB);
}

/**
 * Memverifikasi header HTTP Basic Auth secara constant-time.
 */
export function verifyBasicAuthHeader(
  authHeader: string | undefined,
  expectedUser: string,
  expectedPassword: string,
): boolean {
  if (!authHeader || !expectedUser || !expectedPassword) {
    return false;
  }

  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authHeader.trim());
  if (!match) {
    return false;
  }

  let decoded: string;
  try {
    decoded = Buffer.from(match[1], 'base64').toString('utf8');
  } catch {
    return false;
  }

  const separatorIndex = decoded.indexOf(':');
  if (separatorIndex < 0) {
    return false;
  }

  const providedUser = decoded.slice(0, separatorIndex);
  const providedPassword = decoded.slice(separatorIndex + 1);

  const userOk = safeEqual(providedUser, expectedUser);
  const passOk = safeEqual(providedPassword, expectedPassword);
  return userOk && passOk;
}

export interface BasicAuthRequestLike {
  headers: Record<string, string | string[] | undefined>;
}

export interface BasicAuthResponseLike {
  setHeader(name: string, value: string): unknown;
  status(code: number): { json(body: unknown): unknown };
}

export function createDocsBasicAuthMiddleware(
  username: string,
  password: string,
): (req: BasicAuthRequestLike, res: BasicAuthResponseLike, next: () => void) => void {
  return (req, res, next) => {
    const rawHeader = req.headers.authorization ?? req.headers.Authorization;
    const authHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (verifyBasicAuthHeader(authHeader, username, password)) {
      next();
      return;
    }

    res.setHeader('WWW-Authenticate', 'Basic realm="Kabiru API Docs", charset="UTF-8"');
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Kredensial Basic Auth diperlukan untuk mengakses dokumentasi API.',
      },
    });
  };
}
