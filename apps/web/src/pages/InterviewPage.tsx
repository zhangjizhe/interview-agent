import { resumeFileError } from '../utils/resumeFile';
import { useVisibleViewport } from '../hooks/useVisibleViewport';
import { useRef, useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { safeJson } from '../utils/safeJson';
import {
  Send,
  Loader2,
  FileText,
  Menu,
  X,
  ArrowLeft,
  RefreshCw,
  Upload,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Check,
  ShieldAlert,
  Lock,
} from 'lucide-react';
import { useInterviewStream } from '../hooks/useInterviewStream';
import { usePullToRefresh } from '../hooks/usePullToRefresh';
import { useVirtualList } from '../hooks/useVirtualList';
import { ChatBubble } from '../components/ChatBubble';
import { useInterviewStore } from '../store/interview-store';
import type { Report } from '@interview-agent/shared-types';
import { getSession } from '../utils/auth';
import { readPresentedQuestion, type PresentedQuestion } from '../utils/presentedQuestion';

// safeJson 已提取到 utils/safeJson.ts（审查员 R-P2-17 去重）

export function InterviewPage() {
  const { id: interviewId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const userId = getSession()?.userId || '';

  // ========== 读 zustand store（单一数据源） ==========
  const messages = useInterviewStore((s) => s.messages);
  const report = useInterviewStore((s) => s.report);
  const resume = useInterviewStore((s) => s.resume);
  const resumeConfirmed = useInterviewStore((s) => s.resumeConfirmed);
  const resumePanelOpen = useInterviewStore((s) => s.resumePanelOpen);
  const ending = useInterviewStore((s) => s.ending);
  const interviewStatus = useInterviewStore((s) => s.interviewStatus);
  const setInterviewStatus = useInterviewStore((s) => s.setInterviewStatus);
  const isReadOnly = interviewStatus === 'COMPLETED';
  const drawerOpen = useInterviewStore((s) => s.drawerOpen);
  const uploading = useInterviewStore((s) => s.uploading);
  const uploadedName = useInterviewStore((s) => s.uploadedName);
  const confirming = useInterviewStore((s) => s.confirming);
  const input = useInterviewStore((s) => s.input);
  const streaming = useInterviewStore((s) => s.streaming);
  const reconnecting = useInterviewStore((s) => s.reconnecting);
  const streamError = useInterviewStore((s) => s.error);
  const agentEvents = useInterviewStore((s) => s.agentEvents);
  const stageBadges = agentEvents
    .filter((e) => e.type === 'stage' && e.stage && e.label)
    .map((e) => ({ stage: String(e.stage), label: String(e.label) }));
  useEffect(() => { useInterviewStore.getState().setError(null); }, [interviewId]);
  const hitlPending = useInterviewStore((s) => s.hitlPending);
  const setHitlPending = useInterviewStore((s) => s.setHitlPending);

  const setInput = useInterviewStore((s) => s.setInput);
  const setMessages = useInterviewStore((s) => s.setMessages);
  const setReport = useInterviewStore((s) => s.setReport);
  const setResume = useInterviewStore((s) => s.setResume);
  const setResumeConfirmed = useInterviewStore((s) => s.setResumeConfirmed);
  const setResumePanelOpen = useInterviewStore((s) => s.setResumePanelOpen);
  const setEnding = useInterviewStore((s) => s.setEnding);
  const setDrawerOpen = useInterviewStore((s) => s.setDrawerOpen);
  const setUploading = useInterviewStore((s) => s.setUploading);
  const setUploadedName = useInterviewStore((s) => s.setUploadedName);
  const setConfirming = useInterviewStore((s) => s.setConfirming);

  const { send } = useInterviewStream(interviewId);
  const [questionState, setQuestionState] = useState<{ sessionId?: string; question: PresentedQuestion | null }>({ question: null });
  const [recoveryState, setRecoveryState] = useState<{ sessionId?: string; status: 'OK' | 'UNRECOVERABLE_LEGACY' }>({ status: 'OK' });
  const isUnrecoverableLegacy = recoveryState.sessionId === interviewId && recoveryState.status === 'UNRECOVERABLE_LEGACY';
  const currentQuestion = questionState.sessionId === interviewId ? questionState.question : null;
  const canAnswer = currentQuestion?.state === 'OPEN' && !isUnrecoverableLegacy;

  const roomRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  useVisibleViewport(roomRef);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const confirmPending = useRef(false);
  const confirmationMounted = useRef(true);
  const confirmationAttempt = useRef(0);
  const currentInterviewId = useRef(interviewId);
  currentInterviewId.current = interviewId;
  const [confirmationError, setConfirmationError] = useState('');
  const [historyPhase, setHistoryPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [messageFeedback, setMessageFeedback] = useState<Record<number, 'UP' | 'DOWN'>>({});
  const handleMessageFeedback = async (index: number, rating: 'UP' | 'DOWN') => {
    if (!interviewId || messageFeedback[index]) return;
    setMessageFeedback((prev) => ({ ...prev, [index]: rating }));
    try {
      const token = getSession()?.accessToken;
      await fetch(`/api/interview/${encodeURIComponent(interviewId)}/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ rating }),
      });
    } catch {
      // Non-blocking feedback: keep interview flow uninterrupted
    }
  };
  useEffect(() => {
    confirmationMounted.current = true;
    confirmationAttempt.current += 1;
    confirmPending.current = false;
    setConfirming(false);
    setConfirmationError('');
    setMessageFeedback({});
    return () => {
      confirmationMounted.current = false;
      confirmationAttempt.current += 1;
      confirmPending.current = false;
      setConfirming(false);
    };
  }, [interviewId, setConfirming]);

  const resetComposerHeight = () => {
    if (composerRef.current) composerRef.current.style.height = '';
  };

  const resizeComposer = (target: HTMLTextAreaElement) => {
    target.style.height = 'auto';
    target.style.height = `${Math.min(target.scrollHeight, 128)}px`;
  };

  // Each route lifetime has its own identity, including A → B → A.
  const pageLifetime = useRef<object>({});
  const historyRequest = useRef(0);
  const endRequests = useRef(new Map<AbortController, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const lifetime = {};
    pageLifetime.current = lifetime;
    setEnding(false);
    return () => {
      pageLifetime.current = {};
      for (const [controller, timer] of endRequests.current) { clearTimeout(timer); controller.abort(); }
      endRequests.current.clear();
      setEnding(false);
    };
  }, [interviewId, setEnding]);

  const { pullDistance, refreshing, pullRef } = usePullToRefresh({
    onRefresh: async () => {
      if (!interviewId) return;
      const lifetime = pageLifetime.current;
      const request = ++historyRequest.current;
      const snapshot = useInterviewStore.getState().messages;
      if (useInterviewStore.getState().streaming || confirmPending.current) return;
      try {
        const res = await fetch(`/api/interview/${interviewId}`);
        const data = await safeJson(res);
        if (pageLifetime.current !== lifetime || historyRequest.current !== request
          || useInterviewStore.getState().streaming
          || useInterviewStore.getState().messages !== snapshot) return;
        if (data?.messages) {
          setMessages(
            data.messages.map((m: any) => ({
              role: m.role,
              content: m.content,
              streaming: false,
            })),
          );
        }
        if (data?.report) setReport(data.report);
        if (data?.resume) setResume(data.resume);
        if (typeof data?.resumeConfirmed === 'boolean') {
          setResumeConfirmed(data.resumeConfirmed);
        }
        setQuestionState({ sessionId: interviewId, question: data?.questionProtocol === 'presentation/v1' ? readPresentedQuestion(data.currentQuestion) : null });
      } catch (err) {
        console.error('刷新失败:', err);
      }
    },
    threshold: 60,
    resistance: 0.4,
  });

  // 进入页面 / interviewId 变化时加载历史消息
  useEffect(() => {
    if (!interviewId) return;
    const lifetime = pageLifetime.current;
    const request = ++historyRequest.current;
    const snapshot = useInterviewStore.getState().messages;
    setHistoryPhase('loading');
    (async () => {
      const current = () => pageLifetime.current === lifetime && historyRequest.current === request;
      try {
        const res = await fetch(`/api/interview/${interviewId}`);
        const data = await safeJson(res);
        if (!current()
          || useInterviewStore.getState().streaming
          || useInterviewStore.getState().messages !== snapshot) return;
        if (data?.messages) {
          setMessages(
            data.messages.map((m: any) => ({
              role: m.role,
              content: m.content,
              streaming: false,
            })),
          );
        }
        // 2026-06-23 修复：二次进入已结束面试时，禁用输入框 + 发送按钮。
        // 之前 setReport 显示报告但没禁用消息输入，user 可继续发消息污染数据。
        // 现在 setInterviewStatus 触发 isReadOnly 派生 → 输入区全禁用。
        if (data?.status) {
          setInterviewStatus(data.status);
        }
        // Completed sessions are viewed in the dedicated report/replay route.
        if (data?.status === 'COMPLETED') {
          navigate(`/reports/${interviewId}`, { replace: true });
        } else if (data?.status && data.status !== 'COMPLETED') {
          // IN_PROGRESS / PENDING 时显式清空（防止 stale state 残留）
          setReport(null);
        }
        if (data?.resume) setResume(data.resume);
        if (typeof data?.resumeConfirmed === 'boolean') {
          setResumeConfirmed(data.resumeConfirmed);
        }
        setRecoveryState({
          sessionId: interviewId,
          status: data?.recoveryStatus === 'UNRECOVERABLE_LEGACY' ? 'UNRECOVERABLE_LEGACY' : 'OK',
        });
        setQuestionState({ sessionId: interviewId, question: data?.questionProtocol === 'presentation/v1' ? readPresentedQuestion(data.currentQuestion) : null });
        if (current()) setHistoryPhase('ready');
      } catch (err) {
        console.error('加载失败:', err);
        if (current()) setHistoryPhase('error');
      }
    })();
  }, [interviewId, navigate, setMessages, setReport, setResume, setResumeConfirmed, setInterviewStatus]);

  // 弱网半途断流 / F5 刷新重进恢复：当服务端最后一轮仍在后台生成（PROCESSING）时，
  // 每 2.5 秒自动轮询同步（上限 12 次 = 30 秒），生成落库后自动渲染最新回复并解锁下一题。
  useEffect(() => {
    if (
      !interviewId ||
      streaming ||
      isReadOnly ||
      isUnrecoverableLegacy ||
      currentQuestion?.state !== 'PROCESSING'
    ) {
      return;
    }
    let cancelled = false;
    let attempts = 0;
    const timer = setInterval(async () => {
      if (cancelled || useInterviewStore.getState().streaming) return;
      attempts += 1;
      if (attempts > 12) {
        clearInterval(timer);
        return;
      }
      try {
        const res = await fetch(`/api/interview/${interviewId}`);
        const data = await safeJson(res);
        if (cancelled || useInterviewStore.getState().streaming) return;
        if (!res.ok || data?.questionProtocol !== 'presentation/v1') return;
        const nextQuestion = readPresentedQuestion(data.currentQuestion);
        if (Array.isArray(data.messages)) {
          setMessages(
            data.messages.map((m: any) => ({
              role: m.role,
              content: m.content,
              streaming: false,
            })),
          );
        }
        if (data.status) setInterviewStatus(data.status);
        setQuestionState({ sessionId: interviewId, question: nextQuestion });
        if (nextQuestion?.state !== 'PROCESSING') {
          clearInterval(timer);
        }
      } catch {
        // 保持安静重试，不打断界面
      }
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [interviewId, streaming, isReadOnly, isUnrecoverableLegacy, currentQuestion?.state, setMessages, setInterviewStatus]);

  // 把 scrollRef 和 pullRef 指向同一个节点
  useEffect(() => {
    pullRef.current = scrollRef.current;
  }, [pullRef]);

  // 自动滚动到底部（仅在流式时滚 — 避免干扰用户向上滚动）
  useEffect(() => {
    if (scrollRef.current && streaming) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streaming]);

  // ========== 业务逻辑 ==========
  const handleSend = async () => {
    if (!input.trim() || streaming || !interviewId || !currentQuestion || !canAnswer) return;
    // 2026-06-23 修复：已结束面试禁止发消息（双层防御，后端 message 端点也会拒绝）
    if (isReadOnly) {
      alert('此面试已结束，请返回首页查看报告');
      return;
    }
    if (!resumeConfirmed) {
      alert('请先确认简历信息后再开始面试');
      return;
    }
    const content = input.trim();
    setInput('');
    resetComposerHeight();
    const submittedQuestion = currentQuestion;
    const lifetime = pageLifetime.current;
    historyRequest.current += 1;
    setQuestionState({ sessionId: interviewId, question: { ...submittedQuestion, state: 'PROCESSING' } });
    await send(interviewId, userId, content, submittedQuestion.presentationId);
    if (pageLifetime.current !== lifetime || useInterviewStore.getState().streaming) return;
    const request = ++historyRequest.current;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 10000);
    try {
      const dataResponse = await Promise.race([
        (async () => {
          const res = await fetch(`/api/interview/${interviewId}`, { signal: controller.signal });
          return { res, data: await safeJson(res) };
        })(),
        new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('Question state deadline exceeded')), { once: true })),
      ]);
      const { res, data } = dataResponse;
      if (pageLifetime.current !== lifetime || historyRequest.current !== request || useInterviewStore.getState().streaming) return;
      if (!res.ok || data?.questionProtocol !== 'presentation/v1') throw new Error('Question state is unconfirmed');
      setQuestionState({ sessionId: interviewId, question: readPresentedQuestion(data.currentQuestion) });
      if (Array.isArray(data.messages)) setMessages(data.messages.map((message: any) => ({ role: message.role, content: message.content, streaming: false })));
      if (data.status) setInterviewStatus(data.status);
    } catch {
      if (pageLifetime.current === lifetime && historyRequest.current === request) {
        setQuestionState({ sessionId: interviewId, question: { ...submittedQuestion, state: 'UNKNOWN' } });
      }
    } finally {
      clearTimeout(deadline);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    // Preserve plain Enter for multi-line interview answers on every device.
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleEnd = async () => {
    if (!interviewId || ending || confirming || confirmPending.current) return;
    const lifetime = pageLifetime.current;
    const isCurrentEnd = () => pageLifetime.current === lifetime;
    setEnding(true);
    setDrawerOpen(false);

    // 2026-06-23 修复：加 AbortController + 60 秒超时，
    // 避免后端 generateReport 卡住时 ending 永远 true。
    // 同时记 interviewStatus='COMPLETED'，二次进入不会再发消息。
    const controller = new AbortController();
    const END_TIMEOUT_MS = 60_000;
    const timeoutId = setTimeout(() => controller.abort(), END_TIMEOUT_MS);
    endRequests.current.set(controller, timeoutId);

    try {
      const res = await fetch(`/api/interview/${interviewId}/end`, {
        method: 'POST',
        signal: controller.signal,
      });
      const data = await safeJson(res);
      if (!isCurrentEnd()) return;
      if (!res.ok) throw new Error(`结束面试失败 (HTTP ${res.status})`);
      if (data?.deleted === true && !['no_messages', 'no_answers'].includes(data.reason)) {
        throw new Error('结束结果未确认，请刷新面试状态后核验。');
      }
      if (data?.deleted === true && ['no_messages', 'no_answers'].includes(data.reason)) {
        alert('尚未作答，本场面试已退出，不生成报告。');
        navigate('/');
        return;
      }
      if (typeof data?.report?.id !== 'string' || !data.report.id.trim()
        || data.report.interviewId !== interviewId) {
        throw new Error('结束结果未确认，请刷新面试状态后核验。');
      }
      setInterviewStatus('COMPLETED'); // 标记已结束，二次进入会禁用输入
      navigate(`/reports/${interviewId}`, { replace: true });
    } catch (err: any) {
      if (!isCurrentEnd()) return;
      if (err?.name === 'AbortError') {
        alert('结束请求超时（60 秒），结果尚未确认。请刷新面试状态后核验。');
      } else {
        alert('生成报告失败：' + err);
      }
    } finally {
      clearTimeout(timeoutId);
      endRequests.current.delete(controller);
      if (isCurrentEnd()) setEnding(false);
    }
  };

  // 面试页内上传/换简历
  const handleResumeUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || uploading) return;
    const invalid = resumeFileError(file);
    if (invalid) { useInterviewStore.getState().setError(invalid); e.target.value = ''; return; }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('position', resume?.position || '通用岗位');
      const res = await fetch('/api/interview/upload-resume', { method: 'POST', body: fd });
      const data = await safeJson(res);
      if (res.ok && !data?._error && data?.ragIngested === true) {
        setUploadedName(file.name);
        const res2 = await fetch(`/api/interview/${interviewId}`);
        const data2 = await safeJson(res2);
        if (data2?.resume) setResume(data2.resume);
        setResumePanelOpen(true);
      } else {
        alert('上传失败：' + JSON.stringify(data));
      }
    } catch (err: any) {
      alert('上传出错：' + err.message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // 确认简历 → 后端打标 → 解锁聊天
  const confirmResumeStart = async () => {
    if (!interviewId || confirming || confirmPending.current) return;
    const submittedInterviewId = interviewId;
    const attempt = ++confirmationAttempt.current;
    confirmPending.current = true;
    // Older history snapshots predate this explicit mutation.
    historyRequest.current += 1;
    setConfirmationError('');
    setConfirming(true);
    try {
      const response = await fetch(`/api/interview/${submittedInterviewId}/confirm-resume`, { method: 'POST' });
      const receipt = await safeJson(response);
      if (!response.ok) throw new Error(receipt?.message || `确认简历失败 (HTTP ${response.status})`);
      if (receipt?.success !== true || receipt.questionProtocol !== 'presentation/v1'
        || (receipt.currentQuestion !== null && !readPresentedQuestion(receipt.currentQuestion))) throw new Error('题目准备结果未确认，请刷新面试状态后核验。');
      if (confirmationMounted.current && confirmationAttempt.current === attempt && currentInterviewId.current === submittedInterviewId) {
        setResumeConfirmed(true);
        setQuestionState({ sessionId: submittedInterviewId, question: readPresentedQuestion(receipt.currentQuestion) });
      }
    } catch (err) {
      if (confirmationMounted.current && confirmationAttempt.current === attempt && currentInterviewId.current === submittedInterviewId) {
        setConfirmationError(err instanceof Error ? err.message : '确认简历失败，请重试。');
      }
    } finally {
      if (confirmationMounted.current && confirmationAttempt.current === attempt) {
        confirmPending.current = false;
        setConfirming(false);
      }
    }
  };

  // HITL 审批：轮询图状态
  useEffect(() => {
    if (!interviewId || !resumeConfirmed) return;

    // R-P2-16 修复：
    // - 3s → 10s 节省 70% 请求
    // - visibilitychange 暂停：tab 不活跃时停轮询（visibilityState === 'hidden'）
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const poll = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const res = await fetch(`/api/hitl/graph-status/${interviewId}`);
        const data = await safeJson(res);
        if (data.isHitlPending) {
          setHitlPending(true, {
            score: data.score,
            issues: data.issues,
            suggestion: data.suggestion,
          });
        } else if (hitlPending) {
          setHitlPending(false);
        }
      } catch {}
    };

    poll();
    intervalId = setInterval(poll, 10000);
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [interviewId, resumeConfirmed, hitlPending, setHitlPending]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mobile = window.matchMedia('(max-width: 767px)');
    const apply = () => {
      if (mobile.matches && !drawerOpen) drawerRef.current?.setAttribute('inert', '');
      else drawerRef.current?.removeAttribute('inert');
      if (mobile.matches && drawerOpen) { conversationRef.current?.setAttribute('inert', ''); drawerRef.current?.focus(); }
      else conversationRef.current?.removeAttribute('inert');
    };
    const key = (event: KeyboardEvent) => {
      if (!mobile.matches || !drawerOpen) return;
      if (event.key === 'Escape') { event.preventDefault(); setDrawerOpen(false); }
      if (event.key === 'Tab') {
        const controls = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? []).filter(el => el.getClientRects().length);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === drawerRef.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === drawerRef.current)) { event.preventDefault(); first?.focus(); }
      }
    };
    apply(); mobile.addEventListener('change', apply); document.addEventListener('keydown', key);
    return () => { mobile.removeEventListener('change', apply); document.removeEventListener('keydown', key); drawerRef.current?.removeAttribute('inert'); conversationRef.current?.removeAttribute('inert'); if (drawerOpen && menuRef.current?.isConnected) menuRef.current.focus(); };
  }, [drawerOpen, setDrawerOpen]);

  // ========== 渲染 ==========
  return (
    <div
      ref={roomRef} className="interview-room flex relative"
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      {/* 简历确认面板（未确认时全屏覆盖） */}
      {!resumeConfirmed && resume && (
        <div className="room-confirm-backdrop absolute inset-0 z-40 flex items-center justify-center p-4 md:p-8">
          <div className="room-confirm-card space-y-4">
            <div className="flex items-center gap-3">
              <span className="studio-icon" aria-hidden="true"><FileText size={18} /></span>
              <h2>请先确认简历信息</h2>
            </div>
            <p className="studio-helper">
              系统已根据你上传的简历自动生成以下信息，
              <strong>确认无误后</strong>
              再开始面试。如需修改，请重新上传。
            </p>

            <div className="resume-facts">
              {resume.name && (
                <div className="flex">
                  <div>姓名</div>
                  <div className="text-sm text-slate-900 font-medium">{resume.name}</div>
                </div>
              )}
              <div className="flex">
                <div>岗位</div>
                <div className="text-sm text-slate-900">{resume.position}</div>
              </div>
              {resume.summary && (
                <div className="flex">
                  <div>摘要</div>
                  <div className="text-sm text-slate-700 line-clamp-3">{resume.summary}</div>
                </div>
              )}
              {resume.skills && (
                <div className="flex">
                  <div>技能</div>
                  <div>
                    {resume.skills.split(/[、,，]/).filter(Boolean).slice(0, 12).map((s, i) => (
                      <span key={i} className="room-skill">{s.trim()}</span>
                    ))}
                  </div>
                </div>
              )}
              {resume.createdAt && (
                <div className="flex">
                  <div>上传</div>
                  <div className="text-xs text-slate-500">
                    {new Date(resume.createdAt).toLocaleString('zh-CN')}
                  </div>
                </div>
              )}
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.md,.txt"
                onChange={handleResumeUpload}
                className="hidden"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="studio-text-button"
              >
                {uploading ? '上传中...' : '重新上传简历'}
              </button>
            </div>

            {confirmationError && <p role="alert" className="text-sm text-red-700">{confirmationError}</p>}
            <div className="flex gap-3 pt-2">
              <button
                onClick={confirmResumeStart}
                aria-busy={confirming}
                disabled={confirming}
                className="studio-button primary upload-submit"
              >
                {confirming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {confirming ? '正在确认简历' : '确认无误，开始面试'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 移动端背景遮罩 */}
      {drawerOpen && (
        <button type="button" aria-label="关闭面试菜单" className="md:hidden fixed inset-0 bg-black/40 z-30" onClick={() => setDrawerOpen(false)} />
      )}

      {/* 左侧侧边栏 */}
      <aside ref={drawerRef} tabIndex={-1} aria-label="面试菜单" id="interview-navigation"
        className={`interview-room-drawer
          bg-white border-r border-slate-200 flex flex-col
          fixed md:static inset-y-0 left-0 z-40
          w-72 transform transition-transform duration-200
          ${drawerOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
        `}
      >
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <Link to="/" className="text-sm text-slate-500 hover:text-slate-900 flex items-center gap-1">
            <ArrowLeft className="w-4 h-4" /> 返回首页
          </Link>
          <button type="button" aria-label="收起面试菜单" onClick={() => setDrawerOpen(false)} className="md:hidden p-1 hover:bg-slate-100 rounded">
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </div>
        <div className="p-4 flex-1 overflow-y-auto space-y-4">
          {/* 当前面试信息 */}
          <div>
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
              当前面试
            </div>
            <div className="room-session-card">
              <h2>本次模拟面试</h2>

              {/* 简历状态 + 上传/换 */}
              <div className="mt-3 pt-3 border-t border-blue-200">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.md,.txt"
                  onChange={handleResumeUpload}
                  className="hidden"
                />
                {resume ? (
                  <div className="flex items-center gap-2 text-xs">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    <span className="text-slate-700 flex-1 truncate">
                      {resume.name || '已上传简历'}
                    </span>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      className="text-blue-600 hover:text-blue-700 font-medium"
                    >
                      {uploading ? '上传中...' : '换一份'}
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className="w-full border-2 border-dashed border-blue-300 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-600 rounded-lg py-2 px-3 text-xs font-medium flex items-center justify-center gap-2 transition"
                  >
                    {uploading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> 解析中...
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" /> 上传简历（PDF/Markdown/TXT）
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>

        </div>
        <div className="p-4 border-t border-slate-200">
          {isReadOnly ? (
            <button
              onClick={() => navigate('/interviews')}
              className="studio-button secondary"
            >
              <ArrowLeft className="w-4 h-4" /> 返回面试记录
            </button>
          ) : messages.length > 0 ? (
            <button
              onClick={handleEnd}
              disabled={ending || streaming || confirming}
              className="studio-button primary"
            >
              {ending ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              {ending ? '生成报告中...' : '结束并生成报告'}
            </button>
          ) : (
            <button
              onClick={() => {
                if (confirmPending.current) return;
                if (resumeConfirmed || currentQuestion) void handleEnd();
                else navigate('/');
              }}
              disabled={ending || streaming || confirming}
              className="studio-button secondary"
            >
              <X className="w-4 h-4" /> {ending ? '退出中...' : resumeConfirmed || currentQuestion ? '退出面试，不生成报告' : '放弃面试，返回首页'}
            </button>
          )}
        </div>
      </aside>

      {/* 主对话区 */}
      <div ref={conversationRef} className="room-stage flex-1 flex flex-col min-w-0">
        {report ? (
          <div className="flex-1 overflow-y-auto p-4 md:p-6">
            <div className="studio-card room-report">
              <h2>面试报告</h2>

              {/* 面试者信息 */}
              {report.candidate && (
                <div className="room-session-card" style={{ marginBottom: 18 }}>
                  <div className="flex items-start gap-3">
                    <div className="brand-mark grid h-11 w-11 place-items-center text-base font-semibold text-white flex-shrink-0">
                      {(report.candidate.name || '匿').slice(0, 1)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="text-base font-semibold text-slate-900">
                          {report.candidate.name}
                        </span>
                        <span className="text-xs px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded">
                          {report.candidate.position}
                        </span>
                        <span className="text-xs px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded">
                          {report.candidate.level}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2 text-xs text-slate-600">
                        <div>
                          <div className="text-slate-400">开始</div>
                          <div className="font-mono text-slate-700">
                            {new Date(report.candidate.startedAt).toLocaleTimeString('zh-CN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">时长</div>
                          <div className="font-mono text-slate-700">
                            {report.candidate.durationMin} 分钟
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400">对话</div>
                          <div className="font-mono text-slate-700">
                            {report.candidate.messageCount} 轮
                          </div>
                        </div>
                      </div>
                      {report.candidate.resumeSkills && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {report.candidate.resumeSkills
                            .split(/[、,，]/)
                            .filter(Boolean)
                            .slice(0, 8)
                            .map((s, i) => (
                              <span
                                key={i}
                                className="text-[10px] px-1.5 py-0.5 bg-white text-slate-600 rounded border border-slate-200"
                              >
                                {s.trim()}
                              </span>
                            ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <p className="score-line">
                总分 <strong>{report.overallScore}</strong> / 100
              </p>
              <div className="room-score-grid">
                {Object.entries(report.scores as any).map(([key, value]) => (
                  <div key={key}>
                    <span>{key}</span>
                    <strong>{value as number}</strong>
                  </div>
                ))}
              </div>

                {report.strengths && (
                <Section title="优点" content={report.strengths} />
              )}
              {report.weaknesses && (
                <Section title="不足" content={report.weaknesses} />
              )}
              {report.suggestions && (
                <Section title="建议" content={report.suggestions} />
              )}

              <button
                onClick={() => navigate('/')}
                className="studio-button primary upload-submit"
              >
                <ArrowLeft className="w-4 h-4" /> 返回首页
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* 移动端顶部条 */}
            <div className="room-mobile-bar md:hidden border-b border-slate-200 px-4 py-2 flex items-center justify-between gap-2 pt-safe">
              <div className="flex items-center gap-2 min-w-0">
                <button type="button" ref={menuRef} aria-label="打开面试菜单" aria-controls="interview-navigation" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)} className="p-1.5 hover:bg-slate-100 rounded">
                  <Menu className="w-5 h-5 text-slate-700" />
                </button>
                <strong className="truncate">模拟练习</strong>
              </div>
            </div>

            {/* 简历摘要面板（可折叠） */}
            {(resume || uploadedName) && (
              <div className="room-resume-bar border-b border-slate-200">
                <button
                  onClick={() => setResumePanelOpen(!resumePanelOpen)}
                  className="w-full px-4 md:px-6 py-2.5 flex items-center justify-between text-sm hover:bg-slate-50"
                >
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-violet-500" />
                    <span className="font-medium text-slate-700">
                      {resume?.name || uploadedName} 的简历
                    </span>
                    {resume?.skills && (
                      <span className="text-xs text-slate-400 hidden md:inline">
                        · {resume.skills.split('、').slice(0, 3).join('、')}
                      </span>
                    )}
                  </div>
                  {resumePanelOpen ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
                {resumePanelOpen && resume && (
                  <div className="px-4 md:px-6 pb-4 space-y-2 text-sm">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <div className="text-xs text-slate-500 mb-1">岗位</div>
                        <div className="text-slate-800">{resume.position}</div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500 mb-1">技能</div>
                        <div className="flex flex-wrap gap-1">
                          {resume.skills
                            .split('、')
                            .filter(Boolean)
                            .slice(0, 12)
                            .map((s, i) => (
                              <span key={i} className="room-skill">{s}</span>
                            ))}
                        </div>
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 mb-1">简历摘要</div>
                      <pre className="text-xs text-slate-700 bg-slate-50 p-3 rounded-lg whitespace-pre-wrap font-mono leading-relaxed">
                        {resume.summary}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 对话列表（含下拉刷新 + 虚拟滚动） */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 md:p-6 relative">
              {/* 下拉刷新指示器 */}
              {(pullDistance > 0 || refreshing) && (
                <div
                  className="md:hidden absolute left-0 right-0 flex justify-center pointer-events-none z-10"
                  style={{ top: pullDistance - 32, transition: refreshing ? 'none' : 'top 0.2s' }}
                >
                  <div className="bg-white border border-slate-200 shadow-sm rounded-full px-3 py-1.5 flex items-center gap-2 text-xs text-slate-600">
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-blue-600' : ''}`}
                    />
                    {refreshing ? '加载中...' : pullDistance >= 60 ? '释放刷新' : '下拉刷新'}
                  </div>
                </div>
              )}

              <div className="room-thread">
                {isUnrecoverableLegacy && (
                  <div role="alert" className="room-banner warning">
                    <ShieldAlert className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
                    <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                      <span>这场旧面试没有会话快照，无法继续；请新开一场。</span>
                      <button
                        type="button"
                        onClick={() => navigate('/practice')}
                        className="studio-button primary text-xs px-3 py-1"
                      >
                        新开一场
                      </button>
                    </div>
                  </div>
                )}
                {isReadOnly && (
                  <div className="room-banner warning">
                    <Lock className="w-4 h-4 mt-0.5 flex-shrink-0" />
                    <div>
                      <strong>此面试已结束</strong>
                      评价尚未生成，消息输入已禁用。请返回面试记录重试生成评价。
                    </div>
                  </div>
                )}
                {messages.length === 0 && historyPhase === 'loading' && (
                  <div className="room-empty" role="status"><span className="page-spinner-ring" aria-hidden="true" /><p>正在读取本场练习…</p></div>
                )}
                {messages.length === 0 && historyPhase === 'error' && (
                  <div className="room-empty"><p role="alert">本场对话暂时无法读取。请稍后重新进入。</p></div>
                )}
                {messages.length === 0 && historyPhase === 'ready' && !isReadOnly && (
                  <div className="room-empty">
                    <span className="brand-mark" aria-hidden="true">面</span>
                    <p>题目准备后，请围绕当前题目作答。</p>
                  </div>
                )}
                {messages.map((msg, i) => (
                  <ChatBubble
                    key={i}
                    role={msg.role}
                    content={msg.content}
                    streaming={msg.streaming}
                    stages={msg.role === 'assistant' && i === messages.length - 1 ? stageBadges : undefined}
                    feedback={messageFeedback[i] ?? null}
                    onFeedback={
                      msg.role === 'assistant' && interviewId && !isReadOnly
                        ? (rating) => { void handleMessageFeedback(i, rating); }
                        : undefined
                    }
                  />
                ))}
                {/* 候选人只看到复核状态，不暴露内部评分或操作信息。 */}
                {hitlPending && (
                  <div className="room-banner warning">
                    <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                    <div>
                      <strong>回答正在复核</strong>
                      系统正在确认本轮回答，请稍候。
                    </div>
                  </div>
                )}
                {/* 重连提示 */}
                {reconnecting && (
                  <div className="text-center text-xs text-amber-600 py-2">
                    <Loader2 className="w-3 h-3 animate-spin inline mr-1" />
                    连接断开，正在重连...
                  </div>
                )}
              </div>
            </div>

            {streamError && <p role="alert" className="studio-notice danger" style={{ width: 'min(100%, 760px)', marginInline: 'auto' }}>{streamError}</p>}

            {resumeConfirmed && !isReadOnly && (
              <section aria-label="当前题目" className="room-prompt">
                <div className="room-prompt-card">
                  <p className="studio-eyebrow">当前题目</p>
                  {currentQuestion && <p className="room-prompt-text">{currentQuestion.question}</p>}
                  {currentQuestion?.state === 'PROCESSING' && <p role="status" className="studio-helper">回答正在处理，请稍候；可刷新核验进度。</p>}
                  {currentQuestion?.state === 'UNKNOWN' && <p role="alert" className="studio-helper">回答结果尚未确认，已暂停重复提交。请刷新核验状态。</p>}
                  {!currentQuestion && <p className="studio-helper">当前没有可作答题目，可核验题目状态或结束面试。</p>}
                  {!streaming && <button type="button" onClick={confirmResumeStart} disabled={confirming}>{confirming ? '正在核验...' : '核验题目状态'}</button>}
                  {confirmationError && <p role="alert" className="studio-helper">{confirmationError}</p>}
                </div>
              </section>
            )}

            <div
              className="room-composer p-3 md:p-4"
              style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
            >
              <div className="max-w-3xl mx-auto flex gap-2 md:gap-3 items-end">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading || streaming}
                  title="上传简历" aria-label="上传或更换简历"
                  className={`flex-shrink-0 w-10 h-10 md:w-11 md:h-11 rounded-xl flex items-center justify-center transition ${
                    resume
                      ? 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100 border border-emerald-200'
                      : 'bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-700 border border-slate-200'
                  } disabled:opacity-50`}
                >
                  {uploading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : resume ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                </button>
                <textarea
                  aria-label="当前题目的回答" aria-describedby="answer-help" ref={composerRef}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    resizeComposer(e.currentTarget);
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    isReadOnly
                      ? '此面试已结束...'
                      : !resumeConfirmed
                        ? '请先确认上方简历信息...'
                        : !canAnswer
                          ? '请先核验当前题目状态...'
                          : '输入当前题目的回答...'
                  }
                  rows={1}
                  disabled={streaming || !resumeConfirmed || !canAnswer || isReadOnly}
                  className="flex-1 min-h-10 px-3 py-2.5 md:px-4 md:py-3 text-sm md:text-base border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none resize-none overflow-y-auto disabled:bg-slate-50 max-h-32"
                />
                <button
                  aria-label={streaming ? '回答处理中' : '提交回答'} onClick={handleSend}
                  disabled={!input.trim() || streaming || !resumeConfirmed || !canAnswer || isReadOnly}
                  className="bg-blue-600 hover:bg-blue-700 text-white px-4 md:px-5 rounded-xl font-medium transition disabled:opacity-50 flex items-center gap-2 h-10 md:h-11"
                >
                  {streaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                </button>
              </div>
              <p id="answer-help" className="mx-auto mt-2 max-w-3xl text-xs text-slate-500">Enter 换行 · Ctrl / ⌘ + Enter 提交。回答处理中请等待，勿重复提交。</p>
              {uploading && (
                <div className="max-w-3xl mx-auto mt-1.5 text-xs text-blue-600 flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  正在解析简历...
                </div>
              )}
              {uploadedName && !uploading && (
                <div className="max-w-3xl mx-auto mt-1.5 text-xs text-emerald-600 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  已上传: {uploadedName}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Section({ title, content }: { title: string; content: string }) {
  return (
    <section>
      <h3>{title}</h3>
      <p>{content}</p>
    </section>
  );
}
