import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class SelectStarRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-SELECT-STAR',
    title: 'SELECT * 全列扫描',
    severity: 'critical',
    category: 'performance',
    dialects: ['MySQL', 'PostgreSQL'],
    triggerCondition: 'SELECT 子句中出现 *（排除 COUNT(*)）',
    suggestion: '显式列出所需列，减少 IO 并利用覆盖索引',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    const findings: AnalyzeFinding[] = [];

    // Check for wildcard in column references
    const wildcardRefs = ctx.columnReferences.filter((r) => r.isWildcard);
    if (wildcardRefs.length === 0) return [];

    // Also check token-level for patterns like table.*
    const tokens = ctx.tokens;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].value === '*') {
        const prev = tokens[i - 1];
        const prev2 = tokens[i - 2];
        // Exclude COUNT(*)
        if (prev?.value === '(' && prev2?.upper === 'COUNT') continue;
        // Check it's a wildcard, not multiplication
        const isWildcard = !prev ||
          prev.upper === 'SELECT' || prev.upper === 'DISTINCT' ||
          prev.value === ',' || prev.value === '.';
        if (!isWildcard) continue;

        const snippet = ctx.sql.slice(
          Math.max(0, tokens[Math.max(0, i - 3)]?.start ?? tokens[i].start),
          Math.min(ctx.sql.length, tokens[i].end + 30)
        ).trim();

        // Generate suggestion with actual column suggestions
        const nonWildcardCols = ctx.columnReferences
          .filter((r) => !r.isWildcard)
          .map((r) => r.name)
          .slice(0, 5);
        const suggestion = nonWildcardCols.length > 0
          ? `显式列出所需列，例如：SELECT ${nonWildcardCols.join(', ')}`
          : '显式列出所需列，减少 IO 并利用覆盖索引';

        findings.push({
          id: `${this.meta.code}-${findings.length}-${randomId()}`,
          ruleCode: 'AST-SELECT-STAR',
          title: 'SELECT * 全列扫描',
          severity: 'critical',
          category: 'performance',
          snippet,
          description: '使用 SELECT * 导致全列扫描，增加 IO 与网络传输开销，且无法利用覆盖索引。',
          suggestion,
        });
      }
    }
    return findings;
  }
}