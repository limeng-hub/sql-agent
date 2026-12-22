import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class ImplicitCastRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-IMPLICIT-CAST',
    title: '隐式类型转换',
    severity: 'high',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: '字符串列与数字比较，或列上使用 ::type 显式转换',
    suggestion: '保持比较双方类型一致；字符串值加引号',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    const findings: AnalyzeFinding[] = [];
    const tokens = ctx.tokens;

    // Check for PG-style explicit cast (::type)
    for (let i = 0; i < tokens.length - 2; i++) {
      if (tokens[i + 1]?.value === '::') {
        const colToken = tokens[i];
        const typeToken = tokens[i + 2];
        if ((colToken.type === 'word' || colToken.type === 'ident') && typeToken) {
          // Check if this is in WHERE or ON context
          const snippet = ctx.sql.slice(colToken.start, Math.min(ctx.sql.length, typeToken.end + 10));
          findings.push({
            id: `${this.meta.code}-${findings.length}-${randomId()}`,
            ruleCode: 'AST-IMPLICIT-CAST',
            title: '隐式类型转换',
            severity: 'high',
            category: 'performance',
            snippet,
            description: `对列 ${colToken.value} 使用了显式类型转换 ::${typeToken.value}，可能导致索引无法使用。`,
            suggestion: `保持比较双方类型一致；如需类型转换，考虑在常量侧而非列侧进行`,
          });
        }
      }
    }

    // Check for implicit conversion: ident = number (string column compared with number)
    for (let i = 0; i < tokens.length - 2; i++) {
      const t = tokens[i];
      const op = tokens[i + 1];
      const next = tokens[i + 2];

      if (
        (t.type === 'word' || t.type === 'ident') &&
        ['=', '!=', '<>', '<', '>', '<=', '>='].includes(op.value) &&
        next.type === 'number'
      ) {
        // Skip if token is a SQL keyword
        const kw = t.upper;
        if (['WHERE', 'AND', 'OR', 'ON', 'IN', 'NOT', 'SELECT', 'FROM', 'JOIN'].includes(kw)) continue;

        const snippet = ctx.sql.slice(t.start, Math.min(ctx.sql.length, next.end + 5));
        findings.push({
          id: `${this.meta.code}-${findings.length}-${randomId()}`,
          ruleCode: 'AST-IMPLICIT-CAST',
          title: '隐式类型转换',
          severity: 'high',
          category: 'performance',
          snippet,
          description: `列 ${t.value} 与数字常量 ${next.value} 比较，若该列为字符串类型将触发隐式类型转换，导致索引失效。`,
          suggestion: `保持比较双方类型一致；若 ${t.value} 是字符串列，请为数字值加引号：'${next.value}'`,
        });
      }
    }

    return findings;
  }
}