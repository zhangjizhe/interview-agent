import { memo } from 'react';
import { User as UserIcon, Loader2, ThumbsUp, ThumbsDown, CheckCircle2 } from 'lucide-react';

export interface PipelineStageBadge {
  stage: string;
  label: string;
}

interface ChatBubbleProps {
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
  stages?: PipelineStageBadge[];
  feedback?: 'UP' | 'DOWN' | null;
  onFeedback?: (rating: 'UP' | 'DOWN') => void;
}

export const ChatBubble = memo(function ChatBubble({
  role,
  content,
  streaming,
  stages,
  feedback,
  onFeedback,
}: ChatBubbleProps) {
  const isUser = role === 'user';
  const hasStages = !isUser && Array.isArray(stages) && stages.length > 0;
  const showThinkingPlaceholder = streaming && !content && !hasStages;
  const showFeedbackActions = !isUser && !streaming && Boolean(content) && Boolean(onFeedback);

  return (
    <div className={`chat-row flex gap-2 md:gap-3 ${isUser ? 'flex-row-reverse is-user' : 'is-assistant'}`}>
      <div
        className={`chat-avatar flex-shrink-0 w-7 h-7 md:w-8 md:h-8 flex items-center justify-center text-white ${
          isUser ? 'is-user bg-blue-600' : 'is-assistant'
        }`}
        aria-hidden="true"
      >
        {isUser ? (
          <UserIcon className="w-3.5 h-3.5 md:w-4 h-4 text-white" />
        ) : (
          <span className="text-xs font-semibold">面</span>
        )}
      </div>
      <div
        className={`chat-bubble rounded-md px-3 py-2 md:px-4 md:py-3 text-sm md:text-base break-words whitespace-pre-wrap max-w-[85%] md:max-w-[70%] ${
          isUser
            ? 'is-user bg-blue-600 text-white'
            : 'is-assistant bg-white border border-slate-200 text-slate-900'
        }`}
      >
        {hasStages && streaming && (
          <div
            role="status"
            aria-label="思考与检索进度"
            className="mb-2 rounded-md bg-slate-50 border border-slate-200/80 px-2.5 py-2 text-xs text-slate-600 space-y-1"
          >
            {stages!.map((item, idx) => {
              const isCurrent = idx === stages!.length - 1 && !content;
              return (
                <div key={item.stage} className="flex items-center gap-1.5">
                  {isCurrent ? (
                    <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin flex-shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                  )}
                  <span className={isCurrent ? 'font-medium text-slate-800' : 'text-slate-500'}>
                    {item.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {hasStages && !streaming && Boolean(content) && (
          <details className="mb-1.5 text-xs text-slate-400">
            <summary className="cursor-pointer select-none hover:text-slate-600">
              已完成 {stages!.length} 步检索与推理
            </summary>
            <div className="mt-1 pl-2 border-l-2 border-slate-200 space-y-0.5 text-slate-500">
              {stages!.map((item) => (
                <div key={item.stage} className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600 flex-shrink-0" />
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
          </details>
        )}
        {showThinkingPlaceholder ? (
          <span className="inline-flex items-center gap-2 text-slate-500">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>思考中</span>
            <span className="inline-flex gap-0.5">
              <span className="w-1 h-1 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-1 h-1 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-1 h-1 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
            </span>
          </span>
        ) : (
          showFeedbackActions ? <span>{content}</span> : content
        )}
        {streaming && content && (
          <span className="inline-block w-1.5 h-4 bg-blue-500 ml-0.5 animate-pulse align-middle" />
        )}
        {showFeedbackActions && (
          <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-400">
            <button
              type="button"
              aria-label="觉得这轮追问有帮助"
              aria-pressed={feedback === 'UP'}
              disabled={Boolean(feedback)}
              onClick={() => onFeedback?.('UP')}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
                feedback === 'UP'
                  ? 'text-emerald-600 bg-emerald-50 font-medium'
                  : 'hover:text-slate-700 hover:bg-slate-50 disabled:opacity-40'
              }`}
            >
              <ThumbsUp className="w-3 h-3" />
              <span>有帮助</span>
            </button>
            <button
              type="button"
              aria-label="反馈这轮追问待改进"
              aria-pressed={feedback === 'DOWN'}
              disabled={Boolean(feedback)}
              onClick={() => onFeedback?.('DOWN')}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
                feedback === 'DOWN'
                  ? 'text-amber-700 bg-amber-50 font-medium'
                  : 'hover:text-slate-700 hover:bg-slate-50 disabled:opacity-40'
              }`}
            >
              <ThumbsDown className="w-3 h-3" />
              <span>待改进</span>
            </button>
            {feedback && (
              <span className="text-[11px] text-slate-400" role="status">
                {feedback === 'DOWN' ? '已同步至评测改进队列' : '感谢反馈'}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
