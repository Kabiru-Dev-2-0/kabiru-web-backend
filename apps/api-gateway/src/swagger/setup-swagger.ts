import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { enrichOpenApiDocument } from './openapi.enricher';
import {
  createDocsBasicAuthMiddleware,
  resolveApiDocsConfig,
} from './swagger-auth.util';

const logger = new Logger('ApiDocs');

/**
 * Mendaftarkan Swagger UI di `/docs` dan OpenAPI JSON di `/docs-json`
 * (di luar global prefix `/v1`).
 *
 * Kebijakan keamanan:
 * - Non-production: aktif secara default.
 * - Production: nonaktif secara default; hanya aktif bila `ENABLE_API_DOCS=true`
 *   DAN `API_DOCS_USER` + `API_DOCS_PASSWORD` terisi (Basic Auth wajib).
 */
export function setupSwaggerDocs(app: NestExpressApplication): void {
  const docsConfig = resolveApiDocsConfig(process.env);

  if (!docsConfig.enabled) {
    if (docsConfig.blockedReason) {
      logger.warn(docsConfig.blockedReason);
    }
    return;
  }

  if (docsConfig.requireBasicAuth) {
    const basicAuth = createDocsBasicAuthMiddleware(
      docsConfig.username,
      docsConfig.password,
    );
    app.use('/docs', basicAuth as never);
    app.use('/docs-json', basicAuth as never);
  }

  const builder = new DocumentBuilder()
    .setTitle('Kabiru Backend API Gateway')
    .setDescription(
      [
        'Dokumentasi REST API interaktif untuk **Kabiru Web 2.0** (LMS Siswa & Dashboard Studio/CMS).',
        '',
        '### Autentikasi',
        '1. Panggil `POST /v1/auth/login` untuk mendapatkan `accessToken`.',
        '2. Klik tombol **Authorize** di kanan atas lalu masukkan token JWT (tanpa prefix `Bearer`).',
        '3. Spec mentah OpenAPI 3.0 tersedia di `/docs-json` (dapat langsung di-import ke Postman / Insomnia).',
      ].join('\n'),
    )
    .setVersion('2.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Masukkan JWT accessToken hasil login (tanpa kata "Bearer").',
      },
      'bearerAuth',
    )
    .build();

  const rawDocument = SwaggerModule.createDocument(app, builder);
  const enrichedDocument = enrichOpenApiDocument(rawDocument);

  SwaggerModule.setup('docs', app, enrichedDocument, {
    useGlobalPrefix: false,
    jsonDocumentUrl: 'docs-json',
    customSiteTitle: 'Kabiru API Docs',
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'none',
      filter: true,
      tagsSorter: 'alpha',
      displayRequestDuration: true,
    },
  });

  logger.log(
    `Swagger UI aktif di /docs (JSON: /docs-json)${docsConfig.requireBasicAuth ? ' [Basic Auth protected]' : ' [dev mode]'}`,
  );
}
