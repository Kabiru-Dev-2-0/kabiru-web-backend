import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { ChallengeProgressService } from './challenge.service';
import {
  GetChallengeProgressDto,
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

  @MessagePattern('progress.challenge.list')
  getUserChallenges(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<{ userId: string; periodStart?: string }>(rawPayload);
    return this.challengeService.getUserChallenges(payload.userId, payload.periodStart);
  }

  @MessagePattern('progress.challenge.update')
  updateProgress(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<UpdateChallengeProgressDto>(rawPayload);
    return this.challengeService.updateProgress(payload);
  }
}
