import 'reflect-metadata';

import {
    beforeAll,
    describe,
    expect,
    mock,
    test,
} from 'bun:test';

mock.module('@nestjs/microservices', () => ({
    MessagePattern: () => () => undefined,
    Payload: () => () => undefined,
    RpcException: class RpcException {
        constructor(private readonly error: unknown) {}

        getError() {
        return this.error;
        }
    },
}));

let leaderboardQuerySchema: typeof import('@kabiru/contracts').leaderboardQuerySchema;
let LeaderboardService: typeof import('./leaderboard.service').LeaderboardService;
let LeaderboardController: typeof import('./leaderboard.controller').LeaderboardController;

beforeAll(async () => {
    ({ leaderboardQuerySchema } = await import('@kabiru/contracts'));
    ({ LeaderboardService } = await import('./leaderboard.service'));
    ({ LeaderboardController } =
    await import('./leaderboard.controller'));
});

describe('Leaderboard Query Schema', () => {
    test('should use default pagination', () => {
    expect(
        leaderboardQuerySchema.parse({}),
    ).toEqual({
        page: 1,
        limit: 20,
    });
    });

    test('should accept valid pagination', () => {
    expect(
        leaderboardQuerySchema.parse({
        page: '2',
        limit: '50',
        }),
    ).toEqual({
        page: 2,
        limit: 50,
    });
    });

    test('should reject page below 1', () => {
    expect(() =>
        leaderboardQuerySchema.parse({
        page: '0',
        limit: '10',
        }),
    ).toThrow();
    });

    test('should reject limit above 100', () => {
    expect(() =>
        leaderboardQuerySchema.parse({
        page: '1',
        limit: '101',
        }),
    ).toThrow();
    });

    test('should use defaults for empty pagination values', () => {
    expect(
        leaderboardQuerySchema.parse({ page: '', limit: '' }),
    ).toEqual({ page: 1, limit: 20 });
    });
});

describe('LeaderboardService', () => {
    test('returns an empty leaderboard', async () => {
        const prisma = { $queryRaw: async () => [] };
        const service = new LeaderboardService(prisma as never);

        await expect(
        service.getLeaderboard({ page: 1, limit: 20 }),
        ).resolves.toEqual({
        items: [],
        pagination: {
            page: 1,
            limit: 20,
            totalItems: 0,
            totalPages: 0,
        },
        });
    });

    test('supports tie ranking, pagination, and BigInt conversion', async () => {
        const prisma = {
        $queryRaw: async () => [
            { user_id: 'user-b', total_exp: 100n, position: 1n, total_items: 3n },
            { user_id: 'user-c', total_exp: 50n, position: 3n, total_items: 3n },
        ],
        };
        const service = new LeaderboardService(prisma as never);

        expect(
        await service.getLeaderboard({ page: 2, limit: 2 }),
        ).toEqual({
        items: [
            { userId: 'user-b', position: 1, totalExp: '100' },
            { userId: 'user-c', position: 3, totalExp: '50' },
        ],
        pagination: {
            page: 2,
            limit: 2,
            totalItems: 3,
            totalPages: 2,
        },
        });
    });

    test('returns a user position or null when the user has no total EXP', async () => {
        let queryStrings: readonly string[] = [];
        let queryValues: unknown[] = [];
        const prisma = {
        $queryRaw: async (query: { strings: readonly string[]; values: unknown[] }) => {
            queryStrings = query.strings;
            queryValues = query.values;
            return [{ position: 3n }];
        },
        };
        const service = new LeaderboardService(prisma as never);

        await expect(service.getUserPosition('user-1')).resolves.toBe(3);
        expect(queryStrings.join('')).toContain('CAST( AS UUID)');
        expect(queryValues).toContain('user-1');

        const emptyService = new LeaderboardService({
        $queryRaw: async () => [],
        } as never);
        await expect(emptyService.getUserPosition('user-2')).resolves.toBeNull();
    });
});

describe('LeaderboardController', () => {
    test('returns the authenticated user position', async () => {
        const controller = new LeaderboardController({
        getLeaderboard: async () => ({
            items: [],
            pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
        }),
        getUserPosition: async (userId: string) => userId === 'user-1' ? 2 : null,
        } as never);

        await expect(
        controller.getUserPosition({
            meta: { actor: { userId: 'user-1', role: 'student' } },
        }),
        ).resolves.toBe(2);
    });

    test('rejects unauthenticated position requests', async () => {
        const controller = new LeaderboardController({
        getLeaderboard: async () => ({
            items: [],
            pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
        }),
        getUserPosition: async () => null,
        } as never);

        try {
        await controller.getUserPosition({ meta: {} });
        throw new Error('Expected unauthenticated request to fail');
        } catch (error) {
        const rpcError = (error as { getError(): unknown }).getError() as {
            httpStatus: number;
        };
        expect(rpcError.httpStatus).toBe(401);
        }
    });

    test('rejects unauthenticated requests', async () => {
        const controller = new LeaderboardController({
        getLeaderboard: async () => ({
            items: [],
            pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
        }),
        } as never);

        try {
        await controller.getLeaderboard({ data: {}, meta: {} });
        throw new Error('Expected unauthenticated request to fail');
        } catch (error) {
        const rpcError = (error as { getError(): unknown }).getError() as {
            httpStatus: number;
        };
        expect(rpcError.httpStatus).toBe(401);
        }
    });

    test('rejects invalid query parameters', async () => {
        const controller = new LeaderboardController({
        getLeaderboard: async () => ({
            items: [],
            pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
        }),
        } as never);

        try {
        await controller.getLeaderboard({
            data: { page: 0, limit: 101 },
            meta: { actor: { userId: 'user-1' } },
        });
        throw new Error('Expected invalid pagination to fail');
        } catch (error) {
        const rpcError = (error as { getError(): unknown }).getError() as {
            httpStatus: number;
        };
        expect(rpcError.httpStatus).toBe(400);
        }
    });
});