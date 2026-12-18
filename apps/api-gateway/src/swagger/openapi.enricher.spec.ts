import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OpenAPIObject } from '@nestjs/swagger';
import {
  enrichOpenApiDocument,
  resolveSecurityForEndpoint,
  resolveTagForPath,
} from './openapi.enricher';
import {
  createDocsBasicAuthMiddleware,
  resolveApiDocsConfig,
  verifyBasicAuthHeader,
} from './swagger-auth.util';

describe('swagger-auth.util', () => {
  it('enables docs by default in development without Basic Auth', () => {
    const cfg = resolveApiDocsConfig({ NODE_ENV: 'development' });
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.requireBasicAuth, false);
  });

  it('allows disabling docs in development with ENABLE_API_DOCS=false', () => {
    const cfg = resolveApiDocsConfig({
      NODE_ENV: 'development',
      ENABLE_API_DOCS: 'false',
    });
    assert.equal(cfg.enabled, false);
  });

  it('disables docs by default in production', () => {
    const cfg = resolveApiDocsConfig({ NODE_ENV: 'production' });
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.blockedReason, undefined);
  });

  it('fails closed in production if ENABLE_API_DOCS=true without Basic Auth credentials', () => {
    const cfg = resolveApiDocsConfig({
      NODE_ENV: 'production',
      ENABLE_API_DOCS: 'true',
    });
    assert.equal(cfg.enabled, false);
    assert.ok(cfg.blockedReason && cfg.blockedReason.includes('fail-closed'));
  });

  it('enables docs with mandatory Basic Auth in production when credentials are set', () => {
    const cfg = resolveApiDocsConfig({
      NODE_ENV: 'production',
      ENABLE_API_DOCS: 'true',
      API_DOCS_USER: 'kabiru-docs',
      API_DOCS_PASSWORD: 'secret:with:colon',
    });
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.requireBasicAuth, true);
    assert.equal(cfg.username, 'kabiru-docs');
    assert.equal(cfg.password, 'secret:with:colon');
  });

  it('verifies Basic Auth header securely including passwords containing colons', () => {
    const validHeader = `Basic ${Buffer.from('admin:p@ss:word').toString('base64')}`;
    const wrongPass = `Basic ${Buffer.from('admin:wrong').toString('base64')}`;

    assert.equal(verifyBasicAuthHeader(validHeader, 'admin', 'p@ss:word'), true);
    assert.equal(verifyBasicAuthHeader(wrongPass, 'admin', 'p@ss:word'), false);
    assert.equal(verifyBasicAuthHeader('Bearer some-jwt', 'admin', 'p@ss:word'), false);
    assert.equal(verifyBasicAuthHeader(undefined, 'admin', 'p@ss:word'), false);
  });

  it('returns 401 + WWW-Authenticate on invalid Basic Auth and calls next on valid', () => {
    const middleware = createDocsBasicAuthMiddleware('docs-user', 'docs-pass');

    let statusCode = 0;
    let wwwAuth = '';
    let nextCalled = false;

    middleware(
      { headers: {} },
      {
        setHeader(name, value) {
          if (name === 'WWW-Authenticate') wwwAuth = value;
        },
        status(code) {
          statusCode = code;
          return { json: () => {} };
        },
      },
      () => {
        nextCalled = true;
      },
    );

    assert.equal(statusCode, 401);
    assert.match(wwwAuth, /^Basic realm=/);
    assert.equal(nextCalled, false);

    const validHeader = `Basic ${Buffer.from('docs-user:docs-pass').toString('base64')}`;
    middleware(
      { headers: { authorization: validHeader } },
      {
        setHeader: () => {},
        status: () => ({ json: () => {} }),
      },
      () => {
        nextCalled = true;
      },
    );

    assert.equal(nextCalled, true);
  });
});

describe('openapi.enricher', () => {
  it('maps domain tags accurately across endpoints', () => {
    assert.equal(resolveTagForPath('/v1/health', 'get'), 'Health');
    assert.equal(resolveTagForPath('/v1/auth/login', 'post'), 'Auth & MFA');
    assert.equal(resolveTagForPath('/v1/students/me/profile', 'get'), 'Users & Profile');
    assert.equal(resolveTagForPath('/v1/learning/subjects', 'get'), 'Learning (Student)');
    assert.equal(resolveTagForPath('/v1/learning/quizzes/{testId}/submit', 'post'), 'Learning (Student)');
    assert.equal(resolveTagForPath('/v1/learning/subjects', 'post'), 'Learning (Authoring & Assets)');
    assert.equal(resolveTagForPath('/v1/learning/materials/{materialId}/authoring', 'get'), 'Learning (Authoring & Assets)');
    assert.equal(resolveTagForPath('/v1/game/modules', 'get'), 'Game Module Studio');
    assert.equal(resolveTagForPath('/v1/ai/chat', 'post'), 'AI Service');
    assert.equal(resolveTagForPath('/v1/progress/leaderboard', 'get'), 'Progress & Gamification');
  });

  it('classifies public, optional-auth, and protected endpoints correctly', () => {
    assert.deepEqual(resolveSecurityForEndpoint('post', '/v1/auth/login'), []);
    assert.deepEqual(resolveSecurityForEndpoint('get', '/v1/learning/subjects'), [
      {},
      { bearerAuth: [] },
    ]);
    assert.deepEqual(resolveSecurityForEndpoint('post', '/v1/users'), [
      { bearerAuth: [] },
    ]);
    assert.deepEqual(
      resolveSecurityForEndpoint('post', '/v1/learning/quizzes/{testId}/submit'),
      [{ bearerAuth: [] }],
    );
  });

  it('enriches OpenAPI document, strips noise params, and marks deprecated routes', () => {
    const sampleDoc: OpenAPIObject = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {
        '/v1/auth/login': {
          post: {
            responses: { '201': { description: 'OK' } },
            parameters: [
              { name: 'headers', in: 'header', required: false },
            ],
          },
        },
        '/v1/learning/curricula': {
          get: {
            responses: { '200': { description: 'OK' } },
            parameters: [
              { name: 'query', in: 'query', required: false },
              { name: 'headers', in: 'header', required: false },
            ],
          },
        },
        '/v1/users': {
          post: {
            responses: { '201': { description: 'Created' } },
            parameters: [{ name: 'headers', in: 'header', required: false }],
          },
        },
      },
    };

    const enriched = enrichOpenApiDocument(sampleDoc);

    assert.ok(enriched.components?.schemas?.ApiSuccessEnvelope);
    assert.ok(enriched.components?.schemas?.ApiErrorEnvelope);

    const loginOp = enriched.paths['/v1/auth/login']?.post;
    assert.deepEqual(loginOp?.tags, ['Auth & MFA']);
    assert.deepEqual(loginOp?.security, []);
    assert.equal(loginOp?.parameters?.length, 0);
    assert.ok(loginOp?.requestBody);

    const curriculaOp = enriched.paths['/v1/learning/curricula']?.get;
    assert.equal(curriculaOp?.deprecated, true);
    assert.equal(
      curriculaOp?.parameters?.some((p) => 'name' in p && p.name === 'level'),
      true,
    );
    assert.equal(
      curriculaOp?.parameters?.some((p) => 'name' in p && p.name === 'query'),
      false,
    );

    const createUserOp = enriched.paths['/v1/users']?.post;
    assert.deepEqual(createUserOp?.security, [{ bearerAuth: [] }]);
    assert.ok(createUserOp?.responses?.['401']);
    assert.ok(createUserOp?.responses?.['403']);
    assert.match(createUserOp?.description ?? '', /`admin`/);
  });
});
