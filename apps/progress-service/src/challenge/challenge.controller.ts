import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { PROGRESS_PATTERNS } from '@kabiru/contracts';
import { ChallengeProgressService } from './challenge.service';
import {
  GetChallengeProgressDto,
  SubmitChallengeGameDto,
  UpdateChallengeProgressDto,
} from './dto/update-challenge-progress.dto';
import { unwrapRpcPayload } from '../common/rpc-payload.util';

@Controller()
export class ChallengeProgressController {
  constructor(private readonly challengeService: ChallengeProgressService) {}

  @MessagePattern('progress.challenge.get')
  getProgress(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<GetChallengeProgressDto>(rawPayload);
    return this.challengeService.getProgress(payload);
  }

  @MessagePattern(PROGRESS_PATTERNS.CHALLENGE_LIST)
  getUserChallenges(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<{ userId: string; periodStart?: string }>(rawPayload);
    return this.challengeService.getUserChallenges(payload.userId, payload.periodStart);
  }

  @MessagePattern(PROGRESS_PATTERNS.CHALLENGE_UPDATE)
  updateProgress(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<UpdateChallengeProgressDto>(rawPayload);
    return this.challengeService.updateProgress(payload);
  }

  @MessagePattern(PROGRESS_PATTERNS.CHALLENGE_SUBMIT_GAME)
  submitChallengeGame(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<SubmitChallengeGameDto>(rawPayload);
    return this.challengeService.submitChallengeGame(payload);
  }
}
