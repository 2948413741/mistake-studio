import type { MistakeDatabase } from "./db.js";
import type { MarkdownMirror } from "./markdown-mirror.js";
import type { MasteryLevel, Mistake, PracticeQuestion } from "./types.js";
import { dedupeStrings } from "./utils.js";

function normalizeChoiceToken(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .split("")
    .sort()
    .join("");
}

function normalizeBooleanToken(raw: string): boolean | null {
  const s = raw.trim().toLowerCase();
  if (["true", "t", "1", "yes", "y", "对", "正确", "是", "√", "✓", "☑"].includes(s)) {
    return true;
  }
  if (["false", "f", "0", "no", "n", "错", "错误", "否", "×", "✗", "✕"].includes(s)) {
    return false;
  }
  return null;
}

function normalizeFillBlank(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[，。；：、]/g, (ch) => {
      const map: Record<string, string> = { "，": ",", "。": ".", "；": ";", "：": ":", "、": "," };
      return map[ch] ?? ch;
    });
}

export function isObjectiveType(type: PracticeQuestion["type"]): boolean {
  return (
    type === "single_choice" ||
    type === "multi_choice" ||
    type === "true_false" ||
    type === "fill_blank"
  );
}

export function gradeObjectiveQuestion(
  question: PracticeQuestion,
  userAnswer: string
): { isCorrect: boolean; score: number } {
  const expected = question.correctAnswer ?? "";
  const answer = userAnswer ?? "";

  if (!answer.trim()) {
    return { isCorrect: false, score: 0 };
  }

  let isCorrect = false;
  switch (question.type) {
    case "single_choice": {
      const exp = normalizeChoiceToken(expected).slice(0, 1);
      const usr = normalizeChoiceToken(answer).slice(0, 1);
      isCorrect = Boolean(exp) && exp === usr;
      break;
    }
    case "multi_choice": {
      const exp = normalizeChoiceToken(expected);
      const usr = normalizeChoiceToken(answer);
      isCorrect = Boolean(exp) && exp === usr;
      break;
    }
    case "true_false": {
      const exp = normalizeBooleanToken(expected);
      const usr = normalizeBooleanToken(answer);
      isCorrect = exp !== null && usr !== null && exp === usr;
      break;
    }
    case "fill_blank": {
      const usr = normalizeFillBlank(answer);
      const candidates = [expected, ...(question.acceptedAnswers ?? [])]
        .filter((v) => v.trim().length > 0)
        .map(normalizeFillBlank);
      isCorrect = candidates.includes(usr);
      break;
    }
    default:
      isCorrect = false;
  }

  return {
    isCorrect,
    score: isCorrect ? question.maxScore : 0,
  };
}

export function computeNextMastery(
  current: MasteryLevel,
  practiceCount: number,
  correctStreak: number,
  isCorrect: boolean
): { mastery: MasteryLevel; practiceCount: number; correctStreak: number } {
  const nextCount = practiceCount + 1;

  if (isCorrect) {
    const nextStreak = correctStreak + 1;
    let mastery: MasteryLevel = current;
    if (current === "unmastered") {
      mastery = "learning";
    } else if (current === "learning" && (nextStreak >= 2 || nextCount >= 2)) {
      mastery = "consolidating";
    } else if (current === "consolidating" && nextStreak >= 2) {
      mastery = "mastered";
    }
    return { mastery, practiceCount: nextCount, correctStreak: nextStreak };
  }

  // Wrong answer resets streak and demotes mastery by one step (floor: unmastered)
  let mastery: MasteryLevel = current;
  if (current === "mastered") {
    mastery = "consolidating";
  } else if (current === "consolidating") {
    mastery = "learning";
  } else if (current === "learning") {
    mastery = "unmastered";
  }
  return { mastery, practiceCount: nextCount, correctStreak: 0 };
}

export function applyPracticeResultToMastery(
  db: MistakeDatabase,
  mirror: MarkdownMirror,
  params: {
    mistakeId?: string | null;
    practiceSetId?: string | null;
    questionId?: string | null;
    isCorrect: boolean;
    score: number;
    maxScore: number;
    newErrorCause?: string;
  }
): {
  updatedMistake: Mistake | null;
  previousMastery: MasteryLevel | null;
  newMastery: MasteryLevel | null;
} {
  db.recordAttempt({
    mistakeId: params.mistakeId,
    practiceSetId: params.practiceSetId,
    questionId: params.questionId,
    isCorrect: params.isCorrect,
    score: params.score,
    maxScore: params.maxScore,
  });

  if (!params.mistakeId) {
    return { updatedMistake: null, previousMastery: null, newMastery: null };
  }

  const existing = db.getMistakeById(params.mistakeId);
  if (!existing) {
    return { updatedMistake: null, previousMastery: null, newMastery: null };
  }

  const transition = computeNextMastery(
    existing.mastery,
    existing.practiceCount,
    existing.correctStreak,
    params.isCorrect
  );

  const errorCauses =
    !params.isCorrect && params.newErrorCause?.trim()
      ? dedupeStrings([...existing.errorCauses, params.newErrorCause.trim()])
      : existing.errorCauses;

  const updated = db.recordMistakePracticeStats(existing.id, {
    mastery: transition.mastery,
    practiceCount: transition.practiceCount,
    correctStreak: transition.correctStreak,
    errorCauses,
  });

  if (updated) {
    mirror.syncMistake(updated);
  }

  return {
    updatedMistake: updated,
    previousMastery: existing.mastery,
    newMastery: updated?.mastery ?? transition.mastery,
  };
}
