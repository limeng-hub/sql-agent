import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

// Common indexed column patterns (heuristic)
const COMMON_INDEX_COLS = new Set([
  'id', 'user_id', 'uid', 'order_id', 'product_id', 'tenant_id', 'org_id',
  'created_at', 'updated_at', 'status', 'type', 'is_deleted', 'deleted',
  'email', 'username', 'phone', 'name',
]);

export class MysqlForUpdateNoIndexRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-MYSQL-FOR-UPDATE-NO-INDEX',
    title: 'FOR UPDATE 无索引',
    severity: 'high',
    category: 'performance',
    dialects: ['MySQL'],
    triggerCondition: 'SELECT ... FOR UPDATE 的 WHERE 条件列无可用索引（启发式）',
    suggestion: '确保 FOR UPDATE 查询走索引，避免间隙锁范围过大导致锁等待',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    if (ctx.dialect !== 'MySQL') return [];
    if (ctx.statementType !== 'SELECT') return [];

    const tokens = ctx.tokens;
    let hasForUpdate = false;
    for (let i = 0; i < tokens.length - 1; i++) {
      if (tokens[i].upper === 'FOR' && tokens[i + 1].upper === 'UPDATE') {
        hasForUpdate = true;
        break;
      }
    }

    if (!hasForUpdate) return [];

    // Check if WHERE clause exists and has column references
    if (!ctx.clauses.where) {
      const snippet = ctx.sql.slice(0, 200).trim();
      return [{
        id: `${this.meta.code}-0-${randomId()}`,
        ruleCode: 'AST-MYSQL-FOR-UPDATE-NO-INDEX',
        title: 'FOR UPDATE 无索引',
        severity: 'high',
        category: 'performance',
        snippet: snippet.length > 150 ? snippet.slice(0, 150) + '...' : snippet,
        description: 'SELECT ... FOR UPDATE 缺少 WHERE 条件，将锁定全表所有行，导致严重的锁等待与并发性能下降。',
        suggestion: '为 FOR UPDATE 查询添加精准的 WHERE 条件，确保走索引，缩小间隙锁范围',
      }];
    }

    // Heuristic: check if WHERE columns look like commonly-indexed columns
    const whereCols = ctx.columnReferences.filter((r) => !r.isWildcard && !r.inFunction);
    const hasLikelyIndexedCol = whereCols.some((r) => COMMON_INDEX_COLS.has(r.name.toLowerCase()));

    if (hasLikelyIndexedCol) {
      // WHERE references columns that commonly have indexes — less likely to be a problem
      return [];
    }

    const snippet = ctx.clauses.where.text;
    return [{
      id: `${this.meta.code}-0-${randomId()}`,
      ruleCode: 'AST-MYSQL-FOR-UPDATE-NO-INDEX',
      title: 'FOR UPDATE 无索引',
      severity: 'high',
      category: 'performance',
      snippet: snippet.length > 150 ? snippet.slice(0, 150) + '...' : snippet,
      description: 'SELECT ... FOR UPDATE 会加间隙锁（Gap Lock），若 WHERE 条件列无索引，将锁定更大的范围。' +
        ' ⚠️ 此为启发式检测，请结合实际索引确认。',
      suggestion: '执行 EXPLAIN SELECT ... FOR UPDATE 确认是否走索引；在 WHERE 条件列上创建合适的索引',
    }];
  }
}