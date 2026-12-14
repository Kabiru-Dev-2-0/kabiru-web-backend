import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { RankService } from './rank.service';
import { CreateRankTierDto, UpdateRankDto } from './dto/update-rank.dto';
import { unwrapRpcPayload } from '../common/rpc-payload.util';

@Controller()
export class RankController {
  constructor(private readonly rankService: RankService) {}

  @MessagePattern('progress.rank.get')
  getUserRank(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<{ userId: string; menu: string }>(rawPayload);
    return this.rankService.getUserRank(payload.userId, payload.menu);
  }

  @MessagePattern('progress.rank.list')
  getUserRanks(@Payload() rawPayload: unknown) {
    const payload = unwrapRpcPayload<{ userId: string }>(rawPayload);
    return this.rankService.getUserRanks(payload.userId);
  }

  @MessagePattern('progress.rank.tiers')
  getRankTiers() {
    return this.rankService.getRankTiers();
  }

  @MessagePattern('progress.rank.createTier')
  createRankTier(@Payload() payload: CreateRankTierDto) {
    return this.rankService.createRankTier(payload);
  }

  @MessagePattern('progress.rank.update')
  updateUserRank(@Payload() payload: UpdateRankDto) {
    return this.rankService.updateUserRank(payload);
  }
}
