import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { StreakService } from './streak.service';
import {
  AddStreakFreezeDto,
  SetDailyTargetDto,
  UpdateStreakDto,
} from './dto/update-streak.dto';
import { unwrapRpcPayload } from '../common/rpc-payload.util';

@Controller()
export class StreakController {
  constructor(private readonly streakService: StreakService) {}

  @MessagePattern('progress.streak.get')
  getUserStat(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<{ userId: string }>(rawPayload);
    return this.streakService.getUserStat(payload.userId);
  }

  @MessagePattern('progress.streak.update')
  updateStreakOnActivity(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<UpdateStreakDto>(rawPayload);
    return this.streakService.updateStreakOnActivity(payload);
  }

  @MessagePattern('progress.streak.addFreeze')
  addStreakFreeze(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<AddStreakFreezeDto>(rawPayload);
    return this.streakService.addStreakFreeze(payload);
  }

  @MessagePattern('progress.streak.setTarget')
  setDailyTarget(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<SetDailyTargetDto>(rawPayload);
    return this.streakService.setDailyTarget(payload);
  }
}
