import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { attachSubjectProgress } from './subject-progress.mapper';

describe('attachSubjectProgress', () => {
  it('counts only topics whose non-empty materials have all tests completed', () => {
    const subjects = [
      {
        id: 'subject-1',
        educationLevelId: 'level-1',
        educationLevelCode: 'SMA' as const,
        name: 'Informatika',
        publishedTopicCount: 4,
      },
      {
        id: 'subject-2',
        educationLevelId: 'level-1',
        educationLevelCode: 'SMA' as const,
        name: 'Matematika',
        publishedTopicCount: 0,
      },
    ];

    const result = attachSubjectProgress(
      subjects,
      [
        {
          subjectId: 'subject-1',
          topics: [
            {
              topicId: 'topic-finished',
              materials: [
                { materialId: 'material-1', testIds: ['test-1', 'test-2'] },
                { materialId: 'material-2', testIds: ['test-3'] },
              ],
            },
            {
              topicId: 'topic-partial',
              materials: [{ materialId: 'material-3', testIds: ['test-4', 'test-5'] }],
            },
            {
              topicId: 'topic-no-tests',
              materials: [{ materialId: 'material-4', testIds: [] }],
            },
            { topicId: 'topic-no-materials', materials: [] },
          ],
        },
      ],
      ['test-1', 'test-2', 'test-3', 'test-4'],
    );

    assert.deepEqual(result.map(({ finished, total }) => ({ finished, total })), [
      { finished: 1, total: 4 },
      { finished: 0, total: 0 },
    ]);
  });
});
