export type DbDialect = 'MySQL' | 'PostgreSQL';
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface ModelParams {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
}

export interface ModelConfig {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyMasked: string;
  modelName: string;
  params: ModelParams;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SystemSettings {
  analysisConcurrency: number;
  maxScriptChars: number;
}

export interface BuiltinRule {
  code: string;
  category: 'performance' | 'security';
  title: string;
  severity: FindingSeverity;
  triggerCondition: string;
  defaultSuggestion: string;
}

export interface MinioSource {
  id: string;
  name: string;
  endpoint: string;
  accessKeyMasked: string;
  secretKeyMasked: string;
  bucket: string;
  prefix: string;
  dbType: DbDialect;
  useSSL: boolean;
  lastPulledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SqlScript {
  id: string;
  sourceType: 'minio' | 'import';
  sourceId: string | null;
  sourceLabel: string;
  fileName: string;
  notebookId: string | null;
  notebookName: string | null;
  paragraphId: string | null;
  statementIndex: number;
  content: string;
  dbType: DbDialect;
  analysisStatus: 'unanalyzed' | 'analyzed';
  createdAt: string;
}

export interface Finding {
  id: string;
  ruleCode: string;
  title: string;
  severity: FindingSeverity;
  source: 'rule' | 'llm' | 'rule+llm';
  statementIndex: number;
  snippet: string;
  description: string;
  suggestion: string;
}

export interface AnalysisTaskItem {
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
  findings: Finding[];
  startedAt: string | null;
  completedAt: string | null;
}

export interface AnalysisTask {
  id: string;
  name: string;
  modelConfigId: string;
  modelNameSnapshot: string;
  modelDisplaySnapshot: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  totalScripts: number;
  completedScripts: number;
  concurrencySnapshot: number;
  maxCharsSnapshot: number;
  errorMessage: string | null;
  hasReport: boolean;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  items?: AnalysisTaskItem[];
}

export interface ReportSummary {
  totalScripts: number;
  totalFindings: number;
  bySeverity: Record<FindingSeverity, number>;
  byRuleCode: Record<string, number>;
  byDialect: Record<DbDialect, number>;
  truncatedCount: number;
  llmFailedCount: number;
  parseFailedCount: number;
}

export interface AnalysisReport {
  id: string;
  taskId: string;
  taskName: string;
  modelDisplaySnapshot: string;
  modelNameSnapshot: string;
  taskCreatedAt: string;
  taskCompletedAt: string | null;
  summary: ReportSummary;
  htmlContent?: string;
  createdAt: string;
}

// ---- Quick Analyze types ----

/** 单条分析发现 */
export interface AnalyzeFinding {
  id: string;
  ruleCode: string;
  title: string;
  severity: FindingSeverity;
  category: 'performance' | 'security';
  snippet?: string;
  description: string;
  suggestion: string;
}

/** 汇总统计 */
export interface AnalyzeSummary {
  totalFindings: number;
  bySeverity: Record<FindingSeverity, number>;
}

/** 分析响应 */
export interface AnalyzeResponse {
  sql: string;
  dialect: DbDialect;
  parseError: string | null;
  summary: AnalyzeSummary;
  findings: AnalyzeFinding[];
}

/** 规则元数据 */
export interface AnalyzeRuleMeta {
  code: string;
  title: string;
  severity: FindingSeverity;
  category: 'performance' | 'security';
  dialects: DbDialect[];
  triggerCondition: string;
  suggestion: string;
}
