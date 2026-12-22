import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { BadgeProgressService } from './badge.service';
import { AwardBadgeDto, UpdateBadgeProgressDto } from './dto/update-badge-progress.dto';
import { unwrapRpcPayload } from '../common/rpc-payload.util';

@Controller()
export class BadgeProgressController {
  constructor(private readonly badgeService: BadgeProgressService) {}

  @MessagePattern('progress.badge.get')
  getBadgeProgress(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<{ userId: string; badgeId: string }>(rawPayload);
    return this.badgeService.getBadgeProgress(payload.userId, payload.badgeId);
  }

  @MessagePattern('progress.badge.userBadges')
  getUserBadges(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<{ userId: string }>(rawPayload);
    return this.badgeService.getUserBadges(payload.userId);
  }

  @MessagePattern('progress.badge.updateProgress')
  updateBadgeProgress(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<UpdateBadgeProgressDto>(rawPayload);
    return this.badgeService.updateBadgeProgress(payload);
  }

  @MessagePattern('progress.badge.award')
  awardBadgeDirectly(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<AwardBadgeDto>(rawPayload);
    return this.badgeService.awardBadgeDirectly(payload);
  }
}
