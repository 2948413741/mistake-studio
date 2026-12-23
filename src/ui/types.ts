export type MasteryLevel = "unmastered" | "learning" | "consolidating" | "mastered";

export const MASTERY_META: Record<
  MasteryLevel,
  { label: string; color: string; bg: string }
> = {
  unmastered: { label: "未掌握", color: "#dc2626", bg: "rgba(220, 38, 38, 0.12)" },
  learning: { label: "初步理解", color: "#d97706", bg: "rgba(217, 119, 6, 0.14)" },
  consolidating: { label: "需巩固", color: "#2563eb", bg: "rgba(37, 99, 235, 0.13)" },
  mastered: { label: "已掌握", color: "#059669", bg: "rgba(5, 150, 105, 0.13)" },
};

export const MASTERY_ORDER: MasteryLevel[] = [
  "unmastered",
  "learning",
  "consolidating",
  "mastered",
];

export type TabKey = "mistakes" | "analytics" | "reports" | "practice";

export type QuestionType =
  | "single_choice"
  | "multi_choice"
  | "true_false"
  | "fill_blank"
  | "subjective"
  | "code";

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  single_choice: "单选",
  multi_choice: "多选",
  true_false: "判断",
  fill_blank: "填空",
  subjective: "解答",
  code: "编程",
};

export type ReportType = "weekly" | "monthly" | "subject" | "exam_sprint" | "custom";

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  weekly: "周报",
  monthly: "月报",
  subject: "专题",
  exam_sprint: "冲刺",
  custom: "自定义",
};

export interface MistakeItem {
  id: string;
  title: string;
  subject: string;
  tags: string[];
  errorCauses: string[];
  mastery: MasteryLevel;
  masteryLabel: string;
  questionMd: string;
  studentAnswerMd: string;
  correctAnswerMd: string;
  analysisMd: string;
  keyTakeaway: string;
  source: string;
  assetIds: string[];
  assetCount: number;
  practiceCount: number;
  correctStreak: number;
  questionPreview: string;
  createdAt: string;
  updatedAt: string;
}

export interface PendingItem {
  id: string;
  title: string;
  subject: string;
  tags: string[];
  errorCauses: string[];
  mastery: MasteryLevel;
  questionMd: string;
  studentAnswerMd: string;
  correctAnswerMd: string;
  analysisMd: string;
  keyTakeaway: string;
  source: string;
  assetIds: string[];
  selected: boolean;
}

export interface PendingBatch {
  id: string;
  title: string;
  sourceFile: string;
  status: "pending" | "confirmed" | "discarded";
  items: PendingItem[];
  createdAt: string;
  updatedAt: string;
}

export interface WeakPointRef {
  topic: string;
  subject: string;
  mistakeCount: number;
  mistakeIds: string[];
  reason?: string;
}

export interface StatsSnapshot {
  totalMistakes: number;
  unmasteredCount: number;
  learningCount: number;
  consolidatingCount: number;
  masteredCount: number;
  masteryRate: number;
  totalPractices: number;
}

export interface ReportItem {
  id: string;
  title: string;
  reportType: ReportType;
  subjectFilter: string | null;
  dateRange: string;
  summaryMd: string;
  weakPoints: WeakPointRef[];
  recommendationsMd: string;
  statsSnapshot: StatsSnapshot;
  createdAt: string;
}

export interface PracticeOption {
  key: string;
  text: string;
}

export interface PracticeQuestion {
  id: string;
  index: number;
  type: QuestionType;
  promptMd: string;
  options?: PracticeOption[];
  correctAnswer?: string;
  acceptedAnswers?: string[];
  rubricMd: string;
  explanationMd: string;
  sourceMistakeId?: string;
  userAnswer?: string;
  isCorrect?: boolean | null;
  score?: number | null;
  maxScore: number;
  aiFeedbackMd?: string;
  gradedBy?: "auto" | "agent" | null;
}

export interface PracticeSet {
  id: string;
  title: string;
  targetTopic: string;
  subject: string;
  sourceMistakeIds: string[];
  status: "in_progress" | "submitted" | "graded";
  questions: PracticeQuestion[];
  totalScore: number;
  maxTotalScore: number;
  createdAt: string;
  updatedAt: string;
}

export interface Settings {
  markdownVaultDir: string;
  autoSyncMarkdown: boolean;
  subjects: string[];
  errorCausePresets: string[];
  tutorModeDefault: "structured" | "socratic";
}

export interface LearningStats {
  days: number;
  subjectFilter: string | null;
  kpi: StatsSnapshot;
  masteryDistribution: Array<{ level: MasteryLevel; label: string; count: number }>;
  errorCauseBreakdown: Array<{ cause: string; count: number }>;
  subjectBreakdown: Array<{ subject: string; count: number; masteredCount: number }>;
  weakPoints: Array<{
    topic: string;
    subject: string;
    mistakeCount: number;
    unmasteredCount: number;
    learningCount: number;
    score: number;
    mistakeIds: string[];
  }>;
  trends: Array<{
    date: string;
    added: number;
    practiced: number;
    correct: number;
  }>;
}

export interface BoardState {
  revision: number;
  settings: Settings;
  mistakes: MistakeItem[];
  pendingBatches: PendingBatch[];
  stats: LearningStats;
  reports: ReportItem[];
  practiceSets: PracticeSet[];
}

export interface BoardNavigationIntent {
  tab?: TabKey;
  focusMistakeId?: string;
  pendingBatchId?: string;
  reportId?: string;
  practiceSetId?: string;
  subjectFilter?: string;
  notice?: string;
}
