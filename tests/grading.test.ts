import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MistakeDatabase } from "../src/server/db.js";
import {
  applyPracticeResultToMastery,
  computeNextMastery,
  gradeObjectiveQuestion,
} from "../src/server/grading.js";
import { MarkdownMirror } from "../src/server/markdown-mirror.js";
import type { PracticeQuestion } from "../src/server/types.js";

function makeQ(partial: Partial<PracticeQuestion>): PracticeQuestion {
  return {
    id: "q1",
    index: 1,
    type: "single_choice",
    promptMd: "test",
    rubricMd: "",
    explanationMd: "",
    maxScore: 5,
    ...partial,
  };
}

describe("Objective grading & mastery state machine", () => {
  let tmpDir: string;
  let db: MistakeDatabase;
  let mirror: MarkdownMirror;

  beforeEach(async () => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "ms-grade-test-"));
    db = await MistakeDatabase.open(path.join(tmpDir, "data"));
    db.updateSettings({ markdownVaultDir: path.join(tmpDir, "vault"), autoSyncMarkdown: false });
    mirror = new MarkdownMirror(db);
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("auto-grades all 4 objective question types accurately", () => {
    expect(gradeObjectiveQuestion(makeQ({ type: "single_choice", correctAnswer: "B" }), " b ")).toEqual({
      isCorrect: true,
      score: 5,
    });
    expect(gradeObjectiveQuestion(makeQ({ type: "single_choice", correctAnswer: "B" }), "C")).toEqual({
      isCorrect: false,
      score: 0,
    });

    expect(gradeObjectiveQuestion(makeQ({ type: "multi_choice", correctAnswer: "AC" }), "c, a")).toEqual({
      isCorrect: true,
      score: 5,
    });
    expect(gradeObjectiveQuestion(makeQ({ type: "multi_choice", correctAnswer: "AC" }), "AB")).toEqual({
      isCorrect: false,
      score: 0,
    });

    expect(gradeObjectiveQuestion(makeQ({ type: "true_false", correctAnswer: "true" }), "对")).toEqual({
      isCorrect: true,
      score: 5,
    });
    expect(gradeObjectiveQuestion(makeQ({ type: "true_false", correctAnswer: "false" }), "×")).toEqual({
      isCorrect: true,
      score: 5,
    });

    expect(
      gradeObjectiveQuestion(
        makeQ({ type: "fill_blank", correctAnswer: "x <= 0", acceptedAnswers: ["x≤0", "(-∞,0]"] }),
        "(-∞, 0]"
      )
    ).toEqual({ isCorrect: true, score: 5 });
  });

  it("promotes and demotes mastery levels based on streaks and wrong attempts", () => {
    let s = computeNextMastery("unmastered", 0, 0, true);
    expect(s).toEqual({ mastery: "learning", practiceCount: 1, correctStreak: 1 });
    s = computeNextMastery(s.mastery, s.practiceCount, s.correctStreak, true);
    expect(s).toEqual({ mastery: "consolidating", practiceCount: 2, correctStreak: 2 });
    s = computeNextMastery(s.mastery, s.practiceCount, s.correctStreak, true);
    expect(s).toEqual({ mastery: "mastered", practiceCount: 3, correctStreak: 3 });

    const wrong = computeNextMastery(s.mastery, s.practiceCount, s.correctStreak, false);
    expect(wrong).toEqual({ mastery: "consolidating", practiceCount: 4, correctStreak: 0 });
  });

  it("records practice attempts and updates mistake mastery & error causes in DB", () => {
    const m = db.addMistake({
      title: "导数极值",
      subject: "数学",
      tags: ["导数"],
      errorCauses: ["计算粗心"],
      questionMd: "求极值",
    });

    const r1 = applyPracticeResultToMastery(db, mirror, {
      mistakeId: m.id,
      isCorrect: true,
      score: 5,
      maxScore: 5,
    });
    expect(r1.previousMastery).toBe("unmastered");
    expect(r1.newMastery).toBe("learning");

    const r2 = applyPracticeResultToMastery(db, mirror, {
      mistakeId: m.id,
      isCorrect: false,
      score: 0,
      maxScore: 5,
      newErrorCause: "定义域漏判",
    });
    expect(r2.newMastery).toBe("unmastered");
    expect(r2.updatedMistake?.errorCauses).toContain("定义域漏判");
    expect(r2.updatedMistake?.practiceCount).toBe(2);
  });
});
