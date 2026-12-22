import type { AnalysisRule } from './rule.interface.ts';
import type { AnalyzeFinding, AstContext, RuleMeta } from './types.ts';
import { randomId } from '../astContext.ts';

export class PgCountStarRule implements AnalysisRule {
  readonly meta: RuleMeta = {
    code: 'AST-PG-COUNT-STAR',
    title: 'COUNT(*) 大表频繁使用',
    severity: 'medium',
    category: 'performance',
    dialects: ['PostgreSQL'],
    triggerCondition: '对非小表使用 COUNT(*)（MVCC 需全表扫描）',
    suggestion: '使用估算（pg_stat_user_tables.n_live_tup）或物化计数表替代实时 COUNT(*)',
  };

  check(ctx: AstContext): AnalyzeFinding[] {
    const findings: AnalyzeFinding[] = [];

    if (ctx.dialect !== 'PostgreSQL') return [];

    const tokens = ctx.tokens;
    for (let i = 0; i < tokens.length - 2; i++) {
      if (tokens[i].upper === 'COUNT' &&
        tokens[i + 1].value === '(' &&
        tokens[i + 2].value === '*') {
        const snippet = ctx.sql.slice(
          Math.max(0, tokens[Math.max(0, i - 2)]?.start ?? tokens[i].start),
          Math.min(ctx.sql.length, tokens[i + 3]?.end ?? tokens[i + 2].end + 20)
        );

        findings.push({
          id: `${this.meta.code}-${findings.length}-${randomId()}`,
          ruleCode: 'AST-PG-COUNT-STAR',
          title: 'COUNT(*) 大表频繁使用',
          severity: 'medium',
          category: 'performance',
          snippet,
          description: 'PostgreSQL 的 COUNT(*) 因 MVCC 机制需要对所有可见行进行全表扫描，在大表上频繁执行会带来显著的性能开销。',
          suggestion: '考虑使用 pg_stat_user_tables.n_live_tup 估算行数；或维护物化计数表，定期刷新',
        });
      }
    }
    return findings;
  }
}