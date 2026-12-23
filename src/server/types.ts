import { z } from "zod";

export const MASTERY_LEVELS = [
  "unmastered",
  "learning",
  "consolidating",
  "mastered",
] as const;
export type MasteryLevel = (typeof MASTERY_LEVELS)[number];

export const MASTERY_LABELS: Record<MasteryLevel, string> = {
  unmastered: "未掌握",
  learning: "初步理解",
  consolidating: "需巩固",
  mastered: "已掌握",
};

export const QUESTION_TYPES = [
  "single_choice",
  "multi_choice",
  "true_false",
  "fill_blank",
  "subjective",
  "code",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const REPORT_TYPES = [
  "weekly",
  "monthly",
  "subject",
  "exam_sprint",
  "custom",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const TUTOR_MODES = ["structured", "socratic"] as const;
export type TutorMode = (typeof TUTOR_MODES)[number];

export const DEFAULT_SUBJECTS = ["数学", "物理", "化学", "英语", "计算机", "通用"];
export const DEFAULT_ERROR_CAUSES = [
  "概念不清",
  "审题失误",
  "计算粗心",
  "思路卡壳",
  "记忆遗忘",
  "方法不熟",
];

export const MasteryLevelSchema = z.enum(MASTERY_LEVELS);
export const QuestionTypeSchema = z.enum(QUESTION_TYPES);
export const ReportTypeSchema = z.enum(REPORT_TYPES);
export const TutorModeSchema = z.enum(TUTOR_MODES);

export interface Mistake {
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
  practiceCount: number;
  correctStreak: number;
  lastPracticedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  filename: string;
  mimeType: string;
  width: number;
  height: number;
  storagePath: string;
  createdAt: string;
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

export interface WeakPointItem {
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

export interface Report {
  id: string;
  title: string;
  reportType: ReportType;
  subjectFilter: string | null;
  dateRange: string;
  summaryMd: string;
  weakPoints: WeakPointItem[];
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
  tutorModeDefault: TutorMode;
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

export interface MistakeFilter {
  subject?: string;
  tag?: string;
  errorCause?: string;
  mastery?: MasteryLevel;
  query?: string;
  ids?: string[];
  limit?: number;
}

export interface BoardNavigationIntent {
  tab?: "mistakes" | "analytics" | "reports" | "practice";
  focusMistakeId?: string;
  pendingBatchId?: string;
  reportId?: string;
  practiceSetId?: string;
  subjectFilter?: string;
  notice?: string;
}
