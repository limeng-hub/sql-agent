import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class OrderByNoLimitRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-ORDER-BY-NO-LIMIT',
    title: 'ORDER BY 无 LIMIT',
    severity: 'medium',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: '含 ORDER BY 但缺少 LIMIT 子句',
    suggestion: '添加 LIMIT 限制结果集大小，避免大量排序消耗内存',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    if (ctx.statementType !== 'SELECT') return [];
    if (!ctx.clauses.orderBy) return [];
    if (ctx.clauses.limit) return []; // Has LIMIT, OK

    const snippet = ctx.clauses.orderBy.text;
    return [{
      id: `AST-ORDER-BY-NO-LIMIT-0-${randomId()}`,
      ruleCode: 'AST-ORDER-BY-NO-LIMIT',
      title: 'ORDER BY 无 LIMIT',
      severity: 'medium',
      category: 'performance',
      snippet: snippet.length > 100 ? snippet.slice(0, 100) + '...' : snippet,
      description: 'ORDER BY 排序操作缺少 LIMIT 子句，大结果集排序会消耗大量内存和临时文件空间。',
      suggestion: '添加 LIMIT 限制结果集大小，如 LIMIT 100；如确需全量排序，请评估数据量',
    }];
  }
}