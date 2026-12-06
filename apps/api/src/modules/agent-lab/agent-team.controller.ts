import { Body, Controller, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Roles } from '../auth/roles.decorator';
import { AgentTeamRuntimeService, TeamEventSink } from './agent-team-runtime.service';

@Controller('agent-lab/team-sessions')
@Roles('ADMIN')
export class AgentTeamController {
  constructor(private readonly teamRuntime: AgentTeamRuntimeService) {}

  private wantsSse(req: Request): boolean {
    return Boolean(req.get('accept')?.includes('text/event-stream'));
  }

  private async runWithOptionalSse<T>(
    req: Request,
    res: Response,
    work: (sink?: TeamEventSink) => Promise<T>,
  ) {
    if (!this.wantsSse(req)) {
      const result = await work();
      return res.status(200).json(result);
    }

    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    let closed = false;
    const isClosed = () => closed || Boolean(res.writableEnded) || Boolean(res.destroyed);
    const onClose = () => {
      closed = true;
    };
    res.once?.('close', onClose);

    const heartbeat = setInterval(() => {
      if (!isClosed()) {
        try {
          res.write(': ping\n\n');
          (res as any).flush?.();
        } catch {
          closed = true;
        }
      }
    }, 10_000);
    heartbeat.unref?.();

    const sink: TeamEventSink = async (event) => {
      if (isClosed()) return;
      const frame = `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
      try {
        const ok = res.write(frame);
        (res as any).flush?.();
        if (!ok) {
          await new Promise<void>((resolve) => {
            const finish = () => {
              res.off?.('drain', finish);
              res.off?.('close', finish);
              resolve();
            };
            res.once?.('drain', finish);
            res.once?.('close', finish);
          });
        }
      } catch {
        closed = true;
      }
    };

    try {
      await work(sink);
    } catch (err: any) {
      if (!isClosed()) {
        try {
          res.write(`event: error\ndata: ${JSON.stringify({ error: err?.message || 'Agent Team 执行失败' })}\n\n`);
          (res as any).flush?.();
        } catch {
          closed = true;
        }
      }
    } finally {
      clearInterval(heartbeat);
      res.off?.('close', onClose);
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  }

  @Post()
  async startSession(
    @Req() req: any,
    @Res() res: Response,
    @Body()
    body: {
      agentId: string;
      agentVersionId?: string;
      externalSessionId?: string;
      initialInput: string;
      initialState?: Record<string, unknown>;
    },
  ) {
    return this.runWithOptionalSse(req, res, (sink) =>
      this.teamRuntime.startSession(req.user.userId, body, sink),
    );
  }

  @Post(':sessionId/turns')
  async submitTurn(
    @Req() req: any,
    @Res() res: Response,
    @Param('sessionId') sessionId: string,
    @Body() body: { message: string },
  ) {
    return this.runWithOptionalSse(req, res, (sink) =>
      this.teamRuntime.submitTurn(req.user.userId, sessionId, body?.message || '', sink),
    );
  }

  @Get(':sessionId')
  getSession(@Req() req: any, @Param('sessionId') sessionId: string) {
    return this.teamRuntime.getSession(req.user.userId, sessionId);
  }

  @Get(':sessionId/events')
  readEvents(
    @Req() req: any,
    @Param('sessionId') sessionId: string,
    @Query('afterSeq') afterSeq?: string,
  ) {
    const headerId = req.get?.('last-event-id');
    const cursor = Number(afterSeq ?? headerId ?? 0);
    return this.teamRuntime.readEventsSince(
      req.user.userId,
      sessionId,
      Number.isFinite(cursor) && cursor > 0 ? Math.floor(cursor) : 0,
    );
  }
}
