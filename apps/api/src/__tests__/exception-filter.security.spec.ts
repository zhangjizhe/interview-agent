import { BadRequestException, HttpException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { GlobalExceptionFilter } from '../common/filters/global-exception.filter';

describe('异常响应脱敏', () => {
  beforeEach(() => { jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {}); });
  afterEach(() => jest.restoreAllMocks());
  function run(error: unknown, headersSent = false, sse = false) {
    const res: any = { headersSent, getHeader: () => sse ? 'text/event-stream' : 'application/json', status: jest.fn().mockReturnThis(), json: jest.fn(), write: jest.fn(), end: jest.fn() };
    const host: any = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', url: '/api/test?token=private', path: '/api/test' }) }) };
    new GlobalExceptionFilter().catch(error, host); return res;
  }
  it('普通异常只返回统一 500，不返回内部 message', () => {
    const res = run(new Error('database password=secret'));
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Internal server error', path: '/api/test' }));
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('secret');
  });
  it('SSE 错误不重新写 HTTP header 且隐藏内部异常', () => {
    const res = run(new Error('private internal detail'), true, true);
    expect(res.status).not.toHaveBeenCalled(); expect(res.end).toHaveBeenCalled();
    expect(res.write.mock.calls[0][0]).toContain('Internal server error');
    expect(res.write.mock.calls[0][0]).not.toContain('private');
  });
  it('已发非 SSE 响应也不泄漏', () => {
    const res = run(new Error('secret'), true);
    expect(res.write.mock.calls[0][0]).not.toContain('secret'); expect(res.end).toHaveBeenCalled();
  });
  it('额度拒绝带上剩余额度和重置时间，不带出凭据字段', () => {
    const res = run(new HttpException({ message: '本月练习额度已用完，剩余 0 场。', code: 'QUOTA_EXCEEDED', remaining: 0, resetsAt: '2027-01-01T00:00:00.000Z', resetTimezone: 'Asia/Shanghai', resetTimeLabel: '2027-01-01 08:00（北京时间）', unit: 'interview_start', apiKey: 'sk-secret' }, 429));
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'QUOTA_EXCEEDED', remaining: 0, resetsAt: '2027-01-01T00:00:00.000Z', resetTimeLabel: '2027-01-01 08:00（北京时间）' }));
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('sk-secret');
  });
  it('保留业务异常状态与安全错误码', () => {
    const res = run(new BadRequestException({ message: '输入无效', code: 'INVALID_INPUT' }));
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_INPUT', message: '输入无效' }));
  });
  it('服务端日志保留路径和异常堆栈', () => {
    run(new Error('failure'));
    expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('/api/test'), expect.stringContaining('Error: failure'));
  });
  it('非 Error 抛出值也返回统一错误', () => { const res = run({ internal: 'secret' }); expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Internal server error' })); });
  it.each([new NotFoundException('回答票据不存在'), new ServiceUnavailableException('助手状态不可用')])('redacts a valid-shaped answer capability from error paths and logs', error => {
    const ticket = `${'a'.repeat(48)}.${'b'.repeat(43)}`;
    const res: any = { headersSent: false, status: jest.fn().mockReturnThis(), json: jest.fn() };
    const host: any = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', path: `/api/portfolio-assistant/answers/${ticket}` }) }) };
    new GlobalExceptionFilter().catch(error, host);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ path: '/api/portfolio-assistant/answers/[REDACTED]' }));
    expect(JSON.stringify(res.json.mock.calls)).not.toContain(ticket);
    expect(JSON.stringify((Logger.prototype.error as jest.Mock).mock.calls)).not.toContain(ticket);
  });
});
