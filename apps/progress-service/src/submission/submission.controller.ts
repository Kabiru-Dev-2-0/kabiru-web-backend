import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { PROGRESS_PATTERNS } from '@kabiru/contracts';
import { SubmissionService, type CreateGameSubmissionInput } from './submission.service';

@Controller()
export class SubmissionController {
  constructor(private readonly submissionService: SubmissionService) {}

  @MessagePattern(PROGRESS_PATTERNS.SUBMISSION_CREATE)
  createSubmission(
    @Payload() payload: { data?: CreateGameSubmissionInput } & CreateGameSubmissionInput,
  ) {
    const data = payload?.data ?? payload;
    return this.submissionService.submitGameTest(data);
  }

  @MessagePattern(PROGRESS_PATTERNS.TEST_COMPLETED_IDS)
  getCompletedTestIds(
    @Payload()
    payload: { data?: { userId: string; testIds?: string[] } } & {
      userId?: string;
      testIds?: string[];
    },
  ) {
    const data = payload?.data ?? payload;
    return this.submissionService.getCompletedTestIds({
      userId: data?.userId ?? '',
      testIds: data?.testIds,
    });
  }

  @MessagePattern(PROGRESS_PATTERNS.TEST_RECORD_HINT)
  recordHintOpened(
    @Payload()
    payload: { data?: { userId: string; testId: string; level: number } } & {
      userId?: string;
      testId?: string;
      level?: number;
    },
  ) {
    const data = payload?.data ?? payload;
    return this.submissionService.recordHintOpened({
      userId: data?.userId ?? '',
      testId: data?.testId ?? '',
      level: Number(data?.level ?? 0),
    });
  }
}
