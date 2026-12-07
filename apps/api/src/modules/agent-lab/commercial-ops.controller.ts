import { Body, Controller, Get, Post } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { LlmGatewayService } from '../llm/llm.gateway.service';
import { CreditsService, PlanTier } from './credits.service';
import { OtelGenAiTracer } from './otel-genai.tracer';

@Controller('agent-lab')
@Roles('ADMIN')
export class CommercialOpsController {
  constructor(
    private readonly credits: CreditsService,
    private readonly tracer: OtelGenAiTracer,
    private readonly gateway: LlmGatewayService,
  ) {}

  @Get('billing/account')
  getBillingAccount() {
    return this.credits.getAccountSummary();
  }

  @Post('billing/grant')
  grantBillingCredits(
    @Body() body: { amountCny: number; planTier?: PlanTier; note?: string; idempotencyKey?: string },
  ) {
    return this.credits.grantCredits(body);
  }

  @Get('observability/sli')
  async getObservabilitySli() {
    const [billing, gateway] = await Promise.all([
      this.credits.getAccountSummary(),
      Promise.resolve(this.gateway.getRoutingSummary()),
    ]);
    return {
      checkedAt: new Date().toISOString(),
      gateway,
      sli: this.tracer.getSliSummary(),
      billing: {
        planTier: billing.account.planTier,
        balanceCny: billing.account.balanceCny,
        reservedCny: billing.account.reservedCny,
        totalSpentCny: billing.account.totalSpentCny,
        unitEconomics: billing.unitEconomics,
      },
    };
  }
}
