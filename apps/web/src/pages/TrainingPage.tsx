import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleDot, Play, RefreshCw } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { safeJson } from '../utils/safeJson';
import { getSession } from '../utils/auth';
import { beginInterviewStart, clearInterviewStartReceipt, practiceStartRequestInit } from '../utils/interview-start';
import type { TargetJob } from '../utils/training';

interface TrainingRecommendation {
  id: string;
  targetJobId: string;
  targetJobProfileVersion: number;
  skillId: string;
  objective: string;
  prompts: string[];
  expectedEvidence: string[];
  status: 'READY' | 'COMPLETED' | 'RETEST_STARTED';
  skill: { id: string; name: string; slug: string };
  targetJob: { id: string; title: string; level: string | null; profileVersion: number };
  sourceEvidence: {
    reason: string | null;
    missingEvidence: string[] | null;
    recommendation: string | null;
  };
  attempts: Array<{ id: string; completedAt: string; retestInterviewId: string | null }>;
}

async function requireJson(response: Response, fallback: string) {
  const data = await safeJson(response);
  if (!response.ok || data?._error) {
    const error = new Error(data?.message || fallback) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return data;
}

// A query owns the full response lifetime, including body consumption. Racing the
// signal also protects against transports that do not reject on cancellation.
async function readTrainingArray<T>(url: string, signal: AbortSignal, fallback: string): Promise<T[]> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) controller.abort();
  const timer = setTimeout(abort, 60_000);
  let rejectWait!: () => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectWait = () => reject(new Error('读取等待超时或已取消，请重新加载。'));
    controller.signal.addEventListener('abort', rejectWait, { once: true });
    if (controller.signal.aborted) rejectWait();
  });
  try {
    return await Promise.race([
      fetch(url, { signal: controller.signal }).then(async response => {
        const data = await requireJson(response, fallback);
        if (!Array.isArray(data)) throw new Error(fallback);
        return data as T[];
      }),
      aborted,
    ]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', rejectWait);
  }
}

export function TrainingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const jobsQuery = useQuery({
    queryKey: ['target-jobs', 'training'],
    retry: false,
    queryFn: ({ signal }) => readTrainingArray<TargetJob>('/api/interview/target-jobs', signal, '无法读取目标岗位'),
  });
  const activeJob = jobsQuery.data?.find((job) => job.isActive);
  const recommendationsQuery = useQuery({
    queryKey: ['training-recommendations', activeJob?.id, activeJob?.profileVersion],
    enabled: Boolean(activeJob),
    retry: false,
    queryFn: ({ signal }) => readTrainingArray<TrainingRecommendation>(
      `/api/interview/training-recommendations?targetJobId=${encodeURIComponent(activeJob!.id)}`, signal, '无法读取训练建议',
    ),
  });
  const [pendingAction, setPendingAction] = useState<{ id: string; kind: 'complete' | 'retest' } | null>(null);
  const [actionError, setActionError] = useState('');
  const actionBusy = useRef(false);
  const actionScope = useRef<object>({});
  const actionRequests = useRef(new Map<AbortController, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    actionScope.current = {};
    actionBusy.current = false;
    setPendingAction(null);
    setActionError('');
    return () => {
      actionScope.current = {};
      actionBusy.current = false;
      for (const [controller, timer] of actionRequests.current) { clearTimeout(timer); controller.abort(); }
      actionRequests.current.clear();
    };
  }, [activeJob?.id, activeJob?.profileVersion]);

  const requestAction = async (url: string, init: RequestInit, fallback: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    actionRequests.current.set(controller, timer);
    let rejectWait!: () => void;
    const aborted = new Promise<never>((_resolve, reject) => {
      rejectWait = () => {
        const error = new Error('训练请求等待超时（60 秒），结果尚未确认。请更新建议后核验。');
        error.name = 'TrainingActionTimeoutError';
        reject(error);
      };
      controller.signal.addEventListener('abort', rejectWait, { once: true });
    });
    try {
      return await Promise.race([
        fetch(url, { ...init, signal: controller.signal }).then(response => requireJson(response, fallback)),
        aborted,
      ]);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', rejectWait);
      actionRequests.current.delete(controller);
    }
  };

  const refreshRecommendations = useMutation({
    mutationFn: async ({ jobId }: { jobId: string; scope: object }) => requestAction(
      `/api/interview/target-jobs/${encodeURIComponent(jobId)}/training-recommendations/refresh`, { method: 'POST' },
      '无法更新训练建议',
    ),
    onSuccess: async (_data, { jobId }) => {
      await queryClient.invalidateQueries({ queryKey: ['training-recommendations', jobId] });
    },
    onSettled: (_data, _error, { scope }) => {
      if (actionScope.current === scope) actionBusy.current = false;
    },
  });
  const refreshError = refreshRecommendations.error instanceof Error && refreshRecommendations.error.name === 'TrainingActionTimeoutError'
    ? refreshRecommendations.error.message : '暂时无法更新训练建议，请稍后重试。';
  const refreshPending = refreshRecommendations.isPending && refreshRecommendations.variables?.scope === actionScope.current;
  const refresh = () => {
    if (actionBusy.current || !activeJob) return;
    actionBusy.current = true;
    setActionError('');
    refreshRecommendations.mutate({ jobId: activeJob.id, scope: actionScope.current });
  };

  const performAction = async (kind: 'complete' | 'retest', recommendation: TrainingRecommendation) => {
    if (actionBusy.current || refreshPending) return;
    const scope = actionScope.current;
    actionBusy.current = true;
    setPendingAction({ id: recommendation.id, kind });
    setActionError('');
    const userId = getSession()?.userId || '';
    try {
      if (activeJob?.id !== recommendation.targetJobId || activeJob.profileVersion !== recommendation.targetJobProfileVersion) throw new Error('当前岗位已变化，请更新建议后核验。');
      const started = kind === 'retest' ? beginInterviewStart(userId, {
        mode: 'SKILL_PRACTICE',
        targetJobId: recommendation.targetJobId,
        practiceSkillId: recommendation.skillId,
        trainingRecommendationId: recommendation.id,
      }) : null;
      if (started && 'blocked' in started) throw new Error('上一次练习创建尚未核对，不能换一场。请到练习页确认后再创建。');
      const data = await requestAction(
        kind === 'complete' ? `/api/interview/training-recommendations/${recommendation.id}/complete` : '/api/interview/start',
        kind === 'complete' || !started || !('key' in started)
          ? { method: 'POST' }
          : practiceStartRequestInit(started.key, started.body),
        '训练操作失败，请更新建议后核验。',
      );
      if (actionScope.current !== scope) return;
      const valid = kind === 'complete'
        ? typeof data?.id === 'string' && Boolean(data.id.trim()) && data.recommendationId === recommendation.id
        : typeof data?.interviewId === 'string' && Boolean(data.interviewId.trim())
          && data.interview?.id === data.interviewId && data.interview.targetJobId === recommendation.targetJobId
          && data.interview.practiceSkillId === recommendation.skillId && data.interview.mode === 'SKILL_PRACTICE';
      if (!valid) throw new Error('训练操作结果未确认，请更新建议后核验。');
      if (kind === 'retest') clearInterviewStartReceipt(userId);
      await queryClient.invalidateQueries({ queryKey: ['training-recommendations', recommendation.targetJobId] });
      if (actionScope.current === scope && kind === 'retest') navigate(`/interview/${encodeURIComponent(data.interviewId)}`);
    } catch (error) {
      if (kind === 'retest' && error instanceof Error && (error as Error & { status?: number }).status === 429) clearInterviewStartReceipt(userId);
      if (actionScope.current === scope) setActionError(error instanceof Error ? error.message : '训练操作失败，请更新建议后核验。');
    } finally {
      if (actionScope.current === scope) { actionBusy.current = false; setPendingAction(null); }
    }
  };

  if (jobsQuery.isLoading || recommendationsQuery.isLoading) {
    return <div className="studio-page"><p role="status" className="studio-card studio-empty"><span className="page-spinner-ring" aria-hidden="true" />正在加载训练建议...</p></div>;
  }
  if (jobsQuery.isError || recommendationsQuery.isError) {
    const failedQuery = jobsQuery.isError ? jobsQuery : recommendationsQuery;
    return <div className="studio-page"><section className="studio-card studio-empty">
      <p role="alert">训练建议暂时无法加载。请重新加载核验最新状态。</p>
      <button type="button" disabled={failedQuery.isFetching} onClick={() => void failedQuery.refetch()} className="studio-button secondary">
        {failedQuery.isFetching ? '正在重新加载' : '重新加载'}
      </button>
    </section></div>;
  }
  if (!activeJob) {
    return <div className="studio-page"><header className="studio-page-heading"><p className="studio-eyebrow">TRAIN / 定向训练</p><h1>训练建议</h1><p>训练来自正式面试中的技能证据，先明确准备方向。</p></header><section className="studio-card studio-empty"><CircleDot size={28} aria-hidden="true"/><h2>请先设置当前目标岗位。</h2><p>设置岗位后完成一次模拟面试，再根据评价生成可追溯的训练建议。</p><Link to="/prepare/jobs" className="studio-button primary">设置目标岗位</Link><Link to="/interviews" className="studio-button secondary">查看面试记录</Link></section></div>;
  }

  const recommendations = recommendationsQuery.data || [];
  return (
    <div className="studio-page workspace-page">
      <header className="training-toolbar">
        <div className="studio-page-heading">
          <p className="studio-eyebrow">TRAIN / 定向训练</p>
          <h1>训练建议</h1>
          <p>{activeJob.title}{activeJob.level ? ` · ${activeJob.level}` : ''}</p>
        </div>
        <button type="button" onClick={refresh} disabled={refreshPending || pendingAction !== null} className="studio-button secondary">
          <RefreshCw className={`h-4 w-4 ${refreshPending ? 'animate-spin' : ''}`} aria-hidden="true" />
          {refreshPending ? '更新中' : '更新建议'}
        </button>
      </header>
      {refreshRecommendations.isError && refreshRecommendations.variables?.scope === actionScope.current && <p role="alert" className="studio-notice danger">{refreshError}</p>}

      {actionError && <p role="alert" className="studio-notice danger">{actionError}</p>}

      {recommendations.length === 0 ? (
        <section className="studio-card studio-empty">
          <CircleDot size={26} aria-hidden="true" />
          <h2>还没有可开始的训练</h2>
          <p>当前没有可追溯的训练建议。完成带技能证据的正式面试后，更新建议以查看下一步。</p>
          <Link to="/practice" className="studio-button primary"><Play size={16} aria-hidden="true" />开始完整模拟</Link>
        </section>
      ) : (
        <div className="training-list">
          {recommendations.map((recommendation) => (
            <article key={recommendation.id} className={`studio-card training-card ${recommendation.status === 'READY' ? 'is-ready' : recommendation.status === 'COMPLETED' ? 'is-done' : 'is-retest'}`}>
              <header>
                <div>
                  <h2>
                    {recommendation.status === 'READY' ? <CircleDot size={16} color="#a56a00" aria-hidden="true" /> : <CheckCircle2 size={16} color="#197a52" aria-hidden="true" />}
                    {recommendation.skill.name}
                  </h2>
                  <p className="objective">{recommendation.objective}</p>
                  {recommendation.sourceEvidence.reason && <p className="reason">{recommendation.sourceEvidence.reason}</p>}
                </div>
                <div className="studio-action-row">
                  {recommendation.status === 'READY' && (
                    <button type="button" onClick={() => void performAction('complete', recommendation)} disabled={pendingAction !== null || refreshPending} aria-busy={pendingAction?.id === recommendation.id} className="studio-button secondary">
                      <CheckCircle2 size={16} aria-hidden="true" />
                      {pendingAction?.id === recommendation.id && pendingAction.kind === 'complete' ? '正在记录' : '完成训练'}
                    </button>
                  )}
                  {recommendation.status === 'COMPLETED' && (
                    <button type="button" onClick={() => void performAction('retest', recommendation)} disabled={pendingAction !== null || refreshPending} aria-busy={pendingAction?.id === recommendation.id} className="studio-button primary">
                      <Play size={16} aria-hidden="true" />
                      {pendingAction?.id === recommendation.id && pendingAction.kind === 'retest' ? '正在创建复测' : '开始复测'}
                    </button>
                  )}
                  {recommendation.status === 'RETEST_STARTED' && (
                    <span className="training-status">
                      <RefreshCw size={16} aria-hidden="true" />
                      复测进行中
                    </span>
                  )}
                </div>
              </header>
              {recommendation.prompts.length > 0 && (
                <ul className="training-prompts">
                  {recommendation.prompts.map((prompt) => <li key={prompt}>{prompt}</li>)}
                </ul>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
