import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class NoWhereRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-NO-WHERE',
    title: 'SELECT 无 WHERE 全表扫描',
    severity: 'critical',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: 'SELECT ... FROM 表名 缺少 WHERE 子句',
    suggestion: '补充过滤条件；如确需全表数据请加注释说明',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    const head = ctx.statementType;
    if (head !== 'SELECT' && head !== 'UPDATE' && head !== 'DELETE') return [];

    // Must have FROM clause
    if (!ctx.clauses.from) return [];

    // Must NOT have WHERE clause
    if (ctx.clauses.where) return [];

    const snippet = ctx.sql.slice(0, 120).trim();

    if (head === 'SELECT') {
      // Allow SELECT without FROM (e.g., SELECT 1+1)
      return [{
        id: `AST-NO-WHERE-0-${randomId()}`,
        ruleCode: 'AST-NO-WHERE',
        title: 'SELECT 无 WHERE 全表扫描',
        severity: 'critical',
        category: 'performance',
        snippet: snippet.length > 80 ? snippet.slice(0, 80) + '...' : snippet,
        description: 'SELECT 查询缺少 WHERE 过滤条件，存在全表扫描风险。',
        suggestion: '补充过滤条件；如确需全表数据（如导出），请加注释说明意图',
      }];
    }

    if (head === 'UPDATE') {
      return [{
        id: `AST-NO-WHERE-0-${randomId()}`,
        ruleCode: 'AST-NO-WHERE',
        title: 'UPDATE 无 WHERE 全表更新',
        severity: 'critical',
        category: 'performance',
        snippet: snippet.length > 80 ? snippet.slice(0, 80) + '...' : snippet,
        description: 'UPDATE 语句缺少 WHERE 过滤条件，将更新全表数据，可能造成严重性能问题与数据风险。',
        suggestion: '务必添加精准的 WHERE 过滤条件，限定更新范围',
      }];
    }

    return [{
      id: `AST-NO-WHERE-0-${randomId()}`,
      ruleCode: 'AST-NO-WHERE',
      title: 'DELETE 无 WHERE 全表删除',
      severity: 'critical',
      category: 'performance',
      snippet: snippet.length > 80 ? snippet.slice(0, 80) + '...' : snippet,
      description: 'DELETE 语句缺少 WHERE 过滤条件，将删除全表数据，存在数据丢失风险。',
      suggestion: '务必添加精准的 WHERE 过滤条件，限定删除范围',
    }];
  }
}