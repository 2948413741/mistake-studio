import { existsSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import {
  DEFAULT_ERROR_CAUSES,
  DEFAULT_SUBJECTS,
  MASTERY_LABELS,
  MASTERY_LEVELS,
  type Asset,
  type LearningStats,
  type MasteryLevel,
  type Mistake,
  type MistakeFilter,
  type PendingBatch,
  type PendingItem,
  type PracticeQuestion,
  type PracticeSet,
  type Report,
  type ReportType,
  type Settings,
  type StatsSnapshot,
  type WeakPointItem,
} from "./types.js";
import {
  atomicWriteFile,
  dedupeStrings,
  expandHomeDir,
  formatDateKey,
  makeId,
  nowIso,
} from "./utils.js";

function findWasmPath(): string {
  const beside = fileURLToPath(new URL("./sql-wasm.wasm", import.meta.url));
  if (existsSync(beside)) return beside;
  const distCandidate = path.resolve(process.cwd(), "dist/server/sql-wasm.wasm");
  if (existsSync(distCandidate)) return distCandidate;
  const nmCandidate = path.resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm");
  if (existsSync(nmCandidate)) return nmCandidate;
  throw new Error(`Could not locate sql-wasm.wasm (checked ${beside}, ${distCandidate}, ${nmCandidate})`);
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface CreateMistakeInput {
  id?: string;
  title: string;
  subject: string;
  tags?: string[];
  errorCauses?: string[];
  mastery?: MasteryLevel;
  questionMd: string;
  studentAnswerMd?: string;
  correctAnswerMd?: string;
  analysisMd?: string;
  keyTakeaway?: string;
  source?: string;
  assetIds?: string[];
}

export interface UpdateMistakeInput {
  id: string;
  title?: string;
  subject?: string;
  tags?: string[];
  errorCauses?: string[];
  mastery?: MasteryLevel;
  questionMd?: string;
  studentAnswerMd?: string;
  correctAnswerMd?: string;
  analysisMd?: string;
  keyTakeaway?: string;
  source?: string;
  assetIds?: string[];
}

export interface CreateReportInput {
  title: string;
  reportType: ReportType;
  subjectFilter?: string | null;
  dateRange?: string;
  summaryMd: string;
  weakPoints: WeakPointItem[];
  recommendationsMd: string;
  days?: number;
}

export interface CreatePracticeSetInput {
  title: string;
  targetTopic: string;
  subject: string;
  sourceMistakeIds?: string[];
  questions: Array<{
    type: PracticeQuestion["type"];
    promptMd: string;
    options?: PracticeQuestion["options"];
    correctAnswer?: string;
    acceptedAnswers?: string[];
    rubricMd?: string;
    explanationMd?: string;
    sourceMistakeId?: string;
    maxScore?: number;
  }>;
}

export class MistakeDatabase {
  public readonly dataDir: string;
  public readonly dbPath: string;
  public readonly assetsDir: string;
  public readonly stagingDir: string;
  private sqlDb: Database;

  private constructor(dataDir: string, sqlDb: Database) {
    this.dataDir = dataDir;
    this.dbPath = path.join(dataDir, "mistakes.db");
    this.assetsDir = path.join(dataDir, "assets");
    this.stagingDir = path.join(dataDir, "staging");
    mkdirSync(this.assetsDir, { recursive: true });
    mkdirSync(this.stagingDir, { recursive: true });
    this.sqlDb = sqlDb;
    this.initSchema();
  }

  public static async open(dataDir: string): Promise<MistakeDatabase> {
    mkdirSync(dataDir, { recursive: true });
    const wasmPath = findWasmPath();
    const SQL = await initSqlJs({
      locateFile: () => wasmPath,
    });
    const dbPath = path.join(dataDir, "mistakes.db");
    const sqlDb = existsSync(dbPath)
      ? new SQL.Database(readFileSync(dbPath))
      : new SQL.Database();
    return new MistakeDatabase(dataDir, sqlDb);
  }

  private initSchema(): void {
    this.sqlDb.exec(`
      CREATE TABLE IF NOT EXISTS mistakes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        subject TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        error_causes_json TEXT NOT NULL DEFAULT '[]',
        mastery TEXT NOT NULL DEFAULT 'unmastered',
        question_md TEXT NOT NULL,
        student_answer_md TEXT NOT NULL DEFAULT '',
        correct_answer_md TEXT NOT NULL DEFAULT '',
        analysis_md TEXT NOT NULL DEFAULT '',
        key_takeaway TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        asset_ids_json TEXT NOT NULL DEFAULT '[]',
        practice_count INTEGER NOT NULL DEFAULT 0,
        correct_streak INTEGER NOT NULL DEFAULT 0,
        last_practiced_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mistakes_subject ON mistakes(subject);
      CREATE INDEX IF NOT EXISTS idx_mistakes_mastery ON mistakes(mastery);
      CREATE INDEX IF NOT EXISTS idx_mistakes_created ON mistakes(created_at);

      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        width INTEGER NOT NULL DEFAULT 0,
        height INTEGER NOT NULL DEFAULT 0,
        storage_path TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pending_batches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source_file TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        items_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pending_status ON pending_batches(status);

      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        report_type TEXT NOT NULL,
        subject_filter TEXT,
        date_range TEXT NOT NULL DEFAULT '',
        summary_md TEXT NOT NULL,
        weak_points_json TEXT NOT NULL DEFAULT '[]',
        recommendations_md TEXT NOT NULL DEFAULT '',
        stats_snapshot_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS practice_sets (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        target_topic TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '通用',
        source_mistake_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'in_progress',
        questions_json TEXT NOT NULL DEFAULT '[]',
        total_score REAL NOT NULL DEFAULT 0,
        max_total_score REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS practice_attempts (
        id TEXT PRIMARY KEY,
        mistake_id TEXT,
        practice_set_id TEXT,
        question_id TEXT,
        is_correct INTEGER NOT NULL,
        score REAL NOT NULL DEFAULT 0,
        max_score REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_attempts_created ON practice_attempts(created_at);
      CREATE INDEX IF NOT EXISTS idx_attempts_mistake ON practice_attempts(mistake_id);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );
    `);

    if (!this.getSettingRow("config")) {
      const defaults: Settings = {
        markdownVaultDir: path.join(os.homedir(), "MistakeBook"),
        autoSyncMarkdown: true,
        subjects: [...DEFAULT_SUBJECTS],
        errorCausePresets: [...DEFAULT_ERROR_CAUSES],
        tutorModeDefault: "structured",
      };
      this.sqlDb.run("INSERT INTO settings (key, value_json) VALUES (?, ?)", [
        "config",
        JSON.stringify(defaults),
      ]);
      this.persist();
    }
  }

  public persist(): void {
    const exported = this.sqlDb.export();
    atomicWriteFile(this.dbPath, exported);
  }

  public close(): void {
    try {
      this.persist();
    } finally {
      this.sqlDb.close();
    }
  }

  private queryAll(sql: string, params: SqlValue[] = []): Record<string, SqlValue>[] {
    const stmt = this.sqlDb.prepare(sql);
    stmt.bind(params);
    const rows: Record<string, SqlValue>[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }

  private queryOne(sql: string, params: SqlValue[] = []): Record<string, SqlValue> | null {
    const rows = this.queryAll(sql, params);
    return rows[0] ?? null;
  }

  private getSettingRow(key: string): string | null {
    const row = this.queryOne("SELECT value_json FROM settings WHERE key = ?", [key]);
    return typeof row?.value_json === "string" ? row.value_json : null;
  }

  // -------------------- Settings --------------------

  public getSettings(): Settings {
    const raw = parseJson<Partial<Settings>>(this.getSettingRow("config"), {});
    return {
      markdownVaultDir: raw.markdownVaultDir
        ? expandHomeDir(raw.markdownVaultDir)
        : path.join(os.homedir(), "MistakeBook"),
      autoSyncMarkdown: raw.autoSyncMarkdown ?? true,
      subjects:
        Array.isArray(raw.subjects) && raw.subjects.length > 0
          ? dedupeStrings(raw.subjects)
          : [...DEFAULT_SUBJECTS],
      errorCausePresets:
        Array.isArray(raw.errorCausePresets) && raw.errorCausePresets.length > 0
          ? dedupeStrings(raw.errorCausePresets)
          : [...DEFAULT_ERROR_CAUSES],
      tutorModeDefault: raw.tutorModeDefault === "socratic" ? "socratic" : "structured",
    };
  }

  public updateSettings(patch: Partial<Settings>): Settings {
    const current = this.getSettings();
    const next: Settings = {
      markdownVaultDir:
        patch.markdownVaultDir !== undefined
          ? expandHomeDir(patch.markdownVaultDir)
          : current.markdownVaultDir,
      autoSyncMarkdown:
        patch.autoSyncMarkdown !== undefined ? patch.autoSyncMarkdown : current.autoSyncMarkdown,
      subjects:
        patch.subjects !== undefined && patch.subjects.length > 0
          ? dedupeStrings(patch.subjects)
          : current.subjects,
      errorCausePresets:
        patch.errorCausePresets !== undefined && patch.errorCausePresets.length > 0
          ? dedupeStrings(patch.errorCausePresets)
          : current.errorCausePresets,
      tutorModeDefault:
        patch.tutorModeDefault !== undefined ? patch.tutorModeDefault : current.tutorModeDefault,
    };
    this.sqlDb.run(
      "INSERT INTO settings (key, value_json) VALUES ('config', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
      [JSON.stringify(next)]
    );
    this.persist();
    return next;
  }

  // -------------------- Mistakes --------------------

  private rowToMistake(row: Record<string, SqlValue>): Mistake {
    const masteryRaw = String(row.mastery ?? "unmastered");
    const mastery: MasteryLevel = (MASTERY_LEVELS as readonly string[]).includes(masteryRaw)
      ? (masteryRaw as MasteryLevel)
      : "unmastered";
    return {
      id: String(row.id),
      title: String(row.title),
      subject: String(row.subject),
      tags: parseJson<string[]>(row.tags_json, []),
      errorCauses: parseJson<string[]>(row.error_causes_json, []),
      mastery,
      questionMd: String(row.question_md),
      studentAnswerMd: String(row.student_answer_md ?? ""),
      correctAnswerMd: String(row.correct_answer_md ?? ""),
      analysisMd: String(row.analysis_md ?? ""),
      keyTakeaway: String(row.key_takeaway ?? ""),
      source: String(row.source ?? ""),
      assetIds: parseJson<string[]>(row.asset_ids_json, []),
      practiceCount: Number(row.practice_count ?? 0),
      correctStreak: Number(row.correct_streak ?? 0),
      lastPracticedAt: row.last_practiced_at ? String(row.last_practiced_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public addMistake(input: CreateMistakeInput): Mistake {
    const id = input.id || makeId("mst");
    const ts = nowIso();
    const subject = input.subject.trim() || "通用";
    const tags = dedupeStrings(input.tags ?? []);
    const errorCauses = dedupeStrings(input.errorCauses ?? []);
    const assetIds = dedupeStrings(input.assetIds ?? []);
    const mastery: MasteryLevel = input.mastery ?? "unmastered";

    this.sqlDb.run(
      `INSERT INTO mistakes (
        id, title, subject, tags_json, error_causes_json, mastery,
        question_md, student_answer_md, correct_answer_md, analysis_md,
        key_takeaway, source, asset_ids_json, practice_count, correct_streak,
        last_practiced_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?, ?)`,
      [
        id,
        input.title.trim(),
        subject,
        JSON.stringify(tags),
        JSON.stringify(errorCauses),
        mastery,
        input.questionMd,
        input.studentAnswerMd ?? "",
        input.correctAnswerMd ?? "",
        input.analysisMd ?? "",
        input.keyTakeaway ?? "",
        input.source ?? "",
        JSON.stringify(assetIds),
        ts,
        ts,
      ]
    );

    // Ensure custom subject is remembered in settings if new
    const settings = this.getSettings();
    if (!settings.subjects.includes(subject)) {
      this.sqlDb.run(
        "UPDATE settings SET value_json = ? WHERE key = 'config'",
        [JSON.stringify({ ...settings, subjects: [...settings.subjects, subject] })]
      );
    }

    this.persist();
    return this.getMistakeById(id)!;
  }

  public getMistakeById(id: string): Mistake | null {
    const row = this.queryOne("SELECT * FROM mistakes WHERE id = ?", [id]);
    return row ? this.rowToMistake(row) : null;
  }

  public getMistakesByIds(ids: string[]): Mistake[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(", ");
    const rows = this.queryAll(
      `SELECT * FROM mistakes WHERE id IN (${placeholders}) ORDER BY updated_at DESC`,
      ids
    );
    return rows.map((r) => this.rowToMistake(r));
  }

  public updateMistake(input: UpdateMistakeInput): Mistake | null {
    const existing = this.getMistakeById(input.id);
    if (!existing) return null;
    const ts = nowIso();
    const next: Mistake = {
      ...existing,
      title: input.title !== undefined ? input.title.trim() : existing.title,
      subject: input.subject !== undefined ? input.subject.trim() || "通用" : existing.subject,
      tags: input.tags !== undefined ? dedupeStrings(input.tags) : existing.tags,
      errorCauses:
        input.errorCauses !== undefined
          ? dedupeStrings(input.errorCauses)
          : existing.errorCauses,
      mastery: input.mastery ?? existing.mastery,
      questionMd: input.questionMd ?? existing.questionMd,
      studentAnswerMd: input.studentAnswerMd ?? existing.studentAnswerMd,
      correctAnswerMd: input.correctAnswerMd ?? existing.correctAnswerMd,
      analysisMd: input.analysisMd ?? existing.analysisMd,
      keyTakeaway: input.keyTakeaway ?? existing.keyTakeaway,
      source: input.source ?? existing.source,
      assetIds: input.assetIds !== undefined ? dedupeStrings(input.assetIds) : existing.assetIds,
      updatedAt: ts,
    };

    this.sqlDb.run(
      `UPDATE mistakes SET
        title = ?, subject = ?, tags_json = ?, error_causes_json = ?, mastery = ?,
        question_md = ?, student_answer_md = ?, correct_answer_md = ?, analysis_md = ?,
        key_takeaway = ?, source = ?, asset_ids_json = ?, updated_at = ?
      WHERE id = ?`,
      [
        next.title,
        next.subject,
        JSON.stringify(next.tags),
        JSON.stringify(next.errorCauses),
        next.mastery,
        next.questionMd,
        next.studentAnswerMd,
        next.correctAnswerMd,
        next.analysisMd,
        next.keyTakeaway,
        next.source,
        JSON.stringify(next.assetIds),
        next.updatedAt,
        next.id,
      ]
    );
    this.persist();
    return this.getMistakeById(next.id);
  }

  public recordMistakePracticeStats(
    mistakeId: string,
    patch: {
      mastery: MasteryLevel;
      practiceCount: number;
      correctStreak: number;
      errorCauses: string[];
    }
  ): Mistake | null {
    const existing = this.getMistakeById(mistakeId);
    if (!existing) return null;
    const ts = nowIso();
    this.sqlDb.run(
      `UPDATE mistakes SET
        mastery = ?, practice_count = ?, correct_streak = ?,
        error_causes_json = ?, last_practiced_at = ?, updated_at = ?
      WHERE id = ?`,
      [
        patch.mastery,
        patch.practiceCount,
        patch.correctStreak,
        JSON.stringify(dedupeStrings(patch.errorCauses)),
        ts,
        ts,
        mistakeId,
      ]
    );
    this.persist();
    return this.getMistakeById(mistakeId);
  }

  public deleteMistake(id: string): boolean {
    const existing = this.getMistakeById(id);
    if (!existing) return false;
    this.sqlDb.run("DELETE FROM mistakes WHERE id = ?", [id]);
    this.persist();
    return true;
  }

  public listMistakes(filter: MistakeFilter = {}): Mistake[] {
    let all = this.queryAll("SELECT * FROM mistakes ORDER BY updated_at DESC").map((r) =>
      this.rowToMistake(r)
    );

    if (filter.ids && filter.ids.length > 0) {
      const idSet = new Set(filter.ids);
      all = all.filter((m) => idSet.has(m.id));
    }
    if (filter.subject && filter.subject !== "全部") {
      all = all.filter((m) => m.subject === filter.subject);
    }
    if (filter.mastery) {
      all = all.filter((m) => m.mastery === filter.mastery);
    }
    if (filter.tag) {
      const needle = filter.tag.trim().toLowerCase();
      all = all.filter((m) => m.tags.some((t) => t.toLowerCase() === needle));
    }
    if (filter.errorCause) {
      const needle = filter.errorCause.trim().toLowerCase();
      all = all.filter((m) => m.errorCauses.some((c) => c.toLowerCase() === needle));
    }
    if (filter.query && filter.query.trim()) {
      const q = filter.query.trim().toLowerCase();
      all = all.filter((m) => {
        const hay = [
          m.title,
          m.subject,
          m.questionMd,
          m.analysisMd,
          m.keyTakeaway,
          m.source,
          ...m.tags,
          ...m.errorCauses,
        ]
          .join("\n")
          .toLowerCase();
        return hay.includes(q);
      });
    }
    if (filter.limit && filter.limit > 0) {
      all = all.slice(0, filter.limit);
    }
    return all;
  }

  // -------------------- Assets --------------------

  public addAsset(asset: Omit<Asset, "createdAt"> & { createdAt?: string }): Asset {
    const createdAt = asset.createdAt ?? nowIso();
    this.sqlDb.run(
      `INSERT INTO assets (id, filename, mime_type, width, height, storage_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        asset.id,
        asset.filename,
        asset.mimeType,
        asset.width,
        asset.height,
        asset.storagePath,
        createdAt,
      ]
    );
    this.persist();
    return { ...asset, createdAt };
  }

  public getAssetById(id: string): Asset | null {
    const row = this.queryOne("SELECT * FROM assets WHERE id = ?", [id]);
    if (!row) return null;
    return {
      id: String(row.id),
      filename: String(row.filename),
      mimeType: String(row.mime_type),
      width: Number(row.width ?? 0),
      height: Number(row.height ?? 0),
      storagePath: String(row.storage_path),
      createdAt: String(row.created_at),
    };
  }

  public listAssets(): Asset[] {
    return this.queryAll("SELECT * FROM assets ORDER BY created_at DESC").map((row) => ({
      id: String(row.id),
      filename: String(row.filename),
      mimeType: String(row.mime_type),
      width: Number(row.width ?? 0),
      height: Number(row.height ?? 0),
      storagePath: String(row.storage_path),
      createdAt: String(row.created_at),
    }));
  }

  // -------------------- Pending Batches --------------------

  private rowToBatch(row: Record<string, SqlValue>): PendingBatch {
    return {
      id: String(row.id),
      title: String(row.title),
      sourceFile: String(row.source_file ?? ""),
      status: String(row.status) as PendingBatch["status"],
      items: parseJson<PendingItem[]>(row.items_json, []),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public createPendingBatch(input: {
    title: string;
    sourceFile?: string;
    items: Array<Omit<PendingItem, "id" | "selected" | "mastery"> & { id?: string; selected?: boolean; mastery?: MasteryLevel }>;
  }): PendingBatch {
    const id = makeId("bat");
    const ts = nowIso();
    const items: PendingItem[] = input.items.map((item) => ({
      id: item.id || makeId("pit"),
      title: item.title.trim(),
      subject: item.subject.trim() || "通用",
      tags: dedupeStrings(item.tags ?? []),
      errorCauses: dedupeStrings(item.errorCauses ?? []),
      mastery: item.mastery ?? "unmastered",
      questionMd: item.questionMd,
      studentAnswerMd: item.studentAnswerMd ?? "",
      correctAnswerMd: item.correctAnswerMd ?? "",
      analysisMd: item.analysisMd ?? "",
      keyTakeaway: item.keyTakeaway ?? "",
      source: item.source ?? input.sourceFile ?? "",
      assetIds: dedupeStrings(item.assetIds ?? []),
      selected: item.selected ?? true,
    }));

    this.sqlDb.run(
      `INSERT INTO pending_batches (id, title, source_file, status, items_json, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
      [id, input.title.trim(), input.sourceFile ?? "", JSON.stringify(items), ts, ts]
    );
    this.persist();
    return this.getPendingBatchById(id)!;
  }

  public getPendingBatchById(id: string): PendingBatch | null {
    const row = this.queryOne("SELECT * FROM pending_batches WHERE id = ?", [id]);
    return row ? this.rowToBatch(row) : null;
  }

  public listPendingBatches(status?: PendingBatch["status"]): PendingBatch[] {
    if (status) {
      return this.queryAll(
        "SELECT * FROM pending_batches WHERE status = ? ORDER BY created_at DESC",
        [status]
      ).map((r) => this.rowToBatch(r));
    }
    return this.queryAll("SELECT * FROM pending_batches ORDER BY created_at DESC").map((r) =>
      this.rowToBatch(r)
    );
  }

  public updatePendingBatchItems(batchId: string, items: PendingItem[], title?: string): PendingBatch | null {
    const existing = this.getPendingBatchById(batchId);
    if (!existing) return null;
    const ts = nowIso();
    this.sqlDb.run(
      "UPDATE pending_batches SET title = ?, items_json = ?, updated_at = ? WHERE id = ?",
      [title ? title.trim() : existing.title, JSON.stringify(items), ts, batchId]
    );
    this.persist();
    return this.getPendingBatchById(batchId);
  }

  public setPendingBatchStatus(batchId: string, status: PendingBatch["status"]): PendingBatch | null {
    const existing = this.getPendingBatchById(batchId);
    if (!existing) return null;
    const ts = nowIso();
    this.sqlDb.run("UPDATE pending_batches SET status = ?, updated_at = ? WHERE id = ?", [
      status,
      ts,
      batchId,
    ]);
    this.persist();
    return this.getPendingBatchById(batchId);
  }

  // -------------------- Practice Sets & Attempts --------------------

  private rowToPracticeSet(row: Record<string, SqlValue>): PracticeSet {
    return {
      id: String(row.id),
      title: String(row.title),
      targetTopic: String(row.target_topic ?? ""),
      subject: String(row.subject ?? "通用"),
      sourceMistakeIds: parseJson<string[]>(row.source_mistake_ids_json, []),
      status: String(row.status) as PracticeSet["status"],
      questions: parseJson<PracticeQuestion[]>(row.questions_json, []),
      totalScore: Number(row.total_score ?? 0),
      maxTotalScore: Number(row.max_total_score ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public createPracticeSet(input: CreatePracticeSetInput): PracticeSet {
    const id = makeId("prc");
    const ts = nowIso();
    const questions: PracticeQuestion[] = input.questions.map((q, idx) => ({
      id: makeId("q"),
      index: idx + 1,
      type: q.type,
      promptMd: q.promptMd,
      options: q.options,
      correctAnswer: q.correctAnswer,
      acceptedAnswers: q.acceptedAnswers,
      rubricMd: q.rubricMd ?? "",
      explanationMd: q.explanationMd ?? "",
      sourceMistakeId: q.sourceMistakeId,
      userAnswer: "",
      isCorrect: null,
      score: null,
      maxScore: q.maxScore ?? (q.type === "subjective" || q.type === "code" ? 10 : 5),
      aiFeedbackMd: "",
      gradedBy: null,
    }));
    const maxTotalScore = questions.reduce((sum, q) => sum + q.maxScore, 0);

    this.sqlDb.run(
      `INSERT INTO practice_sets (
        id, title, target_topic, subject, source_mistake_ids_json,
        status, questions_json, total_score, max_total_score, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'in_progress', ?, 0, ?, ?, ?)`,
      [
        id,
        input.title.trim(),
        input.targetTopic.trim(),
        input.subject.trim() || "通用",
        JSON.stringify(dedupeStrings(input.sourceMistakeIds ?? [])),
        JSON.stringify(questions),
        maxTotalScore,
        ts,
        ts,
      ]
    );
    this.persist();
    return this.getPracticeSetById(id)!;
  }

  public getPracticeSetById(id: string): PracticeSet | null {
    const row = this.queryOne("SELECT * FROM practice_sets WHERE id = ?", [id]);
    return row ? this.rowToPracticeSet(row) : null;
  }

  public listPracticeSets(): PracticeSet[] {
    return this.queryAll("SELECT * FROM practice_sets ORDER BY updated_at DESC").map((r) =>
      this.rowToPracticeSet(r)
    );
  }

  public updatePracticeSet(
    id: string,
    questions: PracticeQuestion[],
    status: PracticeSet["status"]
  ): PracticeSet | null {
    const existing = this.getPracticeSetById(id);
    if (!existing) return null;
    const totalScore = questions.reduce((sum, q) => sum + (q.score ?? 0), 0);
    const maxTotalScore = questions.reduce((sum, q) => sum + q.maxScore, 0);
    const ts = nowIso();
    this.sqlDb.run(
      `UPDATE practice_sets SET questions_json = ?, status = ?, total_score = ?, max_total_score = ?, updated_at = ? WHERE id = ?`,
      [JSON.stringify(questions), status, totalScore, maxTotalScore, ts, id]
    );
    this.persist();
    return this.getPracticeSetById(id);
  }

  public recordAttempt(input: {
    mistakeId?: string | null;
    practiceSetId?: string | null;
    questionId?: string | null;
    isCorrect: boolean;
    score: number;
    maxScore: number;
  }): void {
    this.sqlDb.run(
      `INSERT INTO practice_attempts (id, mistake_id, practice_set_id, question_id, is_correct, score, max_score, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        makeId("att"),
        input.mistakeId ?? null,
        input.practiceSetId ?? null,
        input.questionId ?? null,
        input.isCorrect ? 1 : 0,
        input.score,
        input.maxScore,
        nowIso(),
      ]
    );
    this.persist();
  }

  // -------------------- Reports --------------------

  private rowToReport(row: Record<string, SqlValue>): Report {
    return {
      id: String(row.id),
      title: String(row.title),
      reportType: String(row.report_type) as ReportType,
      subjectFilter: row.subject_filter ? String(row.subject_filter) : null,
      dateRange: String(row.date_range ?? ""),
      summaryMd: String(row.summary_md),
      weakPoints: parseJson<WeakPointItem[]>(row.weak_points_json, []),
      recommendationsMd: String(row.recommendations_md ?? ""),
      statsSnapshot: parseJson<StatsSnapshot>(row.stats_snapshot_json, {
        totalMistakes: 0,
        unmasteredCount: 0,
        learningCount: 0,
        consolidatingCount: 0,
        masteredCount: 0,
        masteryRate: 0,
        totalPractices: 0,
      }),
      createdAt: String(row.created_at),
    };
  }

  public saveReport(input: CreateReportInput): Report {
    const id = makeId("rpt");
    const ts = nowIso();
    const stats = this.getLearningStats(input.days ?? 30, input.subjectFilter ?? undefined);
    this.sqlDb.run(
      `INSERT INTO reports (
        id, title, report_type, subject_filter, date_range, summary_md,
        weak_points_json, recommendations_md, stats_snapshot_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.title.trim(),
        input.reportType,
        input.subjectFilter ?? null,
        input.dateRange ?? `近 ${input.days ?? 30} 天`,
        input.summaryMd,
        JSON.stringify(input.weakPoints),
        input.recommendationsMd,
        JSON.stringify(stats.kpi),
        ts,
      ]
    );
    this.persist();
    return this.getReportById(id)!;
  }

  public getReportById(id: string): Report | null {
    const row = this.queryOne("SELECT * FROM reports WHERE id = ?", [id]);
    return row ? this.rowToReport(row) : null;
  }

  public listReports(): Report[] {
    return this.queryAll("SELECT * FROM reports ORDER BY created_at DESC").map((r) =>
      this.rowToReport(r)
    );
  }

  // -------------------- Analytics --------------------

  public getLearningStats(days = 30, subjectFilter?: string): LearningStats {
    const safeDays = Math.max(1, Math.min(365, Math.round(days)));
    const allMistakes = this.listMistakes(
      subjectFilter && subjectFilter !== "全部" ? { subject: subjectFilter } : {}
    );
    const mistakeIdSet = new Set(allMistakes.map((m) => m.id));

    const masteryCounts: Record<MasteryLevel, number> = {
      unmastered: 0,
      learning: 0,
      consolidating: 0,
      mastered: 0,
    };
    const causeCounts = new Map<string, number>();
    const subjectMap = new Map<string, { count: number; masteredCount: number }>();
    const weakMap = new Map<
      string,
      {
        topic: string;
        subject: string;
        mistakeCount: number;
        unmasteredCount: number;
        learningCount: number;
        score: number;
        mistakeIds: string[];
      }
    >();

    for (const m of allMistakes) {
      masteryCounts[m.mastery] += 1;

      for (const cause of m.errorCauses) {
        causeCounts.set(cause, (causeCounts.get(cause) ?? 0) + 1);
      }

      const subEntry = subjectMap.get(m.subject) ?? { count: 0, masteredCount: 0 };
      subEntry.count += 1;
      if (m.mastery === "mastered") subEntry.masteredCount += 1;
      subjectMap.set(m.subject, subEntry);

      const weight =
        m.mastery === "unmastered"
          ? 3
          : m.mastery === "learning"
            ? 2
            : m.mastery === "consolidating"
              ? 1
              : 0.25;
      const topics = m.tags.length > 0 ? m.tags : [m.subject];
      for (const topic of topics) {
        const key = `${m.subject}::${topic}`;
        const cur = weakMap.get(key) ?? {
          topic,
          subject: m.subject,
          mistakeCount: 0,
          unmasteredCount: 0,
          learningCount: 0,
          score: 0,
          mistakeIds: [],
        };
        cur.mistakeCount += 1;
        if (m.mastery === "unmastered") cur.unmasteredCount += 1;
        if (m.mastery === "learning") cur.learningCount += 1;
        cur.score += weight;
        cur.mistakeIds.push(m.id);
        weakMap.set(key, cur);
      }
    }

    const totalMistakes = allMistakes.length;
    const totalPractices = allMistakes.reduce((sum, m) => sum + m.practiceCount, 0);
    const masteryRate =
      totalMistakes > 0 ? Math.round((masteryCounts.mastered / totalMistakes) * 100) : 0;

    // Daily trend series for last safeDays days
    const trendMap = new Map<string, { added: number; practiced: number; correct: number }>();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    for (let i = safeDays - 1; i >= 0; i -= 1) {
      const d = new Date(today.getTime() - i * 86400_000);
      trendMap.set(d.toISOString().slice(0, 10), { added: 0, practiced: 0, correct: 0 });
    }

    for (const m of allMistakes) {
      const dk = formatDateKey(m.createdAt);
      const bucket = trendMap.get(dk);
      if (bucket) bucket.added += 1;
    }

    const attempts = this.queryAll("SELECT mistake_id, is_correct, created_at FROM practice_attempts");
    for (const a of attempts) {
      if (subjectFilter && subjectFilter !== "全部") {
        const mid = a.mistake_id ? String(a.mistake_id) : "";
        if (!mid || !mistakeIdSet.has(mid)) continue;
      }
      const dk = formatDateKey(String(a.created_at));
      const bucket = trendMap.get(dk);
      if (bucket) {
        bucket.practiced += 1;
        if (Number(a.is_correct) === 1) bucket.correct += 1;
      }
    }

    return {
      days: safeDays,
      subjectFilter: subjectFilter && subjectFilter !== "全部" ? subjectFilter : null,
      kpi: {
        totalMistakes,
        unmasteredCount: masteryCounts.unmastered,
        learningCount: masteryCounts.learning,
        consolidatingCount: masteryCounts.consolidating,
        masteredCount: masteryCounts.mastered,
        masteryRate,
        totalPractices,
      },
      masteryDistribution: MASTERY_LEVELS.map((level) => ({
        level,
        label: MASTERY_LABELS[level],
        count: masteryCounts[level],
      })),
      errorCauseBreakdown: Array.from(causeCounts.entries())
        .map(([cause, count]) => ({ cause, count }))
        .sort((a, b) => b.count - a.count),
      subjectBreakdown: Array.from(subjectMap.entries())
        .map(([subject, data]) => ({ subject, ...data }))
        .sort((a, b) => b.count - a.count),
      weakPoints: Array.from(weakMap.values())
        .map((w) => ({ ...w, score: Number(w.score.toFixed(2)) }))
        .sort((a, b) => b.score - a.score || b.mistakeCount - a.mistakeCount)
        .slice(0, 12),
      trends: Array.from(trendMap.entries()).map(([date, data]) => ({ date, ...data })),
    };
  }
}
