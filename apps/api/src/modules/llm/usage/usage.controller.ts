import { Controller, Get, Req } from '@nestjs/common';
import { UsageService } from './usage.service';

@Controller('usage')
export class UsageController {
  constructor(private usage: UsageService) {}

  /** 身份只取登录会话。查询参数里的 userId 不会被读取。 */
  @Get('summary')
  async summary(@Req() req: any) {
    return this.usage.summary(req.user.userId);
  }
}
