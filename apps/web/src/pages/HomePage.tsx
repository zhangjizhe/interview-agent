import { WorkflowDialog } from '../components/WorkflowDialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, Briefcase, CheckCircle2, ChevronRight, FileUp, Loader2, Play, RotateCcw, Sparkles, Trash2, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { safeJson } from '../utils/safeJson';
import { confidenceLabel, formatUsageNote, getInterviewAction, quotaRefusalMessage, readinessLabel, type InterviewRecord, type ReadinessSummary, type TargetJob, type UsageSummary } from '../utils/training';
import { getSession } from '../utils/auth';
import { beginInterviewStart, clearInterviewStartReceipt, postPracticeStart, readInterviewStartReceipt, type PracticeStartBody } from '../utils/interview-start';

function hasUnresolvedStart(userId: string, intentKey: string): boolean {
  return Boolean(sessionStorage.getItem(intentKey) || readInterviewStartReceipt(userId));
}

interface ResumeSummary {
  id?: string;
  name?: string | null;
  createdAt?: string;
}

interface EmptyRoom {
  id: string;
  position: string;
  level: string | null;
  startedAt: string;
  idleMinutes: number;
}

export function HomePage({ view = 'overview' }: { view?: 'overview' | 'interviews' | 'practice' }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = getSession()?.userId || '';
  const [starting, setStarting] = useState(false);
  const [interviewMode, setInterviewMode] = useState<'FULL_SIMULATION' | 'SKILL_PRACTICE'>('FULL_SIMULATION');
  const [practiceSkillId, setPracticeSkillId] = useState('');
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const startPending = useRef(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deleteCandidate, setDeleteCandidate] = useState<EmptyRoom | null>(null);
  const [retryCandidate, setRetryCandidate] = useState<InterviewRecord | null>(null);
  const deletePending = useRef(false);
  const retryPending = useRef(false);
  const startIntentKey = `ia_interview_start_unresolved:${userId}`;
  const [startUnresolved, setStartUnresolved] = useState(() => hasUnresolvedStart(userId, startIntentKey));
  const startController = useRef<AbortController | null>(null);
  const viewScope = useRef<object>({});
  useEffect(() => {
    viewScope.current = {};
    setError(''); setMessage(''); setStarting(false); startPending.current = false;
    setStartUnresolved(hasUnresolvedStart(userId, startIntentKey));
    return () => { viewScope.current = {}; startController.current?.abort(); };
  }, [view, startIntentKey]);

  const jobsQuery = useQuery({
    queryKey: ['target-jobs'],
    queryFn: async () => {
      const response = await fetch('/api/interview/target-jobs');
      const data = await safeJson(response);
      if (!response.ok || data?._error) throw new Error(data?.message || '无法读取目标岗位');
      if (!Array.isArray(data)) throw new Error('岗位响应异常，请重新读取。');
      return data as TargetJob[];
    },
  });
  const activeJob = jobsQuery.data?.find((job) => job.isActive);

  const readinessQuery = useQuery({
    queryKey: ['readiness', activeJob?.id],
    enabled: Boolean(activeJob),
    queryFn: async () => {
      const response = await fetch(`/api/interview/target-jobs/${activeJob!.id}/readiness`);
      const data = await safeJson(response);
      if (!response.ok || data?._error) throw new Error(data?.message || '无法读取准备度');
      return data as ReadinessSummary;
    },
  });

  const resumesQuery = useQuery({
    queryKey: ['resumes', userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const response = await fetch(`/api/interview/resumes/${encodeURIComponent(userId)}`);
      const data = await safeJson(response);
      if (!response.ok || data?._error) throw new Error(data?.message || '无法读取简历');
      if (!Array.isArray(data?.resumes)) throw new Error('简历响应异常，请重新读取。');
      return data.resumes as ResumeSummary[];
    },
  });

  const interviewsQuery = useQuery({
    queryKey: ['interviews'],
    enabled: view !== 'practice',
    queryFn: async () => {
      const response = await fetch('/api/interview/list');
      const data = await safeJson(response);
      if (!response.ok || data?._error) throw new Error(data?.message || '无法读取面试记录');
      if (!Array.isArray(data)) throw new Error('面试记录响应异常，请重新读取。');
      return data as InterviewRecord[];
    },
  });

  const emptyRoomsQuery = useQuery({
    queryKey: ['empty-rooms'],
    enabled: view !== 'practice',
    queryFn: async () => {
      const response = await fetch('/api/interview/empty-rooms?idleMinutes=30');
      const data = await safeJson(response);
      if (!response.ok || data?._error || !Array.isArray(data?.emptyRooms)) throw new Error('空面试列表读取失败');
      return data.emptyRooms as EmptyRoom[];
    },
  });
  const usageQuery = useQuery({
    queryKey: ['usage-summary'],
    queryFn: async () => {
      const response = await fetch('/api/usage/summary');
      const data = await safeJson(response);
      if (!response.ok || data?._error) throw new Error(data?.message || '无法读取使用量');
      return data;
    },
  });

  const hasResume = (resumesQuery.data?.length || 0) > 0;
  const interviews = interviewsQuery.data || [];
  const readiness = readinessQuery.data;
  const practiceSkills = readiness?.targetJob?.skillRequirements || [];
  useEffect(() => { setPracticeSkillId(''); }, [activeJob?.id, activeJob?.profileVersion]);

  const startInterview = async (retryStored = false) => {
    if (startPending.current || (!retryStored && startUnresolved) || !jobsQuery.isSuccess || !resumesQuery.isSuccess) return;
    if (!activeJob) {
      navigate('/prepare/jobs');
      return;
    }
    if (!hasResume) {
      navigate('/prepare/resumes');
      return;
    }
    if (!retryStored && interviewMode === 'SKILL_PRACTICE' && (!readinessQuery.isSuccess || !practiceSkills.some(item => item.skill.id === practiceSkillId))) return;
    const requested: PracticeStartBody = {
      mode: interviewMode,
      targetJobId: activeJob.id,
      position: activeJob.title,
      level: activeJob.level,
      practiceSkillId: interviewMode === 'SKILL_PRACTICE' ? practiceSkillId : null,
    };
    const stored = retryStored ? readInterviewStartReceipt(userId) : null;
    if (retryStored && !stored) {
      setError('没有可重放的创建请求。请核对记录后再开始。');
      return;
    }
    const started = stored ? { key: stored.key, body: stored.body } : beginInterviewStart(userId, requested);
    if ('blocked' in started) {
      sessionStorage.setItem(startIntentKey, 'pending');
      setStartUnresolved(true);
      setError('上一次创建使用的练习设置与当前不同。请先核对面试记录；确认后才会开始新的一场。');
      return;
    }
    const scope = viewScope.current;
    startPending.current = true;
    setStarting(true);
    setError('');
    sessionStorage.setItem(startIntentKey, 'pending');
    const controller = new AbortController(); startController.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await postPracticeStart(started.key, started.body, controller.signal);
      const data = await safeJson(response);
      if (viewScope.current !== scope) return;
      const refused = quotaRefusalMessage(data);
      if (refused) {
        clearInterviewStartReceipt(userId);
        sessionStorage.removeItem(startIntentKey);
        setStartUnresolved(false);
        setError(refused);
        return;
      }
      if (!response.ok || data?._error || typeof data?.interviewId !== 'string' || !data.interviewId.trim()) throw new Error(data?.message || '无法开始面试');
      clearInterviewStartReceipt(userId);
      sessionStorage.removeItem(startIntentKey);
      navigate(`/interview/${encodeURIComponent(data.interviewId)}`);
    } catch (err: any) {
      if (viewScope.current !== scope) return;
      setStartUnresolved(true);
      setError(err?.name === 'AbortError' ? '等待创建结果结束，服务可能仍在处理。请先查看面试记录核对。' : `${err.message || '无法确认创建结果'}。请先查看面试记录核对，避免重复创建。`);
    } finally {
      window.clearTimeout(timer); if (startController.current === controller) startController.current = null;
      if (viewScope.current === scope) { startPending.current = false; setStarting(false); }
    }
  };

  const retryEvaluation = async (interview: InterviewRecord) => {
    if (retryPending.current) return;
    retryPending.current = true;
    setRetryingId(interview.id);
    setError('');
    setMessage('');
    try {
      const response = await fetch(`/api/interview/${interview.id}/end`, { method: 'POST' });
      const data = await safeJson(response);
      if (!response.ok || data?._error || typeof data?.report?.id !== 'string' || !data.report.id.trim() || data.report.interviewId !== interview.id) {
        throw new Error(data?.message || '评价仍未生成，请稍后再试。');
      }
      await queryClient.invalidateQueries({ queryKey: ['interviews'] });
      await queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setRetryCandidate(null); setMessage('评价已重新生成。');
    } catch (err: any) {
      setError(err.message || '评价重试失败');
    } finally {
      retryPending.current = false; setRetryingId(null);
    }
  };

  const deleteEmptyRoom = async (id: string) => {
    if (deletePending.current) return;
    deletePending.current = true;
    setDeletingId(id);
    setError('');
    try {
      const response = await fetch(`/api/interview/${id}`, { method: 'DELETE' });
      const data = await safeJson(response);
      if (!response.ok || data?._error || data?.deleted !== true) throw new Error(data?.message || '删除结果尚未确认，请重读记录核验。');
      setDeleteCandidate(null);
      setMessage('面试记录已删除。');
      await queryClient.invalidateQueries({ queryKey: ['empty-rooms'] });
      await queryClient.invalidateQueries({ queryKey: ['interviews'] });
    } catch (err: any) {
      setError(err.message || '无法删除空面试');
    } finally {
      deletePending.current = false; setDeletingId(null);
    }
  };

  const visibleInterviews = interviews.filter(interview => {
    const matches = `${interview.position} ${interview.level || ''}`.toLowerCase().includes(search.trim().toLowerCase());
    const action = getInterviewAction(interview);
    return matches && (statusFilter === 'all' || statusFilter === action);
  });
  const practiceContent = <div className="practice-page studio-page">
    <header className="studio-page-heading"><p className="studio-eyebrow">PRACTICE / 模拟练习</p><h1>选择这次练习的方向</h1><p>确认当前岗位和简历，再选择完整模拟或单技能练习。点击开始前不会创建面试。</p></header>
    {jobsQuery.isError && <p role="alert" className="studio-notice danger">目标岗位暂时无法读取。<button type="button" className="studio-button subtle" disabled={jobsQuery.isFetching} onClick={() => void jobsQuery.refetch()}>重新读取岗位</button></p>}
    {resumesQuery.isError && <p role="alert" className="studio-notice warning">简历状态暂时无法确认。<button type="button" className="studio-button subtle" disabled={resumesQuery.isFetching} onClick={() => void resumesQuery.refetch()}>重新读取简历</button></p>}
    <section className="practice-prerequisites" aria-label="练习准备检查">
      <Link to="/prepare/jobs" className="studio-card"><span className="studio-icon"><Briefcase size={19}/></span><div><h2>目标岗位</h2><p>{jobsQuery.isError ? '读取失败，请重试' : jobsQuery.isPending ? '正在读取…' : activeJob ? [activeJob.title,activeJob.level].filter(Boolean).join(' · ') : '请先设置目标岗位'}</p></div><span>{activeJob ? '管理' : '去设置'} →</span></Link>
      <Link to="/prepare/resumes" className="studio-card"><span className="studio-icon"><FileUp size={19}/></span><div><h2>个人简历</h2><p>{resumesQuery.isError ? '读取失败，请重试' : resumesQuery.isPending ? '正在读取…' : hasResume ? '已读取到保存的简历，本场仍需确认' : '请先上传一份简历'}</p></div><span>{hasResume ? '检查' : '去上传'} →</span></Link>
    </section>
    {activeJob && <section className="studio-card practice-settings" aria-labelledby="start-interview-title" aria-busy={starting}>
            <h2 id="start-interview-title">面试设置</h2>
            <p className="studio-helper">本场面试将围绕 <strong>{activeJob.title}</strong>{activeJob.level ? ` · ${activeJob.level}` : ''} 进行。</p>
            <fieldset disabled={starting}>
            <div className="practice-modes">
              <button type="button" aria-pressed={interviewMode === 'FULL_SIMULATION'} onClick={() => setInterviewMode('FULL_SIMULATION')} className="practice-mode">完整模拟</button>
              <button type="button" aria-pressed={interviewMode === 'SKILL_PRACTICE'} onClick={() => setInterviewMode('SKILL_PRACTICE')} className="practice-mode">单技能练习</button>
            </div>
            <p className="studio-helper">{interviewMode === 'FULL_SIMULATION' ? '围绕当前岗位开展综合问答，进入房间后先确认本场简历。' : '聚焦一项岗位技能练习，需要先选择该岗位已有的技能。'}</p>
            {interviewMode === 'SKILL_PRACTICE' && (
              <label className="studio-field">
                练习技能
                <select value={practiceSkillId} onChange={(event) => setPracticeSkillId(event.target.value)}>
                  <option value="">选择一项岗位技能</option>
                  {practiceSkills.map((requirement) => (
                    <option key={requirement.skill.id} value={requirement.skill.id}>{requirement.skill.name}</option>
                  ))}
                </select>
              </label>
            )}
            {interviewMode === 'SKILL_PRACTICE' && (readinessQuery.isPending ? <p role="status" className="studio-helper">正在读取岗位技能…</p> : readinessQuery.isError ? <p role="alert" className="studio-notice warning">岗位技能读取失败。<button type="button" className="studio-button subtle" onClick={() => void readinessQuery.refetch()} disabled={readinessQuery.isFetching}>重新读取技能</button></p> : !practiceSkills.length ? <p className="studio-helper">当前岗位尚无可选技能，可补充职位描述，或切回完整模拟。<Link to="/prepare/jobs" className="studio-text-button">编辑岗位</Link></p> : null)}
            <div className="practice-resume-note">
              <FileUp size={18} aria-hidden="true" />
              <div>
                <strong>{hasResume ? '已找到可用简历' : '需要上传简历'}</strong>
                <p>{hasResume ? '可直接开始，系统会基于简历和当前岗位提问。' : '上传简历后才能开始个性化模拟。'}</p>
                <p>支持 PDF / Markdown / TXT，最大 10 MB。</p>
              </div>
            </div>
            {!hasResume && <Link to="/prepare/resumes" className="studio-button secondary mt-3">上传简历<ArrowRight size={16} aria-hidden="true"/></Link>}
            </fieldset>
            {!starting && <Link to="/prepare/resumes" className="studio-text-button mt-3 inline-flex">查看简历库 / 上传新简历</Link>}
            {error && <p role="alert" className="studio-notice danger">{error}</p>}
            {starting && <p role="status" className="studio-helper">正在处理，请等待结果，勿重复提交。</p>}
            {startUnresolved && <div className="studio-notice warning"><p>本次创建结果需要核对。再次提交会复用同一次请求，不会另开一场；重新读取资料也不会创建面试。</p><Link to="/interviews" className="studio-button secondary">查看面试记录</Link><button type="button" className="studio-button secondary" onClick={() => void startInterview(true)}>再次提交同一创建请求</button><button type="button" className="studio-button subtle" onClick={() => { clearInterviewStartReceipt(userId); sessionStorage.removeItem(startIntentKey); setStartUnresolved(false); setError(''); }}>已核对，允许再次创建</button></div>}
            <p className="studio-helper">开始会创建新面试并使用面试额度；后续回答与报告可能产生模型费用。<Link to="/usage" className="studio-text-button">查看剩余额度</Link></p>
            <div className="studio-action-row">
              {!starting && <Link to="/" className="studio-button secondary">返回首页</Link>}
              <button type="button" disabled={!hasResume || starting || startUnresolved || !jobsQuery.isSuccess || !resumesQuery.isSuccess || (interviewMode === 'SKILL_PRACTICE' && (!readinessQuery.isSuccess || !practiceSkills.some(item => item.skill.id === practiceSkillId)))} onClick={() => void startInterview(false)} className="studio-button primary">
                {starting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                开始面试
              </button>
            </div>
</section>}
    {jobsQuery.isSuccess && !activeJob && <section className="studio-card studio-empty"><Briefcase size={26} aria-hidden="true"/><h2>先确定练习的目标</h2><p>设置岗位后，这里会提供对应的练习模式。简历可以先上传，资料会保留在个人简历库。</p><Link to="/prepare/jobs" className="studio-button primary">设置目标岗位<ArrowRight size={16} aria-hidden="true"/></Link></section>}
  </div>;

  if (view === 'practice') return practiceContent;

  return (
    <div className="studio-page workspace-page">

      {jobsQuery.isError && <p role="alert" className="studio-notice danger">目标岗位暂时无法读取。<button type="button" className="studio-button subtle" disabled={jobsQuery.isFetching} onClick={() => void jobsQuery.refetch()}>重新读取岗位</button></p>}
      {resumesQuery.isError && <p role="alert" className="studio-notice warning">简历状态暂时无法确认。<button type="button" className="studio-button subtle" disabled={resumesQuery.isFetching} onClick={() => void resumesQuery.refetch()}>重新读取简历</button></p>}
      {interviewsQuery.isError && <p role="alert" className="studio-notice danger">面试记录暂时无法读取。<button type="button" className="studio-button subtle" disabled={interviewsQuery.isFetching} onClick={() => void interviewsQuery.refetch()}>重新读取面试记录</button></p>}
      {message && <p role="status" className="studio-notice success">{message}</p>}
      {error && !deleteCandidate && !retryCandidate && <p role="alert" className="studio-notice danger">{error}</p>}

      {view === 'overview' ? (
        <>
          <section className="workspace-hero">
            <div>
              <p className="studio-eyebrow">面试训练</p>
              <h1>为目标岗位做准备</h1>
              {activeJob ? (
                <div className="job-line">
                  <Briefcase size={16} aria-hidden="true" />
                  <strong>{activeJob.title}</strong>
                  {activeJob.level && <span>{activeJob.level}</span>}
                  {activeJob.company && <span>{activeJob.company}</span>}
                  <Link to="/prepare/jobs" className="studio-text-button">编辑岗位</Link>
                </div>
              ) : (
                <p className="lede">先设置目标岗位，再开始一场有针对性的模拟面试。</p>
              )}
            </div>
            <button type="button" onClick={() => navigate('/practice')} className="studio-button primary">
              <Play size={16} aria-hidden="true" />
              开始模拟面试
            </button>
          </section>

          <section className="dashboard-preparation" aria-label="面试准备资料">
            <Link to="/prepare/resumes" className="studio-card preparation-shortcut"><span className="studio-icon"><FileUp size={21} aria-hidden="true"/></span><div><h2>我的简历</h2><p>{resumesQuery.isError ? '状态读取失败，点击检查' : resumesQuery.isPending ? '正在读取…' : hasResume ? '查看解析摘要，或上传新简历' : '上传经历与技能，开启个性化面试'}</p></div><span className="studio-badge">{resumesQuery.isError ? '待核对' : hasResume ? '已保存' : '待上传'}</span><ChevronRight size={18} aria-hidden="true"/></Link>
            <Link to="/prepare/jobs" className="studio-card preparation-shortcut"><span className="studio-icon"><Briefcase size={21} aria-hidden="true"/></span><div><h2>目标岗位</h2><p>{activeJob ? [activeJob.title, activeJob.level].filter(Boolean).join(' · ') : jobsQuery.isError ? '状态读取失败，点击检查' : '设置岗位与职位描述，明确练习方向'}</p></div><ChevronRight size={18} aria-hidden="true"/></Link>
          </section>
          <CandidateJourney activeJob={activeJob} hasResume={hasResume} readiness={readiness} />

          {jobsQuery.isPending ? <p role="status" className="studio-card studio-empty">正在读取准备资料…</p> : jobsQuery.isError ? null : !activeJob ? (
            <section className="studio-card studio-empty">
              <Briefcase size={26} aria-hidden="true" />
              <h2>设置第一个目标岗位</h2>
              <p>添加岗位、职级和可选职位描述，后续面试和准备度都会以此为上下文。</p>
              <Link to="/prepare/jobs" className="studio-button primary">设置岗位<ArrowRight size={16} aria-hidden="true" /></Link>
            </section>
          ) : (
            <DashboardReadiness readiness={readiness} loading={readinessQuery.isLoading} failed={readinessQuery.isError} onStart={() => navigate('/practice')} onUpload={() => navigate('/prepare/resumes')} hasResume={hasResume} />
          )}

          <section className="dashboard-columns">
            <div>
              <div className="recent-head">
                <h2>最近面试</h2>
                <Link to="/interviews">查看全部<ChevronRight size={16} aria-hidden="true" /></Link>
              </div>
              {interviewsQuery.isPending ? <p role="status" className="studio-card studio-empty">正在读取面试记录…</p> : interviewsQuery.isSuccess ? <InterviewList interviews={interviews.slice(0, 5)} onRetry={interview => { setError(''); setRetryCandidate(interview); }} retryingId={retryingId} /> : null}
            </div>
            <NextStep hasResume={hasResume} activeJob={activeJob} usage={usageQuery.data} onUpload={() => navigate('/prepare/resumes')} onStart={() => navigate('/practice')} />
          </section>
        </>
      ) : (
        <section>
          <div className="workspace-hero">
            <div>
              <p className="studio-eyebrow">训练记录</p>
              <h1>面试记录</h1>
              <p className="lede">继续未完成的面试、打开已生成的评价，或在评价失败时重试。</p>
            </div>
            <button type="button" onClick={() => navigate('/practice')} className="studio-button primary">
              <Play size={16} aria-hidden="true" />
              开始模拟面试
            </button>
          </div>
          {interviewsQuery.isPending ? <p role="status" className="studio-card studio-empty">正在读取面试记录…</p> : interviewsQuery.isSuccess && <>
            <div className="records-toolbar"><label><Search size={17} aria-hidden="true"/><input type="search" aria-label="搜索面试记录" placeholder="搜索岗位或职级" value={search} onChange={event => setSearch(event.target.value)}/></label><select aria-label="筛选面试状态" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="all">全部状态</option><option value="CONTINUE">进行中</option><option value="OPEN_REPORT">已有评价</option><option value="RETRY_EVALUATION">评价待恢复</option></select><span>{visibleInterviews.length} / {interviews.length} 条已读取记录</span></div>
            {!visibleInterviews.length && interviews.length ? <div className="studio-card studio-empty"><p>没有匹配的面试记录。</p><button className="studio-button secondary" onClick={() => { setSearch(''); setStatusFilter('all'); }}>清除筛选</button></div> : <InterviewList interviews={visibleInterviews} onRetry={interview => { setError(''); setRetryCandidate(interview); }} retryingId={retryingId} />}
          </>}
        </section>
      )}

      {emptyRoomsQuery.data && emptyRoomsQuery.data.length > 0 && (
        <section className="studio-notice warning empty-rooms">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <h2>待处理的空面试</h2>
            <p>这些面试开始后超过 30 分钟仍未有对话，可清理以保持记录准确。</p>
          </div>
          <ul>
            {emptyRoomsQuery.data.map((room) => (
              <li key={room.id}>
                <span>{room.position}{room.level ? ` · ${room.level}` : ''}</span>
                <button type="button" disabled={deletingId === room.id} onClick={() => { setError(''); setDeleteCandidate(room); }} className="studio-button danger">
                  {deletingId === room.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
                  删除
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {retryCandidate && <WorkflowDialog labelledBy="retry-evaluation-title" busy={Boolean(retryingId)} onClose={() => { if (!retryingId) setRetryCandidate(null); }}>
        <h2 id="retry-evaluation-title" className="text-lg font-semibold">再次尝试生成评价？</h2><p className="studio-helper">将基于这场面试的已有回答生成评价，可能产生模型费用。若上次结果未确认，建议先重新读取记录。</p>
        {error && <p role="alert" className="studio-notice danger">{error}</p>}
        <div className="studio-action-row"><button className="studio-button secondary" disabled={Boolean(retryingId)} onClick={() => setRetryCandidate(null)}>暂不生成</button><button className="studio-button primary" disabled={Boolean(retryingId)} onClick={() => void retryEvaluation(retryCandidate)}>{retryingId ? '正在生成…' : '确认生成评价'}</button></div>
      </WorkflowDialog>}
      {deleteCandidate && <WorkflowDialog labelledBy="delete-interview-title" busy={Boolean(deletingId)} onClose={() => { if (!deletingId) setDeleteCandidate(null); }}>
        <h2 id="delete-interview-title" className="text-lg font-semibold">删除这场面试？</h2><p className="studio-helper">{deleteCandidate.position} · 此操作不可撤销，会移除这场面试记录。请先确认它尚未作答。</p>
        {error && <p role="alert" className="studio-notice danger">{error}</p>}
        <div className="studio-action-row"><button className="studio-button secondary" disabled={Boolean(deletingId)} onClick={() => setDeleteCandidate(null)}>保留记录</button><button className="studio-button danger" disabled={Boolean(deletingId)} onClick={() => void deleteEmptyRoom(deleteCandidate.id)}>{deletingId ? '正在删除…' : '确认删除'}</button></div>
      </WorkflowDialog>}
    </div>
  );
}

function CandidateJourney({ activeJob, hasResume, readiness }: { activeJob?: TargetJob; hasResume: boolean; readiness?: ReadinessSummary }) {
  const steps = [
    { label: '目标岗位', complete: Boolean(activeJob) },
    { label: '简历', complete: hasResume },
    { label: '模拟面试', complete: Boolean(readiness?.components.interviewPerformance.evidenceCount) },
    { label: '训练复测', complete: Boolean(readiness?.available) },
  ];
  return (
    <section className="studio-card journey-card" aria-label="当前训练路径">
      <header>
        <h2>当前训练路径</h2>
        <span>仅在真实证据完成后更新</span>
      </header>
      <ol className="journey-steps">
        {steps.map((step, index) => (
          <li key={step.label} className={step.complete ? 'is-done' : 'is-waiting'}>
            <span className={`step-index${step.complete ? ' is-done' : ''}`}>{step.complete ? '✓' : index + 1}</span>
            <strong>{step.label}</strong>
          </li>
        ))}
      </ol>
    </section>
  );
}

function DashboardReadiness({ readiness, loading, failed, hasResume, onUpload, onStart }: {
  readiness: ReadinessSummary | undefined;
  loading: boolean;
  failed: boolean;
  hasResume: boolean;
  onUpload: () => void;
  onStart: () => void;
}) {
  if (loading) return <section className="studio-card studio-empty" role="status">正在加载准备度...</section>;
  if (failed || !readiness) return <section role="alert" className="studio-notice danger">准备度暂时无法加载，不会显示估计分数。</section>;

  const components = [
    { label: '简历证据', complete: readiness.components.resumeEvidence.status === 'AVAILABLE', detail: readiness.components.resumeEvidence.evidenceCount ? `已找到 ${readiness.components.resumeEvidence.evidenceCount} 条简历证据` : '尚未找到简历证据' },
    { label: '正式评价', complete: readiness.components.interviewPerformance.status === 'AVAILABLE', detail: readiness.components.interviewPerformance.evidenceCount ? `基于 ${readiness.components.interviewPerformance.evidenceCount} 条评价证据` : '尚未完成正式评价' },
    { label: '岗位技能', complete: readiness.components.skillCoverage.status === 'AVAILABLE', detail: `${readiness.components.skillCoverage.assessedSkillCount || 0} / ${readiness.components.skillCoverage.requiredSkillCount || 0} 项已评估` },
  ];

  return (
    <section className="studio-card readiness-panel">
      <div className="readiness-score">
        <p className="readiness-kicker">准备度</p>
        <p className={`readiness-value${readiness.available ? '' : ' is-pending'}`}>{readinessLabel(readiness)}</p>
        <p className="studio-helper">证据置信度：{confidenceLabel(readiness.confidence)}</p>
        {readiness.available && <p className="studio-helper">{readiness.disclaimer}</p>}
      </div>
      <div className="readiness-body">
        {readiness.available ? (
          <div>
            <h2>当前评估基础</h2>
            <p>分数仅基于当前岗位下的简历、正式面试和技能证据。</p>
          </div>
        ) : (
          <div>
            <h2>还不能估计准备度</h2>
            <p>完成以下证据后，系统才会显示准备度分数。</p>
          </div>
        )}
        <div className="readiness-metrics">
          {components.map((component) => (
            <div key={component.label} className="readiness-metric">
              <h3>
                <CheckCircle2 size={16} aria-hidden="true" color={component.complete ? '#1d7a52' : '#c5cad3'} />
                {component.label}
              </h3>
              <p>{component.detail}</p>
            </div>
          ))}
        </div>
        {!readiness.available && (
          <div className="readiness-actions">
            <ul>
              {readiness.missingReasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
            <button type="button" onClick={hasResume ? onStart : onUpload} className="studio-button primary">
              {hasResume ? '开始首次面试' : '上传简历'}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function NextStep({ activeJob, hasResume, usage }: { activeJob?: TargetJob; hasResume: boolean; usage?: UsageSummary; onUpload: () => void; onStart: () => void }) {
  if (!activeJob) return null;
  const note = formatUsageNote(usage);
  return <aside className="studio-card next-step"><Sparkles size={18} color="#4f46c8" aria-hidden="true"/><h2>准备与积累</h2><p>{hasResume ? '面试结束后，在报告中查看评价依据，再进入定向训练。' : '先保存一份简历，让后续提问与个人经历建立关联。'}</p><Link to={hasResume ? '/training' : '/prepare/resumes'} className="studio-button subtle">{hasResume ? '查看训练建议' : '上传简历'}<ArrowRight size={15} aria-hidden="true"/></Link>{note && <p className="usage-note">{note}<Link to="/usage">查看使用量</Link></p>}</aside>;
}

function InterviewList({ interviews, onRetry, retryingId }: { interviews: InterviewRecord[]; onRetry: (interview: InterviewRecord) => void; retryingId: string | null }) {
  const navigate = useNavigate();
  if (interviews.length === 0) {
    return <div className="studio-card studio-empty"><p>还没有面试记录。</p><Link to="/practice" className="studio-button secondary">开始第一次模拟</Link></div>;
  }

  return (
    <div className="record-list">
      {interviews.map((interview) => {
        const action = getInterviewAction(interview);
        const actionLabel = action === 'CONTINUE' ? '继续面试' : action === 'OPEN_REPORT' ? '打开评价' : '重试评价';
        const status = action === 'CONTINUE'
          ? { label: '进行中', className: 'progress' }
          : action === 'OPEN_REPORT'
            ? { label: '已完成', className: 'positive' }
            : { label: '评价未生成', className: 'pending' };
        return (
          <article key={interview.id} className="studio-card record-row">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3>{interview.position}{interview.level ? ` · ${interview.level}` : ''}</h3>
                <span className={`studio-badge ${status.className}`}>{status.label}</span>
              </div>
              <p className="record-meta">{new Date(interview.startedAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}{interview.report ? ` · 评价 ${interview.report.overallScore} 分` : action === 'RETRY_EVALUATION' ? ' · 未显示分数' : ''}</p>
            </div>
            {action === 'RETRY_EVALUATION' ? (
              <button type="button" disabled={retryingId === interview.id} onClick={() => onRetry(interview)} className="studio-button warning">
                {retryingId === interview.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-4 w-4" aria-hidden="true" />}
                {retryingId === interview.id ? '重试中' : actionLabel}
              </button>
            ) : (
              <button type="button" onClick={() => navigate(action === 'OPEN_REPORT' ? `/reports/${encodeURIComponent(interview.id)}` : `/interview/${encodeURIComponent(interview.id)}`)} className="studio-button secondary">
                {actionLabel}
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </article>
        );
      })}
    </div>
  );
}
