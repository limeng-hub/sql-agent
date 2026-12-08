import crypto from 'node:crypto';
import { getDb, withTransaction } from '../db.ts';
import { getModelWithSecret, getSystemSettings, type ModelConfigInternal } from './../modules/config.ts';
import type { DbDialect } from '../modules/sqlSplitter.ts';
import { analyzeSqlWithLlm, type LlmRawFinding } from './llmClient.ts';
import { BUILTIN_RULE_MAP, type FindingSeverity } from './rulesCatalog.ts';
import { runStaticRules, type RuleFinding } from './sqlParser.ts';
import { generateAndSaveReport } from './reportGenerator.ts';

export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface AnalysisTaskItemDTO {
  id: string;
  taskId: string;
  scriptId: string;
  sourceType: string;
  sourceLabel: string;
  fileName: string;
  notebookId: string | null;
  notebookName: string | null;
  paragraphId: string | null;
  statementIndex: number;
  dbType: DbDialect;
  contentSnapshot: string;
  charCount: number;
  status: 'pending' | 'running' | 'completed';
  parseError: string | null;
  llmStatus: 'pending' | 'success' | 'failed' | 'skipped';
  llmError: string | null;
  truncated: boolean;
  findings: RuleFinding[];
  startedAt: string | null;
  completedAt: string | null;
}

export interface AnalysisTaskDTO {
  id: string;
  name: string;
  modelConfigId: string;
  modelNameSnapshot: string;
  modelDisplaySnapshot: string;
  status: TaskStatus;
  totalScripts: number;
  completedScripts: number;
  concurrencySnapshot: number;
  maxCharsSnapshot: number;
  errorMessage: string | null;
  hasReport: boolean;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  items?: AnalysisTaskItemDTO[];
}

interface TaskRow {
  id: string;
  name: string;
  model_config_id: string;
  model_name_snapshot: string;
  model_display_snapshot: string;
  status: TaskStatus;
  total_scripts: number;
  completed_scripts: number;
  concurrency_snapshot: number;
  max_chars_snapshot: number;
  error_message: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  has_report?: number;
}

interface TaskItemRow {
  id: string;
  task_id: string;
  script_id: string;
  source_type: string;
  source_label: string;
  file_name: string;
  notebook_id: string | null;
  notebook_name: string | null;
  paragraph_id: string | null;
  statement_index: number;
  db_type: DbDialect;
  content_snapshot: string;
  char_count: number;
  status: 'pending' | 'running' | 'completed';
  parse_error: string | null;
  llm_status: 'pending' | 'success' | 'failed' | 'skipped';
  llm_error: string | null;
  truncated: number;
  findings_json: string;
  started_at: string | null;
  completed_at: string | null;
}

interface ScriptRowForTask {
  id: string;
  source_type: string;
  source_label: string;
  file_name: string;
  notebook_id: string | null;
  notebook_name: string | null;
  paragraph_id: string | null;
  statement_index: number;
  db_type: DbDialect;
  content: string;
}

const SEVERITY_RANK: Record<FindingSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

function higherSeverity(a: FindingSeverity, b: FindingSeverity): FindingSeverity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

export function mergeRuleAndLlmFindings(
  ruleFindings: RuleFinding[],
  llmFindings: LlmRawFinding[],
  statementIndex: number
): RuleFinding[] {
  const merged: RuleFinding[] = ruleFindings.map((f) => ({ ...f }));
  const byRuleCode = new Map<string, RuleFinding>();
  for (const rf of merged) {
    if (rf.ruleCode) {
      byRuleCode.set(rf.ruleCode, rf);
    }
  }

  for (const lf of llmFindings) {
    if (lf.ruleCode && byRuleCode.has(lf.ruleCode)) {
      const existing = byRuleCode.get(lf.ruleCode)!;
      existing.source = 'rule+llm';
      existing.severity = higherSeverity(existing.severity, lf.severity);
      if (lf.description && lf.description.length > existing.description.length) {
        existing.description = lf.description;
      }
      if (lf.suggestion && lf.suggestion.length > existing.suggestion.length) {
        existing.suggestion = lf.suggestion;
      }
      if (!existing.snippet && lf.snippet) {
        existing.snippet = lf.snippet;
      }
      continue;
    }

    const ruleDef = lf.ruleCode ? BUILTIN_RULE_MAP.get(lf.ruleCode) : undefined;
    const item: RuleFinding = {
      id: `LLM-${statementIndex}-${Math.random().toString(36).slice(2, 7)}`,
      ruleCode: lf.ruleCode,
      title: lf.title || ruleDef?.title || 'SQL 深度分析建议',
      severity: lf.severity,
      source: 'llm',
      statementIndex,
      snippet: lf.snippet,
      description: lf.description,
      suggestion: lf.suggestion,
    };
    merged.push(item);
    if (lf.ruleCode && !byRuleCode.has(lf.ruleCode)) {
      byRuleCode.set(lf.ruleCode, item);
    }
  }

  return merged;
}

function toTaskDto(row: TaskRow): AnalysisTaskDTO {
  return {
    id: row.id,
    name: row.name,
    modelConfigId: row.model_config_id,
    modelNameSnapshot: row.model_name_snapshot,
    modelDisplaySnapshot: row.model_display_snapshot,
    status: row.status,
    totalScripts: row.total_scripts,
    completedScripts: row.completed_scripts,
    concurrencySnapshot: row.concurrency_snapshot,
    maxCharsSnapshot: row.max_chars_snapshot,
    errorMessage: row.error_message,
    hasReport: Boolean(row.has_report && row.has_report > 0),
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function toItemDto(row: TaskItemRow): AnalysisTaskItemDTO {
  let findings: RuleFinding[] = [];
  try {
    findings = JSON.parse(row.findings_json) as RuleFinding[];
  } catch {
    findings = [];
  }
  return {
    id: row.id,
    taskId: row.task_id,
    scriptId: row.script_id,
    sourceType: row.source_type,
    sourceLabel: row.source_label,
    fileName: row.file_name,
    notebookId: row.notebook_id ?? null,
    notebookName: row.notebook_name ?? null,
    paragraphId: row.paragraph_id ?? null,
    statementIndex: row.statement_index,
    dbType: row.db_type,
    contentSnapshot: row.content_snapshot,
    charCount: row.char_count,
    status: row.status,
    parseError: row.parse_error,
    llmStatus: row.llm_status,
    llmError: row.llm_error,
    truncated: row.truncated === 1,
    findings,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

export function listTasks(): AnalysisTaskDTO[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM analysis_reports r WHERE r.task_id = t.id) as has_report
       FROM analysis_tasks t
       ORDER BY t.created_at DESC`
    )
    .all() as unknown as TaskRow[];
  return rows.map(toTaskDto);
}

export function getTaskById(id: string): AnalysisTaskDTO | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM analysis_reports r WHERE r.task_id = t.id) as has_report
       FROM analysis_tasks t
       WHERE t.id = ?`
    )
    .get(id) as unknown as TaskRow | undefined;
  if (!row) return null;

  const itemRows = db
    .prepare(
      `SELECT * FROM analysis_task_items WHERE task_id = ? ORDER BY file_name ASC, COALESCE(paragraph_id, '') ASC, statement_index ASC`
    )
    .all(id) as unknown as TaskItemRow[];

  return {
    ...toTaskDto(row),
    items: itemRows.map(toItemDto),
  };
}

export function createAnalysisTask(input: {
  name?: string;
  scriptIds: string[];
  modelConfigId: string;
}): AnalysisTaskDTO {
  if (!Array.isArray(input.scriptIds) || input.scriptIds.length === 0) {
    throw new Error('请至少选择一条 SQL 脚本条目');
  }
  if (!input.modelConfigId?.trim()) {
    throw new Error('请选择用于分析的模型配置');
  }

  const model = getModelWithSecret(input.modelConfigId.trim());
  if (!model) {
    throw new Error('所选模型配置不存在');
  }

  const settings = getSystemSettings();
  const db = getDb();

  // Deduplicate scriptIds while preserving order
  const uniqueIds = Array.from(new Set(input.scriptIds));
  const placeholders = uniqueIds.map(() => '?').join(', ');
  const scripts = db
    .prepare(
      `SELECT id, source_type, source_label, file_name, notebook_id, notebook_name, paragraph_id, statement_index, db_type, content
       FROM sql_scripts WHERE id IN (${placeholders})`
    )
    .all(...uniqueIds) as unknown as ScriptRowForTask[];

  if (scripts.length === 0) {
    throw new Error('所选脚本条目不存在或已被删除');
  }

  const taskId = crypto.randomUUID();
  const now = new Date().toISOString();
  const taskName =
    (input.name ?? '').trim() ||
    `SQL 批量分析 (${scripts.length} 条 · ${now.slice(0, 16).replace('T', ' ')})`;

  withTransaction((txDb) => {
    txDb
      .prepare(
        `INSERT INTO analysis_tasks
         (id, name, model_config_id, model_name_snapshot, model_display_snapshot, status, total_scripts, completed_scripts, concurrency_snapshot, max_chars_snapshot, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, 0, ?, ?, ?)`
      )
      .run(
        taskId,
        taskName,
        model.id,
        model.modelName,
        model.name,
        scripts.length,
        settings.analysisConcurrency,
        settings.maxScriptChars,
        now
      );

    const insertItem = txDb.prepare(
      `INSERT INTO analysis_task_items
       (id, task_id, script_id, source_type, source_label, file_name, notebook_id, notebook_name, paragraph_id, statement_index, db_type, content_snapshot, char_count, status, llm_status, truncated, findings_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', 0, '[]')`
    );

    for (const s of scripts) {
      insertItem.run(
        crypto.randomUUID(),
        taskId,
        s.id,
        s.source_type,
        s.source_label,
        s.file_name,
        s.notebook_id ?? null,
        s.notebook_name ?? null,
        s.paragraph_id ?? null,
        s.statement_index,
        s.db_type,
        s.content,
        s.content.length
      );
    }
  });

  // Schedule execution asynchronously (per-task concurrency pool)
  queueMicrotask(() => {
    void executeTask(taskId, model);
  });

  return getTaskById(taskId)!;
}

async function processSingleItem(
  item: AnalysisTaskItemDTO,
  task: AnalysisTaskDTO,
  model: ModelConfigInternal
): Promise<void> {
  const db = getDb();
  const itemStart = new Date().toISOString();
  db.prepare(
    `UPDATE analysis_task_items SET status = 'running', started_at = ? WHERE id = ?`
  ).run(itemStart, item.id);

  // 1. Static rule analysis on FULL script content (never truncated)
  const staticRes = runStaticRules(item.contentSnapshot, item.dbType, item.statementIndex);

  // 2. Truncate before sending to LLM if exceeding maxCharsSnapshot
  let contentForLlm = item.contentSnapshot;
  let truncated = false;
  if (contentForLlm.length > task.maxCharsSnapshot) {
    contentForLlm = contentForLlm.slice(0, task.maxCharsSnapshot);
    truncated = true;
  }

  // 3. LLM deep analysis (failures never abort the task)
  let llmFindings: LlmRawFinding[] = [];
  let llmStatus: 'success' | 'failed' = 'success';
  let llmError: string | null = null;

  try {
    llmFindings = await analyzeSqlWithLlm({
      model,
      dialect: item.dbType,
      fileName: item.fileName,
      statementIndex: item.statementIndex,
      sql: contentForLlm,
      truncated,
      parseError: staticRes.parseError,
    });
  } catch (err) {
    llmStatus = 'failed';
    llmError = err instanceof Error ? err.message : String(err);
  }

  // 4. Merge rule + LLM findings (deduplicating matching ruleCodes)
  const mergedFindings = mergeRuleAndLlmFindings(
    staticRes.findings,
    llmFindings,
    item.statementIndex
  );

  const itemEnd = new Date().toISOString();
  withTransaction((txDb) => {
    txDb
      .prepare(
        `UPDATE analysis_task_items
         SET status = 'completed',
             parse_error = ?,
             llm_status = ?,
             llm_error = ?,
             truncated = ?,
             findings_json = ?,
             completed_at = ?
         WHERE id = ?`
      )
      .run(
        staticRes.parseError,
        llmStatus,
        llmError,
        truncated ? 1 : 0,
        JSON.stringify(mergedFindings),
        itemEnd,
        item.id
      );

    txDb
      .prepare(
        `UPDATE analysis_tasks
         SET completed_scripts = completed_scripts + 1
         WHERE id = ?`
      )
      .run(task.id);
  });
}

async function executeTask(taskId: string, model: ModelConfigInternal): Promise<void> {
  const db = getDb();
  const startedAt = new Date().toISOString();

  try {
    db.prepare(
      `UPDATE analysis_tasks SET status = 'running', started_at = ? WHERE id = ?`
    ).run(startedAt, taskId);

    const task = getTaskById(taskId);
    if (!task || !task.items) {
      throw new Error('任务不存在或无待分析条目');
    }

    const concurrency = Math.max(1, task.concurrencySnapshot);
    const queue = [...task.items];
    let index = 0;

    const worker = async () => {
      while (true) {
        const currentIdx = index++;
        if (currentIdx >= queue.length) break;
        const item = queue[currentIdx];
        await processSingleItem(item, task, model);
      }
    };

    const workerCount = Math.min(concurrency, queue.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const completedAt = new Date().toISOString();
    const loadedTask = getTaskById(taskId);
    if (!loadedTask) {
      throw new Error('任务状态异常，无法生成报告');
    }

    const finalTask: AnalysisTaskDTO = {
      ...loadedTask,
      status: 'completed',
      completedAt,
    };

    // Generate and persist self-contained HTML report before finalizing completion
    generateAndSaveReport(finalTask);

    withTransaction((txDb) => {
      txDb
        .prepare(
          `UPDATE analysis_tasks SET status = 'completed', completed_at = ? WHERE id = ?`
        )
        .run(completedAt, taskId);

      // Mark all scripts in this completed task as analyzed (partial script parse/LLM errors do not block this)
      txDb
        .prepare(
          `UPDATE sql_scripts
           SET analysis_status = 'analyzed'
           WHERE id IN (
             SELECT script_id FROM analysis_task_items WHERE task_id = ?
           )`
        )
        .run(taskId);
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare(
      `UPDATE analysis_tasks SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?`
    ).run(msg, new Date().toISOString(), taskId);
  }
}

export function deleteTask(id: string): void {
  const db = getDb();
  const res = db.prepare('DELETE FROM analysis_tasks WHERE id = ?').run(id);
  if (res.changes === 0) {
    throw new Error('分析任务不存在');
  }
}
