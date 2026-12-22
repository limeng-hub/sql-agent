import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

// Common "first column" patterns for heuristic detection
const COMMON_FIRST_COLS = new Set([
  'id', 'user_id', 'uid', 'order_id', 'product_id', 'tenant_id', 'org_id',
  'created_at', 'updated_at', 'status', 'type', 'is_deleted', 'deleted',
]);

export class CompositeIndexPrefixRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-COMPOSITE-INDEX-PREFIX',
    title: '复合索引最左前缀不匹配',
    severity: 'high',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: '多列 AND 查询条件缺少常见首列，可能违反复合索引最左前缀原则（启发式）',
    suggestion: '检查实际索引定义（SHOW INDEX / \\d+），调整查询条件顺序匹配索引最左列',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    if (!ctx.clauses.where) return [];

    const tokens = ctx.tokens;
    let whereStart = -1;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].upper === 'WHERE') { whereStart = i; break; }
    }
    if (whereStart === -1) return [];

    // Collect AND-connected column names in WHERE
    const andColumns: string[] = [];
    let depth = 0;
    let currentCol = '';
    let hasOr = false;

    for (let i = whereStart + 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.value === '(') depth++;
      else if (t.value === ')') { depth--; if (depth < 0) break; }
      else if (depth === 0) {
        if (['GROUP', 'ORDER', 'HAVING', 'LIMIT', 'UNION', 'SET'].includes(t.upper)) break;
        if (t.upper === 'OR') { hasOr = true; currentCol = ''; }
        else if (t.upper === 'AND') { currentCol = ''; }
        else if ((t.type === 'word' || t.type === 'ident') &&
          !['WHERE', 'AND', 'OR', 'ON', 'IN', 'NOT', 'NULL', 'TRUE', 'FALSE',
            'BETWEEN', 'LIKE', 'ILIKE', 'IS', 'EXISTS'].includes(t.upper)) {
          const next = tokens[i + 1];
          if (next && (['=', '!=', '<>', '<', '>', '<=', '>='].includes(next.value) ||
            next.upper === 'IN' || next.upper === 'LIKE' || next.upper === 'BETWEEN')) {
            currentCol = t.value;
            if (!hasOr) andColumns.push(t.value);
          }
        }
      }
    }

    // Only trigger if we have 2+ AND-connected columns and none is a common first column
    if (andColumns.length >= 2 && !hasOr) {
      const lowerCols = andColumns.map((c) => c.toLowerCase());
      const hasCommonFirst = lowerCols.some((c) => COMMON_FIRST_COLS.has(c));

      if (!hasCommonFirst) {
        const snippet = ctx.clauses.where.text;
        return [{
          id: `AST-COMPOSITE-INDEX-PREFIX-${randomId()}`,
          ruleCode: 'AST-COMPOSITE-INDEX-PREFIX',
          title: '复合索引最左前缀不匹配',
          severity: 'high',
          category: 'performance',
          snippet: snippet.length > 120 ? snippet.slice(0, 120) + '...' : snippet,
          description: `WHERE 子句中多个 AND 条件（${andColumns.join(', ')}）均为非典型首列，可能违反复合索引最左前缀原则。` +
            ' ⚠️ 此为启发式检测，需结合实际索引定义确认。',
          suggestion: '执行 SHOW INDEX FROM 表名（MySQL）或 \\d+ 表名（PG）查看实际索引定义；调整查询条件顺序或创建针对性索引',
        }];
      }
    }

    return [];
  }
}