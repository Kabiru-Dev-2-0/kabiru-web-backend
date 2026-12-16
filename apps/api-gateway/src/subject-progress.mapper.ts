import type {
  MaterialProgressContextDto,
  SubjectItemDto,
  SubjectProgressContextDto,
} from '@kabiru/contracts';

export function isMaterialFinished(
  material: MaterialProgressContextDto,
  completedTestIds: Set<string>,
): boolean {
  return (
    material.testIds.length > 0 &&
    material.testIds.every((testId) => completedTestIds.has(testId))
  );
}

export function countFinishedMaterials(
  materials: MaterialProgressContextDto[],
  completedTestIds: Set<string>,
): number {
  return materials.filter((material) => isMaterialFinished(material, completedTestIds)).length;
}

export function isTopicFinished(
  topic: SubjectProgressContextDto['topics'][number],
  completedTestIds: Set<string>,
): boolean {
  return (
    topic.materials.length > 0 &&
    topic.materials.every((material) => isMaterialFinished(material, completedTestIds))
  );
}

export function attachSubjectProgress(
  subjects: SubjectItemDto[],
  contexts: SubjectProgressContextDto[],
  completedTestIds: string[],
): SubjectItemDto[] {
  const topicsBySubject = new Map(
    contexts.map(({ subjectId, topics }) => [subjectId, topics]),
  );
  const completedTests = new Set(completedTestIds);

  return subjects.map((subject) => {
    const topics = topicsBySubject.get(subject.id) ?? [];
    return {
      ...subject,
      finished: topics.filter((topic) => isTopicFinished(topic, completedTests)).length,
      total: topics.length,
    };
  });
}
