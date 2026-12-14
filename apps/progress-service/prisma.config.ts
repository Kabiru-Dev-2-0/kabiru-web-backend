import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

const serviceEnvPath = resolve(process.cwd(), '.env');
const rootEnvPath = resolve(process.cwd(), '../../.env');

if (existsSync(serviceEnvPath)) {
  process.loadEnvFile?.(serviceEnvPath);
}

if (!process.env.PROGRESS_DATABASE_URL && existsSync(rootEnvPath)) {
  process.loadEnvFile?.(rootEnvPath);
}

if (process.env.PROGRESS_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.PROGRESS_DATABASE_URL;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'bun run prisma/seed.ts',
  },
});
