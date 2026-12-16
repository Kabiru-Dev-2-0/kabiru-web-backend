import type {
  MaterialListItemDto,
  SubjectProgressContextDto,
  TopicItemDto,
  TopicProgressContextDto,
} from '@kabiru/contracts';
import { countFinishedMaterials, isTopicFinished } from './subject-progress.mapper';

function getSubjectProgress(
  context: SubjectProgressContextDto,
  completedTests: Set<string>,
) {
  const topics = context.topics;
  return {
    finished: topics.filter((topic) => isTopicFinished(topic, completedTests)).length,
    total: topics.length,
  };
}

export function attachTopicProgress(
  topics: TopicItemDto[],
  contexts: SubjectProgressContextDto[],
  completedTestIds: string[],
): TopicItemDto[] {
  const topicContexts = new Map(
    contexts.flatMap(({ topics: subjectTopics }) =>
      subjectTopics.map((topic) => [topic.topicId, topic] as const),
    ),
  );
  const completedTests = new Set(completedTestIds);
  const subjectProgressById = new Map(
    contexts.map((context) => [
      context.subjectId,
      getSubjectProgress(context, completedTests),
    ]),
  );

  return topics.map((topic) => {
    const topicContext = topicContexts.get(topic.id);
    const materials = topicContext?.materials ?? [];

    return {
      ...topic,
      subject: subjectProgressById.get(topic.subjectId) ?? { finished: 0, total: 0 },
      finished: countFinishedMaterials(materials, completedTests),
      total: materials.length,
    };
  });
}

export function attachMaterialProgress(
  materials: MaterialListItemDto[],
  contexts: TopicProgressContextDto[],
  completedTestIds: string[],
): MaterialListItemDto[] {
  const topicContext = contexts[0];
  const allMaterials = topicContext?.materials ?? [];
  const materialsById = new Map(allMaterials.map((material) => [material.materialId, material]));
  const completedTests = new Set(completedTestIds);
  const topicProgress = {
    finished: countFinishedMaterials(allMaterials, completedTests),
    total: allMaterials.length,
  };

  return materials.map((material) => {
    const testIds = materialsById.get(material.id)?.testIds ?? [];

    return {
      ...material,
      topic: topicProgress,
      finished: testIds.filter((testId) => completedTests.has(testId)).length,
      total: testIds.length,
    };
  });
}
