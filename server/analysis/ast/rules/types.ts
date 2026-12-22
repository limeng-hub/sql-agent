import type { DbDialect } from '../../../modules/sqlSplitter.ts';
import type { FindingSeverity } from '../../rulesCatalog.ts';
import type { SqlToken } from '../../sqlParser.ts';

/** 分析请求 */
export interface AnalyzeRequest {
  sql: string;
  dialect: DbDialect;
}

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
export interface RuleMeta {
  code: string;
  title: string;
  severity: FindingSeverity;
  category: 'performance' | 'security';
  dialects: DbDialect[];
  triggerCondition: string;
  suggestion: string;
}

/** 子句信息 */
export interface ClauseInfo {
  startTokenIdx: number;
  endTokenIdx: number;
  text: string;
}

/** JOIN 信息 */
export interface JoinInfo {
  type: string;
  table: string;
  alias?: string;
  onClause?: ClauseInfo;
  usingColumns?: string[];
}

/** CTE 信息 */
export interface CteInfo {
  name: string;
  columns?: string[];
  query: AstContext;
}

/** 列引用 */
export interface ColumnRef {
  name: string;
  table?: string;
  isWildcard: boolean;
  inFunction: boolean;
}

/** AST 上下文（供规则检测使用） */
export interface AstContext {
  sql: string;
  dialect: DbDialect;
  tokens: SqlToken[];
  clauses: {
    select?: ClauseInfo;
    from?: ClauseInfo;
    where?: ClauseInfo;
    orderBy?: ClauseInfo;
    groupBy?: ClauseInfo;
    having?: ClauseInfo;
    limit?: ClauseInfo;
    joins: JoinInfo[];
    ctes: CteInfo[];
    unionQueries: AstContext[];
  };
  tableAliases: Map<string, string>;
  columnReferences: ColumnRef[];
  statementType: string;
}