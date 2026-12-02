import { memo } from 'react';
import { User as UserIcon, Loader2 } from 'lucide-react';

interface ChatBubbleProps {
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
}

export const ChatBubble = memo(function ChatBubble({
  role,
  content,
  streaming,
}: ChatBubbleProps) {
  const isUser = role === 'user';
  const showThinkingPlaceholder = streaming && !content;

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
          content
        )}
        {streaming && content && (
          <span className="inline-block w-1.5 h-4 bg-blue-500 ml-0.5 animate-pulse align-middle" />
        )}
      </div>
    </div>
  );
});
