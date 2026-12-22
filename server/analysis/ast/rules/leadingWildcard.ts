import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class LeadingWildcardRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-LEADING-WILDCARD',
    title: '前置模糊匹配',
    severity: 'high',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: 'LIKE/ILIKE 模式以 % 或 _ 开头',
    suggestion: '避免前置通配符；如必须模糊搜索，考虑全文索引',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    const findings: AnalyzeFinding[] = [];
    const tokens = ctx.tokens;

    for (let i = 0; i < tokens.length - 1; i++) {
      const t = tokens[i];
      if (t.upper !== 'LIKE' && t.upper !== 'ILIKE') continue;

      const next = tokens[i + 1];
      if (!next || next.type !== 'string') continue;

      // Get the inner value of the string (strip quotes)
      const inner = next.value.slice(1, -1);
      if (inner.startsWith('%') || inner.startsWith('_')) {
        const prevToken = tokens[i - 1];
        const snippet = ctx.sql.slice(
          Math.max(0, prevToken?.start ?? t.start),
          Math.min(ctx.sql.length, next.end)
        );

        findings.push({
          id: `${this.meta.code}-${findings.length}-${randomId()}`,
          ruleCode: 'AST-LEADING-WILDCARD',
          title: '前置模糊匹配',
          severity: 'high',
          category: 'performance',
          snippet,
          description: `检测到前置通配符的 ${t.upper} 模式（${next.value}），会导致 B-Tree 索引失效，无法利用索引加速查询。`,
          suggestion: '避免前置通配符；如必须模糊搜索，考虑使用全文索引（FULLTEXT）或搜索引擎（Elasticsearch）',
        });
      }
    }

    return findings;
  }
}