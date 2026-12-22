import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

const SQL_NON_FUNC_KEYWORDS = new Set([
  'WHERE', 'AND', 'OR', 'ON', 'IN', 'NOT', 'EXISTS', 'VALUES', 'SET',
  'INTO', 'FROM', 'JOIN', 'USING', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'AS', 'ANY', 'ALL', 'SOME', 'BETWEEN', 'LIKE', 'ILIKE',
]);

const SAFE_FUNCS = new Set([
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'EXISTS', 'NOT',
  'IN', 'ANY', 'ALL', 'SOME', 'COALESCE',
]);

export class FuncOnColumnRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-FUNC-ON-COL',
    title: '索引列被函数包裹',
    severity: 'high',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: 'WHERE/ON 条件中对列使用函数（如 DATE(col)、LOWER(col)、YEAR(col) 等）',
    suggestion: '改写为不包裹函数的等价条件（如范围查询替代 DATE 函数）',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    const findings: AnalyzeFinding[] = [];
    const tokens = ctx.tokens;

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.upper !== 'WHERE' && t.upper !== 'ON') continue;

      // Scan predicate tokens
      let j = i + 1;
      while (j < tokens.length) {
        const tj = tokens[j];
        if (['GROUP', 'ORDER', 'HAVING', 'LIMIT', 'UNION', 'SET', 'RETURNING'].includes(tj.upper)) break;

        // Function call on a column
        if (
          tj.type === 'word' &&
          !SQL_NON_FUNC_KEYWORDS.has(tj.upper) &&
          !SAFE_FUNCS.has(tj.upper) &&
          tokens[j + 1]?.value === '('
        ) {
          let depth = 1;
          let k = j + 2;
          let hasIdentArg = false;
          let funcArgName = '';
          while (k < tokens.length && depth > 0) {
            if (tokens[k].value === '(') depth++;
            else if (tokens[k].value === ')') depth--;
            else if ((tokens[k].type === 'word' || tokens[k].type === 'ident') && depth === 1) {
              hasIdentArg = true;
              funcArgName = tokens[k].value;
            }
            k++;
          }
          const afterParen = tokens[k];
          if (
            depth === 0 && hasIdentArg && afterParen &&
            (['=', '!=', '<>', '<', '>', '<=', '>='].includes(afterParen.value) ||
              afterParen.upper === 'IN' || afterParen.upper === 'BETWEEN' ||
              afterParen.upper === 'LIKE' || afterParen.upper === 'ILIKE')
          ) {
            const snippet = ctx.sql.slice(tj.start, Math.min(ctx.sql.length, afterParen.end + 25));
            const fnName = tj.value;
            const suggestion = fnName === 'DATE'
              ? `改写为范围查询：WHERE ${funcArgName} >= '起始值' AND ${funcArgName} < '结束值'`
              : `避免对 ${funcArgName} 列使用 ${fnName}() 函数，考虑改写查询条件或创建函数索引`;

            findings.push({
              id: `${this.meta.code}-${findings.length}-${randomId()}`,
              ruleCode: 'AST-FUNC-ON-COL',
              title: '索引列被函数包裹',
              severity: 'high',
              category: 'performance',
              snippet,
              description: `WHERE/ON 条件中对 ${funcArgName} 列使用了 ${fnName}() 函数，导致该列上的索引无法使用（索引失效）。`,
              suggestion,
            });
          }
        }
        j++;
      }
    }
    return findings;
  }
}