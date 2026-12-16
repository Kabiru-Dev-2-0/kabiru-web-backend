import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  attachMaterialProgress,
  attachTopicProgress,
} from './topic-progress.mapper';

describe('learning progress mappers', () => {
  const topics = [
    {
      id: 'topic-1',
      subjectId: 'subject-1',
      subjectName: 'Informatika',
      number: 1,
      title: 'Dasar',
      description: null,
      coverAsset: null,
      status: 'published' as const,
      publishedMaterialCount: 2,
    },
    {
      id: 'topic-2',
      subjectId: 'subject-1',
      subjectName: 'Informatika',
      number: 2,
      title: 'Lanjutan',
      description: null,
      coverAsset: null,
      status: 'published' as const,
      publishedMaterialCount: 0,
    },
  ];

  const contexts = [
    {
      subjectId: 'subject-1',
      topics: [
        {
          topicId: 'topic-1',
          materials: [
            { materialId: 'material-1', testIds: ['test-1', 'test-2'] },
            { materialId: 'material-2', testIds: ['test-3'] },
          ],
        },
        { topicId: 'topic-2', materials: [] },
      ],
    },
  ];

  it('counts completed materials per topic and aggregates the subject over all its topics', () => {
    const result = attachTopicProgress(topics.slice(0, 1), contexts, [
      'test-1',
      'test-2',
      'test-3',
    ]);

    assert.deepEqual(
      result.map(({ subject, finished, total }) => ({ subject, finished, total })),
      [{ subject: { finished: 1, total: 2 }, finished: 2, total: 2 }],
    );
  });

  it('counts completed tests per material and reports its topic material summary', () => {
    const materials = [
      {
        id: 'material-1',
        topicId: 'topic-1',
        number: 1,
        title: 'Materi 1',
        description: null,
        learningOutcome: null,
        summary: null,
        coverAsset: null,
        status: 'published' as const,
        publishedTestCount: 2,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'material-2',
        topicId: 'topic-1',
        number: 2,
        title: 'Materi 2',
        description: null,
        learningOutcome: null,
        summary: null,
        coverAsset: null,
        status: 'published' as const,
        publishedTestCount: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const result = attachMaterialProgress(
      materials,
      [
        {
          topicId: 'topic-1',
          materials: [
            { materialId: 'material-1', testIds: ['test-1', 'test-2'] },
            { materialId: 'material-2', testIds: ['test-3'] },
          ],
        },
      ],
      ['test-1', 'test-3'],
    );

    assert.deepEqual(
      result.map(({ topic, finished, total }) => ({ topic, finished, total })),
      [
        { topic: { finished: 1, total: 2 }, finished: 1, total: 2 },
        { topic: { finished: 1, total: 2 }, finished: 1, total: 1 },
      ],
    );
  });
});
