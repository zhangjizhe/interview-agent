import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ClipboardCheck, Play, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { safeJson } from '../utils/safeJson';
import { getSession } from '../utils/auth';
import { beginInterviewStart, clearInterviewStartReceipt, postPracticeStart } from '../utils/interview-start';
import { quotaRefusalMessage } from '../utils/training';

interface InterviewReport {
  overallScore: number;
  scores: Record<string, number>;
  strengths: string;
  weaknesses: string;
  suggestions: string;
}

interface InterviewDetail {
  id: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED';
  position: string;
  level: string | null;
  targetJobId: string | null;
  report: InterviewReport | null;
}

interface AssessmentEvidence {
  id: string;
  reason: string | null;
  missingEvidence: string[] | null;
  recommendation: string | null;
  question: { question: string; category: string; difficulty: string; parentQuestionId: string | null };
  answer: { content: string; createdAt: string };
}

function reportLines(value: string) {
  return value.split('\n').map((line) => line.trim()).filter(Boolean);
}

export function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const startPending = useRef(false);
  const detailQuery = useQuery({
    queryKey: ['interview-report', id],
    enabled: Boolean(id),
    queryFn: async () => {
      const response = await fetch(`/api/interview/${id}`);
      const data = await safeJson(response);
      if (!response.ok || data?._error) throw new Error(data?.message || '无法读取面试报告');
      if (data?.id !== id || !['IN_PROGRESS', 'COMPLETED', 'ABANDONED'].includes(data?.status)) throw new Error('报告响应异常，请重新读取。');
      return data as InterviewDetail;
    },
  });

  const detail = detailQuery.data;
  const evidenceQuery = useQuery({
    queryKey: ['interview-report-evidence', id],
    enabled: Boolean(id && detail?.status === 'COMPLETED'),
    queryFn: async () => {
      const response = await fetch(`/api/interview/${id}/evidence`);
      const data = await safeJson(response);
      if (!response.ok || data?._error) throw new Error(data?.message || '无法读取评价证据');
      if (!Array.isArray(data)) throw new Error('评价依据响应异常，请重新读取。');
      return data as AssessmentEvidence[];
    },
  });
  useEffect(() => {
    if (detail?.status === 'IN_PROGRESS' && id) navigate(`/interview/${id}`, { replace: true });
  }, [detail?.status, id, navigate]);

  const startNewAttempt = async () => {
    if (!detail || startPending.current) return;
    startPending.current = true; setStartError('');
    setStarting(true);
    const userId = getSession()?.userId || '';
    const started = beginInterviewStart(userId, {
      mode: 'FULL_SIMULATION',
      targetJobId: detail.targetJobId,
      position: detail.position,
      level: detail.level,
    });
    if ('blocked' in started) {
      startPending.current = false;
      setStarting(false);
      setStartError('上一次创建使用的练习设置与当前不同。请先到练习页核对面试记录，确认后才会开始新的一场。');
      return;
    }
    try {
      const response = await postPracticeStart(started.key, started.body);
      const data = await safeJson(response);
      const refused = quotaRefusalMessage(data);
      if (refused) { clearInterviewStartReceipt(userId); setStartError(refused); return; }
      if (!response.ok || data?._error || typeof data?.interviewId !== 'string' || !data.interviewId.trim()) throw new Error(data?.message || '无法开始新的模拟面试');
      clearInterviewStartReceipt(userId);
      navigate(`/interview/${data.interviewId}`);
    } catch (reason) {
      setStartError(`${reason instanceof Error ? reason.message : '新面试创建结果未确认'}。请先查看面试记录核对结果，避免重复创建。`);
    } finally { startPending.current = false; setStarting(false); }
  };

  if (detailQuery.isLoading) return <div className="studio-page"><p role="status" className="studio-card studio-empty"><span className="page-spinner-ring" aria-hidden="true" />正在加载评价报告...</p></div>;
  if (detailQuery.isError || !detail) return <div className="studio-page"><section role="alert" className="studio-notice danger">评价报告暂时无法加载。<button type="button" className="studio-button subtle" disabled={detailQuery.isFetching} onClick={() => void detailQuery.refetch()}>重新读取报告</button><Link to="/interviews" className="studio-button secondary">返回面试记录</Link></section></div>;
  if (detail.status === 'IN_PROGRESS') return null;
  if (!detail.report) {
    return <div className="studio-page"><section className="studio-card studio-empty"><ClipboardCheck size={26} aria-hidden="true" /><h1>评价尚未生成</h1><p>本场面试已结束，但当前没有可展示的正式评价。可以在面试记录中稍后重试。</p><Link to="/interviews" className="studio-button secondary"><RefreshCw size={16} aria-hidden="true" />返回面试记录</Link></section></div>;
  }

  const report = detail.report;
  return (
    <div className="studio-page report-page">
      <header className="report-hero">
        <div className="studio-page-heading"><p className="studio-eyebrow">正式评价</p><h1>{detail.position}{detail.level ? ` · ${detail.level}` : ''}</h1><p>仅基于本场已完成面试的正式评价与证据。</p></div>
        <Link to="/interviews" className="studio-button secondary"><ArrowLeft size={16} aria-hidden="true" />面试记录</Link>
      </header>
      <section className="studio-card report-board">
        <div className="report-total"><p>总体评价</p><p className="report-score">{report.overallScore}<span> / 100</span></p><p className="studio-helper">分数不代表 Offer 预测，仅描述当前岗位和本场证据范围。</p></div>
        <div className="report-dimensions">{Object.entries(report.scores || {}).map(([key, value]) => <article key={key}><p>{key}</p><strong>{Math.round(Number(value))}</strong></article>)}</div>
      </section>
      <section className="report-notes"><ReportSection title="表现较好" lines={reportLines(report.strengths)} tone="success" /><ReportSection title="需要补充" lines={reportLines(report.weaknesses)} tone="warning" /><ReportSection title="下一步建议" lines={reportLines(report.suggestions)} tone="neutral" /></section>
      <section className="studio-card evidence-card">
        <header><p className="studio-eyebrow">证据回放</p><h2>问题、回答与评价依据</h2></header>
        {evidenceQuery.isLoading ? <p role="status" className="studio-empty">正在加载正式评价证据...</p> : evidenceQuery.isError ? <p role="alert" className="studio-notice warning">证据暂时无法展示，但不影响当前正式评价。<button type="button" className="studio-button subtle" disabled={evidenceQuery.isFetching} onClick={() => void evidenceQuery.refetch()}>重新读取证据</button></p> : evidenceQuery.data?.length ? <div>{evidenceQuery.data.map((evidence, index) => <article key={evidence.id} className="evidence-row"><div><p className="evidence-kicker">{evidence.question.parentQuestionId ? '追问' : `问题 ${index + 1}`} · {evidence.question.category} · {evidence.question.difficulty}</p><h3>{evidence.question.question}</h3><p className="evidence-answer">{evidence.answer.content}</p></div><div className="evidence-basis"><p className="evidence-kicker">评价依据</p><p>{evidence.reason || '本条未生成额外评价说明。'}</p>{evidence.missingEvidence?.length ? <p className="missing">待补充：{evidence.missingEvidence.join('、')}</p> : null}{evidence.recommendation ? <p>建议：{evidence.recommendation}</p> : null}</div></article>)}</div> : <p className="studio-empty">本场尚无可回放的正式证据。</p>}
      </section>
      {startError && <p role="alert" className="studio-notice danger">{startError}</p>}
      <section className="studio-card report-continue"><div><h2>继续训练</h2><p>训练建议会基于正式证据生成；完成训练本身不会改变技能分数。</p></div><div className="studio-action-row"><Link to="/training" className="studio-button secondary">查看训练</Link><button type="button" onClick={startNewAttempt} disabled={starting} className="studio-button primary"><Play size={16} aria-hidden="true" />{starting ? '创建中' : '开始新的模拟'}</button></div></section>
    </div>
  );
}

function ReportSection({ title, lines, tone }: { title: string; lines: string[]; tone: 'success' | 'warning' | 'neutral' }) {
  return <section className={`studio-card report-note ${tone}`}><h2>{title}</h2>{lines.length ? <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul> : <p className="studio-helper">本场未生成可展示的条目。</p>}</section>;
}
