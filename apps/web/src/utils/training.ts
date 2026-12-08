export interface TargetJob {
  id: string;
  title: string;
  level: string | null;
  company: string | null;
  jobDescription: string | null;
  isActive: boolean;
  profileVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReadinessSummary {
  targetJob?: {
    id: string;
    profileVersion: number;
    skillRequirements: Array<{
      skill: { id: string; slug: string; name: string };
      importance: number;
      expectedLevel: string | null;
    }>;
  };
  available: boolean;
  overallScore: number | null;
  confidence: number;
  missingReasons: string[];
  disclaimer: string;
  components: {
    resumeEvidence: { status: 'AVAILABLE' | 'MISSING'; evidenceCount: number };
    interviewPerformance: { status: 'AVAILABLE' | 'MISSING'; evidenceCount: number };
    skillCoverage: {
      status: 'AVAILABLE' | 'MISSING';
      evidenceCount: number;
      requiredSkillCount: number;
      assessedSkillCount: number;
    };
  };
}

export interface InterviewRecord {
  id: string;
  position: string;
  level: string | null;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED';
  startedAt: string;
  endedAt: string | null;
  targetJobId: string | null;
  mode?: 'FULL_SIMULATION' | 'SKILL_PRACTICE';
  practiceSkillId?: string | null;
  targetJobProfileVersion?: number | null;
  report: { overallScore: number } | null;
}

export interface UsageMetric {
  status: 'none' | 'known' | 'unknown';
  value: number | null;
}

export interface UsageWindow {
  interview_count: UsageMetric;
  evaluation_count: UsageMetric;
  token_usage: UsageMetric;
  estimated_cost: UsageMetric;
  llm_call_count: UsageMetric;
}

export interface UsageSummary {
  periodStart?: string;
  scope?: 'USER';
  quotaScope?: 'USER' | 'ORGANIZATION';
  hasActivity?: boolean;
  interviewsUsed?: number | null;
  interviewLimit?: number | null;
  interviewsRemaining?: number | null;
  interview_count?: number | null;
  evaluation_count?: number | null;
  token_usage?: number | null;
  estimated_cost?: number | null;
  estimated_cost_status?: UsageMetric['status'];
  token_usage_status?: UsageMetric['status'];
  evaluation_status?: UsageMetric['status'];
  llm_call_count?: number | null;
  resetTimeLabel?: string;
  resetTimezone?: string;
  practiceQuota?: {
    state: 'available' | 'exhausted' | 'unknown';
    interviewsRemaining: number | null;
    interviewLimit: number | null;
    interviewsUsed: number | null;
  };
  monthly_usage?: UsageWindow;
  daily_usage?: UsageWindow;
}

export function quotaRefusalMessage(data: { code?: string; message?: unknown } | null | undefined): string | null {
  if (data?.code !== 'QUOTA_EXCEEDED') return null;
  return typeof data.message === 'string' && data.message.trim() ? data.message : '本月练习额度已用完，暂时不能开始新的练习。';
}

export function formatUsageNote(usage: UsageSummary | undefined): string | null {
  if (!usage) return null;
  if (usage.practiceQuota?.state === 'exhausted') return '本月练习额度已用完。';
  if (usage.practiceQuota?.state === 'unknown') return '练习额度暂时无法确认。';
  const parts: string[] = [];
  if (usage.hasActivity && usage.monthly_usage?.interview_count.status === 'known' && typeof usage.interviewsUsed === 'number') {
    parts.push(`本月已开始 ${usage.interviewsUsed} 场面试`);
  }
  if (usage.practiceQuota?.state === 'available' && typeof usage.practiceQuota.interviewsRemaining === 'number') {
    parts.push(`还可开始 ${usage.practiceQuota.interviewsRemaining} 场`);
  } else if (!usage.practiceQuota && typeof usage.interviewsRemaining === 'number') {
    parts.push(`剩余 ${usage.interviewsRemaining} 场`);
  }
  return parts.length ? `${parts.join('，')}。` : null;
}

export type InterviewAction = 'CONTINUE' | 'OPEN_REPORT' | 'RETRY_EVALUATION';

export function getInterviewAction(interview: InterviewRecord): InterviewAction {
  if (interview.status === 'IN_PROGRESS') return 'CONTINUE';
  if (interview.report) return 'OPEN_REPORT';
  return 'RETRY_EVALUATION';
}

export function readinessLabel(readiness: ReadinessSummary | undefined): string {
  if (!readiness) return '正在加载';
  if (readiness.available && readiness.overallScore !== null) return `${readiness.overallScore} / 100`;
  return '证据不足';
}

export function confidenceLabel(confidence: number): string {
  if (confidence >= 0.75) return '高';
  if (confidence >= 0.4) return '中';
  return '低';
}
