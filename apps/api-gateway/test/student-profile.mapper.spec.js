"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const bun_test_1 = require("bun:test");
const student_profile_mapper_1 = require("../src/student-profile.mapper");
(0, bun_test_1.describe)('mapStudentProfile', () => {
    (0, bun_test_1.test)('maps daily challenge progress and ignores challenges from other periods', () => {
        const dailyChallenge = {
            id: 'daily-1',
            code: 'DAILY_1',
            type: 'test_count',
            educationLevelCode: 'SMA',
            title: 'Selesaikan satu latihan',
            description: null,
            period: 'daily',
            gameModuleVersionId: null,
            maxScore: null,
            isActive: true,
            tiers: [
                { id: 'tier-1', tier: 'bronze', threshold: 1, rewardExp: 10, badge: null },
                { id: 'tier-2', tier: 'silver', threshold: 2, rewardExp: 20, badge: null },
            ],
        };
        const weeklyChallenge = {
            ...dailyChallenge,
            id: 'weekly-1',
            code: 'WEEKLY_1',
            period: 'weekly',
        };
        (0, bun_test_1.expect)((0, student_profile_mapper_1.mapStudentProfile)({
            profile: { fullName: 'Siswa', avatarUrl: null },
            ranks: [{ menu: 'math', averagePoint: '85.5', rankTier: { name: 'Gold' } }],
            position: 4,
            challenges: [dailyChallenge, weeklyChallenge],
            challengeProgress: [
                { challengeId: dailyChallenge.id, periodStart: '2026-12-13T00:00:00.000Z', currentValue: 1 },
                { challengeId: weeklyChallenge.id, periodStart: '2026-12-13T00:00:00.000Z', currentValue: 2 },
            ],
            streak: { currentStreak: 6 },
            exp: {
                totalExp: 250,
                currentLevel: { name: 'Level 2' },
                nextLevel: { name: 'Level 3' },
                expToNextLevel: 50,
            },
            today: '2026-12-13',
        })).toEqual({
            name: 'Siswa',
            avatarUrl: null,
            rank: { name: 'Gold', menu: 'math', averagePoint: 85.5 },
            position: 4,
            challengesToday: {
                completed: 1,
                total: 1,
                items: [
                    {
                        id: 'daily-1',
                        code: 'DAILY_1',
                        title: 'Selesaikan satu latihan',
                        description: null,
                        progress: 1,
                        target: 1,
                        completed: true,
                    },
                ],
            },
            streak: 6,
            exp: {
                total: 250,
                currentLevel: 'Level 2',
                nextLevel: 'Level 3',
                toNextLevel: 50,
            },
        });
    });
    (0, bun_test_1.test)('provides null rank and zero daily challenges when data is absent', () => {
        (0, bun_test_1.expect)((0, student_profile_mapper_1.mapStudentProfile)({
            profile: { fullName: 'Siswa' },
            ranks: [],
            position: null,
            challenges: [],
            challengeProgress: [],
            streak: { currentStreak: 0 },
            exp: { totalExp: 0, currentLevel: null, nextLevel: null, expToNextLevel: 0 },
            today: '2026-12-13',
        })).toMatchObject({
            rank: null,
            position: null,
            challengesToday: { completed: 0, total: 0, items: [] },
            streak: 0,
            exp: { total: 0, currentLevel: null, nextLevel: null, toNextLevel: 0 },
        });
    });
});
//# sourceMappingURL=student-profile.mapper.spec.js.map