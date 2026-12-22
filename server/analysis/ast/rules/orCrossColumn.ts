import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class OrCrossColumnRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-OR-CROSS-COL',
    title: 'OR 条件跨列',
    severity: 'medium',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: 'WHERE 子句中 OR 连接多个不同列的条件',
    suggestion: '考虑拆分为 UNION ALL 查询，或评估复合索引是否覆盖',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    const tokens = ctx.tokens;

    // Find WHERE clause area
    let whereStart = -1;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].upper === 'WHERE') { whereStart = i; break; }
    }
    if (whereStart === -1) return [];

    // Scan WHERE clause for OR-separated conditions with different columns
    let depth = 0;
    let orCount = 0;
    const orColumns: Set<string> = new Set();
    let lastCol = '';

    for (let i = whereStart + 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.value === '(') depth++;
      else if (t.value === ')') { depth--; if (depth < 0) break; }
      else if (depth === 0) {
        if (['GROUP', 'ORDER', 'HAVING', 'LIMIT', 'UNION', 'SET'].includes(t.upper)) break;

        if (t.upper === 'OR') {
          orCount++;
          if (lastCol) orColumns.add(lastCol.toLowerCase());
          lastCol = '';
        } else if (t.upper === 'AND') {
          lastCol = '';
        } else if ((t.type === 'word' || t.type === 'ident') &&
          !['WHERE', 'AND', 'OR', 'ON', 'IN', 'NOT', 'NULL', 'TRUE', 'FALSE',
            'BETWEEN', 'LIKE', 'ILIKE', 'IS', 'EXISTS'].includes(t.upper)) {
          // Check if followed by an operator (=, !=, <>, <, >, <=, >=, IN, LIKE, BETWEEN)
          const next = tokens[i + 1];
          if (next && (['=', '!=', '<>', '<', '>', '<=', '>='].includes(next.value) ||
            next.upper === 'IN' || next.upper === 'LIKE' || next.upper === 'ILIKE' ||
            next.upper === 'BETWEEN' || next.upper === 'IS')) {
            lastCol = t.value;
          }
        }
      }
    }

    // Only trigger if OR separates conditions on different columns
    if (lastCol) orColumns.add(lastCol.toLowerCase());
    if (orCount >= 1 && orColumns.size >= 2) {
      const snippet = ctx.clauses.where?.text ?? ctx.sql.slice(0, 150);
      return [{
        id: `AST-OR-CROSS-COL-${randomId()}`,
        ruleCode: 'AST-OR-CROSS-COL',
        title: 'OR 条件跨列',
        severity: 'medium',
        category: 'performance',
        snippet: snippet.length > 120 ? snippet.slice(0, 120) + '...' : snippet,
        description: `WHERE 子句中 OR 连接了涉及不同列（${[...orColumns].join(', ')}）的条件，可能无法有效利用索引合并。`,
        suggestion: '考虑拆分为 UNION ALL 查询，每个分支利用各自的索引；或评估创建复合索引',
      }];
    }

    return [];
  }
}